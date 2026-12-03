# Mulai Bagi

Web app chatbot untuk split bill dari foto struk, sekaligus mencatat pengeluaran pribadi per akun.

Foto struk → cek angka yang terbaca → sebut siapa pesan apa → bagian tiap orang (sudah termasuk service charge, pajak, dan diskon) siap dibagikan ke WhatsApp bersama nomor rekening tujuan. Jatah pribadi pengguna bisa disimpan ke akunnya.

## Fitur

- **Baca struk** lewat InferHub (model vision): merchant, tanggal, mata uang, item, qty, harga, subtotal, service, pajak, diskon, total. Nilai yang tidak yakin diberi tanda kuning. Foto buram atau terpotong menghasilkan pesan jelas dan permintaan foto ulang.
- **Cek angka**: jumlah item dibandingkan dengan subtotal dan total di struk. Kalau tidak cocok, pengguna diminta memeriksa sebelum lanjut.
- **Split dihitung oleh kode**, bukan oleh AI, dalam satuan terkecil mata uang. Jumlah bagian semua orang selalu sama persis dengan total, termasuk setelah pembulatan.
- **Pembagian** lewat chat bebas ("aku 1 dan 3, Budi 2, fries dibagi semua") atau tap nama per item, termasuk item yang dibagi beberapa orang.
- **Share ke WhatsApp** (grup atau per orang) dan salin teks.
- **Pengeluaran per akun** (Supabase Auth + Postgres dengan RLS): riwayat, total per bulan per mata uang, uang talangan, dan catatan manual. Split bill tetap bisa dipakai tanpa login.
- **Rekening**: simpan rekening bank atau e-wallet di perangkat untuk dicantumkan di pesan.

## Struktur

```
public/              frontend statis (dilayani Cloudflare Workers Assets)
  index.html
  js/app.js          UI chat, pengeluaran, akun
  js/split.js        perhitungan split & format uang (diuji unit)
src/
  worker.js          Cloudflare Worker: /api/config, /api/health, /api/scan, /api/assign
  receipt.js         prompt, request InferHub, parsing & validasi hasil struk
supabase/
  migrations/        tabel expenses + RLS
  tests/             tes RLS dua akun (jalankan di SQL Editor)
scripts/
  test-inferhub.mjs  tes model InferHub dengan struk sintetis
  make-fixtures.py   pembuat gambar struk sintetis + jawaban benar
tests/               unit test Worker & split, tes DB lokal, tes browser e2e
docs/SETUP.md        panduan setup Supabase, InferHub, Cloudflare
wrangler.jsonc
```

Routing frontend memakai hash (`#beranda`, `#chat`, `#pengeluaran`, `#rekening`). Callback login ada di path `/auth/callback`.

## Mulai cepat

```bash
npm install
cp .dev.vars.example .dev.vars   # isi INFERHUB_API_KEY dkk.
npm run dev                      # http://localhost:8787
npm test                         # unit test (tanpa key)
```

Langkah lengkap ada di **[docs/SETUP.md](docs/SETUP.md)**: tes model InferHub, membuat project Supabase, URL callback, variabel lingkungan, dan deploy.

## Catatan data & keamanan

- Key InferHub hanya ada di Worker (secret `INFERHUB_API_KEY`). Log Worker hanya berisi route, status, kode error, dan durasi; key, foto, dan isi struk tidak pernah dicatat.
- Foto struk tidak disimpan di mana pun.
- Tabel `expenses` hanya menyimpan pemilik, tanggal, judul/merchant, jatah pribadi, mata uang, dan status talangan. Setiap baris hanya bisa dibaca dan diubah pemiliknya (`auth.uid()`).
- Rekening dan profil tersimpan di `localStorage` perangkat, tidak dikirim ke server.
