import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

// The server under test has this password.
const PASSWORD = process.env.DOCGEN_PASSWORD ?? '';

async function logIn(page: Page, password = PASSWORD) {
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Masuk' }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await logIn(page);
  await expect(page.getByRole('button', { name: 'Buat PDF' })).toBeVisible();
});

test('fills in the form, previews the PDF and downloads it', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.reload();

  await page.getByRole('button', { name: 'Isi dengan data contoh' }).click();
  await page.getByLabel('Nama pelanggan').fill('บริษัท ตัวอย่าง จำกัด');
  await page.getByRole('button', { name: 'Tambah baris' }).click();
  const row = page.getByRole('group', { name: 'Barang atau jasa 4' });
  await row.getByLabel('Deskripsi').fill('Extra work');
  await row.getByLabel('Jumlah').fill('1');
  await row.getByLabel('Harga satuan').fill('10.00');
  await row.getByLabel('Total harga').fill('10.00');
  await page.getByRole('button', { name: 'Hapus barang atau jasa 2' }).click();
  await expect(page.getByRole('group', { name: 'Barang atau jasa 3' }).getByLabel('Deskripsi')).toHaveValue('Extra work');

  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByText('PDF Anda sudah siap.')).toBeVisible();
  await expect(page.getByTitle('Pratinjau PDF')).toHaveAttribute('src', /^blob:/);

  const downloading = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Unduh' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('invoice.pdf');
  expect((await readFile(await download.path())).subarray(0, 5).toString()).toBe('%PDF-');

  await page.getByLabel('Nama pelanggan').fill('Someone else');
  await expect(page.getByText('Data sudah berubah.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('shows which fields to fix and jumps to them', async ({ page }) => {
  await page.getByRole('button', { name: 'Isi dengan data contoh' }).click();
  await page.getByLabel('Nomor invoice').fill('');
  await page.getByRole('group', { name: 'Barang atau jasa 1' }).getByLabel('Harga satuan').fill('');
  await page.getByRole('button', { name: 'Buat PDF' }).click();

  const alert = page.getByRole('alert');
  await expect(alert.getByRole('listitem')).toHaveText(['Nomor invoice wajib diisi', 'Barang atau jasa 1, harga satuan wajib diisi']);
  await alert.getByRole('button', { name: 'Barang atau jasa 1, harga satuan' }).click();
  await expect(page.getByRole('group', { name: 'Barang atau jasa 1' }).getByLabel('Harga satuan')).toBeFocused();
});

test('takes pasted JSON and keeps it when switching to the form', async ({ page }) => {
  await page.getByRole('button', { name: 'JSON' }).click();
  const box = page.getByLabel('Data dalam JSON');
  await box.fill('{ not json');
  await page.getByRole('button', { name: 'Form' }).click();
  await expect(page.getByRole('alert')).toContainText('JSON ini tidak valid');

  await box.fill('{"customer_name": "Pasted Ltd", "colour": "red"}');
  await page.getByRole('button', { name: 'Form' }).click();
  await expect(page.getByLabel('Nama pelanggan')).toHaveValue('Pasted Ltd');
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByRole('alert')).toContainText('colour tidak dikenal');
});

test('explains a busy server and keeps the data', async ({ page }) => {
  await page.route('**/v1/documents', (route) => route.fulfill({
    status: 503,
    json: { error: { code: 'busy', message: 'Too many documents are being made. Try again shortly.' } },
  }));
  await page.getByRole('button', { name: 'Isi dengan data contoh' }).click();
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByRole('alert')).toContainText('Coba lagi sebentar lagi');
  await expect(page.getByLabel('Nomor invoice')).toHaveValue('INV-0001');
});

test('fits the screen without scrolling sideways', async ({ page }) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('asks to log in again when the session ends, and keeps the data', async ({ page, context }) => {
  await page.getByLabel('Nama pelanggan').fill('Masih ada');
  await context.clearCookies();
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByRole('alert')).toContainText('Silakan masuk lagi');

  await logIn(page, 'salah');
  await expect(page.getByRole('alert')).toHaveText('Password salah.');
  await logIn(page);
  await expect(page.getByLabel('Nama pelanggan')).toHaveValue('Masih ada');

  await page.getByRole('button', { name: 'Keluar' }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByLabel('Nama pelanggan')).toHaveCount(0);
});
