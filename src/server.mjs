import { buildApi } from './api.mjs';
import { convertToPdf, limit } from './convert.mjs';
import { buildConverter, converterClient } from './converter.mjs';

// `node src/server.mjs converter` starts the converter; without it, the API starts.
const role = process.argv[2] ?? 'api';
const { HOST = '127.0.0.1', CONVERTER_URL } = process.env;
const PORT = Number(process.env.PORT ?? (role === 'converter' ? 3001 : 3000));

const app = role === 'converter'
  ? buildConverter({ logger: true })
  : buildApi({ logger: true, convert: CONVERTER_URL ? converterClient(CONVERTER_URL) : limit(convertToPdf) });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
await app.listen({ host: HOST, port: PORT });
