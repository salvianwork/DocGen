import path from 'node:path';
import { createAccess } from './access.mjs';
import { buildApi } from './api.mjs';
import { convertToPdf, limit } from './convert.mjs';
import { createTemplates } from './templates.mjs';
import { buildConverter, converterClient } from './converter.mjs';

// `node src/server.mjs converter` starts the converter; without it, the API starts.
const role = process.argv[2] ?? 'api';
const { HOST = '127.0.0.1', CONVERTER_URL, DOCGEN_PASSWORD, DOCGEN_API_KEY } = process.env;
const DATA_DIR = path.resolve(process.env.DOCGEN_DATA_DIR ?? 'data');
const PORT = Number(process.env.PORT ?? (role === 'converter' ? 3001 : 3000));

const app = role === 'converter'
  ? buildConverter({ logger: true })
  : buildApi({
    logger: true,
    access: createAccess({ password: DOCGEN_PASSWORD, apiKey: DOCGEN_API_KEY }),
    templates: createTemplates({ uploadsDir: path.join(DATA_DIR, 'templates') }),
    convert: CONVERTER_URL ? converterClient(CONVERTER_URL) : limit(convertToPdf),
  });
if (role === 'api' && !DOCGEN_PASSWORD) {
  app.log.warn('Login is off. Set DOCGEN_PASSWORD before other people can reach this server.');
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
await app.listen({ host: HOST, port: PORT });
