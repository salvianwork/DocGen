import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BusyError, convertToPdf, limit } from '../src/convert.mjs';
import { createTemplates } from '../src/templates.mjs';

const { fill: fillTemplate } = createTemplates();
const sample = JSON.parse(await readFile(new URL('../templates/invoice/sample.json', import.meta.url), 'utf8'));
// A temporary folder of our own, because other test files make PDFs at the same time.
process.env.TMPDIR = await mkdtemp(path.join(tmpdir(), 'convert-test-'));
after(() => rm(process.env.TMPDIR, { recursive: true }));
const leftovers = async () => (await readdir(tmpdir())).filter((f) => f.startsWith('docgen-'));

test('creates PDFs at the same time and leaves no files behind', async () => {
  const docx = await fillTemplate('invoice', sample);
  const pdfs = await Promise.all([convertToPdf(docx), convertToPdf(docx)]);
  for (const pdf of pdfs) assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(await leftovers(), []);
});

test('a timeout stops the converter and its child processes', async () => {
  const command = fileURLToPath(new URL('fixtures/stuck-soffice', import.meta.url));
  await assert.rejects(convertToPdf(Buffer.from('x'), { command, timeout: 500 }), /took longer/);
  await new Promise((resolve) => setTimeout(resolve, 100));

  const pid = Number(await readFile(path.join(tmpdir(), 'child-pid'), 'utf8'));
  assert.ok(pid > 0);
  // Gone, or a "Z" entry: stopped but not yet cleaned up by the system.
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => 'State: Z');
  assert.match(status, /State:\s+Z/);
  assert.deepEqual(await leftovers(), []);
});

test('limits how many run at once and refuses the overflow', async () => {
  let running = 0;
  let most = 0;
  const work = limit(async (n) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 10));
    running -= 1;
    if (n === 1) throw new Error('failed');
    return n;
  }, { active: 2, waiting: 3 });

  const results = await Promise.allSettled([0, 1, 2, 3, 4, 5].map((n) => work(n)));
  assert.equal(most, 2);
  assert.deepEqual(results.map((r) => r.value), [0, undefined, 2, 3, 4, undefined]);
  assert.equal(results[1].reason.message, 'failed');
  assert.ok(results[5].reason instanceof BusyError);
  assert.equal(await work(6), 6);
});
