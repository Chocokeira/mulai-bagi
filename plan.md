# Rencana Proyek: Mulai Bagi

Proyek UAS Applied AI, Teknologi Informasi, Universitas Internasional Batam, semester Ganjil 2026/2027.

- Aplikasi live: https://mulai-bagi.levinatigris1.workers.dev
- Repository: https://github.com/chocokeira/mulai-bagi

## 1. Masalah dan pengguna

**Pengguna sasaran:** mahasiswa dan anak muda yang makan, nongkrong, atau belanja bersama lalu membayar dengan satu struk (restoran, kafe, minimarket, toko).

**Masalah:**
- Pesanan tiap orang berbeda, tetapi service charge, pajak, dan diskon tercetak untuk total struk.
- Menghitung bagian tiap orang secara manual lambat dan rawan salah. Bagi rata tidak adil.
- Menagih teman canggung; rincian dan nomor rekening diketik satu per satu di WhatsApp.
- Pengeluaran pribadi dari acara bersama jarang tercatat.

**Tujuan:** dari foto struk sampai tagihan per orang terkirim ke WhatsApp dalam beberapa tap, dengan total yang selalu sama dengan struk, lalu jatah pribadi bisa disimpan sebagai pengeluaran.

## 2. Fitur dan status

| No | Fitur | Status |
|----|-------|--------|
| 1 | Baca struk dengan AI dari kamera langsung atau galeri: merchant, tanggal, mata uang, item, qty, harga, subtotal, service, pajak, diskon, total. Nilai yang ragu ditandai. | Selesai |
| 2 | Cek angka: jumlah item dibandingkan subtotal dan total di struk; pengguna diminta memeriksa bila tidak cocok. | Selesai |
| 3 | Split per item (tap nama atau chat bebas), termasuk item yang dibagi beberapa orang. Pajak, service, dan diskon dibagi proporsional oleh kode. | Selesai |
| 4 | Bagikan rincian per orang ke WhatsApp (grup atau per orang) beserta rekening tujuan; salin teks. | Selesai |
| 5 | Pengeluaran per akun: login email (magic link), simpan jatah pribadi, total per bulan, uang talangan, catatan manual. | Selesai |
| 6 | Rekening bank / e-wallet disimpan di perangkat. | Selesai |
| 7 | Mendukung struk dari merchant mana pun (`RECEIPT_SCOPE = "any"`), termasuk dua baris biaya layanan. | Selesai |
| 8 | Mengukur akurasi baca struk dengan struk asli. | Selesai |

## 3. Arsitektur

```
Browser (public/)                Cloudflare Worker (src/)            Layanan luar
index.html + js/app.js   --->    /api/scan   --> receipt.js   --->   InferHub (model vision)
js/split.js (hitung split)       /api/assign                         az/gpt-5.4-mini
                                 /api/config, /api/health
        |
        +------------------------------------------------------>   Supabase Auth + Postgres
                         (login magic link, tabel expenses + RLS)
```

- **Frontend:** HTML, CSS, JavaScript (ES modules, tanpa framework), dilayani Cloudflare Workers Assets. Routing hash: `#beranda`, `#chat`, `#pengeluaran`, `#rekening`.
- **Worker:** meneruskan foto ke InferHub (model utama `az/gpt-5.4-mini`, cadangan `ant/claude-haiku-5-5` lalu `ag/gemini-4-hydrogen` bila model sebelumnya down atau timeout), memvalidasi dan menormalkan JSON hasil struk. API key hanya ada di sini (secret `INFERHUB_API_KEY`).
- **Perhitungan split:** di `public/js/split.js`, dalam satuan terkecil mata uang dengan pembulatan largest remainder, sehingga jumlah semua bagian sama persis dengan total. AI tidak menghitung uang.
- **Database:** Supabase, tabel `expenses` dengan Row Level Security `(select auth.uid()) = user_id`, unik pada `(user_id, client_ref)` agar simpan ulang tidak dobel.
- **Hosting:** Cloudflare Workers, deploy otomatis dari branch `main`.

## 4. Urutan pekerjaan

1. MVP chatbot split bill + halaman pengeluaran dan rekening (artifact claude.ai). Selesai, 25 Nov 2026.
2. Ganti nama menjadi Mulai Bagi; pindah ke GitHub dan Cloudflare Workers. Selesai, 2–3 Des 2026.
3. Worker + integrasi InferHub, Supabase Auth dan tabel `expenses` dengan RLS, tes unit dan e2e. Selesai, 3 Des 2026.
4. Dukungan semua merchant dan dua baris biaya layanan (`service_lines`). Selesai, 9 Des 2026.
5. Kamera langsung di chatbot dan redesign beranda dengan logo baru (PR #1). Selesai, 10–12 Des 2026.
6. Uji di versi live, slide, video pitch, dan laporan. Berjalan, tenggat 19 Des 2026.
7. Ukur akurasi baca struk dengan struk asli dan perbaiki prompt. Setelah UAS.

## 5. Cara uji

- **Unit test** (tanpa API key): `npm test`, menguji perhitungan split dan Worker.
- **Tes model InferHub** dengan struk sintetis: `npm run test:inferhub` (butuh `INFERHUB_API_KEY` di `.dev.vars`).
- **Tes RLS Supabase:** jalankan `supabase/tests/rls_two_accounts.sql` di SQL Editor; akun A tidak boleh membaca data akun B.
- **Tes browser e2e:** `tests/e2e/e2e.py` (Playwright) dengan `tests/e2e/devserver.mjs`.
- **Cek manual di versi live:** foto struk, cek total cocok, bagi per item, kirim ke WhatsApp, login, simpan, lihat halaman Pengeluaran.
- Data uji memakai struk sintetis atau yang sudah disamarkan, bukan data pribadi.

Panduan setup lengkap: [docs/SETUP.md](docs/SETUP.md). Aturan untuk AI coding tools: [AGENTS.md](AGENTS.md).
