import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inspectTemplate } from './inspect.mjs';

export const KINDS = ['line', 'block', 'date', 'number'];

const PROPERTIES = {
  line: { type: 'string', pattern: '\\S', maxLength: 200 },
  block: { type: 'string', pattern: '\\S', maxLength: 5000 },
  date: { type: 'string', format: 'date' },
  number: { type: 'number', minimum: 0, maximum: 1e15, maxDecimals: 4 },
};

const label = (name) => {
  const words = name.replaceAll('_', ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A first guess from the name, in Indonesian or English. The person can change it. */
function guessKind(name) {
  const words = name.toLowerCase().split(/[_ ]+/);
  const has = (...options) => words.some((word) => options.includes(word));
  if (has('tanggal', 'tgl', 'date', 'tempo')) return 'date';
  if (has('nomor', 'no', 'number', 'id')) return 'line';
  if (has('jumlah', 'harga', 'total', 'subtotal', 'gaji', 'biaya', 'nominal', 'qty', 'quantity', 'price', 'amount', 'salary')) return 'number';
  if (has('alamat', 'address', 'deskripsi', 'description', 'keterangan', 'catatan', 'notes', 'isi')) return 'block';
  return 'line';
}

export function suggestFields(docx) {
  const suggest = (field) => ({
    name: field.name,
    label: label(field.name),
    required: field.required,
    ...(field.columns ? { columns: field.columns.map(suggest) } : { kind: guessKind(field.name) }),
  });
  return inspectTemplate(docx).map(suggest);
}

/** Uses the fields found in the document. Only their kind and `required` come from the request. */
function applyChoices(found, chosen = []) {
  return found.map((field) => {
    const choice = chosen.find((c) => c.name === field.name);
    if (field.columns) return { ...field, columns: applyChoices(field.columns, choice?.columns) };
    return {
      ...field,
      kind: choice?.kind ?? guessKind(field.name),
      required: choice?.required ?? field.required,
    };
  });
}

function objectSchema(fields) {
  return {
    type: 'object',
    additionalProperties: false,
    required: fields.filter((f) => f.required).map((f) => f.name),
    properties: Object.fromEntries(fields.map((f) => [f.name, {
      title: label(f.name),
      ...(f.columns
        ? { type: 'array', minItems: 1, maxItems: 500, items: objectSchema(f.columns) }
        : PROPERTIES[f.kind]),
    }])),
  };
}

function sampleData(fields) {
  const value = (f) => {
    if (f.columns) return [sampleData(f.columns), sampleData(f.columns)];
    if (f.kind === 'date') return '2027-01-05';
    if (f.kind === 'number') return 1000;
    return `Contoh ${label(f.name).toLowerCase()}`;
  };
  return Object.fromEntries(fields.map((f) => [f.name, value(f)]));
}

export function describeUpload(title, docx, chosen) {
  const fields = applyChoices(inspectTemplate(docx), chosen);
  return {
    schema: { title, locale: 'id-ID', currency: 'IDR', ...objectSchema(fields) },
    sample: sampleData(fields),
  };
}

/** "Surat Kerja (2027)" becomes "surat-kerja-2027", or "surat-kerja-2027-2" when that is taken. */
export function folderName(title, taken) {
  const base = title.normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'template';
  let name = base;
  for (let i = 2; taken.includes(name); i += 1) name = `${base}-${i}`;
  return name;
}

/** Writes everything to a hidden folder first, so that a half-saved template never shows up. */
export async function saveUpload(directory, name, { docx, schema, sample }) {
  await mkdir(directory, { recursive: true });
  const draft = await mkdtemp(path.join(directory, '.draft-'));
  try {
    await writeFile(path.join(draft, 'template.docx'), docx);
    await writeFile(path.join(draft, 'schema.json'), JSON.stringify(schema, null, 2));
    await writeFile(path.join(draft, 'sample.json'), JSON.stringify(sample, null, 2));
    await rename(draft, path.join(directory, name));
  } catch (error) {
    await rm(draft, { recursive: true, force: true });
    throw error;
  }
}
