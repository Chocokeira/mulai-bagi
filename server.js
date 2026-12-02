import express from 'express';
import { GoogleGenAI } from '@google/genai';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const API_KEY = process.env.GEMINI_API_KEY || process.env.API_KEY || '';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8mb' }));

/* ---------- Gemini ---------- */
let ai = null;
const client = () => (API_KEY ? (ai ??= new GoogleGenAI({ apiKey: API_KEY })) : null);

function parseJSON(text) {
  const t = String(text || '');
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('Jawaban model bukan JSON');
  return JSON.parse(t.slice(a, b + 1));
}

async function askGemini(parts) {
  const c = client();
  if (!c) { const e = new Error('GEMINI_API_KEY belum diatur'); e.status = 503; throw e; }
  const r = await c.models.generateContent({
    model: MODEL,
    contents: [{ role: 'user', parts }],
    config: { responseMimeType: 'application/json' },
  });
  return parseJSON(r.text);
}

/* ---------- rate limit sederhana per IP ---------- */
const WINDOW_MS = 10 * 60 * 1000, MAX_REQ = 40;
const hits = new Map();
function limit(req, res, next) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_REQ) return res.status(429).json({ error: 'Terlalu banyak permintaan, coba lagi nanti.' });
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  next();
}

function fail(res, e) {
  console.error(e);
  const status = e?.status === 503 ? 503 : e?.status === 429 ? 429 : 502;
  res.status(status).json({ error: status === 503 ? e.message : 'Gagal memproses permintaan.' });
}

/* ---------- prompt ---------- */
const OCR_PROMPT = `Kamu membaca foto struk/bill dari Cafe Mula (Indonesia). Kembalikan HANYA JSON:
{"items":[{"name":string,"qty":number,"total":number}],"subtotal":number|null,"service":number|null,"tax":number|null,"discount":number|null,"total":number|null,"date":"YYYY-MM-DD"|null}
Aturan: harga dalam rupiah sebagai bilangan bulat (titik adalah pemisah ribuan: 28.000 = 28000). "total" pada item adalah harga baris (qty x harga satuan). Satu baris struk = satu item; modifier/add-on berharga gabungkan ke item di atasnya, modifier tanpa harga abaikan. Jangan masukkan subtotal, service charge, pajak/PB1/PPN, diskon, rounding, tunai, kembalian ke items. "service" = service charge, "tax" = pajak (PB1/PPN). "discount" = total diskon sebagai angka positif. Jika foto bukan struk atau tidak terbaca, kembalikan {"items":[]}.`;

function assignPrompt({ items, people, assign, payer, selfName, text }) {
  return `Kamu membantu split bill Cafe Mula. Daftar menu (nomor. qty x nama — harga baris):
${items.map((it, i) => `${i + 1}. ${it.qty} x ${it.name} — ${it.total}`).join('\n')}
Orang saat ini: ${JSON.stringify(people)} ("Aku" adalah pengguna${selfName ? ', bernama ' + selfName : ''}).
Pembagian saat ini (nomor menu -> {nama: bobot}): ${JSON.stringify(Object.fromEntries(assign.map((a, i) => [i + 1, a])))}
Yang bayar ke kasir: ${payer}
Pesan pengguna: """${text}"""
Perbarui pembagian sesuai pesan. Kata aku/saya/gue/gw = "Aku". Menu yang dibagi beberapa orang beri bobot sama; jika qty>1 dan orang mengambil jumlah berbeda, bobot = jumlah yang diambil. "semua"/"bareng" = semua orang. Pertahankan pembagian lama yang tidak disinggung. Cocokkan nama menu secara longgar (mis. "kentang" = French Fries).
Kembalikan HANYA JSON: {"people":[nama...],"assign":{"1":{"Nama":1}},"payer":nama|null,"reply":"satu kalimat konfirmasi singkat bahasa Indonesia santai"}`;
}

const str = (v, n) => String(v ?? '').slice(0, n);
const IMG_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

/* ---------- API ---------- */
app.get('/api/health', (req, res) => res.json({ ok: true, ai: Boolean(API_KEY), model: MODEL }));

app.post('/api/scan', limit, async (req, res) => {
  const { image, mimeType } = req.body || {};
  if (typeof image !== 'string' || !image || image.length > 7_000_000 || !/^[A-Za-z0-9+/=]+$/.test(image.slice(0, 200)))
    return res.status(400).json({ error: 'Gambar tidak valid.' });
  const type = IMG_TYPES.includes(mimeType) ? mimeType : 'image/jpeg';
  try {
    const data = await askGemini([{ text: OCR_PROMPT }, { inlineData: { mimeType: type, data: image } }]);
    res.json({ data });
  } catch (e) { fail(res, e); }
});

app.post('/api/assign', limit, async (req, res) => {
  const b = req.body || {};
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 80 || typeof b.text !== 'string' || !b.text.trim())
    return res.status(400).json({ error: 'Data tidak valid.' });
  const items = b.items.map((it) => ({ name: str(it?.name, 60), qty: Math.max(1, Number(it?.qty) || 1), total: Math.round(Number(it?.total) || 0) }));
  const people = (Array.isArray(b.people) ? b.people : []).slice(0, 30).map((p) => str(p, 30));
  const assign = items.map((_, i) => {
    const o = Array.isArray(b.assign) && b.assign[i] && typeof b.assign[i] === 'object' ? b.assign[i] : {};
    return Object.fromEntries(Object.entries(o).slice(0, 30).map(([k, v]) => [str(k, 30), Number(v) || 0]));
  });
  try {
    const data = await askGemini([{ text: assignPrompt({ items, people, assign, payer: str(b.payer, 30) || 'Aku', selfName: str(b.selfName, 40), text: str(b.text, 1500) }) }]);
    res.json({ data });
  } catch (e) { fail(res, e); }
});

/* ---------- frontend ---------- */
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.use((req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Mulai Bagi berjalan di http://localhost:${PORT}`);
  if (!API_KEY) console.warn('GEMINI_API_KEY belum diatur: fitur baca foto dan chat bebas nonaktif.');
});
