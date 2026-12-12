# AGENTS.md: Instruksi untuk AI Coding Tools

File ini berisi aturan untuk AI coding tool (Claude, Copilot, Gemini, dll.) yang mengerjakan repo Mulai Bagi. Baca juga [plan.md](plan.md) untuk tujuan dan arsitektur, serta [docs/SETUP.md](docs/SETUP.md) untuk setup.

## Gambaran singkat

- Frontend statis di `public/` (vanilla JS, ES modules). UI di `public/js/app.js`, perhitungan split di `public/js/split.js`.
- Cloudflare Worker di `src/worker.js`; prompt, request InferHub, dan validasi struk di `src/receipt.js`.
- Supabase (Auth + tabel `expenses` dengan RLS) di `supabase/`.
- `server.js` dan `metadata.json` adalah sisa versi lama dan tidak dipakai di Cloudflare.

## Aturan keamanan

1. **API key hanya di sisi server.** `INFERHUB_API_KEY` dibaca Worker dari secret Cloudflare atau `.dev.vars`. Jangan pernah menaruh key di `public/`, di `wrangler.jsonc`, atau di commit.
2. **Jangan mencatat data sensitif ke log:** key, foto struk, isi struk, nomor rekening, atau email pengguna. Log hanya route, status, kode error, dan durasi.
3. Supabase di frontend hanya memakai publishable key. Akses data dijaga Row Level Security; jangan melonggarkan policy RLS.
4. Jangan commit `.dev.vars`, `.env`, atau file berisi secret.
5. Data uji memakai struk sintetis atau yang sudah disamarkan.

## Aturan logika

1. **Perhitungan uang harus lewat kode** (`public/js/split.js`), bukan oleh model AI. AI hanya membaca struk menjadi JSON.
2. Hitung dalam satuan terkecil mata uang. Jumlah bagian semua orang harus sama persis dengan total struk setelah pembulatan.
3. Pajak, service, dan diskon dibagi proporsional terhadap subtotal tiap orang.
4. Hasil baca AI selalu divalidasi dan dinormalkan di `src/receipt.js`; nilai yang ragu ditandai, bukan ditebak.

## Cara kerja

1. Jangan menebak nama file, nama variabel, atau nilai konfigurasi; baca kodenya dulu.
2. Jalankan `npm test` sebelum commit; semua tes harus lulus. Tambahkan atau perbarui tes bila mengubah logika split atau parsing struk.
3. Perubahan masuk lewat **branch + Pull Request**, tidak langsung ke `main`. `main` otomatis ter-deploy ke Cloudflare.
4. Jangan push, merge, atau deploy atas nama anggota tim tanpa persetujuan.
5. Pertahankan gaya kode yang ada: vanilla JS tanpa framework, teks UI dalam bahasa Indonesia.
6. Setelah perubahan UI, cek di browser (mobile 390 px), termasuk kamera dan halaman Pengeluaran.

## Perintah

```bash
npm install
npm run dev            # Worker lokal di http://localhost:8787
npm test               # unit test, tanpa key
npm run test:inferhub  # tes model dengan struk sintetis (butuh key di .dev.vars)
npm run deploy         # deploy manual (biasanya otomatis dari main)
```
