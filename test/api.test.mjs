import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAccess } from '../src/access.mjs';
import { buildApi } from '../src/api.mjs';
import { BusyError } from '../src/convert.mjs';
import { buildConverter, converterClient } from '../src/converter.mjs';

const sample = JSON.parse(await readFile(new URL('../templates/invoice/sample.json', import.meta.url), 'utf8'));
const fakePdf = async () => Buffer.from('%PDF-fake');
const post = (app, payload) => app.inject({ method: 'POST', url: '/v1/documents', payload });

test('lists the templates with their fields', async () => {
  const response = await buildApi({ convert: fakePdf }).inject('/v1/templates');
  const { templates } = response.json();
  const invoice = templates.find((t) => t.name === 'invoice');
  assert.ok(invoice.schema.required.includes('invoice_number'));
  assert.deepEqual(invoice.sample, sample);
});

test('returns a PDF through the converter service', async (t) => {
  const converter = buildConverter();
  t.after(() => converter.close());
  const url = await converter.listen({ host: '127.0.0.1', port: 0 });
  const response = await post(buildApi({ convert: converterClient(url) }), { template: 'invoice', data: sample });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['content-type'], 'application/pdf');
  assert.equal(response.headers['content-disposition'], 'inline; filename="invoice.pdf"');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.rawPayload.subarray(0, 5).toString(), '%PDF-');
});

test('explains what is wrong with a request', async () => {
  const app = buildApi({ convert: fakePdf });
  const { due_date, ...incomplete } = sample;

  const invalid = await post(app, { template: 'invoice', data: incomplete });
  assert.equal(invalid.statusCode, 422);
  assert.deepEqual(invalid.json().error.fields, [{ field: 'due_date', code: 'required', message: 'is required' }]);

  assert.equal((await post(app, { template: '../invoice', data: sample })).statusCode, 404);
  assert.equal((await post(app, { template: 'invoice' })).statusCode, 400);
  assert.equal((await post(app, { template: 'invoice', data: sample, extra: 1 })).statusCode, 400);
  assert.equal((await post(app, { template: 'invoice', data: { x: 'a'.repeat(1024 * 1024) } })).statusCode, 413);
  assert.equal((await app.inject('/nothing')).json().error.code, 'not_found');
});

test('reports a busy converter and hides internal errors', async () => {
  const busy = await post(buildApi({ convert: async () => { throw new BusyError(); } }), { template: 'invoice', data: sample });
  assert.equal(busy.statusCode, 503);
  assert.equal(busy.headers['retry-after'], '5');

  const broken = await post(buildApi({ convert: async () => { throw new Error('secret path'); } }), { template: 'invoice', data: sample });
  assert.equal(broken.statusCode, 500);
  assert.ok(!broken.body.includes('secret'));
});

test('passes a busy answer from the converter service to the API', async (t) => {
  const converter = buildConverter({ convert: async () => { throw new BusyError(); } });
  t.after(() => converter.close());
  const url = await converter.listen({ host: '127.0.0.1', port: 0 });
  await assert.rejects(converterClient(url)(Buffer.from('x')), BusyError);
});

test('serves the website with a strict policy', async (t) => {
  const website = await mkdtemp(path.join(tmpdir(), 'website-'));
  t.after(() => rm(website, { recursive: true }));
  await writeFile(path.join(website, 'index.html'), '<title>DocGen</title>');
  const app = buildApi({ convert: fakePdf, website });

  const page = await app.inject('/');
  assert.equal(page.statusCode, 200);
  assert.match(page.headers['content-security-policy'], /default-src 'self'/);
  assert.equal((await app.inject('/missing.js')).json().error.code, 'not_found');
  assert.equal((await app.inject('/..%2Fpackage.json')).statusCode, 404);
  assert.equal((await app.inject('/v1/templates')).statusCode, 200);
});

test('asks for the password or the key when they are set', async () => {
  let time = 0;
  const access = createAccess({ password: 'right', apiKey: 'key-1', now: () => time });
  const app = buildApi({ convert: fakePdf, access });
  const session = (method, extra) => app.inject({ method, url: '/v1/session', ...extra });
  const templates = async (headers) => (await app.inject({ url: '/v1/templates', headers })).statusCode;

  assert.deepEqual((await session('GET')).json(), { loginRequired: true, loggedIn: false });
  assert.equal(await templates(), 401);
  assert.equal((await post(app, { template: 'invoice', data: sample })).json().error.code, 'login_needed');
  assert.equal(await templates({ cookie: 'docgen_session=guess' }), 401);
  assert.equal(await templates({ authorization: 'Bearer wrong' }), 401);
  assert.equal(await templates({ authorization: 'Bearer key-1' }), 200);

  const login = await session('POST', { payload: { password: 'right' } });
  assert.equal(login.statusCode, 204);
  assert.match(login.headers['set-cookie'], /HttpOnly; SameSite=Strict/);
  const headers = { cookie: login.headers['set-cookie'].split(';')[0] };
  assert.equal(await templates(headers), 200);

  time = 13 * 60 * 60 * 1000;
  assert.equal(await templates(headers), 401);

  const again = { cookie: (await session('POST', { payload: { password: 'right' } })).headers['set-cookie'].split(';')[0] };
  assert.equal((await session('DELETE', { headers: again })).statusCode, 204);
  assert.equal(await templates(again), 401);
});

test('pauses logins after five wrong passwords', async () => {
  let time = 0;
  const app = buildApi({ convert: fakePdf, access: createAccess({ password: 'right', now: () => time }) });
  const logIn = async (password) =>
    (await app.inject({ method: 'POST', url: '/v1/session', payload: { password } })).statusCode;

  for (let i = 0; i < 5; i += 1) assert.equal(await logIn('wrong'), 401);
  assert.equal(await logIn('right'), 429);
  time = 61_000;
  assert.equal(await logIn('right'), 204);
});

test('needs no login when no password is set', async () => {
  const app = buildApi({ convert: fakePdf });
  assert.deepEqual((await app.inject('/v1/session')).json(), { loginRequired: false, loggedIn: true });
  assert.throws(() => createAccess({ apiKey: 'key-1' }), /needs DOCGEN_PASSWORD/);
});
