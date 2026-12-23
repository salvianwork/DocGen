import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import Ajv from 'ajv';
import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';

const run = promisify(execFile);
const templatesDir = fileURLToPath(new URL('../templates/', import.meta.url));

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
  if (error.keyword === 'required') return { field, message: 'is required' };
  if (error.keyword === 'additionalProperties') return { field, message: 'is not a known field' };
  if (error.keyword === 'pattern') return { field, message: 'must not be empty' };
  return { field, message: error.message };
}

async function loadTemplate(name) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Invalid template name: ${name}`);
  const dir = path.join(templatesDir, name);
  const [docx, schema] = await Promise.all([
    readFile(path.join(dir, 'template.docx')),
    readFile(path.join(dir, 'schema.json'), 'utf8'),
  ]);
  return { docx, schema: JSON.parse(schema) };
}

/** Checks the data and puts it into the Word template. Returns the .docx bytes. */
export async function fillTemplate(name, data) {
  const { docx, schema } = await loadTemplate(name);
  const validate = new Ajv({ allErrors: true }).compile(schema);
  if (!validate(data)) throw new InvalidDataError(validate.errors.map(describe));

  const doc = new Docxtemplater(new PizZip(docx), {
    paragraphLoop: true,
    linebreaks: true,
    // Optional fields may be absent; required ones were checked above.
    nullGetter: () => '',
  });
  doc.render(data);
  return doc.toBuffer();
}

/** Converts .docx bytes to PDF bytes with LibreOffice. Temporary files are always deleted. */
export async function convertToPdf(docx, { timeout = 60_000 } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'docgen-'));
  try {
    await writeFile(path.join(dir, 'document.docx'), docx);
    // A profile per run lets conversions happen at the same time.
    const profile = pathToFileURL(path.join(dir, 'profile')).href;
    await run('soffice', [
      `-env:UserInstallation=${profile}`,
      '--headless', '--convert-to', 'pdf', '--outdir', dir,
      path.join(dir, 'document.docx'),
    ], { timeout, killSignal: 'SIGKILL' });
    return await readFile(path.join(dir, 'document.pdf'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function generatePdf(name, data) {
  return convertToPdf(await fillTemplate(name, data));
}
