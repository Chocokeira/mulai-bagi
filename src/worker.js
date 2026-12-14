// Cloudflare Worker: menyajikan frontend dari ./public dan endpoint /api/*.
// Key InferHub hanya ada di sini (secret INFERHUB_API_KEY). Log tidak pernah berisi key, gambar, atau isi struk.
import {
  DEFAULT_BASE_URL, assignPrompt, buildScanRequest, buildTextRequest, callInferHub, normalizeReceipt, parseModelJSON,
} from './receipt.js';

const MAX_IMAGE_B64 = 7_000_000; // ±5 MB gambar
const IMG_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const str = (v, n) => String(v ?? '').slice(0, n);

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const err = (status, code, message) => json({ error: { code, message } }, status);

const models = (v) => String(v || '').split(',').map((m) => m.trim()).filter(Boolean).slice(0, 4);
const clampMs = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 5_000 ? Math.min(n, 90_000) : d; };
// Cloudflare memutus respons di atas ±100 dtk, jadi total semua percobaan dibatasi 90 dtk.
const TOTAL_BUDGET_MS = 90_000;
// Error yang layak dicoba ulang dengan model cadangan. auth/balance tidak: key yang sama pasti gagal lagi.
const FALLBACK_CODES = new Set(['upstream_timeout', 'upstream_unreachable', 'upstream', 'model_not_found', 'model_not_allowed', 'key_scope', 'unsupported_modality', 'unprocessable', 'no_provider', 'rate_limited', 'bad_model_output']);

function cfg(env) {
  return {
    apiKey: env.INFERHUB_API_KEY || '',
    baseUrl: env.INFERHUB_BASE_URL || DEFAULT_BASE_URL,
    // Boleh beberapa model dipisah koma: model pertama dipakai dulu, sisanya cadangan bila gagal/timeout.
    visionModels: models(env.INFERHUB_VISION_MODEL),
    textModels: models(env.INFERHUB_TEXT_MODEL).length ? models(env.INFERHUB_TEXT_MODEL) : models(env.INFERHUB_VISION_MODEL),
    attemptMs: clampMs(env.INFERHUB_TIMEOUT_MS, 45_000),
    scope: env.RECEIPT_SCOPE === 'any' ? 'any' : 'mula',
    supabaseUrl: env.SUPABASE_URL || '',
    supabaseKey: env.SUPABASE_PUBLISHABLE_KEY || '',
  };
}

// Pembatas sederhana per isolate, plus binding Rate Limiting Cloudflare bila dipasang (RATE_LIMITER).
const hits = new Map();
async function limited(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (env.RATE_LIMITER?.limit) {
    try { const { success } = await env.RATE_LIMITER.limit({ key: ip }); if (!success) return true; } catch {}
  }
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60_000);
  if (list.length >= 40) return true;
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 2000) hits.clear();
  return false;
}

function log(route, status, code, started) {
  // Sengaja hanya metadata.
  console.log(JSON.stringify({ route, status, code: code || null, ms: Date.now() - started }));
}

/** Panggil model satu per satu sampai ada jawaban yang bisa diproses. parse() boleh melempar bad_model_output. */
async function withFallback(route, c, list, makeBody, parse) {
  const started = Date.now();
  let last;
  for (let i = 0; i < list.length; i++) {
    const left = TOTAL_BUDGET_MS - (Date.now() - started);
    if (left < 5_000) break;
    const t0 = Date.now();
    try {
      const { text } = await callInferHub({ apiKey: c.apiKey, baseUrl: c.baseUrl, body: makeBody(list[i]), timeoutMs: Math.min(c.attemptMs, left) });
      const out = parse(text);
      if (i > 0) logAttempt(route, i, list[i], 'ok', t0);
      return out;
    } catch (e) {
      last = e;
      logAttempt(route, i, list[i], e?.upstreamStatus ? `${e.code}:${e.upstreamStatus}` : e?.code || 'error', t0);
      if (!FALLBACK_CODES.has(e?.code)) throw e;
    }
  }
  throw last || Object.assign(new Error('upstream_timeout'), { code: 'upstream_timeout', status: 504, message: 'Layanan AI tidak merespons. Coba lagi sebentar.' });
}
function logAttempt(route, attempt, model, code, t0) {
  // Hanya metadata: route, urutan percobaan, ID model (bukan rahasia), kode, durasi.
  console.log(JSON.stringify({ route, attempt, model, code, ms: Date.now() - t0 }));
}
const badOutput = (message) => Object.assign(new Error('bad_model_output'), { code: 'bad_model_output', status: 502, message });

async function readJSON(request, limitBytes) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > limitBytes) return null;
  const text = await request.text();
  if (text.length > limitBytes) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function scan(request, env, c) {
  const body = await readJSON(request, MAX_IMAGE_B64 + 10_000);
  const image = body?.image;
  if (typeof image !== 'string' || !image || image.length > MAX_IMAGE_B64 || !/^[A-Za-z0-9+/]+=*$/.test(image)) {
    return err(400, 'bad_image', 'Gambar tidak valid atau terlalu besar.');
  }
  const mimeType = IMG_TYPES.includes(body.mimeType) ? body.mimeType : 'image/jpeg';
  const raw = await withFallback('/api/scan', c, c.visionModels,
    (model) => buildScanRequest({ model, imageBase64: image, mimeType, scope: c.scope }),
    (text) => { try { return parseModelJSON(text); } catch { throw badOutput('Hasil baca struk tidak bisa diproses. Coba foto ulang.'); } });
  return json({ data: normalizeReceipt(raw, { defaultCurrency: str(body.defaultCurrency, 3).toUpperCase() || 'IDR' }) });
}

async function assign(request, env, c) {
  const b = await readJSON(request, 60_000);
  if (!b || !Array.isArray(b.items) || !b.items.length || b.items.length > 80 || typeof b.text !== 'string' || !b.text.trim()) {
    return err(400, 'bad_request', 'Data tidak valid.');
  }
  const items = b.items.map((it) => ({ name: str(it?.name, 60), qty: Math.max(1, Number(it?.qty) || 1), total: Number(it?.total) || 0 }));
  const people = (Array.isArray(b.people) ? b.people : []).slice(0, 30).map((p) => str(p, 30));
  const asg = items.map((_, i) => {
    const o = Array.isArray(b.assign) && b.assign[i] && typeof b.assign[i] === 'object' ? b.assign[i] : {};
    return Object.fromEntries(Object.entries(o).slice(0, 30).map(([k, v]) => [str(k, 30), Number(v) || 0]));
  });
  const prompt = assignPrompt({ items, people, assign: asg, payer: str(b.payer, 30) || 'Aku', selfName: str(b.selfName, 40), text: str(b.text, 1500) });
  const data = await withFallback('/api/assign', c, c.textModels,
    (model) => buildTextRequest({ model, prompt }),
    (text) => { try { return parseModelJSON(text); } catch { throw badOutput('Jawaban AI tidak bisa diproses.'); } });
  return json({ data });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const started = Date.now();
    const c = cfg(env);
    const route = url.pathname;
    try {
      if (route === '/api/config' && request.method === 'GET') {
        return json({
          scope: c.scope,
          ai: Boolean(c.apiKey && c.visionModels.length),
          supabase: c.supabaseUrl && c.supabaseKey ? { url: c.supabaseUrl, publishableKey: c.supabaseKey } : null,
        });
      }
      if (route === '/api/health' && request.method === 'GET') {
        return json({ ok: true, ai: Boolean(c.apiKey && c.visionModels.length), model: c.visionModels[0] || null, fallback: c.visionModels.slice(1), scope: c.scope });
      }
      if ((route === '/api/scan' || route === '/api/assign') && request.method === 'POST') {
        if (!c.apiKey || !(route === '/api/scan' ? c.visionModels : c.textModels).length) {
          log(route, 503, 'not_configured', started);
          return err(503, 'not_configured', 'Fitur AI belum dikonfigurasi (INFERHUB_API_KEY / INFERHUB_VISION_MODEL).');
        }
        if (await limited(request, env)) { log(route, 429, 'rate_limited', started); return err(429, 'rate_limited', 'Terlalu banyak permintaan, coba lagi nanti.'); }
        const res = route === '/api/scan' ? await scan(request, env, c) : await assign(request, env, c);
        log(route, res.status, null, started);
        return res;
      }
      return err(404, 'not_found', 'Endpoint tidak ditemukan.');
    } catch (e) {
      const status = e?.status || 500;
      const code = e?.code || 'internal';
      log(route, status, e?.upstreamStatus ? `${code}:${e.upstreamStatus}` : code, started);
      return err(status, code, e?.code ? e.message : 'Terjadi kesalahan di server.');
    }
  },
};
