import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import { hasAtMostDecimals, isDate, prepare } from '../shared/prepare.mjs';

const templatesDir = fileURLToPath(new URL('../templates/', import.meta.url));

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
for (const keyword of ['locale', 'money', 'calculated']) ajv.addKeyword(keyword);

export class UnknownTemplateError extends Error {
  constructor(name) {
    super(`There is no template named "${name}"`);
    this.name = 'UnknownTemplateError';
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

async function templateNames() {
  const entries = await readdir(templatesDir, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

const readTemplateJson = async (name, file) =>
  JSON.parse(await readFile(path.join(templatesDir, name, file), 'utf8'));

/** Lists every template with the fields it needs and made-up example data. */
export async function listTemplates() {
  return Promise.all((await templateNames()).map(async (name) => {
    const [schema, sample] = await Promise.all([
      readTemplateJson(name, 'schema.json'),
      readTemplateJson(name, 'sample.json'),
    ]);
    return { name, title: schema.title, schema, sample };
  }));
}

/** Checks the data, calculates what the template needs, and puts it all into the Word template. Returns the .docx bytes. */
export async function fillTemplate(name, data) {
  // Matching against the folder list also keeps paths such as "../x" out.
  if (!(await templateNames()).includes(name)) throw new UnknownTemplateError(name);
  const [docx, schema] = await Promise.all([
    readFile(path.join(templatesDir, name, 'template.docx')),
    readTemplateJson(name, 'schema.json'),
  ]);

  const validate = ajv.compile(schema);
  if (!validate(data)) throw new InvalidDataError(validate.errors.map(describe));
  const forbidden = findForbiddenText(data);
  if (forbidden.length) throw new InvalidDataError(forbidden);

  const doc = new Docxtemplater(new PizZip(docx), {
    paragraphLoop: true,
    linebreaks: true,
    // Optional fields may be absent; required ones were checked above.
    nullGetter: () => '',
  });
  doc.render(prepare(data, schema));
  return doc.toBuffer();
}
