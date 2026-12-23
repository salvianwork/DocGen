import { readFile, writeFile } from 'node:fs/promises';
import { convertToPdf } from '../src/convert.mjs';
import { fillTemplate } from '../src/templates.mjs';

const [template, dataFile, outFile] = process.argv.slice(2);
if (!outFile) {
  console.error('Usage: npm run generate -- <template> <data.json> <output.pdf>');
  process.exit(1);
}
try {
  const data = JSON.parse(await readFile(dataFile, 'utf8'));
  await writeFile(outFile, await convertToPdf(await fillTemplate(template, data)));
  console.log(`Created ${outFile}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
