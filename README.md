# Mulai Bagi

Web app chatbot untuk split bill di **Cafe Mula** sekaligus mencatat pengeluaran pribadi.

Foto bill → sebut siapa pesan apa → bagian tiap orang (sudah termasuk service charge dan pajak) siap dibagikan ke WhatsApp bersama nomor rekening tujuan. Bagian milik pengguna ("aku") otomatis tercatat sebagai pengeluaran.

## Fitur

- **Chatbot split bill**
  - Baca foto struk dengan Gemini: nama menu, qty, harga, service, pajak, diskon
  - Kartu menu yang bisa diedit, dengan peringatan kalau total tidak cocok dengan struk
  - Pembagian lewat chat bebas ("aku 1 dan 3, Budi 2, fries dibagi semua") atau tap nama per menu
  - Menu bisa dibagi beberapa orang, termasuk dengan bobot
  - Service, pajak, dan diskon dibagi proporsional; pembulatan dijaga supaya jumlahnya sama persis dengan total bill
  - Share ke WhatsApp (grup atau per orang) dan salin teks
- **Pengeluaran**: total per bulan, perbandingan dengan bulan lalu, grafik 6 bulan, daftar transaksi, catatan manual, dan uang talangan yang bisa ditandai lunas
- **Rekening**: simpan beberapa rekening bank atau e-wallet, pilih rekening utama
- **Landing page**

## Struktur

```
public/index.html   frontend: HTML, CSS, dan JavaScript dalam satu file
server.js           server Express: menyajikan frontend dan endpoint Gemini
package.json
metadata.json       nama dan deskripsi app
.env.example        contoh variabel lingkungan
```

Endpoint server:

| Endpoint | Fungsi |
|---|---|
| `POST /api/scan` | Membaca foto struk, mengembalikan daftar menu dan biaya tambahan |
| `POST /api/assign` | Menerjemahkan pesan bebas menjadi pembagian menu per orang |
| `GET /api/health` | Cek server dan status API key |

Routing frontend memakai hash: `#beranda`, `#chat`, `#pengeluaran`, `#rekening`.

## Menjalankan di komputer sendiri

Butuh Node.js 22.9 atau lebih baru dan API key Gemini dari [Google AI Studio](https://aistudio.google.com/apikey).

```bash
npm install
cp .env.example .env      # lalu isi GEMINI_API_KEY
npm run dev
```

Buka `http://localhost:3000`.

Tanpa `GEMINI_API_KEY`, aplikasi tetap jalan: gunakan **Isi manual** atau **Coba bill contoh**, dan pembagian bisa diketik dengan format `Budi: 2, 4; Sari: 3; semua: 6`.

## Catatan data

- Profil, rekening, dan pengeluaran tersimpan di `localStorage` browser masing-masing pengguna, tidak dikirim ke server.
- Server hanya meneruskan foto struk dan daftar menu ke Gemini untuk diproses, dan tidak menyimpannya.
- API key hanya ada di server. Jangan menaruhnya di `public/index.html` atau meng-commit file `.env`.
- Jangan commit nomor rekening asli ke repo, termasuk di contoh atau seed data.
