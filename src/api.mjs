import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { AccessError, createAccess } from './access.mjs';
import { BusyError } from './convert.mjs';
import { fillTemplate, InvalidDataError, listTemplates, UnknownTemplateError } from './templates.mjs';

const builtWebsite = fileURLToPath(new URL('../web/dist/', import.meta.url));

// The website loads nothing from other servers. The "Buka" button opens the PDF from the
// browser's memory (blob:), where some PDF viewers need inline styles and objects.
const websitePolicy = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "frame-src 'none'",
  "object-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const requestSchema = {
  body: {
    type: 'object',
    required: ['template', 'data'],
    additionalProperties: false,
    properties: { template: { type: 'string' }, data: { type: 'object' } },
  },
};

const loginSchema = {
  body: {
    type: 'object',
    required: ['password'],
    additionalProperties: false,
    properties: { password: { type: 'string', maxLength: 200 } },
  },
};

/**
 * The public API, and the website when it has been built.
 * `convert` takes .docx bytes and returns PDF bytes. `access` decides who may use it.
 */
export function buildApi({ convert, access = createAccess(), website = builtWebsite, logger = false }) {
  const app = Fastify({
    logger,
    bodyLimit: 1024 * 1024,
    // Report wrong input instead of silently dropping or changing it.
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  });

  app.setErrorHandler((error, request, reply) => {
    const send = (status, code, message, extra) =>
      reply.code(status).send({ error: { code, message, ...extra } });

    if (error instanceof UnknownTemplateError) return send(404, 'unknown_template', error.message);
    if (error instanceof InvalidDataError) {
      return send(422, 'invalid_data', 'Some fields need to be fixed.', { fields: error.problems });
    }
    if (error instanceof AccessError) return send(error.statusCode, error.code, error.message);
    if (error instanceof BusyError) {
      reply.header('retry-after', '5');
      return send(503, 'busy', error.message);
    }
    if (error.statusCode >= 400 && error.statusCode < 500) {
      return send(error.statusCode, 'bad_request', error.message);
    }
    request.log.error(error);
    return send(500, 'generation_failed', 'The document could not be made.');
  });
  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({ error: { code: 'not_found', message: 'This address does not exist.' } }));

  app.get('/health', async () => ({ status: 'ok' }));

  app.get('/v1/session', async (request) => ({
    loginRequired: access.required,
    loggedIn: access.allows(request),
  }));
  app.post('/v1/session', { schema: loginSchema }, async (request, reply) =>
    reply.header('set-cookie', access.logIn(request.body.password)).code(204).send());
  app.delete('/v1/session', async (request, reply) =>
    reply.header('set-cookie', access.logOut(request)).code(204).send());

  // Every route in here needs a login or a key, when a password is set.
  app.register(async (documents) => {
    documents.addHook('onRequest', async (request) => {
      if (!access.allows(request)) {
        throw new AccessError(401, 'login_needed', 'Log in, or send an access key.');
      }
    });

    documents.get('/v1/templates', async () => ({ templates: await listTemplates() }));

    documents.post('/v1/documents', { schema: requestSchema }, async (request, reply) => {
      const { template, data } = request.body;
      const pdf = await convert(await fillTemplate(template, data));
      return reply
        .type('application/pdf')
        .header('content-disposition', `inline; filename="${template}.pdf"`)
        .header('cache-control', 'no-store')
        .header('x-content-type-options', 'nosniff')
        .send(pdf);
    });
  });

  if (existsSync(website)) {
    app.register(fastifyStatic, { root: website });
    app.addHook('onSend', async (request, reply) => {
      reply.header('x-content-type-options', 'nosniff');
      if (String(reply.getHeader('content-type')).startsWith('text/html')) {
        reply.header('content-security-policy', websitePolicy);
        reply.header('referrer-policy', 'no-referrer');
      }
    });
  }
  return app;
}
