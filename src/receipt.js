// Logika bersama untuk membaca struk lewat InferHub.
// Dipakai oleh Worker (src/worker.js) dan script tes (scripts/test-inferhub.mjs),
// supaya yang diuji persis sama dengan yang berjalan di production.

export const DEFAULT_BASE_URL = 'https://api.inferhub.dev';

const FIELDS = ['merchant', 'date', 'currency', 'subtotal', 'service', 'tax', 'discount', 'total'];
const ISSUES = ['blurry', 'cropped', 'not_receipt', 'unreadable', 'partial'];

/** Jumlah digit desimal mata uang (IDR 0, USD 2, JPY 0, ...). */
export function minorDigits(currency) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
}

export function scanPrompt(scope = 'mula') {
  const context = scope === 'any'
    ? 'Struk bisa dari kafe, restoran, minimarket, atau toko apa pun.'
    : 'Struk biasanya dari Cafe Mula (kafe di Indonesia), tetapi baca apa adanya sesuai yang tercetak.';
  return `Kamu mengekstrak data dari foto struk belanja. ${context}
Kembalikan HANYA satu objek JSON (tanpa markdown) dengan bentuk:
{
  "readable": boolean,
  "issue": null | "blurry" | "cropped" | "not_receipt" | "unreadable" | "partial",
  "message": null | string,
  "merchant": string | null,
  "date": "YYYY-MM-DD" | null,
  "currency": kode ISO 4217 seperti "IDR" | null,
  "items": [{"name": string, "qty": number, "unit_price": number | null, "total": number, "uncertain": boolean}],
  "subtotal": number | null,
  "service": number | null,
  "service_lines": [{"label": string, "amount": number}],
  "tax": number | null,
  "discount": number | null,
  "total": number | null,
  "uncertain": [nama field yang tidak yakin, dari: "merchant","date","currency","subtotal","service","tax","discount","total"]
}
Aturan:
- Angka adalah nilai uang dalam satuan mata uang struk. Untuk rupiah, titik adalah pemisah ribuan: "28.000" = 28000. Untuk mata uang lain ikuti format yang tercetak, mis. "12.50" = 12.5.
- "total" pada item = harga baris (qty x harga satuan). Satu baris struk = satu item. Add-on berharga digabung ke item di atasnya; modifier tanpa harga diabaikan.
- Jangan masukkan subtotal, service charge, pajak (PB1/PPN/VAT), diskon, pembulatan, pembayaran, atau kembalian ke "items".
- "service_lines" = SETIAP baris biaya layanan yang tercetak (mis. "Service Charge", "Biaya Layanan", "Service Fee"), satu entri per baris dengan label persis seperti di struk. Jika "Service Charge" dan "Biaya Layanan" tercetak sebagai dua baris terpisah, masukkan keduanya, masing-masing satu kali. Jangan mencatat baris yang sama dua kali.
- "service" = jumlah semua "service_lines"; "tax" = total pajak; "discount" = total potongan sebagai angka POSITIF; "total" = total akhir yang harus dibayar.
- Isi null untuk nilai yang tidak tercetak. JANGAN menebak atau menghitung angka yang tidak terlihat.
- Tandai "uncertain": true pada item, atau masukkan nama field ke "uncertain", bila tulisannya kabur, terpotong, atau kamu ragu.
- Jika foto bukan struk, terlalu buram, atau bagian penting terpotong sehingga daftar item/total tidak bisa dibaca dengan andal: "readable": false, isi "issue", dan "message" berisi satu kalimat bahasa Indonesia yang menjelaskan masalahnya dan meminta foto ulang. Item yang masih terbaca boleh tetap diisi.
- Jika hanya sebagian terbaca tapi masih berguna: "readable": true, "issue": "partial", dan tandai bagian yang ragu.`;
}

export function assignPrompt({ items, people, assign, payer, selfName, text }) {
  return `Kamu membantu split bill. Daftar menu (nomor. qty x nama — harga baris):
${items.map((it, i) => `${i + 1}. ${it.qty} x ${it.name} — ${it.total}`).join('\n')}
Orang saat ini: ${JSON.stringify(people)} ("Aku" adalah pengguna${selfName ? ', bernama ' + selfName : ''}).
Pembagian saat ini (nomor menu -> {nama: bobot}): ${JSON.stringify(Object.fromEntries(assign.map((a, i) => [i + 1, a])))}
Yang bayar ke kasir: ${payer}
Pesan pengguna: """${text}"""
Perbarui pembagian sesuai pesan. Kata aku/saya/gue/gw = "Aku". Menu yang dibagi beberapa orang beri bobot sama; jika qty>1 dan orang mengambil jumlah berbeda, bobot = jumlah yang diambil. "semua"/"bareng" = semua orang. Pertahankan pembagian lama yang tidak disinggung. Cocokkan nama menu secara longgar.
Kembalikan HANYA JSON: {"people":[nama...],"assign":{"1":{"Nama":1}},"payer":nama|null,"reply":"satu kalimat konfirmasi singkat bahasa Indonesia santai"}`;
}

/** Ambil objek JSON dari teks model (boleh terbungkus ```json ... ``` atau kalimat). */
export function parseModelJSON(text) {
  const t = String(text ?? '').trim();
  try { return JSON.parse(t); } catch {}
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) { try { return JSON.parse(fence[1]); } catch {} }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  const e = new Error('Respons model bukan JSON');
  e.code = 'bad_model_output';
  throw e;
}

/** Ambil teks dari respons chat completion (content string atau array part). */
export function completionText(json) {
  const c = json?.choices?.[0]?.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('');
  // Bentuk Anthropic /v1/messages, berjaga-jaga
  if (Array.isArray(json?.content)) return json.content.map((p) => p?.text ?? '').join('');
  return '';
}

/** Ubah nilai apa pun menjadi angka uang, atau null. Menerima "28.000", "Rp 28.000", "12,50". */
export function toMoney(v, digits = 0) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? round(v, digits) : null;
  let s = String(v).replace(/[^\d.,-]/g, '');
  if (!s) return null;
  if (digits === 0) {
    // Mata uang tanpa desimal: buang semua pemisah, kecuali ",00"/".00" di akhir.
    s = s.replace(/[.,]00$/, '').replace(/[.,]/g, '');
  } else {
    const lastSep = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    if (lastSep >= 0 && s.length - lastSep - 1 <= digits) {
      s = s.slice(0, lastSep).replace(/[.,]/g, '') + '.' + s.slice(lastSep + 1);
    } else {
      s = s.replace(/[.,]/g, '');
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? round(n, digits) : null;
}
const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Validasi dan rapikan hasil ekstraksi model menjadi bentuk yang aman dipakai frontend.
 * Tidak pernah melempar error untuk data aneh; nilai yang tidak valid menjadi null + ditandai ragu.
 */
export function normalizeReceipt(raw, { defaultCurrency = 'IDR' } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const uncertain = new Set(Array.isArray(r.uncertain) ? r.uncertain.filter((f) => FIELDS.includes(f)) : []);

  let currency = typeof r.currency === 'string' && /^[A-Za-z]{3}$/.test(r.currency.trim()) ? r.currency.trim().toUpperCase() : null;
  if (!currency) { currency = defaultCurrency; uncertain.add('currency'); }
  const d = minorDigits(currency);

  const items = (Array.isArray(r.items) ? r.items : []).slice(0, 80).map((it) => {
    const qty = Math.max(1, Math.round(Number(it?.qty) || 1));
    const unit = toMoney(it?.unit_price, d);
    let total = toMoney(it?.total, d);
    let unsure = Boolean(it?.uncertain);
    if (total === null && unit !== null) { total = round(unit * qty, d); unsure = true; }
    if (unit !== null && total !== null && Math.abs(unit * qty - total) > 10 ** -d) unsure = true;
    return {
      name: String(it?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Item',
      qty,
      unit_price: unit,
      total: total === null ? 0 : Math.abs(total),
      uncertain: unsure || total === null,
    };
  }).filter((it) => it.total > 0 || it.uncertain);

  const money = (f) => {
    const v = toMoney(r[f], d);
    if (r[f] !== null && r[f] !== undefined && v === null) uncertain.add(f);
    return v === null ? null : Math.abs(v);
  };
  const out = {
    readable: r.readable !== false && items.length > 0,
    issue: ISSUES.includes(r.issue) ? r.issue : null,
    message: typeof r.message === 'string' ? r.message.slice(0, 240) : null,
    merchant: typeof r.merchant === 'string' && r.merchant.trim() ? r.merchant.trim().slice(0, 80) : null,
    date: typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && !Number.isNaN(Date.parse(r.date)) ? r.date : null,
    currency,
    items,
    subtotal: money('subtotal'),
    service: money('service'),
    tax: money('tax'),
    discount: money('discount'),
    total: money('total'),
  };
    // Service dihitung oleh kode dari tiap baris biaya layanan, masing-masing sekali.
  out.service_lines = (Array.isArray(r.service_lines) ? r.service_lines : []).slice(0, 10)
    .map((l) => ({ label: String(l?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Service', amount: Math.abs(toMoney(l?.amount, d) ?? 0) }))
    .filter((l) => l.amount > 0);
  if (out.service_lines.length) {
    const sum = round(out.service_lines.reduce((a, l) => a + l.amount, 0), d);
    if (out.service !== null && Math.abs(out.service - sum) > 10 ** -d) uncertain.add('service');
    out.service = sum;
  }
  if (r.readable === false && !out.issue) out.issue = 'unreadable';
  if (!items.length && !out.issue) out.issue = 'unreadable';
  if (!out.merchant) uncertain.add('merchant');
  if (!out.date) uncertain.add('date');
  out.uncertain = [...uncertain];
  out.checks = checkReceipt(out);
  return out;
}

/** Cek konsistensi angka: jumlah item vs subtotal, dan subtotal + biaya − diskon vs total. */
export function checkReceipt(b) {
  const d = minorDigits(b.currency || 'IDR');
  const tol = Math.max(1, b.items.length) * 10 ** -d + 1e-9; // toleransi pembulatan per baris
  const sumItems = round(b.items.reduce((a, it) => a + (it.total || 0), 0), d);
  const computed = round(sumItems + (b.service || 0) + (b.tax || 0) - (b.discount || 0), d);
  const itemsVsSubtotal = b.subtotal === null || b.subtotal === undefined ? 'unknown' : Math.abs(sumItems - b.subtotal) <= tol ? 'ok' : 'mismatch';
  // Pembulatan kasir (mis. ke Rp100) masih dianggap wajar
  const roundTol = Math.max(tol, d === 0 ? 100 : 0.05);
  const sumVsTotal = b.total === null || b.total === undefined ? 'unknown' : Math.abs(computed - b.total) <= roundTol ? 'ok' : 'mismatch';
  return { sum_items: sumItems, computed_total: computed, items_vs_subtotal: itemsVsSubtotal, sum_vs_total: sumVsTotal };
}

/** Body request multimodal format OpenAI chat completions (didukung InferHub). */
export function buildScanRequest({ model, imageBase64, mimeType = 'image/jpeg', scope = 'mula', maxTokens = 3000 }) {
  return {
    model,
    stream: false,
    max_tokens: maxTokens,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: scanPrompt(scope) },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
        ],
      },
    ],
  };
}

export function buildTextRequest({ model, prompt, maxTokens = 1500 }) {
  return { model, stream: false, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] };
}

/** Pesan error yang aman ditampilkan ke pengguna (tanpa detail key/provider). */
export function mapInferHubError(status, code) {
  if (status === 401) return { code: 'auth', status: 502, message: 'API key InferHub ditolak. Cek secret INFERHUB_API_KEY.' };
  if (status === 402) return { code: 'balance', status: 502, message: 'Saldo InferHub habis.' };
  if (status === 403) return { code: code === 'model_not_allowed_for_key' ? 'model_not_allowed' : 'key_scope', status: 502, message: 'Key InferHub tidak diizinkan memakai model ini.' };
  if (status === 404) return { code: 'model_not_found', status: 502, message: 'Model di INFERHUB_VISION_MODEL tidak ditemukan.' };
  if (status >= 500) return { code: 'upstream', status: 502, message: 'Layanan AI sedang bermasalah, coba lagi.' };
  if (status === 422) return { code: code === 'unsupported_modality' ? 'unsupported_modality' : 'unprocessable', status: 502, message: code === 'unsupported_modality' ? 'Model tidak menerima input gambar.' : 'Tidak ada provider yang bisa memproses permintaan ini.' };
  if (status === 429) return { code: 'rate_limited', status: 429, message: 'Terlalu banyak permintaan, coba lagi sebentar.' };
  return { code: 'upstream', status: 502, message: 'Layanan AI sedang bermasalah, coba lagi.' };
}

/** Panggil InferHub /v1/chat/completions. Melempar error {code,status,message} tanpa membawa isi request. */
export async function callInferHub({ apiKey, baseUrl = DEFAULT_BASE_URL, body, fetchImpl = fetch, timeoutMs = 60000 }) {
  let res;
  try {
    res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw Object.assign(new Error('network'), { code: e?.name === 'TimeoutError' ? 'upstream_timeout' : 'upstream_unreachable', status: 504, message: 'Layanan AI tidak merespons. Coba lagi sebentar.' });
  }
  let json = null;
  try { json = await res.json(); } catch {}
  if (!res.ok) {
    const m = mapInferHubError(res.status, json?.error?.code || json?.error?.type);
    throw Object.assign(new Error(m.code), m, { upstreamStatus: res.status });
  }
  return { json, text: completionText(json) };
}
