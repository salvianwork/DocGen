import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { prepare } from '../shared/prepare.mjs';

const read = async (file) =>
  JSON.parse(await readFile(new URL(`../templates/invoice/${file}`, import.meta.url), 'utf8'));
const schema = await read('schema.json');
const sample = await read('sample.json');

const invoice = (currency, tax_rate, ...items) => {
  const out = prepare({
    currency,
    tax_rate,
    items: items.map(([quantity, unit_price]) => ({ description: 'x', quantity, unit_price })),
  }, schema);
  return [out.items.map((i) => i.amount), out.subtotal, out.tax, out.total];
};

test('calculates and formats the sample', () => {
  const out = prepare(sample, schema);
  assert.equal(out.issue_date, '5 January 2027');
  assert.deepEqual(out.items.map((i) => i.amount), ['9,000,000', '3,000,000', '625,000']);
  assert.equal(out.items[2].quantity, '2.5');
  assert.equal(out.subtotal, '12,625,000');
  assert.equal(out.tax, '1,388,750');
  assert.equal(out.total, '14,013,750');
  assert.equal(prepare(sample, schema, { locale: 'id-ID' }).total, '14.013.750');
});

test('rounds as people do on paper', () => {
  // With floating point, 1.005 becomes 1.00 and 0.1 + 0.2 is not 0.3.
  assert.deepEqual(invoice('USD', 0, [1, 1.005]), [['1.01'], '1.01', '0.00', '1.01']);
  assert.deepEqual(invoice('USD', undefined, [1, 0.1], [1, 0.2]), [['0.10', '0.20'], '0.30', '0.00', '0.30']);
  assert.deepEqual(invoice('USD', 7.25, [3, 19.99]), [['59.97'], '59.97', '4.35', '64.32']);
  assert.deepEqual(invoice('IDR', 11, [1.5, 333]), [['500'], '500', '55', '555']);
});

test('stays exact for the largest numbers', () => {
  assert.deepEqual(
    invoice('USD', 0, [1e9, 999999999999.99])[0],
    ['999,999,999,999,990,000,000.00'],
  );
});

test('calculates what it can from incomplete data', () => {
  assert.deepEqual(prepare({ items: [{}] }, schema), { items: [{}] });
  const out = prepare({ currency: 'IDR', items: [{ quantity: 2, unit_price: 500 }, { quantity: 'abc' }] }, schema);
  assert.equal(out.total, '1,000');
});
