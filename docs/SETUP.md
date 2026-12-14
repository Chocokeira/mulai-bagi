# Panduan setup Mulai Bagi

Urutan yang disarankan: **(1) uji model InferHub → (2) siapkan Supabase → (3) jalankan lokal → (4) deploy**.

Alamat production saat ini: `https://mulai-bagi.levinatigris1.workers.dev`

---

## 0. Persiapan di komputer

- Node.js 22.9 atau lebih baru
- Python 3 + Pillow (hanya untuk membuat gambar struk sampel): `pip install pillow`
- Clone repo, lalu:

```bash
npm install
cp .dev.vars.example .dev.vars     # Windows PowerShell: copy .dev.vars.example .dev.vars
```

`.dev.vars` sudah diabaikan oleh git. Jangan pernah meng-commit file ini.

---

## 1. Uji model InferHub (wajib sebelum memperluas cakupan merchant)

1. Buka `.dev.vars`, isi `INFERHUB_API_KEY=sk-airo-...` dengan key inference milikmu.
2. Buat gambar struk sintetis:
   ```bash
   npm run fixtures
   ```
   Hasilnya ada di `scripts/fixtures/`: Cafe Mula, restoran fiktif, minimarket fiktif, dan satu foto buram + terpotong, masing-masing dengan file `.json` berisi jawaban yang benar.
3. Lihat model yang tersedia untuk key-mu:
   ```bash
   npm run test:inferhub -- --list
   ```
   Script memanggil `GET https://api.inferhub.dev/v1/models` dengan header `Authorization: Bearer`, lalu menampilkan model yang field `modality`-nya memuat `image` dan output-nya teks.
4. Uji model. Tanpa `--model`, script menguji 3 kandidat pertama:
   ```bash
   npm run test:inferhub -- --model <id-persis-dari-daftar>
   ```
   Setiap sampel dikirim ke `POST /v1/chat/completions` sebagai gambar (`image_url` berisi data URL base64), dengan prompt dan parser **yang sama persis** dengan Worker.

**Cara membaca hasil**

```
2) Model vendor/model-x  (POST https://api.inferhub.dev/v1/chat/completions, image_url data URL, scope=any)
   01-cafe-mula           LULUS  3.2s  $0.0011
   02-restoran            GAGAL  4.1s
      tax                        SALAH  11420 | 12420      ← (hasil model | jawaban benar)
   03-minimarket          LULUS  ...
   04-buram-terpotong     LULUS  ...
      tidak mengarang total      ya     readable=false issue=cropped total=null
   Hasil: 3/4 sampel lulus → model BELUM lolos
```

- **LULUS** berarti merchant, tanggal, mata uang, semua item (qty dan harga), subtotal, service, pajak, diskon, dan total cocok.
- **04-buram-terpotong** lulus bila model mengaku tidak bisa membaca (`readable=false` atau ada `issue`) atau tidak mengisi total. Model **gagal** bila ia mengarang total yang terpotong.
- Kalau **semua** request gambar error, script otomatis mencoba request teks ke model yang sama:
  - teks berhasil → masalahnya di **input gambar** (model tidak menerima gambar atau format request-nya ditolak)
  - teks juga gagal → masalahnya di **izin key, saldo, atau ketersediaan model** (lihat kode error: `auth`, `balance`, `key_scope`, `model_not_allowed`, `model_not_found`)
- Laporan lengkap, termasuk respons mentah model, tersimpan di `test-results/inferhub-<waktu>.json`. File ini tidak berisi key atau gambar, jadi aman dikirim untuk direview.

5. Setelah ada model yang lolos, salin ID-nya **persis** ke `wrangler.jsonc`:
   ```jsonc
   "INFERHUB_VISION_MODEL": "<id-model>",
   ```
6. **Hanya jika model lolos sampel non-Café Mula**, ubah `"RECEIPT_SCOPE": "mula"` menjadi `"any"`. Ini mengganti copy landing dan chat, prompt AI, dan merchant default supaya tidak lagi mengharuskan Café Mula. Format Café Mula tetap didukung.

---

## 2. Siapkan Supabase

### 2a. Buat project
1. Buka **supabase.com/dashboard**, klik **New project**.
2. Nama: `mulai-bagi`. Region: **Southeast Asia (Singapore)**, yang paling dekat ke Batam. Isi database password (simpan sendiri), lalu klik **Create new project** dan tunggu sampai selesai.

### 2b. Ambil Project URL dan publishable key
1. Di halaman project, klik tombol **Connect** di bagian atas. Salin **Project URL** (bentuknya `https://xxxx.supabase.co`) dan **publishable key** (diawali `sb_publishable_`).
2. Kalau tidak terlihat, buka **Settings → API Keys**, tab **Publishable and secret API keys**. Jika hanya ada tombol **Create new API keys**, klik tombol itu dulu.
3. **Jangan** memakai secret key (`sb_secret_...`) di aplikasi ini.

### 2c. Jalankan SQL
1. Buka **SQL Editor → New query**.
2. Tempel seluruh isi `supabase/migrations/20261203000000_create_expenses.sql`, lalu klik **Run**. Hasil yang diharapkan: *Success. No rows returned*.
3. Buat **New query** lagi, tempel isi `supabase/tests/rls_two_accounts.sql`, lalu klik **Run**. Hasil yang benar adalah satu baris berbunyi **`RLS OK: 2 akun terisolasi`**. Script ini membuat dua akun uji sementara dan semua perubahannya di-rollback, jadi tidak meninggalkan data.
4. Cek di **Table Editor → expenses**: harus ada label **RLS enabled**.

### 2d. Metode login
1. Buka **Authentication → Sign In / Providers**, lalu pastikan **Email** dalam keadaan *Enabled* (default). Aplikasi memakai **magic link**: pengguna menerima link sekali pakai lewat email, tanpa kata sandi.
2. Server email bawaan Supabase hanya untuk uji coba dan kuotanya kecil. Sebelum dipakai banyak orang, atur **Authentication → Emails → SMTP Settings** dengan penyedia email sendiri.

### 2e. Site URL dan Redirect URL
Buka **Authentication → URL Configuration**:

| Isian | Nilai |
|---|---|
| **Site URL** | `https://mulai-bagi.levinatigris1.workers.dev` |
| **Redirect URLs** (klik *Add URL*, satu per baris) | `https://mulai-bagi.levinatigris1.workers.dev/auth/callback` |
| | `http://localhost:8787/auth/callback` |

Kenapa `/auth/callback` dan bukan `#chat`? Login memakai PKCE: Supabase mengirim `?code=...` ke URL callback. Karena aplikasi memakai routing hash (`#chat`, `#pengeluaran`), kode login sengaja diterima di path terpisah. Setelah sesi dibuat, aplikasi otomatis kembali ke halaman asal (`#chat` atau `#pengeluaran`).

Link masuk harus dibuka **di browser yang sama** dengan tempat link diminta. Itu bagian dari keamanan PKCE.

---

## 3. Variabel lingkungan

Tidak ada langkah build. Semua variabel dibaca **saat Worker berjalan** (runtime). Project URL dan publishable key dikirim ke browser lewat `GET /api/config`.

| Nama | Rahasia? | Production (Cloudflare) | Lokal | Fungsi |
|---|---|---|---|---|
| `INFERHUB_API_KEY` | **Ya** | Dashboard → Worker → **Settings → Variables and Secrets → Add → Type: Secret** (atau `npx wrangler secret put INFERHUB_API_KEY`) | `.dev.vars` | Key InferHub, hanya di Worker |
| `INFERHUB_VISION_MODEL` | Tidak | `wrangler.jsonc` → `vars` | `.dev.vars` (menimpa) | ID model vision hasil tes; boleh beberapa ID dipisah koma, model sesudah koma jadi cadangan |
| `INFERHUB_TIMEOUT_MS` | Tidak | `wrangler.jsonc` → `vars` | `.dev.vars` (menimpa) | Batas tunggu per model dalam ms (default 45000; total semua percobaan maks. 90 dtk) |
| `INFERHUB_TEXT_MODEL` | Tidak | opsional, `vars` | opsional | Model untuk chat "siapa pesan apa"; default = model vision |
| `RECEIPT_SCOPE` | Tidak | `vars` | `.dev.vars` | `mula` (default) atau `any` setelah model lolos |
| `SUPABASE_URL` | Tidak | `vars` | `.dev.vars` | Project URL Supabase |
| `SUPABASE_PUBLISHABLE_KEY` | Tidak (aman di browser, dilindungi RLS) | `vars` | `.dev.vars` | Publishable key Supabase |

Variabel non-rahasia **ditaruh di `wrangler.jsonc`**, bukan di dashboard. Deploy lewat integrasi GitHub menjalankan `wrangler deploy`, yang menimpa variabel biasa di dashboard dengan isi `wrangler.jsonc`. Secret tidak ikut tertimpa.

---

## 4. Jalankan dan uji di lokal

```bash
npm run dev            # wrangler dev → http://localhost:8787
```

1. **Upload struk**: buka `http://localhost:8787/#chat`, klik ikon kamera, lalu pilih `scripts/fixtures/01-cafe-mula.jpg`. Kartu struk harus terisi Cafe Mula, 4 item, dan bertuliskan "Cocok dengan total di struk". Coba juga `04-buram-terpotong.jpg`: harus muncul pesan foto buram/terpotong dan tombol **Foto ulang**.
2. **Cek kesehatan**: `http://localhost:8787/api/health` harus menampilkan `"ai": true` dan nama model.
3. **Uji dua akun**:
   - Browser biasa: selesaikan split, klik **Simpan jatahku**, masukkan email A, buka link dari email **di browser yang sama**. Jatah tersimpan otomatis dan muncul di **Pengeluaran**.
   - Jendela incognito atau browser lain: login dengan email B. Halaman **Pengeluaran** harus kosong; data A tidak boleh terlihat.
   - Klik **Simpan** berkali-kali untuk split yang sama: jumlah catatan tidak bertambah.
4. **Tes otomatis** (tidak butuh key):
   ```bash
   npm test
   ```

---

## 5. Deploy

1. Isi `vars` di `wrangler.jsonc` (`INFERHUB_VISION_MODEL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `RECEIPT_SCOPE`), lalu commit ke branch PR.
2. Di Cloudflare: **Workers & Pages → mulai-bagi → Settings → Variables and Secrets → Add**, pilih *Type* **Secret**, nama `INFERHUB_API_KEY`, isi dengan key-mu, lalu klik **Deploy**.
3. Cek **Settings → Build**: *Build command* kosong, *Deploy command* `npx wrangler deploy`. Nama Worker di `wrangler.jsonc` (`mulai-bagi`) harus sama dengan nama Worker di dashboard.
4. Merge PR ke `main`. Cloudflare akan build dan deploy otomatis.
5. Verifikasi:
   - `https://mulai-bagi.levinatigris1.workers.dev/api/health` → `"ai": true`
   - Upload satu struk asli Café Mula (boleh disamarkan) di `#chat`
   - Login lalu simpan satu jatah, cek tabel `expenses` di Supabase
6. Kalau ada masalah, buka **Workers → mulai-bagi → Observability / Logs**. Log hanya berisi route, status, kode error, dan durasi. Key, gambar, dan isi struk tidak pernah dicatat.
