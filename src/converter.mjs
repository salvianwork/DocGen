import Fastify from 'fastify';
import { BusyError, convertToPdf, limit } from './convert.mjs';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** The internal service that turns a .docx into a PDF. Only the API should reach it. */
export function buildConverter({ convert = limit(convertToPdf), logger = false } = {}) {
  const app = Fastify({ logger, bodyLimit: 20 * 1024 * 1024 });
  app.addContentTypeParser(DOCX, { parseAs: 'buffer' }, (request, body, done) => done(null, body));

  app.get('/health', async () => ({ status: 'ok' }));

  app.post('/convert', async (request, reply) => {
    try {
      const pdf = await convert(request.body);
      return reply.type('application/pdf').send(pdf);
    } catch (error) {
      if (error instanceof BusyError) return reply.code(503).send({ error: 'busy' });
      request.log.error(error);
      return reply.code(500).send({ error: 'conversion_failed' });
    }
  });
  return app;
}

/** Returns a function that converts through the service at `url`. */
export function converterClient(url, { timeout = 120_000 } = {}) {
  return async (docx) => {
    const response = await fetch(new URL('/convert', url), {
      method: 'POST',
      headers: { 'content-type': DOCX },
      body: docx,
      signal: AbortSignal.timeout(timeout),
    });
    if (response.status === 503) throw new BusyError();
    if (!response.ok) throw new Error(`The converter answered with status ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  };
}
