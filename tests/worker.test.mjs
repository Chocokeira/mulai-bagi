import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { toMoney, normalizeReceipt, parseModelJSON } from '../src/receipt.js';

const KEY = 'sk-airo-TEST-SECRET-KEY';
const IMG = Buffer.from('fake-jpeg-bytes-'.repeat(20)).toString('base64');
let calls, logs, origFetch, origLog;

function env(extra = {}) {
  return { ASSETS: { fetch: async () => new Response('<html>asset</html>') }, INFERHUB_API_KEY: KEY, INFERHUB_VISION_MODEL: 'vendor/vision-1', ...extra };
}
function reply(content, status = 200) {
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(status === 200 ? { choices: [{ message: { role: 'assistant', content } }] } : content), { status });
  };
}
const post = (path, body) => new Request('https://x.test' + path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  calls = []; logs = [];
  origFetch = globalThis.fetch; origLog = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  console.error = console.log;
});
afterEach(() => { globalThis.fetch = origFetch; console.log = origLog; });

test('halaman non-API dilayani dari ASSETS', async () => {
  const r = await worker.fetch(new Request('https://x.test/auth/callback?code=1'), env());
  assert.equal(await r.text(), '<html>asset</html>');
});

test('/api/scan meneruskan gambar ke InferHub sebagai image_url data URL', async () => {
  reply('```json\n{"readable":true,"merchant":"Cafe Mula","date":"2026-11-30","currency":"IDR","items":[{"name":"Kopi Susu","qty":2,"unit_price":28000,"total":56000}],"subtotal":56000,"service":2800,"tax":5880,"discount":null,"total":64680,"uncertain":[]}\n```');
  const r = await worker.fetch(post('/api/scan', { image: IMG, mimeType: 'image/png' }), env());
  assert.equal(r.status, 200);
  const { data } = await r.json();
  assert.equal(calls.length, 1);
  const c = calls[0];
  assert.equal(c.url, 'https://api.inferhub.dev/v1/chat/completions');
  assert.equal(c.init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(c.body.model, 'vendor/vision-1');
  const parts = c.body.messages[0].content;
  assert.equal(parts[0].type, 'text');
  assert.equal(parts[1].type, 'image_url');
  assert.equal(parts[1].image_url.url, `data:image/png;base64,${IMG}`);
  assert.equal(data.merchant, 'Cafe Mula');
  assert.equal(data.items[0].total, 56000);
  assert.equal(data.checks.sum_vs_total, 'ok');
});

test('log tidak memuat key, gambar, atau isi struk', async () => {
  reply('{"readable":true,"merchant":"Toko Rahasia","items":[{"name":"Barang Pribadi","qty":1,"total":5000}],"total":5000}');
  await worker.fetch(post('/api/scan', { image: IMG }), env());
  reply({ error: { code: 'model_not_allowed_for_key', message: 'nope' } }, 403);
  await worker.fetch(post('/api/scan', { image: IMG }), env());
  const all = logs.join('\n');
  assert.ok(logs.length >= 2);
  for (const secret of [KEY, IMG.slice(0, 40), 'Toko Rahasia', 'Barang Pribadi']) assert.ok(!all.includes(secret), `log bocor: ${secret}`);
});

test('error InferHub dipetakan ke pesan aman', async () => {
  reply({ error: { code: 'model_not_allowed_for_key', message: 'x' } }, 403);
  let r = await worker.fetch(post('/api/scan', { image: IMG }), env());
  assert.equal(r.status, 502);
  assert.equal((await r.json()).error.code, 'model_not_allowed');
  reply({ error: { code: 'unsupported_modality', message: 'x' } }, 422);
  r = await worker.fetch(post('/api/scan', { image: IMG }), env());
  assert.equal((await r.json()).error.code, 'unsupported_modality');
  reply({ error: { message: 'bad key' } }, 401);
  r = await worker.fetch(post('/api/scan', { image: IMG }), env());
  const body = await r.json();
  assert.equal(body.error.code, 'auth');
  assert.ok(!JSON.stringify(body).includes(KEY));
});

test('tanpa key/model: 503 not_configured, tanpa memanggil InferHub', async () => {
  reply('{}');
  const r = await worker.fetch(post('/api/scan', { image: IMG }), env({ INFERHUB_VISION_MODEL: '' }));
  assert.equal(r.status, 503);
  assert.equal(calls.length, 0);
});

test('gambar tidak valid ditolak 400', async () => {
  reply('{}');
  const r = await worker.fetch(post('/api/scan', { image: 'not base64!!' }), env());
  assert.equal(r.status, 400);
  assert.equal(calls.length, 0);
});

test('/api/config tidak membocorkan key InferHub', async () => {
  const r = await worker.fetch(new Request('https://x.test/api/config'), env({ SUPABASE_URL: 'https://p.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' }));
  const t = await r.text();
  assert.ok(!t.includes(KEY));
  assert.deepEqual(JSON.parse(t), { scope: 'mula', ai: true, supabase: { url: 'https://p.supabase.co', publishableKey: 'sb_publishable_x' } });
});

test('foto buram: readable false + pesan jelas', async () => {
  reply('{"readable":false,"issue":"blurry","message":"Fotonya buram, coba foto ulang lebih dekat.","items":[]}');
  const { data } = await (await worker.fetch(post('/api/scan', { image: IMG }), env())).json();
  assert.equal(data.readable, false);
  assert.equal(data.issue, 'blurry');
  assert.match(data.message, /buram/);
});

test('respons model bukan JSON → 502 bad_model_output', async () => {
  reply('Maaf, saya tidak bisa membaca gambar ini.');
  const r = await worker.fetch(post('/api/scan', { image: IMG }), env());
  assert.equal(r.status, 502);
  assert.equal((await r.json()).error.code, 'bad_model_output');
});

test('/api/assign mengirim prompt teks ke model', async () => {
  reply('{"people":["Aku","Budi"],"assign":{"1":{"Aku":1}},"payer":"Aku","reply":"Oke"}');
  const r = await worker.fetch(post('/api/assign', { items: [{ name: 'Kopi', qty: 1, total: 20000 }], people: ['Aku'], assign: [{}], payer: 'Aku', text: 'kopi punyaku' }), env());
  assert.equal(r.status, 200);
  assert.equal(typeof calls[0].body.messages[0].content, 'string');
  assert.match(calls[0].body.messages[0].content, /kopi punyaku/);
});

test('toMoney mengerti format rupiah dan desimal', () => {
  assert.equal(toMoney('Rp 28.000', 0), 28000);
  assert.equal(toMoney('1.234.500', 0), 1234500);
  assert.equal(toMoney('28.000,00', 0), 28000);
  assert.equal(toMoney('12.50', 2), 12.5);
  assert.equal(toMoney('12,50', 2), 12.5);
  assert.equal(toMoney('1,234.56', 2), 1234.56);
  assert.equal(toMoney(null, 0), null);
  assert.equal(toMoney('abc', 0), null);
});

test('normalizeReceipt menandai nilai ragu dan selisih total', () => {
  const r = normalizeReceipt({ items: [{ name: 'A', qty: 2, unit_price: 10000, total: 25000 }, { name: 'B', qty: 1, total: '15.000' }], subtotal: 40000, total: 50000 });
  assert.equal(r.items[0].uncertain, true); // 2 x 10.000 ≠ 25.000
  assert.equal(r.items[1].total, 15000);
  assert.equal(r.checks.items_vs_subtotal, 'ok');
  assert.equal(r.checks.sum_vs_total, 'mismatch');
  assert.ok(r.uncertain.includes('merchant'));
  assert.equal(r.currency, 'IDR');
});

test('parseModelJSON menerima JSON di dalam teks', () => {
  assert.deepEqual(parseModelJSON('Berikut hasilnya: {"a":1} semoga membantu'), { a: 1 });
});

test('Service Charge dan Biaya Layanan terpisah: dijumlah masing-masing sekali', () => {
  const r = normalizeReceipt({
    merchant: 'Resto Uji', currency: 'IDR',
    items: [{ name: 'Nasi', qty: 1, total: 100000 }],
    subtotal: 100000,
    service_lines: [{ label: 'Service Charge 5%', amount: '5.000' }, { label: 'Biaya Layanan', amount: 2000 }],
    service: 7000, tax: 10700, total: 117700,
  });
  assert.equal(r.service, 7000);
  assert.deepEqual(r.service_lines.map((l) => l.amount), [5000, 2000]);
  assert.ok(!r.uncertain.includes('service'));
  assert.equal(r.checks.sum_vs_total, 'ok');
  const w = normalizeReceipt({ items: [{ name: 'A', qty: 1, total: 100000 }], service_lines: [{ label: 'Service Charge', amount: 5000 }, { label: 'Biaya Layanan', amount: 2000 }], service: 5000 });
  assert.equal(w.service, 7000);
  assert.ok(w.uncertain.includes('service'));
});

test('prompt scope any tidak menyebut Cafe Mula', async () => {
  const { scanPrompt } = await import('../src/receipt.js');
  assert.ok(!/mula/i.test(scanPrompt('any')));
  assert.match(scanPrompt('any'), /Biaya Layanan/);
});

test('model utama timeout/5xx → otomatis pakai model cadangan', async () => {
  const seen = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body); seen.push(body.model);
    if (body.model === 'a/down') return new Response(JSON.stringify({ error: { message: 'down' } }), { status: 503 });
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"readable":true,"merchant":"Kedai","items":[{"name":"Teh","qty":1,"total":5000}],"total":5000}' } }] }), { status: 200 });
  };
  const r = await worker.fetch(post('/api/scan', { image: IMG }), env({ INFERHUB_VISION_MODEL: 'a/down, b/up' }));
  assert.equal(r.status, 200);
  assert.deepEqual(seen, ['a/down', 'b/up']);
  assert.equal((await r.json()).data.merchant, 'Kedai');
  assert.ok(logs.some((l) => l.includes('"attempt":0') && l.includes('upstream:503')));
});

test('timeout per model memakai INFERHUB_TIMEOUT_MS lalu pindah ke cadangan', async () => {
  const seen = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body); seen.push(body.model);
    if (body.model === 'a/slow') {
      return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('t'), { name: 'TimeoutError' }))));
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"readable":true,"items":[{"name":"Teh","qty":1,"total":5000}],"total":5000}' } }] }), { status: 200 });
  };
  const t0 = Date.now();
  const keep = setInterval(() => {}, 1000); // timer AbortSignal.timeout tidak menahan event loop
  const r = await worker.fetch(post('/api/scan', { image: IMG }), env({ INFERHUB_VISION_MODEL: 'a/slow,b/fast', INFERHUB_TIMEOUT_MS: '5000' })).finally(() => clearInterval(keep));
  assert.equal(r.status, 200);
  assert.deepEqual(seen, ['a/slow', 'b/fast']);
  assert.ok(Date.now() - t0 < 8000);
});

test('key ditolak (401) tidak dicoba ulang ke model lain', async () => {
  const seen = [];
  globalThis.fetch = async (url, init) => { seen.push(JSON.parse(init.body).model); return new Response('{}', { status: 401 }); };
  const r = await worker.fetch(post('/api/scan', { image: IMG }), env({ INFERHUB_VISION_MODEL: 'a/x,b/y' }));
  assert.equal(r.status, 502);
  assert.deepEqual(seen, ['a/x']);
});

test('/api/health menampilkan model utama dan cadangan', async () => {
  const r = await worker.fetch(new Request('https://x.test/api/health'), env({ INFERHUB_VISION_MODEL: 'a/one,b/two' }));
  const j = await r.json();
  assert.equal(j.model, 'a/one');
  assert.deepEqual(j.fallback, ['b/two']);
});
