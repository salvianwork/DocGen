import { access, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { hasAtMostDecimals, isDate, prepare } from '../shared/prepare.mjs';
import { checkPlaceholders, openTemplate } from './inspect.mjs';
import { describeUpload, folderName, savedChoices, saveFile, saveUpload, suggestFields } from './uploads.mjs';

const builtInDir = fileURLToPath(new URL('../templates/', import.meta.url));

// Characters that a Word file cannot contain.
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;

const ajv = new Ajv({ allErrors: true });
ajv.addFormat('date', isDate);
ajv.addKeyword({
  keyword: 'maxDecimals',
  type: 'number',
  validate: (decimals, value) => hasAtMostDecimals(value, decimals),
  error: { message: 'has too many decimals' },
});
// These describe how to print and calculate. They do not check anything.
for (const keyword of ['locale', 'currency', 'money', 'hideZero', 'calculated']) ajv.addKeyword(keyword);

export class UnknownTemplateError extends Error {
  constructor(name) {
    super(`There is no template named "${name}"`);
    this.name = 'UnknownTemplateError';
  }
}

export class TitleTakenError extends Error {
  constructor() {
    super('Another template already has this title.');
    this.name = 'TitleTakenError';
  }
}

export class BuiltInTemplateError extends Error {
  constructor() {
    super('This template comes with DocGen and cannot be deleted.');
    this.name = 'BuiltInTemplateError';
  }
}

export class NoOriginalError extends Error {
  constructor() {
    super('Only templates that come with DocGen have an original to go back to.');
    this.name = 'NoOriginalError';
  }
}

export class InvalidDataError extends Error {
  constructor(problems) {
    super(`Invalid data:\n${problems.map((p) => `- ${p.field}: ${p.message}`).join('\n')}`);
    this.name = 'InvalidDataError';
    this.problems = problems;
  }
}

function describe(error) {
  const parent = error.instancePath.slice(1).replaceAll('/', '.');
  const child = error.params.missingProperty ?? error.params.additionalProperty;
  const field = [parent, child].filter(Boolean).join('.') || 'data';
  // `code` lets a program, such as the website, show its own wording.
  if (error.keyword === 'required') return { field, code: 'required', message: 'is required' };
  if (error.keyword === 'additionalProperties') return { field, code: 'unknown', message: 'is not a known field' };
  if (error.keyword === 'pattern') return { field, code: 'empty', message: 'must not be empty' };
  if (error.keyword === 'format') return { field, code: 'date', message: 'must be a date written as YYYY-MM-DD' };
  return { field, code: error.keyword, message: error.message };
}

function findForbiddenText(value, field = '') {
  if (typeof value === 'string') {
    return FORBIDDEN.test(value) || !value.isWellFormed()
      ? [{ field, code: 'unprintable', message: 'contains characters that cannot be printed' }]
      : [];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    child && ['string', 'object'].includes(typeof child)
      ? findForbiddenText(child, field ? `${field}.${key}` : key)
      : []);
}

async function foldersIn(directory) {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
  } catch (error) {
    // The folder for uploads appears with the first upload.
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function check(schema, data) {
  const validate = ajv.compile(schema);
  // Schemas are read again for every document. Without this, Ajv would keep them all.
  ajv.removeSchema(schema);
  if (!validate(data)) throw new InvalidDataError(validate.errors.map(describe));
  const forbidden = findForbiddenText(data);
  if (forbidden.length) throw new InvalidDataError(forbidden);
}

function fillIn(docx, schema, data) {
  check(schema, data);
  const values = prepare(data, schema);
  for (const [name, { subtract }] of Object.entries(schema.calculated ?? {})) {
    if (subtract && values[name] === undefined) {
      const field = subtract.findLast((part) => part in schema.properties) ?? name;
      throw new InvalidDataError([{ field, code: 'tooMuch', message: `is more than ${subtract[0]}` }]);
    }
  }
  const doc = openTemplate(docx);
  doc.render(values);
  return doc.toBuffer();
}

/** The templates that come with DocGen, and the ones that were uploaded to `uploadsDir`. */
export function createTemplates({ uploadsDir } = {}) {
  async function all() {
    const [builtIn, uploaded] = await Promise.all([
      foldersIn(builtInDir),
      uploadsDir ? foldersIn(uploadsDir) : [],
    ]);
    return [
      ...builtIn.map((name) => ({ name, uploaded: false, folder: path.join(builtInDir, name) })),
      ...uploaded.map((name) => ({ name, uploaded: true, folder: path.join(uploadsDir, name) })),
    ];
  }

  // Searching the list, instead of building a path, also keeps names such as "../x" out.
  async function find(name) {
    const template = (await all()).find((t) => t.name === name);
    if (!template) throw new UnknownTemplateError(name);
    return template;
  }

  const readText = async ({ folder }, file) => JSON.parse(await readFile(path.join(folder, file), 'utf8'));

  // Built-in templates are part of the program, so an edited one is kept with the uploads.
  const editedFile = ({ name }) => path.join(uploadsDir, '.edited', `${name}.docx`);
  const isEdited = async (template) => !template.uploaded && Boolean(uploadsDir)
    && access(editedFile(template)).then(() => true, () => false);
  const readDocx = async (template) => readFile(
    await isEdited(template) ? editedFile(template) : path.join(template.folder, 'template.docx'),
  );

  async function list() {
    return Promise.all((await all()).map(async (template) => {
      const [schema, sample, edited] = await Promise.all([
        readText(template, 'schema.json'),
        readText(template, 'sample.json'),
        isEdited(template),
      ]);
      return { name: template.name, title: schema.title, uploaded: template.uploaded, edited, schema, sample };
    }));
  }

  return {
    /** Every template with the fields it needs and made-up example data. */
    list,

    /** Checks the data, calculates what the template needs, and puts it all into the Word file. */
    async fill(name, data) {
      const template = await find(name);
      const [docx, schema] = await Promise.all([readDocx(template), readText(template, 'schema.json')]);
      return fillIn(docx, schema, data);
    },

    docx: async (name) => readDocx(await find(name)),

    /** Saves a new template. `tryOut` gets it filled with sample data and may refuse it. */
    async add({ title, docx, fields }, tryOut) {
      const upload = { docx, ...describeUpload(title, docx, fields) };
      const sameTitle = (template) => template.title.toLowerCase() === title.toLowerCase();
      if ((await list()).some(sameTitle)) throw new TitleTakenError();
      await tryOut(fillIn(docx, upload.schema, upload.sample));
      const name = folderName(title, (await all()).map((t) => t.name));
      await saveUpload(uploadsDir, name, upload);
      return name;
    },

    /** The fields in a Word file. With `name`, they keep the choices saved for that template. */
    async inspect(docx, name) {
      if (name === undefined) return suggestFields(docx);
      return suggestFields(docx, savedChoices(await readText(await find(name), 'schema.json')));
    },

    /**
     * Replaces the Word file of a template. An uploaded one gets the fields that are now in it.
     * A built-in one keeps its own, because its form and calculations depend on them.
     */
    async replaceDocx(name, { docx, fields }, tryOut) {
      const template = await find(name);
      const schema = await readText(template, 'schema.json');
      if (template.uploaded) {
        const upload = { docx, ...describeUpload(schema.title, docx, fields ?? savedChoices(schema)) };
        await tryOut(fillIn(docx, upload.schema, upload.sample));
        await saveUpload(uploadsDir, name, upload);
      } else {
        checkPlaceholders(docx, schema);
        await tryOut(fillIn(docx, schema, await readText(template, 'sample.json')));
        await saveFile(editedFile(template), docx);
      }
    },

    /** Goes back to the Word file that comes with DocGen. */
    async restoreDocx(name) {
      const template = await find(name);
      if (template.uploaded) throw new NoOriginalError();
      await rm(editedFile(template), { force: true });
    },

    async remove(name) {
      const template = await find(name);
      if (!template.uploaded) throw new BuiltInTemplateError();
      await rm(template.folder, { recursive: true });
    },
  };
}
