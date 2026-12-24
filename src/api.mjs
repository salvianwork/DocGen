import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { AccessError, createAccess } from './access.mjs';
import { BusyError } from './convert.mjs';
import { TemplateFileError } from './inspect.mjs';
import {
  BuiltInTemplateError, createTemplates, InvalidDataError, NoOriginalError, TitleTakenError, UnknownTemplateError,
} from './templates.mjs';
import { KINDS } from './uploads.mjs';

const builtWebsite = fileURLToPath(new URL('../web/dist/', import.meta.url));

// The website loads nothing from other servers. The "Buka" button opens the PDF from the
// browser's memory (blob:), where some PDF viewers need inline styles and objects.
// The Word editor measures text with WebAssembly and shows the pictures in a document as blob:.
const websitePolicy = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "img-src 'self' data: blob:",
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

// 10 MB of Word file, which base64 makes a third larger.
const MAX_UPLOAD = 14 * 1024 * 1024;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const docxSchema = { type: 'string', pattern: '^[A-Za-z0-9+/]+={0,2}$' };
const choiceProperties = {
  name: { type: 'string' },
  kind: { enum: KINDS },
  required: { type: 'boolean' },
  options: {
    type: 'array', maxItems: 100, uniqueItems: true, items: { type: 'string', pattern: '\\S', maxLength: 200 },
  },
};
// Whether a rule fits its field is checked with the template, in rules.mjs.
const ruleSchema = {
  type: 'object',
  required: ['field', 'is'],
  additionalProperties: false,
  properties: { field: { type: 'string' }, is: { type: 'string' }, value: {} },
};
const inspectSchema = {
  body: {
    type: 'object',
    required: ['docx'],
    additionalProperties: false,
    properties: { docx: docxSchema, template: { type: 'string' } },
  },
};
const fieldsSchema = {
  type: 'array',
  items: {
    type: 'object',
    required: ['name'],
    properties: {
      ...choiceProperties,
      part: { type: 'boolean' },
      rule: ruleSchema,
      columns: { type: 'array', items: { type: 'object', required: ['name'], properties: choiceProperties } },
    },
  },
};
const replaceSchema = {
  body: {
    type: 'object',
    required: ['docx'],
    additionalProperties: false,
    properties: { docx: docxSchema, fields: fieldsSchema },
  },
};
const uploadSchema = {
  body: {
    type: 'object',
    required: ['title', 'docx'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', pattern: '\\S', maxLength: 80 },
      docx: docxSchema,
      fields: fieldsSchema,
    },
  },
};

/**
 * The public API, and the website when it has been built.
 * `convert` takes .docx bytes and returns PDF bytes. `access` decides who may use it.
 */
export function buildApi({
  convert, access = createAccess(), templates = createTemplates(), website = builtWebsite, logger = false,
}) {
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
    if (error instanceof TemplateFileError) {
      return send(422, 'invalid_template', error.message, { problems: error.problems });
    }
    if (error instanceof TitleTakenError) return send(409, 'title_taken', error.message);
    if (error instanceof BuiltInTemplateError) return send(403, 'built_in', error.message);
    if (error instanceof NoOriginalError) return send(409, 'no_original', error.message);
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

    /** Makes a PDF that nobody sees, to find out whether the Word file works. */
    const tryOut = (request) => async (sample) => {
      try {
        await convert(sample);
      } catch (error) {
        if (error instanceof BusyError) throw error;
        request.log.error(error);
        throw new TemplateFileError([{ code: 'not_convertible', text: '' }]);
      }
    };

    documents.get('/v1/templates', async () => ({ templates: await templates.list() }));

    documents.post(
      '/v1/templates/inspect',
      { schema: inspectSchema, bodyLimit: MAX_UPLOAD },
      async (request) => ({
        fields: await templates.inspect(Buffer.from(request.body.docx, 'base64'), request.body.template),
      }),
    );

    documents.post(
      '/v1/templates',
      { schema: uploadSchema, bodyLimit: MAX_UPLOAD },
      async (request, reply) => {
        const { title, docx, fields } = request.body;
        const name = await templates.add(
          { title: title.trim(), docx: Buffer.from(docx, 'base64'), fields },
          tryOut(request),
        );
        return reply.code(201).send({ name });
      },
    );

    documents.get('/v1/templates/:name/docx', async (request, reply) => {
      const { name } = request.params;
      const docx = await templates.docx(name);
      return reply
        .type(DOCX)
        .header('content-disposition', `attachment; filename="${name}.docx"`)
        .header('cache-control', 'no-store')
        .send(docx);
    });

    documents.put(
      '/v1/templates/:name/docx',
      { schema: replaceSchema, bodyLimit: MAX_UPLOAD },
      async (request, reply) => {
        const { docx, fields } = request.body;
        await templates.replaceDocx(
          request.params.name,
          { docx: Buffer.from(docx, 'base64'), fields },
          tryOut(request),
        );
        return reply.code(204).send();
      },
    );

    documents.delete('/v1/templates/:name/docx', async (request, reply) => {
      await templates.restoreDocx(request.params.name);
      return reply.code(204).send();
    });

    documents.delete('/v1/templates/:name', async (request, reply) => {
      await templates.remove(request.params.name);
      return reply.code(204).send();
    });

    documents.post('/v1/documents', { schema: requestSchema }, async (request, reply) => {
      const { template, data } = request.body;
      const pdf = await convert(await templates.fill(template, data));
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
