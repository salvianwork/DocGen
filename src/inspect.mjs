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

const innerTags = (tag) => tag.subparsed.filter((part) => part.type === 'placeholder');

/** The columns of a list. Names that are also used outside it keep their one value. */
function columnsIn(tags, outside) {
  const columns = new Map();
  for (const tag of tags) {
    const name = checkName(tag.value.trim());
    if (tag.module) fail(tag.module === 'loop' ? 'nested' : 'unsupported', name);
    if (!outside.has(name)) columns.set(name, { name, required: true });
  }
  return [...columns.values()];
}

/**
 * Finds the fields in a document. {#name} … {/name} can be three things:
 * - A part that depends on its own field: {#notes}Notes: {notes}{/notes}.
 * - A part with a condition. It has no fields in it, has a {^name} … {/name} too, or is in `parts`.
 * - Otherwise a list, which repeats.
 */
function fieldsIn(tags, parts) {
  const sections = tags.filter((tag) => tag.module);
  for (const tag of tags) {
    const name = checkName(tag.value.trim());
    if (tag.module && tag.module !== 'loop') fail('unsupported', name);
  }
  const nameOf = (tag) => tag.value.trim();
  const printed = new Set(tags.filter((tag) => !tag.module).map(nameOf));
  const values = new Set([
    ...printed,
    ...sections.filter((tag) => innerTags(tag).some((part) => !part.module && nameOf(part) === nameOf(tag))).map(nameOf),
  ]);
  const conditional = new Set(sections.map(nameOf).filter((name) => !values.has(name) && (parts.has(name)
    || sections.some((tag) => nameOf(tag) === name && (tag.inverted || !innerTags(tag).length)))));

  const fields = new Map();
  for (const tag of tags) {
    const name = nameOf(tag);
    if (!tag.module) {
      if (!fields.has(name)) fields.set(name, { name, required: true });
      continue;
    }
    const inner = innerTags(tag);
    if (!values.has(name) && !conditional.has(name)) {
      const columns = columnsIn(inner, values);
      if (!columns.length) fail('empty_part', name);
      const merged = new Map([...(fields.get(name)?.columns ?? []), ...columns].map((column) => [column.name, column]));
      fields.set(name, { name, required: true, columns: [...merged.values()] });
      continue;
    }

    if (values.has(name)) fields.set(name, { name, required: false });
    else {
      const canBeList = !sections.some((s) => nameOf(s) === name && (s.inverted || !innerTags(s).length));
      fields.set(name, { name, part: true, canBeList });
    }
    for (const field of columnsIn(inner, values)) {
      if (values.has(name) && !tag.inverted) fail('mixed', name);
      const known = fields.get(field.name);
      if (sections.some((s) => nameOf(s) === field.name)) fail('mixed', field.name);
      const shownIn = [...new Set([...(known?.shownIn ?? []), tag.inverted ? `^${name}` : name])];
      fields.set(field.name, { ...field, shownIn });
    }
  }
  // A field in both {#name} and {^name} is always printed.
  return [...fields.values()].map(({ shownIn, ...field }) =>
    (shownIn && !shownIn.some((part) => shownIn.includes(`^${part}`)) ? { ...field, shownIn } : field));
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

/** Reads the fields from the placeholders in a Word file. `parts` names the parts that are not lists. */
export function inspectTemplate(bytes, parts = []) {
  const fields = fieldsIn(readTags(bytes), new Set(parts));
  if (!fields.length) fail('no_fields');
  return fields;
}

/**
 * Refuses a Word file with placeholders that the schema has no value for.
 * Returns the names of the parts that need a condition: {#name} or {^name} with a new name.
 */
export function findParts(bytes, schema) {
  const unknown = new Set();
  const parts = new Set();
  const namesIn = (objectSchema) => [
    ...Object.keys(objectSchema.properties),
    ...Object.keys(objectSchema.calculated ?? {}),
  ];
  function walk(tags, known, top = false) {
    for (const tag of tags.filter((t) => t.type === 'placeholder')) {
      const name = tag.value.trim();
      if (tag.module && tag.module !== 'loop') fail('unsupported', name);
      if (!known.includes(name)) {
        if (tag.module && top) parts.add(checkName(name));
        else unknown.add(name);
      }
      const list = schema.properties[name]?.items;
      if (tag.subparsed) walk(tag.subparsed, list ? [...known, ...namesIn(list)] : known);
    }
  }
  const tags = readTags(bytes);
  if (!tags.length) fail('no_fields');
  walk(tags, namesIn(schema), true);
  if (unknown.size) {
    throw new TemplateFileError([...unknown].map((text) => ({ code: 'unknown_field', text })));
  }
  return [...parts];
}
