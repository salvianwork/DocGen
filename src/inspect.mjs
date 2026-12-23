import Docxtemplater from 'docxtemplater';
import InspectModule from 'docxtemplater/js/inspect-module.js';
import PizZip from 'pizzip';

const MAX_UNPACKED = 100 * 1024 * 1024;
const NAME = /^\p{L}[\p{L}\p{M}\p{N}_ ]{0,59}$/u;

export class TemplateFileError extends Error {
  constructor(problems) {
    super('The Word file cannot be used as a template.');
    this.name = 'TemplateFileError';
    /** Each has a `code`, and `text`: the part of the document it is about. */
    this.problems = problems;
  }
}

const fail = (code, text = '') => { throw new TemplateFileError([{ code, text }]); };

function openDocx(bytes) {
  let zip;
  try {
    zip = new PizZip(bytes);
  } catch {
    return fail('not_word');
  }
  const files = Object.values(zip.files);
  if (!zip.file('word/document.xml')) fail('not_word');
  // The sizes come from the list of contents, so nothing has been unpacked yet.
  if (files.reduce((sum, file) => sum + (file._data?.uncompressedSize ?? 0), 0) > MAX_UNPACKED) fail('too_large');
  if (files.some((file) => /vbaProject/i.test(file.name))) fail('macros');
  return zip;
}

/** Prepares a Word file for filling in. `{ name }` means the same as `{name}`. */
export function openTemplate(bytes, modules = []) {
  return new Docxtemplater(openDocx(bytes), {
    paragraphLoop: true,
    linebreaks: true,
    errorLogging: false,
    modules,
    parser: (tag) => {
      const name = tag.trim();
      return { get: (scope) => (scope && Object.hasOwn(Object(scope), name) ? scope[name] : undefined) };
    },
    // Optional fields may be absent. Required ones are checked before.
    nullGetter: () => '',
  });
}

function checkName(name) {
  if (!NAME.test(name) || name in {}) fail('bad_name', name);
  return name;
}

/** Finds the fields in the placeholders of one level of the document. */
function fieldsIn(tags, outer) {
  const fields = new Map();
  const plain = tags.filter((tag) => !tag.module);
  const names = new Set(plain.map((tag) => checkName(tag.value.trim())));

  for (const tag of tags) {
    const name = checkName(tag.value.trim());
    if (!tag.module) {
      if (!outer?.has(name) && !fields.has(name)) fields.set(name, { name, required: true });
      continue;
    }
    if (tag.module !== 'loop' || tag.inverted) fail('unsupported', name);
    if (outer) fail('nested', name);
    const inner = tag.subparsed.filter((part) => part.type === 'placeholder');

    // {#notes}Notes: {notes}{/notes} is a part that is left out when `notes` is empty.
    if (inner.some((part) => !part.module && part.value.trim() === name)) {
      const others = fieldsIn(inner.filter((part) => part.value.trim() !== name), names);
      if (others.length) fail('mixed', name);
      if (!fields.has(name)) fields.set(name, { name, required: false });
      continue;
    }
    // Anything else repeats. Names that are also used outside keep their one value.
    const columns = fieldsIn(inner, names);
    if (!columns.length) fail('empty_part', name);
    const known = fields.get(name);
    if (known && !known.columns) fail('mixed', name);
    const merged = new Map([...(known?.columns ?? []), ...columns].map((column) => [column.name, column]));
    fields.set(name, { name, required: true, columns: [...merged.values()] });
  }
  return [...fields.values()];
}

/** The placeholders in a Word file, with the ones inside a loop in its `subparsed`. */
function readTags(bytes) {
  const inspector = new InspectModule();
  try {
    openTemplate(bytes, [inspector]);
  } catch (error) {
    const errors = error.properties?.errors ?? (error.properties?.id ? [error] : undefined);
    if (!errors) throw error;
    throw new TemplateFileError(errors.map(({ properties }) => ({
      code: properties.id ?? 'unreadable',
      text: properties.context ?? properties.xtag ?? '',
    })));
  }
  return inspector.getAllStructuredTags();
}

/** Reads the fields from the placeholders in a Word file. */
export function inspectTemplate(bytes) {
  const fields = fieldsIn(readTags(bytes));
  if (!fields.length) fail('no_fields');
  return fields;
}

/** Refuses a Word file with placeholders that the schema has no value for. */
export function checkPlaceholders(bytes, schema) {
  const unknown = new Set();
  const namesIn = (objectSchema) => [
    ...Object.keys(objectSchema.properties),
    ...Object.keys(objectSchema.calculated ?? {}),
  ];
  function walk(tags, known) {
    for (const tag of tags.filter((t) => t.type === 'placeholder')) {
      const name = tag.value.trim();
      if (tag.module && tag.module !== 'loop') fail('unsupported', name);
      if (!known.includes(name)) unknown.add(name);
      const list = schema.properties[name]?.items;
      if (tag.subparsed) walk(tag.subparsed, list ? [...known, ...namesIn(list)] : known);
    }
  }
  const tags = readTags(bytes);
  if (!tags.length) fail('no_fields');
  walk(tags, namesIn(schema));
  if (unknown.size) {
    throw new TemplateFileError([...unknown].map((text) => ({ code: 'unknown_field', text })));
  }
}
