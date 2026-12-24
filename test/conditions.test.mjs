import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import { hiddenFields, prepare } from '../shared/prepare.mjs';
import { buildApi } from '../src/api.mjs';
import { createTemplates } from '../src/templates.mjs';
import { suggestFields } from '../src/uploads.mjs';

const example = await readFile(new URL('../web/public/contoh-kondisi.docx', import.meta.url));
const textOf = (docx) => new Docxtemplater(new PizZip(docx)).getFullText();

/** A Word file with this text in it, in place of `from`. */
async function docxWith(text, { file = 'fixtures/kosong.docx', from = 'Tanpa penanda' } = {}) {
  const zip = new PizZip(await readFile(new URL(file, import.meta.url)));
  const xml = zip.file('word/document.xml').asText();
  assert.ok(xml.includes(from));
  zip.file('word/document.xml', xml.replace(from, text));
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function start(t) {
  const uploadsDir = await mkdtemp(path.join(tmpdir(), 'uploads-'));
  t.after(() => rm(uploadsDir, { recursive: true }));
  const converted = [];
  const app = buildApi({
    templates: createTemplates({ uploadsDir }),
    convert: async (docx) => { converted.push(textOf(docx)); return Buffer.from('%PDF-fake'); },
  });
  const call = (method, url, payload) => app.inject({ method, url, payload });
  return {
    uploadsDir,
    converted,
    call,
    template: async (name) => (await call('GET', '/v1/templates')).json().templates.find((x) => x.name === name),
    async print(template, data) {
      const response = await call('POST', '/v1/documents', { template, data });
      assert.equal(response.statusCode, 200, response.body);
      return converted.at(-1);
    },
  };
}

test('compares numbers, dates, choices and text', () => {
  const property = { number: { type: 'number' }, date: { type: 'string', format: 'date' }, text: { type: 'string' }, check: { type: 'boolean' } };
  const holds = (kind, value, is, expected) => prepare(
    value === undefined ? {} : { a: value },
    { properties: { a: property[kind] }, conditions: { part: { field: 'a', is, value: expected } } },
  ).part;
  for (const [is, results] of Object.entries({
    more: [false, false, true], atLeast: [false, true, true], less: [true, false, false],
    atMost: [true, true, false], equal: [false, true, false], notEqual: [true, false, true],
  })) {
    assert.deepEqual([4999999.99, 5000000, 5000000.01].map((n) => holds('number', n, is, 5000000)), results, is);
    assert.deepEqual(['2026-12-31', '2027-01-01', '2027-01-02'].map((d) => holds('date', d, is, '2027-01-01')), results, is);
    // Nothing to compare, so only "not equal" is true.
    assert.equal(holds('number', undefined, is, 1), is === 'notEqual');
  }
  assert.equal(holds('text', ' lunas ', 'equal', 'Lunas'), true);
  assert.equal(holds('text', undefined, 'notEqual', 'Lunas'), true);
  assert.deepEqual(['x', '  ', undefined].map((v) => holds('text', v, 'filled')), [true, false, false]);
  assert.deepEqual([true, false, undefined].map((v) => holds('check', v, 'empty')), [false, true, true]);
  assert.equal(holds('number', 0, 'filled'), true);
});

test('finds parts with a condition, and the fields that belong to them', async () => {
  const found = async (text, saved) => suggestFields(await docxWith(text), saved)
    .map((f) => [f.name, f.part ? 'part' : f.columns ? 'list' : f.kind, f.shownIn, f.isNew || undefined]);
  assert.deepEqual(await found('{#lunas}Dibayar {tanggal}{/lunas}{^lunas}Bayar ke {rekening}{/lunas}'), [
    ['lunas', 'part', undefined, undefined],
    ['tanggal', 'date', ['lunas'], undefined],
    ['rekening', 'line', ['^lunas'], undefined],
  ]);
  // On both sides, or also outside, means always.
  assert.deepEqual((await found('{#a}{x}{/a}{^a}{x}{/a}')).at(1), ['x', 'line', undefined, undefined]);
  assert.deepEqual((await found('{x}{#a}{x}{/a}{#a}!{/a}')).at(0), ['x', 'line', undefined, undefined]);
  // Looks like a list until someone says otherwise.
  assert.equal((await found('{#a}{x}{/a}'))[0][1], 'list');
  assert.equal((await found('{#a}{x}{/a}', [{ name: 'a', part: true }]))[0][1], 'part');
  const [note] = suggestFields(await docxWith('{#catatan}{catatan}{/catatan}{^catatan}Tanpa catatan{/catatan}'));
  assert.deepEqual([note.name, note.required, note.part], ['catatan', false, undefined]);
  // The rule looks at a field that is gone.
  const [part] = suggestFields(await docxWith('{#a}!{/a}{b}'), [{ name: 'a', part: true, rule: { field: 'c', is: 'filled' } }, { name: 'b' }]);
  assert.deepEqual([part.isNew, part.rule], [true, undefined]);
});

test('prints the example by its rules and asks only for what is needed', async (t) => {
  const { call, template, print, converted } = await start(t);
  const docx = example.toString('base64');
  const { fields } = (await call('POST', '/v1/templates/inspect', { docx })).json();
  const choose = (name, choice) => Object.assign(fields.find((f) => f.name === name), choice);
  choose('jenis_pelanggan', { kind: 'choice', options: ['Perorangan', 'Perusahaan'] });
  choose('status', { kind: 'choice', options: ['Lunas', 'Belum lunas'] });
  choose('perusahaan', { part: true, columns: undefined, rule: { field: 'jenis_pelanggan', is: 'equal', value: 'Perusahaan' } });
  choose('lunas', { rule: { field: 'status', is: 'equal', value: 'Lunas' } });
  choose('meterai', { rule: { field: 'total', is: 'more', value: 5000000 } });
  const saved = await call('POST', '/v1/templates', { title: 'Kuitansi', docx, fields });
  assert.equal(saved.statusCode, 201, saved.body);
  for (const part of ['NPWP', 'LUNAS', 'meterai']) assert.ok(converted.at(-1).includes(part), part);

  const { schema } = await template('kuitansi');
  assert.ok(!schema.required.includes('npwp') && schema.properties.npwp.requiredWhenShown);
  assert.ok(!('meterai' in schema.properties));

  const person = {
    nomor: '1', tanggal: '2027-01-05', nama_pelanggan: 'Budi', keperluan: 'Servis',
    jenis_pelanggan: 'Perorangan', status: 'Belum lunas', total: 5000000,
  };
  const plain = await print('kuitansi', person);
  assert.ok(plain.includes('BELUM LUNAS'));
  assert.ok(!plain.includes('NPWP') && !plain.includes('meterai'));

  const company = { ...person, jenis_pelanggan: 'Perusahaan', status: 'Lunas', total: 5000001 };
  const refused = await call('POST', '/v1/documents', { template: 'kuitansi', data: company });
  assert.deepEqual(refused.json().error.fields.map((f) => [f.field, f.code]), [['npwp', 'required']]);
  const full = await print('kuitansi', { ...company, npwp: '01.234' });
  assert.ok(full.includes('NPWP: 01.234') && full.includes('meterai') && !full.includes('BELUM LUNAS'));
  assert.deepEqual([...hiddenFields(person, schema)], ['npwp']);

  // Saving the same file again keeps the rules.
  const again = (await call('POST', '/v1/templates/inspect', { docx, template: 'kuitansi' })).json().fields;
  assert.ok(!again.some((f) => f.isNew));
  assert.equal((await call('PUT', '/v1/templates/kuitansi/docx', { docx })).statusCode, 204);
  assert.deepEqual((await template('kuitansi')).schema, schema);
});

test('refuses rules that do not fit their field', async (t) => {
  const { call } = await start(t);
  const docx = (await docxWith('{total}{tanggal}{status}{#a}!{x}{/a}{^a}?{/a}')).toString('base64');
  const save = async (rule, extra = []) => (await call('POST', '/v1/templates', {
    title: 'Salah', docx, fields: [{ name: 'a', part: true, rule }, ...extra],
  })).json().error?.problems;
  const wrong = [{ code: 'bad_rule', text: 'a' }];
  for (const rule of [
    { field: 'total', is: 'more', value: '5' }, { field: 'total', is: 'more', value: -1 }, { field: 'total', is: 'more' },
    { field: 'tanggal', is: 'more', value: '2027-02-30' }, { field: 'status', is: 'more', value: 'a' },
    { field: 'status', is: 'equal', value: ' ' }, { field: 'constructor', is: 'filled' }, { field: 'warna', is: 'filled' },
    { field: 'x', is: 'filled' }, { field: 'total', is: 'constructor' },
  ]) assert.deepEqual(await save(rule), wrong, JSON.stringify(rule));
  assert.deepEqual(
    await save({ field: 'status', is: 'equal', value: 'Batal' }, [{ name: 'status', kind: 'choice', options: ['Lunas'] }]),
    wrong,
  );
  assert.deepEqual(await save(undefined, [{ name: 'status', kind: 'choice' }]), [{ code: 'no_options', text: 'status' }]);
});

test('adds parts with a condition to the built-in invoice', async (t) => {
  const { call, template, print, uploadsDir } = await start(t);
  const url = '/v1/templates/invoice/docx';
  const before = await template('invoice');
  const docx = (await docxWith('</w:p><w:p><w:r><w:t>{#meterai}Meterai{/meterai}{#cap}CAP{/cap}</w:t></w:r></w:p>', {
    file: '../templates/invoice/template.docx', from: '</w:p>',
  })).toString('base64');
  const inspect = async () => (await call('POST', '/v1/templates/inspect', { docx, template: 'invoice' })).json().fields;
  const fields = await inspect();
  assert.deepEqual(fields.map((f) => [f.name, f.isNew]), [['meterai', true], ['cap', true]]);

  fields[0].rule = { field: 'net', is: 'more', value: 1 };
  assert.equal((await call('PUT', url, { docx, fields })).json().error.problems[0].code, 'bad_rule');
  fields[0].rule = { field: 'total', is: 'more', value: 5000000 };
  assert.equal((await call('PUT', url, { docx, fields })).statusCode, 204);
  assert.deepEqual((await inspect()).map((f) => [f.rule?.field, f.isNew]), [['total', undefined], [undefined, undefined]]);
  assert.equal((await template('invoice')).schema.properties.cap.type, 'boolean');

  const item = (unit_price) => ({ ...before.sample, items: [{ description: 'x', quantity: 1, unit_price }], tax_rate: 0 });
  const small = await print('invoice', item(5000000));
  assert.ok(!small.includes('Meterai') && !small.includes('CAP'));
  const large = await print('invoice', { ...item(5000001), cap: true });
  assert.ok(large.includes('Meterai') && large.includes('CAP'));

  assert.equal((await call('DELETE', url)).statusCode, 204);
  assert.deepEqual(await template('invoice'), before);
  assert.deepEqual(await readdir(path.join(uploadsDir, '.edited')), []);
});
