import { readFile, writeFile } from 'node:fs/promises';
import { generatePdf } from '../src/generate.mjs';

const [template, dataFile, outFile] = process.argv.slice(2);
if (!outFile) {
  console.error('Usage: npm run generate -- <template> <data.json> <output.pdf>');
  process.exit(1);
}
try {
  await writeFile(outFile, await generatePdf(template, JSON.parse(await readFile(dataFile, 'utf8'))));
  console.log(`Created ${outFile}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
