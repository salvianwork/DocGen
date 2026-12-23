import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const surat = fileURLToPath(new URL('../../test/fixtures/surat.docx', import.meta.url));

test('edits a Word template, checks a new field and prints it', async ({ page, baseURL }, info) => {
  const title = `Surat ${info.project.name} ${Date.now()}`;
  const outside: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(baseURL!) && !/^(blob|data):/.test(url)) outside.push(url);
  });
  await page.goto('/');
  await page.getByLabel('Password').fill(process.env.DOCGEN_PASSWORD ?? '');
  await page.getByRole('button', { name: 'Masuk' }).click();
  await page.getByRole('button', { name: 'Upload template' }).click();
  await page.getByLabel('Pilih file Word').setInputFiles(surat);
  await page.getByLabel('Nama template').fill(title);
  await page.getByLabel('Gaji', { exact: true }).selectOption('line');
  await page.getByRole('button', { name: 'Simpan template' }).click();

  // Nothing changed yet, so closing does not ask anything.
  const edit = page.getByRole('button', { name: 'Edit template' });
  const inDocument = page.getByText('{nama_karyawan}');
  await edit.click();
  await expect(inDocument).toBeVisible();
  await page.getByRole('button', { name: 'Tutup', exact: true }).click();
  await edit.click();
  await inDocument.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' {tanggal_lahir} ');
  await page.getByLabel('Sisipkan penanda').selectOption('{kota}');
  await expect(page.getByText('{tanggal_lahir} {kota}')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Tutup', exact: true }).click();
  await expect(page.getByText('Perubahan belum disimpan.')).toBeVisible();
  await page.getByRole('button', { name: 'Lanjut mengedit' }).click();
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  const check = page.getByRole('form', { name: 'Cek kolom baru' });
  await expect(check.getByLabel('Tanggal lahir Baru', { exact: true })).toHaveValue('date');
  await expect(check.getByLabel('Gaji', { exact: true })).toHaveValue('line');
  await page.getByRole('button', { name: 'Simpan template' }).click();

  await expect(page.getByLabel('Dokumen', { exact: true })).toContainText(title);
  await expect(page.getByLabel('Data dokumen').getByLabel('Tanggal lahir')).toBeVisible();
  await page.getByRole('button', { name: 'Isi dengan data contoh' }).click();
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByText('PDF Anda sudah siap.')).toBeVisible();
  expect(outside).toEqual([]);

  await page.getByRole('button', { name: 'Hapus template' }).click();
  await page.getByRole('button', { name: 'Ya, hapus' }).click();
});
