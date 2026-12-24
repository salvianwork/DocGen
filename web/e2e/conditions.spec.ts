import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const example = fileURLToPath(new URL('../public/contoh-kondisi.docx', import.meta.url));

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Password').fill(process.env.DOCGEN_PASSWORD ?? '');
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('button', { name: 'Buat PDF' })).toBeVisible();
});

const fits = 'document.documentElement.scrollWidth <= window.innerWidth';

test('follows the guide: rules decide what the form and the PDF show', async ({ page }, info) => {
  const title = `Kondisi ${info.project.name} ${Date.now()}`;
  await page.getByRole('button', { name: 'Upload template' }).click();
  await page.getByLabel('Pilih file Word').setInputFiles(example);
  await page.getByLabel('Nama template').fill(title);
  await page.getByLabel('Jenis pelanggan', { exact: true }).selectOption('Pilihan');
  await page.getByLabel('Pilihan untuk jenis pelanggan').fill('Perorangan\nPerusahaan\n');
  await page.getByLabel('Status', { exact: true }).selectOption('Pilihan');
  await page.getByLabel('Pilihan untuk status').fill('Lunas\nBelum lunas');

  // There and back, without losing the field in it.
  const section = page.getByLabel('Jenis bagian Perusahaan');
  await section.selectOption('Bagian bersyarat');
  await expect(page.getByText('Muncul di form hanya kalau Perusahaan tampil.')).toBeVisible();
  await section.selectOption('Daftar yang barisnya bisa ditambah');
  await expect(page.getByText('Muncul di form hanya kalau')).toHaveCount(0);
  await section.selectOption('Bagian bersyarat');

  const rule = (name: string) => page.getByRole('group', { name: `Aturan untuk ${name}` });
  await expect(rule('Meterai').getByRole('option', { name: 'Npwp' })).toHaveCount(0);
  await rule('Perusahaan').getByLabel('Tampil jika').selectOption('Jenis pelanggan');
  await rule('Perusahaan').getByLabel('Nilai').selectOption('Perusahaan');
  await rule('Lunas').getByLabel('Tampil jika').selectOption('Status');
  await rule('Lunas').getByLabel('Nilai').selectOption('Lunas');
  await rule('Meterai').getByLabel('Tampil jika').selectOption('Total');
  await page.getByRole('button', { name: 'Simpan template' }).click();
  await expect(page.getByRole('alert')).toContainText('meterai: aturan bagian ini belum lengkap');
  await rule('Meterai').getByLabel('Nilai').fill('5.000.000');
  expect(await page.evaluate(fits)).toBe(true);
  await page.getByRole('button', { name: 'Simpan template' }).click();
  await expect(page.getByLabel('Dokumen', { exact: true })).toContainText(title);

  const form = page.getByRole('form', { name: 'Data dokumen' });
  const parts = page.getByRole('region', { name: 'Bagian bersyarat' });
  await page.getByRole('button', { name: 'Isi dengan data contoh' }).click();
  await expect(parts).toContainText('Meterai: tampilTampil jika Total lebih dari 5.000.000');
  await form.getByLabel('Total').fill('5000000');
  await expect(parts).toContainText('Meterai: tidak tampil');
  await expect(form.getByLabel('Npwp')).toBeVisible();
  await form.getByLabel('Npwp').fill('');
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByRole('alert')).toContainText('Npwp wajib diisi');
  await form.getByLabel('Jenis pelanggan').selectOption('Perorangan');
  await expect(form.getByLabel('Npwp')).toHaveCount(0);
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByText('PDF Anda sudah siap.')).toBeVisible();

  // The saved rules come back, and can change without touching the document.
  await page.getByRole('button', { name: 'Kolom dan aturan' }).click();
  await expect(rule('Meterai').getByLabel('Nilai')).toHaveValue('5.000.000');
  await rule('Meterai').getByLabel('Perbandingan').selectOption('minimal');
  await page.getByRole('button', { name: 'Simpan aturan' }).click();
  await page.getByRole('button', { name: 'Isi dengan data contoh' }).click();
  await form.getByLabel('Total').fill('5000000');
  await expect(parts).toContainText('Meterai: tampilTampil jika Total minimal 5.000.000');

  await page.getByRole('button', { name: 'Hapus template' }).click();
  await page.getByRole('button', { name: 'Ya, hapus' }).click();
  await expect(page.getByLabel('Nomor invoice')).toBeVisible();
});

test('opens the guide and comes back to the same data', async ({ page }) => {
  await page.getByLabel('Nama pelanggan').fill('Masih ada');
  await page.getByRole('link', { name: 'Panduan' }).click();
  await expect(page.getByRole('heading', { name: 'Panduan DocGen' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Isi panduan' }).getByRole('link', { name: 'Bagian bersyarat' }).click();
  await expect(page.getByRole('heading', { name: 'Bagian bersyarat' })).toBeInViewport();
  expect(await page.evaluate(fits)).toBe(true);
  const example = await page.request.get('/contoh-kondisi.docx');
  expect((await example.body()).subarray(0, 2).toString()).toBe('PK');
  await page.getByRole('link', { name: 'Kembali ke DocGen' }).click();
  await expect(page.getByLabel('Nama pelanggan')).toHaveValue('Masih ada');
});
