import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import test from 'node:test';
import PizZip from 'pizzip';
import { fillTemplate, generatePdf, InvalidDataError } from '../src/generate.mjs';

const sample = JSON.parse(await readFile(new URL('../templates/invoice/sample.json', import.meta.url), 'utf8'));
const xml = async (data) => new PizZip(await fillTemplate('invoice', data)).file('word/document.xml').asText();

test('fills every placeholder and keeps the formatting', async () => {
  const out = await xml(sample);
  assert.doesNotMatch(out, /[{}]/);
  assert.match(out, /<w:b\/>(?:(?!<\/w:r>).)*Sample Customer Ltd/);
  for (const item of sample.items) assert.ok(out.includes(item.description));
});

test('leaves out the Notes section when there are no notes', async () => {
  const { notes, ...data } = sample;
  assert.ok(!(await xml(data)).includes('>Notes<'));
});

test('treats special characters as text', async () => {
  const out = await xml({ ...sample, customer_name: 'A & B <Ltd> {total}' });
  assert.ok(out.includes('A &amp; B &lt;Ltd&gt; {total}'));
});

test('lists every field to fix', async () => {
  const { total, ...data } = sample;
  await assert.rejects(
    fillTemplate('invoice', { ...data, customer_name: ' ', colour: 'red', items: [{ description: 'x' }] }),
    (error) => {
      assert.ok(error instanceof InvalidDataError);
      const fields = error.problems.map((p) => p.field);
      for (const f of ['total', 'customer_name', 'colour', 'items.0.quantity']) assert.ok(fields.includes(f), f);
      return true;
    },
  );
});

test('rejects template names that are paths', async () => {
  await assert.rejects(fillTemplate('../invoice', sample), /Invalid template name/);
});

test('creates PDFs at the same time and leaves no files behind', async () => {
  const leftovers = async () => (await readdir(tmpdir())).filter((f) => f.startsWith('docgen-'));
  const before = await leftovers();
  const pdfs = await Promise.all([generatePdf('invoice', sample), generatePdf('invoice', sample)]);
  for (const pdf of pdfs) assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(await leftovers(), before);
});
