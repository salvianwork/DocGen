import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import { buildApi } from '../src/api.mjs';
import { inspectTemplate, TemplateFileError } from '../src/inspect.mjs';
import { createTemplates } from '../src/templates.mjs';
import { folderName, suggestFields } from '../src/uploads.mjs';

const fixture = (name) => readFile(new URL(`fixtures/${name}.docx`, import.meta.url));
const textOf = (docx) => new Docxtemplater(new PizZip(docx)).getFullText();

/** The "kosong" fixture with other text in it. */
async function docxWith(text, change = () => {}) {
  const zip = new PizZip(await fixture('kosong'));
  const xml = zip.file('word/document.xml').asText();
  zip.file('word/document.xml', xml.replace('Tanpa penanda', text));
  change(zip);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const problemsOf = (bytes) => {
  try {
    inspectTemplate(bytes);
    return [];
  } catch (error) {
    if (!(error instanceof TemplateFileError)) throw error;
    return error.problems.map((p) => p.code);
  }
};

test('finds fields in the header, split text, optional parts and tables', async () => {
  assert.deepEqual(suggestFields(await fixture('surat')).map((f) => [f.name, f.kind, f.required]), [
    ['Nama Perusahaan', 'line', true],
    ['nomor_surat', 'line', true],
    ['nama_karyawan', 'line', true],
    ['alamat', 'block', true],
    ['tanggal_mulai', 'date', true],
    ['gaji', 'number', true],
    ['catatan', 'block', false],
    ['kota', 'line', true],
    ['tanggal_surat', 'date', true],
  ]);

  const fields = suggestFields(await fixture('kuitansi'));
  assert.deepEqual(fields.map((f) => f.name), ['nama', 'tanggal', 'barang', 'mata_uang', 'total']);
  // "mata_uang" is also outside the table, so it is one value and not a column.
  assert.deepEqual(fields[2].columns.map((c) => c.name), ['nama_barang', 'jumlah', 'harga']);
});

test('explains why a file cannot be a template', async () => {
  assert.deepEqual(problemsOf(Buffer.from('not a zip')), ['not_word']);
  assert.deepEqual(problemsOf(new PizZip().file('x.txt', 'x').generate({ type: 'nodebuffer' })), ['not_word']);
  assert.deepEqual(problemsOf(await fixture('kosong')), ['no_fields']);
  assert.deepEqual(problemsOf(await fixture('salah')), ['unclosed_tag', 'unclosed_loop']);
  assert.deepEqual(problemsOf(await docxWith('{a-b}')), ['bad_name']);
  assert.deepEqual(problemsOf(await docxWith('{constructor}')), ['bad_name']);
  assert.deepEqual(problemsOf(await docxWith('{__proto__}')), ['bad_name']);
  assert.deepEqual(problemsOf(await docxWith('{#a}{#b}{c}{/b}{/a}')), ['nested']);
  assert.deepEqual(problemsOf(await docxWith('{#a}{^b}{c}{/b}{/a}')), ['nested']);
  assert.deepEqual(problemsOf(await docxWith('{b}{#a}{b}{/a}')), ['empty_part']);
  assert.deepEqual(problemsOf(await docxWith('{^a}{b}{/a}{#b}x{/b}')), ['mixed']);
  assert.deepEqual(problemsOf(await docxWith('{a}{#a}{b}{/a}')), ['mixed']);
  assert.deepEqual(problemsOf(await docxWith('{a}', (z) => z.file('word/vbaProject.bin', 'x'))), ['macros']);
  const bomb = await docxWith('{a}', (z) => z.file('word/big.xml', Buffer.alloc(101 * 1024 * 1024)));
  assert.ok(bomb.length < 1024 * 1024);
  assert.deepEqual(problemsOf(bomb), ['too_large']);
});

test('makes safe folder names', () => {
  assert.equal(folderName('Surat Kerja (2027)', []), 'surat-kerja-2027');
  assert.equal(folderName('Surat Kerja', ['surat-kerja', 'surat-kerja-2']), 'surat-kerja-3');
  assert.equal(folderName('../../etc', []), 'etc');
  assert.equal(folderName('ใบเสร็จ', []), 'template');
});

test('uploads, uses, downloads and deletes a template', async (t) => {
  const uploadsDir = await mkdtemp(path.join(tmpdir(), 'uploads-'));
  t.after(() => rm(uploadsDir, { recursive: true }));
  const converted = [];
  const app = buildApi({
    templates: createTemplates({ uploadsDir }),
    convert: async (docx) => { converted.push(textOf(docx)); return Buffer.from('%PDF-fake'); },
  });
  const call = (method, url, payload) => app.inject({ method, url, payload });
  const docx = (await fixture('kuitansi')).toString('base64');

  const { fields } = (await call('POST', '/v1/templates/inspect', { docx })).json();
  fields.find((f) => f.name === 'nama').required = false;
  const created = await call('POST', '/v1/templates', { title: 'Kuitansi Toko', docx, fields });
  assert.equal(created.statusCode, 201);
  assert.deepEqual(created.json(), { name: 'kuitansi-toko' });

  const listed = (await call('GET', '/v1/templates')).json().templates.find((x) => x.name === 'kuitansi-toko');
  assert.equal(listed.uploaded, true);
  assert.deepEqual(listed.schema.required, ['tanggal', 'barang', 'mata_uang', 'total']);

  const data = {
    tanggal: '2027-01-05',
    mata_uang: 'Rp',
    total: 28000000,
    barang: [
      { nama_barang: 'Laptop', jumlah: 2, harga: 14000000 },
      { nama_barang: 'Ongkir', jumlah: 1, harga: 0 },
    ],
  };
  assert.equal((await call('POST', '/v1/documents', { template: 'kuitansi-toko', data })).statusCode, 200);
  const text = converted.at(-1);
  for (const part of ['5 Januari 2027', 'Laptop', 'Rp 14.000.000', 'Rp 0', 'Total: Rp 28.000.000']) {
    assert.ok(text.includes(part), part);
  }

  const again = await call('POST', '/v1/templates', { title: 'kuitansi toko', docx });
  assert.equal(again.json().error.code, 'title_taken');
  assert.equal((await call('GET', '/v1/templates/kuitansi-toko/docx')).rawPayload.toString('base64'), docx);
  assert.equal((await call('DELETE', '/v1/templates/invoice')).statusCode, 403);
  assert.equal((await call('DELETE', '/v1/templates/..%2F..')).statusCode, 404);
  assert.equal((await call('DELETE', '/v1/templates/kuitansi-toko')).statusCode, 204);
  assert.deepEqual(await readdir(uploadsDir), []);
});

test('saves nothing when the file cannot be converted', async (t) => {
  const uploadsDir = await mkdtemp(path.join(tmpdir(), 'uploads-'));
  t.after(() => rm(uploadsDir, { recursive: true }));
  const app = buildApi({
    templates: createTemplates({ uploadsDir }),
    convert: async () => { throw new Error('broken'); },
  });
  const docx = (await fixture('surat')).toString('base64');
  const response = await app.inject({ method: 'POST', url: '/v1/templates', payload: { title: 'Surat', docx } });
  assert.equal(response.statusCode, 422);
  assert.equal(response.json().error.problems[0].code, 'not_convertible');
  assert.deepEqual(await readdir(uploadsDir), []);
});

/** The Word file with one piece of text replaced. */
function edited(docx, from, to) {
  const zip = new PizZip(docx);
  const xml = zip.file('word/document.xml').asText();
  assert.ok(xml.includes(from), from);
  zip.file('word/document.xml', xml.replace(from, to));
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }).toString('base64');
}

test('replaces the Word file of an upload and keeps the earlier choices', async (t) => {
  const uploadsDir = await mkdtemp(path.join(tmpdir(), 'uploads-'));
  t.after(() => rm(uploadsDir, { recursive: true }));
  let broken = false;
  const app = buildApi({
    templates: createTemplates({ uploadsDir }),
    convert: async () => { if (broken) throw new Error('broken'); return Buffer.from('%PDF-fake'); },
  });
  const call = (method, url, payload) => app.inject({ method, url, payload });
  const original = await docxWith('{nama} {kode}');
  const { fields } = (await call('POST', '/v1/templates/inspect', { docx: original.toString('base64') })).json();
  Object.assign(fields[1], { kind: 'number', required: false });
  await call('POST', '/v1/templates', { title: 'Kartu', docx: original.toString('base64'), fields });

  const docx = edited(original, '{nama} {kode}', '{kode} {tanggal}{#barang}{jumlah}{/barang}');
  const inspected = (await call('POST', '/v1/templates/inspect', { docx, template: 'kartu' })).json().fields;
  assert.deepEqual(inspected.map((f) => [f.name, f.kind, f.required, f.isNew]), [
    ['kode', 'number', false, undefined],
    ['tanggal', 'date', true, true],
    ['barang', undefined, true, true],
  ]);

  const url = '/v1/templates/kartu/docx';
  broken = true;
  assert.equal((await call('PUT', url, { docx })).statusCode, 422);
  assert.equal((await call('GET', url)).rawPayload.toString('base64'), original.toString('base64'));
  broken = false;

  assert.equal((await call('PUT', url, { docx })).statusCode, 204);
  assert.equal((await call('GET', url)).rawPayload.toString('base64'), docx);
  const { schema, title } = (await call('GET', '/v1/templates')).json().templates.find((x) => x.name === 'kartu');
  assert.equal(title, 'Kartu');
  assert.deepEqual(Object.keys(schema.properties), ['kode', 'tanggal', 'barang']);
  assert.equal(schema.properties.kode.type, 'number');
  assert.deepEqual(schema.required, ['tanggal', 'barang']);
  assert.deepEqual(await readdir(uploadsDir), ['kartu']);
  assert.equal((await call('DELETE', url)).json().error.code, 'no_original');
  assert.equal((await call('PUT', '/v1/templates/..%2Fx/docx', { docx })).statusCode, 404);
});

test('edits a built-in template and goes back to the original', async (t) => {
  const uploadsDir = await mkdtemp(path.join(tmpdir(), 'uploads-'));
  t.after(() => rm(uploadsDir, { recursive: true }));
  const converted = [];
  const app = buildApi({
    templates: createTemplates({ uploadsDir }),
    convert: async (docx) => { converted.push(textOf(docx)); return Buffer.from('%PDF-fake'); },
  });
  const call = (method, url, payload) => app.inject({ method, url, payload });
  const url = '/v1/templates/invoice/docx';
  const invoice = async () => (await call('GET', '/v1/templates')).json().templates.find((x) => x.name === 'invoice');
  const original = (await call('GET', url)).rawPayload;
  const withText = (text) => edited(original, '</w:p>', `<w:r><w:t>${text}</w:t></w:r></w:p>`);

  // The form has everything that the original prints.
  assert.equal((await call('PUT', url, { docx: original.toString('base64') })).statusCode, 204);
  assert.equal((await call('DELETE', url)).statusCode, 204);

  // A column has no value outside its list, and the form has no "warna".
  const refused = await call('PUT', url, { docx: withText('{warna} {quantity}') });
  assert.deepEqual(refused.json().error.problems, [
    { code: 'unknown_field', text: 'warna' },
    { code: 'unknown_field', text: 'quantity' },
  ]);
  assert.equal((await invoice()).edited, false);

  assert.equal((await call('PUT', url, { docx: withText('Toko Saya {invoice_number}') })).statusCode, 204);
  const { edited: isEdited, sample } = await invoice();
  assert.equal(isEdited, true);
  await call('POST', '/v1/documents', { template: 'invoice', data: sample });
  assert.ok(converted.at(-1).includes(`Toko Saya ${sample.invoice_number}`));

  assert.equal((await call('DELETE', url)).statusCode, 204);
  assert.equal((await invoice()).edited, false);
  assert.deepEqual((await call('GET', url)).rawPayload, original);
});
