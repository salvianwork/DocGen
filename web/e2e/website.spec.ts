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
  await row.getByLabel('Jumlah').fill('2');
  await row.getByLabel('Harga satuan').fill('28000000');
  await expect(row.getByLabel('Total harga')).toHaveText('56.000.000');
  await expect(row.getByLabel('Harga satuan')).toHaveValue('28000000');
  await page.getByLabel('Pajak (%)').fill('10');
  await expect(row.getByLabel('Harga satuan')).toHaveValue('28.000.000');
  await page.getByRole('button', { name: 'Hapus barang atau jasa 2' }).click();
  await expect(page.getByRole('group', { name: 'Barang atau jasa 3' }).getByLabel('Deskripsi')).toHaveValue('Extra work');
  await expect(page.getByLabel('Subtotal')).toHaveText('65.625.000');
  await expect(page.getByLabel('Jumlah pajak')).toHaveText('6.562.500');
  await expect(page.getByLabel('Total', { exact: true })).toHaveText('72.187.500');

  await page.getByLabel('Diskon (%)').fill('20');
  await page.getByLabel('Potongan harga').fill('600000');
  await page.getByLabel('Ongkos kirim').fill('100000');
  await expect(page.getByLabel('Jumlah diskon')).toHaveText('13.125.000');
  await expect(page.getByLabel('Total', { exact: true })).toHaveText('57.200.000');
  await page.getByLabel('Harga sudah termasuk pajak').check();
  await expect(page.getByLabel('Total', { exact: true })).toHaveText('52.000.000');
  await expect(page.getByLabel('Pajak di dalam total')).toHaveText('4.727.273');
  await expect(page.getByLabel('Jumlah pajak')).toHaveCount(0);

  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByText('PDF Anda sudah siap.')).toBeVisible();
const preview = page.getByRole('region', { name: 'Pratinjau PDF' });
  const sheet = preview.getByRole('img', { name: 'Halaman 1 dari 1' });
  await expect(sheet).toBeVisible();
  // The page fills the preview's width, and something is drawn on it.
  const [outer, inner] = [await preview.boundingBox(), await sheet.boundingBox()];
  expect(inner!.width).toBeGreaterThan(outer!.width * 0.85);
  expect(inner!.height / inner!.width).toBeCloseTo(297 / 210, 1);
  await expect.poll(() => sheet.evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return data.some((value, index) => index % 4 === 0 && value < 100 && data[index + 3] === 255);
  })).toBe(true);

  const downloading = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Unduh', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('invoice.pdf');
  expect((await readFile(await download.path())).subarray(0, 5).toString()).toBe('%PDF-');

  await page.getByLabel('Nama pelanggan').fill('Someone else');
  await expect(page.getByText('Data atau template sudah berubah.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('shows which fields to fix and jumps to them', async ({ page }) => {
  await page.getByRole('button', { name: 'Isi dengan data contoh' }).click();
  await page.getByLabel('Nomor invoice').fill('');
  await page.getByRole('group', { name: 'Barang atau jasa 1' }).getByLabel('Harga satuan').fill('');
  await page.getByRole('group', { name: 'Barang atau jasa 2' }).getByLabel('Jumlah').fill('dua');
  await page.getByRole('button', { name: 'Buat PDF' }).click();

  const alert = page.getByRole('alert');
  await expect(alert.getByRole('listitem')).toHaveText(['Nomor invoice wajib diisi', 'Barang atau jasa 1, harga satuan wajib diisi', /^Barang atau jasa 2, jumlah jenis datanya salah/]);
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

test('picks dates from a calendar and reads Indonesian numbers', async ({ page }) => {
  await expect(page.getByLabel('Tanggal terbit')).toHaveAttribute('type', 'date');
  await expect(page.getByLabel('Mata uang')).toHaveValue('IDR');
  const row = page.getByRole('group', { name: 'Barang atau jasa 1' });
  await row.getByLabel('Harga satuan').fill('1.500.000');
  for (const [typed, total] of [['2,5', '3.750.000'], ['2.5', '3.750.000'], ['10', '15.000.000']] as const) {
    await row.getByLabel('Jumlah').fill(typed);
    await expect(row.getByLabel('Total harga')).toHaveText(total);
  }
});
