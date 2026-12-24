import { useEffect } from 'react';

const SECTIONS = [
  ['panduan', 'Mulai cepat'],
  ['panduan-form', 'Mengisi data'],
  ['panduan-template', 'Membuat template Word'],
  ['panduan-kolom', 'Jenis kolom'],
  ['panduan-kondisi', 'Bagian bersyarat'],
  ['panduan-edit', 'Mengubah template'],
  ['panduan-invoice', 'Invoice bawaan'],
  ['panduan-api', 'Memakai API'],
  ['panduan-masalah', 'Kalau ada masalah'],
] as const;

const REQUEST = `{
  "template": "contoh-kondisi",
  "data": {
    "nomor": "KW-001",
    "tanggal": "2027-01-31",
    "nama_pelanggan": "PT Contoh",
    "jenis_pelanggan": "Perusahaan",
    "npwp": "01.234.567.8-901.000",
    "keperluan": "Servis komputer",
    "status": "Lunas",
    "total": 6000000
  }
}`;

/** Placeholders are written as text, because JSX has its own use for { and }. */
const Mark = ({ children }: { children: string }) => <code>{children}</code>;

export function Guide({ section }: { section: string }) {
  useEffect(() => {
    if (section === 'panduan') window.scrollTo(0, 0);
    else document.getElementById(section)?.scrollIntoView();
  }, [section]);

  return (
    <main className="guide">
      <nav aria-label="Isi panduan">
        <h3>Isi panduan</h3>
        <ul>{SECTIONS.map(([id, title]) => <li key={id}><a href={`#${id}`}>{title}</a></li>)}</ul>
      </nav>
      <article>
        <h2 id="panduan">Panduan DocGen</h2>
        <p>DocGen mengisi template Word dengan data Anda, lalu membuat PDF yang bisa dilihat dan diunduh.</p>
        <ol>
          <li>Pilih template di menu <strong>Dokumen</strong>.</li>
          <li>Isi form. Untuk mencoba, klik <strong>Isi dengan data contoh</strong>.</li>
          <li>Klik <strong>Buat PDF</strong>, cek pratinjaunya, lalu klik <strong>Unduh</strong>.</li>
        </ol>
        <p>DocGen tidak menyimpan PDF maupun data yang Anda isi. Unduh PDF sebelum menutup halaman.</p>

        <section id="panduan-form">
          <h2>Mengisi data</h2>
          <ul>
            <li><strong>Angka:</strong> tulis <Mark>1500000</Mark> atau <Mark>1.500.000</Mark>. Untuk desimal, pakai koma: <Mark>2,5</Mark>.</li>
            <li><strong>Tanggal:</strong> pilih dari kalender. Di PDF menjadi, misalnya, 31 Januari 2027.</li>
            <li><strong>Daftar:</strong> klik <strong>Tambah baris</strong> untuk menambah isi tabel.</li>
            <li><strong>Kolom yang muncul dan hilang:</strong> beberapa kolom hanya tampil kalau dibutuhkan. Lihat <a href="#panduan-kondisi">Bagian bersyarat</a>.</li>
            <li><strong>JSON:</strong> kalau datanya berasal dari sistem lain, klik <strong>JSON</strong> dan tempel di sana. Tanggal ditulis <Mark>2027-01-31</Mark> dan angka tanpa titik pemisah.</li>
          </ul>
        </section>

        <section id="panduan-template">
          <h2>Membuat template Word</h2>
          <p>Buat dokumen seperti biasa di Word. Di bagian yang isinya berubah, tulis penanda dalam kurung kurawal. Font, warna, dan ukuran penanda ikut terbawa ke PDF.</p>
          <table>
            <thead><tr><th scope="col">Tulis di Word</th><th scope="col">Hasilnya</th></tr></thead>
            <tbody>
              <tr><td><Mark>{'{nama_pelanggan}'}</Mark></td><td>Satu kolom isian</td></tr>
              <tr><td><Mark>{'{#barang}{nama}'}</Mark> … <Mark>{'{harga}{/barang}'}</Mark></td><td>Baris tabel yang bisa ditambah. Tulis pembuka di sel pertama dan penutup di sel terakhir pada baris yang sama.</td></tr>
              <tr><td><Mark>{'{#catatan}Catatan: {catatan}{/catatan}'}</Mark></td><td>Bagian yang hilang kalau catatan kosong</td></tr>
              <tr><td><Mark>{'{#lunas}LUNAS{/lunas}'}</Mark></td><td>Bagian yang tampil kalau aturannya terpenuhi</td></tr>
              <tr><td><Mark>{'{^lunas}BELUM LUNAS{/lunas}'}</Mark></td><td>Kebalikannya: tampil kalau aturannya tidak terpenuhi</td></tr>
            </tbody>
          </table>
          <p>Nama penanda diawali huruf, dan boleh berisi huruf, angka, spasi, dan garis bawah. Nama yang sama boleh dipakai berkali-kali dan cukup diisi sekali.</p>
          <p>Setelah itu, klik <strong>Upload template</strong>, pilih file <Mark>.docx</Mark> (paling besar 10 MB), cek kolom yang ditemukan, lalu simpan. DocGen membuat PDF percobaan dulu, jadi template yang bermasalah tidak tersimpan.</p>
        </section>

        <section id="panduan-kolom">
          <h2>Jenis kolom</h2>
          <p>DocGen menebak jenis kolom dari namanya. Anda bisa mengubahnya saat upload, atau nanti lewat <strong>Kolom dan aturan</strong>.</p>
          <table>
            <thead><tr><th scope="col">Jenis</th><th scope="col">Dipakai untuk</th></tr></thead>
            <tbody>
              <tr><td>Teks singkat</td><td>Nama, nomor surat, kota</td></tr>
              <tr><td>Teks panjang</td><td>Alamat, catatan, atau isi beberapa baris</td></tr>
              <tr><td>Tanggal</td><td>Diisi lewat kalender</td></tr>
              <tr><td>Angka</td><td>Jumlah dan harga. Titik pemisah ditambahkan otomatis.</td></tr>
              <tr><td>Pilihan</td><td>Isian yang pilihannya tetap, misalnya Lunas dan Belum lunas. Tulis satu pilihan di setiap baris.</td></tr>
            </tbody>
          </table>
          <p>Hilangkan centang <strong>Wajib</strong> untuk kolom yang boleh kosong.</p>
          <p>Nomor NPWP, telepon, dan rekening sebaiknya <strong>Teks singkat</strong>. Sebagai angka, nol di depan akan hilang.</p>
        </section>

        <section id="panduan-kondisi">
          <h2>Bagian bersyarat</h2>
          <p>Bagian bersyarat hanya masuk ke PDF kalau aturannya terpenuhi. Di Word Anda cukup menandai bagiannya. Aturannya dipilih lewat menu di sini.</p>
          <h3>Coba dengan contoh</h3>
          <ol>
            <li><a href="/contoh-kondisi.docx" download>Unduh contoh kuitansi</a>, lalu klik <strong>Upload template</strong> dan pilih file itu.</li>
            <li>
              Ubah <strong>Jenis pelanggan</strong> dan <strong>Status</strong> menjadi <strong>Pilihan</strong>, lalu isi pilihannya:
              <ul>
                <li>Jenis pelanggan: Perorangan, Perusahaan</li>
                <li>Status: Lunas, Belum lunas</li>
              </ul>
            </li>
            <li>Pada <strong>Perusahaan</strong>, ganti “Daftar yang barisnya bisa ditambah” menjadi <strong>Bagian bersyarat</strong>.</li>
            <li>Pilih aturan setiap bagian seperti di tabel ini, lalu simpan.</li>
          </ol>
          <table>
            <thead><tr><th scope="col">Bagian</th><th scope="col">Tampil jika</th><th scope="col">Hasilnya</th></tr></thead>
            <tbody>
              <tr><td>Perusahaan</td><td>Jenis pelanggan sama dengan Perusahaan</td><td>Baris NPWP di PDF. Kolom NPWP di form ikut muncul dan hilang.</td></tr>
              <tr><td>Lunas</td><td>Status sama dengan Lunas</td><td>Tulisan LUNAS. Kalau tidak, BELUM LUNAS.</td></tr>
              <tr><td>Meterai</td><td>Total lebih dari 5.000.000</td><td>Tempat meterai</td></tr>
            </tbody>
          </table>
          <h3>Perbandingan yang tersedia</h3>
          <table>
            <thead><tr><th scope="col">Jenis kolom</th><th scope="col">Perbandingan</th></tr></thead>
            <tbody>
              <tr><td>Angka</td><td>lebih dari, minimal, kurang dari, maksimal, sama dengan, tidak sama dengan</td></tr>
              <tr><td>Tanggal</td><td>setelah, mulai, sebelum, sampai, sama dengan, tidak sama dengan</td></tr>
              <tr><td>Pilihan dan teks</td><td>sama dengan, tidak sama dengan. Huruf besar dan kecil dianggap sama.</td></tr>
              <tr><td>Kolom yang tidak wajib</td><td>juga diisi dan kosong</td></tr>
            </tbody>
          </table>
          <p><strong>Lebih dari</strong> 5.000.000 tidak termasuk 5.000.000 itu sendiri. Kalau angka itu ikut, pilih <strong>minimal</strong>.</p>
          <h3>Yang perlu diketahui</h3>
          <ul>
            <li><strong>Tanpa aturan:</strong> kalau Anda membiarkan “dicentang di form”, bagian itu menjadi kotak centang yang Anda atur sendiri setiap kali.</li>
            <li><strong>Kolom di dalam bagian:</strong> kolom yang hanya dipakai di bagian bersyarat hilang dari form saat bagiannya tidak tampil, dan tidak wajib diisi.</li>
            <li><strong>Kolom untuk aturan:</strong> aturan hanya bisa memakai kolom yang selalu tampil, bukan kolom di dalam daftar atau bagian bersyarat.</li>
            <li><strong>Data kosong:</strong> kolom kosong tidak memenuhi aturan apa pun, kecuali “kosong” dan “tidak sama dengan”.</li>
            <li><strong>Satu bagian, satu aturan:</strong> gabungan dengan “dan” atau “atau” belum tersedia. Bagian di dalam bagian atau di dalam daftar juga belum bisa.</li>
            <li><strong>Tersimpan di DocGen:</strong> aturan tidak ada di file Word. Kalau file itu di-upload lagi sebagai template baru, atur lagi aturannya.</li>
          </ul>
        </section>

        <section id="panduan-edit">
          <h2>Mengubah template</h2>
          <ul>
            <li><strong>Edit template</strong> membuka file Word di halaman ini. Menu <strong>Sisipkan penanda</strong> menambahkan penanda di posisi kursor. Penanda baru diperiksa dulu sebelum disimpan.</li>
            <li><strong>Kolom dan aturan</strong> mengubah jenis kolom, pilihan, dan aturan tanpa membuka dokumennya.</li>
            <li><strong>Unduh template Word</strong> menyimpan salinan ke komputer Anda. Lakukan ini sebelum perubahan besar, karena file lama akan ditimpa.</li>
            <li><strong>Hapus template</strong> hanya ada untuk template yang Anda upload.</li>
          </ul>
        </section>

        <section id="panduan-invoice">
          <h2>Invoice bawaan</h2>
          <p>Subtotal, diskon, pajak, dan total dihitung otomatis. Pajak dihitung setelah diskon dan termasuk ongkos kirim. Kalau <strong>Harga sudah termasuk pajak</strong> dicentang, total tidak bertambah.</p>
          <p>Bagian bersyarat juga bisa ditambahkan ke invoice, dan aturannya bisa memakai hasil hitungan seperti Total:</p>
          <ol>
            <li>Klik <strong>Edit template</strong> dan tulis <Mark>{'{#meterai}Tempel meterai di sini{/meterai}'}</Mark> di tempat yang Anda mau.</li>
            <li>Klik <strong>Simpan</strong>, lalu pilih aturan: Total lebih dari 5.000.000.</li>
            <li>Untuk mengubahnya nanti, klik <strong>Aturan tampil</strong>.</li>
          </ol>
          <p>Kolom isian baru tidak bisa ditambahkan ke invoice bawaan. Untuk itu, buat template sendiri. <strong>Kembalikan ke versi asli</strong> membuang semua perubahan Anda, termasuk aturannya.</p>
        </section>

        <section id="panduan-api">
          <h2>Memakai API</h2>
          <p>Sistem lain bisa meminta PDF langsung. Simpan data ke file, misalnya <Mark>data.json</Mark>. Contoh ini memakai kuitansi dari bagian sebelumnya:</p>
          <pre tabIndex={0}><code>{REQUEST}</code></pre>
          <p>Lalu jalankan di PowerShell:</p>
          <pre tabIndex={0}><code>{'curl.exe -f -H "Content-Type: application/json" -d "@data.json" -o hasil.pdf http://127.0.0.1:3000/v1/documents'}</code></pre>
          <ul>
            <li>Nama template dan semua kolomnya ada di <a href="/v1/templates" target="_blank" rel="noreferrer">/v1/templates</a>.</li>
            <li>Aturan juga berlaku lewat API. Bagian yang punya aturan tidak perlu dikirim, karena DocGen yang menentukannya.</li>
            <li>Kalau login aktif, tambahkan <Mark>{'-H "Authorization: Bearer KUNCI_ANDA"'}</Mark>. Kuncinya adalah <Mark>DOCGEN_API_KEY</Mark> di file <Mark>.env</Mark>.</li>
          </ul>
        </section>

        <section id="panduan-masalah">
          <h2>Kalau ada masalah</h2>
          <table>
            <thead><tr><th scope="col">Masalah</th><th scope="col">Yang bisa dilakukan</th></tr></thead>
            <tbody>
              <tr><td>File Word ditolak</td><td>Baca daftar masalahnya. Yang paling sering: kurung kurawal atau penanda penutup seperti <Mark>{'{/lunas}'}</Mark> belum ada.</td></tr>
              <tr><td>File <Mark>.doc</Mark> tidak bisa dipilih</td><td>Buka di Word, lalu simpan sebagai <Mark>.docx</Mark>.</td></tr>
              <tr><td>Bagian bersyarat tidak tampil di PDF</td><td>Lihat <strong>Bagian bersyarat</strong> di bawah form. Di sana tertulis aturannya dan apakah bagian itu tampil.</td></tr>
              <tr><td>Bagian bersyarat dianggap daftar</td><td>Buka <strong>Kolom dan aturan</strong>, lalu ganti jenisnya menjadi Bagian bersyarat.</td></tr>
              <tr><td>Aturan tidak bisa disimpan</td><td>Cek nilainya. Kalau nama pilihan diubah, pilih lagi nilainya di aturan.</td></tr>
              <tr><td>Bentuk huruf di PDF berbeda</td><td>Pakai Arial, Times New Roman, Courier New, atau Calibri. Font lain bisa diganti otomatis.</td></tr>
              <tr><td>DocGen tidak bisa dihubungi</td><td>Pastikan Docker Desktop menyala, lalu jalankan <Mark>docker compose up</Mark> di folder DocGen.</td></tr>
            </tbody>
          </table>
        </section>
      </article>
    </main>
  );
}
