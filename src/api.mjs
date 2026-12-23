import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { BusyError } from './convert.mjs';
import { fillTemplate, InvalidDataError, listTemplates, UnknownTemplateError } from './templates.mjs';

const builtWebsite = fileURLToPath(new URL('../web/dist/', import.meta.url));

// The website loads nothing from other servers. blob: is the PDF it holds in memory.
const websitePolicy = [
  "default-src 'self'",
  "img-src 'self' data:",
  "frame-src blob:",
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

/**
 * The public API, and the website when it has been built.
 * `convert` takes .docx bytes and returns PDF bytes.
 */
export function buildApi({ convert, website = builtWebsite, logger = false }) {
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

  app.get('/v1/templates', async () => ({ templates: await listTemplates() }));

  app.post('/v1/documents', { schema: requestSchema }, async (request, reply) => {
    const { template, data } = request.body;
    const pdf = await convert(await fillTemplate(template, data));
    return reply
      .type('application/pdf')
      .header('content-disposition', `inline; filename="${template}.pdf"`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .send(pdf);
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
