import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const fixture = (name: string) => fileURLToPath(new URL(`../../test/fixtures/${name}.docx`, import.meta.url));

async function choose(page: Page, name: string) {
  await page.getByLabel('Pilih file Word').or(page.getByLabel('Klik untuk mengganti file')).setInputFiles(fixture(name));
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Password').fill(process.env.DOCGEN_PASSWORD ?? '');
  await page.getByRole('button', { name: 'Masuk' }).click();
  await page.getByRole('button', { name: 'Upload template' }).click();
});

test('uploads a Word file, makes a PDF from it and deletes it', async ({ page }, info) => {
  // Both browsers share one server, so each needs its own title.
  const title = `Kuitansi ${info.project.name} ${Date.now()}`;
  await choose(page, 'kuitansi');
  await expect(page.getByLabel('Nama template')).toHaveValue('kuitansi');
  await page.getByLabel('Nama template').fill(title);
  await expect(page.getByLabel('Tanggal', { exact: true })).toHaveValue('date');
  await page.getByLabel('Mata uang wajib diisi').uncheck();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Simpan template' }).click();

  await expect(page.getByLabel('Dokumen', { exact: true })).toContainText(title);
  await expect(page.getByLabel('Mata uang (opsional)')).toBeVisible();
  await page.getByRole('button', { name: 'Isi dengan data contoh' }).click();
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByText('PDF Anda sudah siap.')).toBeVisible();

  await page.getByRole('button', { name: 'Hapus template' }).click();
  await page.getByRole('button', { name: 'Ya, hapus' }).click();
  await expect(page.getByLabel('Dokumen', { exact: true }).getByRole('option', { name: title })).toHaveCount(0);
  await expect(page.getByLabel('Nomor invoice')).toBeVisible();
});

test('explains what is wrong in the Word file', async ({ page }) => {
  await choose(page, 'salah');
  await expect(page.getByRole('alert')).toContainText('kurung penutup } belum ada');
  await expect(page.getByRole('button', { name: 'Simpan template' })).toBeDisabled();
  await choose(page, 'kosong');
  await expect(page.getByRole('alert')).toContainText('Belum ada penanda di dokumen');
  await choose(page, 'surat');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('Catatan', { exact: true })).toHaveValue('block');
});
