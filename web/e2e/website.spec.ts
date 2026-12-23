import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test.beforeEach(({ page }) => page.goto('/'));

test('fills in the form, previews the PDF and downloads it', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.reload();

  await page.getByRole('button', { name: 'Fill with sample data' }).click();
  await page.getByLabel('Customer name').fill('บริษัท ตัวอย่าง จำกัด');
  await page.getByRole('button', { name: 'Add a row' }).click();
  const row = page.getByRole('group', { name: 'Items 4' });
  await row.getByLabel('Description').fill('Extra work');
  await row.getByLabel('Quantity').fill('1');
  await row.getByLabel('Unit price').fill('10.00');
  await row.getByLabel('Amount').fill('10.00');
  await page.getByRole('button', { name: 'Remove items 2' }).click();
  await expect(page.getByRole('group', { name: 'Items 3' }).getByLabel('Description')).toHaveValue('Extra work');

  await page.getByRole('button', { name: 'Make the PDF' }).click();
  await expect(page.getByText('Your PDF is ready.')).toBeVisible();
  await expect(page.getByTitle('PDF preview')).toHaveAttribute('src', /^blob:/);

  const downloading = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('invoice.pdf');
  expect((await readFile(await download.path())).subarray(0, 5).toString()).toBe('%PDF-');

  await page.getByLabel('Customer name').fill('Someone else');
  await expect(page.getByText('The data has changed.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('shows which fields to fix and jumps to them', async ({ page }) => {
  await page.getByRole('button', { name: 'Fill with sample data' }).click();
  await page.getByLabel('Invoice number').fill('');
  await page.getByRole('group', { name: 'Items 1' }).getByLabel('Unit price').fill('');
  await page.getByRole('button', { name: 'Make the PDF' }).click();

  const alert = page.getByRole('alert');
  await expect(alert.getByRole('listitem')).toHaveText(['Invoice number is required', 'Items 1, unit price is required']);
  await alert.getByRole('button', { name: 'Items 1, unit price' }).click();
  await expect(page.getByRole('group', { name: 'Items 1' }).getByLabel('Unit price')).toBeFocused();
});

test('takes pasted JSON and keeps it when switching to the form', async ({ page }) => {
  await page.getByRole('button', { name: 'JSON' }).click();
  const box = page.getByLabel('Data as JSON');
  await box.fill('{ not json');
  await page.getByRole('button', { name: 'Form' }).click();
  await expect(page.getByRole('alert')).toContainText('This is not valid JSON');

  await box.fill('{"customer_name": "Pasted Ltd", "colour": "red"}');
  await page.getByRole('button', { name: 'Form' }).click();
  await expect(page.getByLabel('Customer name')).toHaveValue('Pasted Ltd');
  await page.getByRole('button', { name: 'Make the PDF' }).click();
  await expect(page.getByRole('alert')).toContainText('colour is not a known field');
});

test('explains a busy server and keeps the data', async ({ page }) => {
  await page.route('**/v1/documents', (route) => route.fulfill({
    status: 503,
    json: { error: { code: 'busy', message: 'Too many documents are being made. Try again shortly.' } },
  }));
  await page.getByRole('button', { name: 'Fill with sample data' }).click();
  await page.getByRole('button', { name: 'Make the PDF' }).click();
  await expect(page.getByRole('alert')).toContainText('Try again shortly');
  await expect(page.getByLabel('Invoice number')).toHaveValue('INV-0001');
});

test('fits the screen without scrolling sideways', async ({ page }) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
