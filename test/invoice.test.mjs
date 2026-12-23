import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import PizZip from 'pizzip';
import { createTemplates, InvalidDataError, UnknownTemplateError } from '../src/templates.mjs';

const { fill: fillTemplate } = createTemplates();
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
  const { due_date, ...data } = sample;
  await assert.rejects(
    fillTemplate('invoice', { ...data, customer_name: ' ', colour: 'red', items: [{ description: 'x' }] }),
    (error) => {
      assert.ok(error instanceof InvalidDataError);
      const fields = error.problems.map((p) => p.field);
      for (const f of ['due_date', 'customer_name', 'colour', 'items.0.quantity']) assert.ok(fields.includes(f), f);
      return true;
    },
  );
});

test('rejects template names that are paths', async () => {
  await assert.rejects(fillTemplate('../invoice', sample), UnknownTemplateError);
});

test('rejects characters that a Word file cannot contain', async () => {
  for (const bad of ['a\u0000b', 'a\u000Bb', 'a\uD800b']) {
    await assert.rejects(
      fillTemplate('invoice', { ...sample, customer_name: bad }),
      (error) => error.problems[0].field === 'customer_name',
    );
  }
});

test('explains wrong dates, numbers and choices', async () => {
  const codes = async (change) => {
    try {
      await fillTemplate('invoice', { ...sample, ...change });
      return [];
    } catch (error) {
      return error.problems.map((p) => `${p.field} ${p.code}`);
    }
  };
  const item = { description: 'x', quantity: 1, unit_price: 1 };
  assert.deepEqual(await codes({ issue_date: '2027-02-30' }), ['issue_date date']);
  assert.deepEqual(await codes({ issue_date: '5 January 2027' }), ['issue_date date']);
  assert.deepEqual(await codes({ currency: 'RUPIAH' }), ['currency enum']);
  assert.deepEqual(await codes({ tax_rate: 101 }), ['tax_rate maximum']);
  assert.deepEqual(await codes({ total: 5 }), ['total unknown']);
  assert.deepEqual(await codes({ items: [{ ...item, quantity: '1' }] }), ['items.0.quantity type']);
  assert.deepEqual(await codes({ items: [{ ...item, quantity: 0 }] }), ['items.0.quantity exclusiveMinimum']);
  assert.deepEqual(await codes({ items: [{ ...item, unit_price: 0.00001 }] }), ['items.0.unit_price maxDecimals']);
});

test('leaves out the tax row without tax', async () => {
  const { tax_rate, ...untaxed } = sample;
  assert.ok((await xml(sample)).includes('Tax (11%)'));
  assert.ok(!(await xml(untaxed)).includes('Tax ('));
  assert.ok(!(await xml({ ...sample, tax_rate: 0 })).includes('Tax ('));
});
