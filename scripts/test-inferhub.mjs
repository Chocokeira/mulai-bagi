#!/usr/bin/env node
// Tes nyata InferHub untuk pembacaan struk.
//
//   npm run test:inferhub                     # daftar model + uji INFERHUB_VISION_MODEL (atau 3 kandidat pertama)
//   npm run test:inferhub -- --list           # hanya daftar model vision yang tersedia untuk key-mu
//   npm run test:inferhub -- --model <id>     # uji model tertentu (boleh diulang)
//   npm run test:inferhub -- --scope mula     # pakai prompt mode Cafe Mula (default: any)
//
// Key dibaca dari INFERHUB_API_KEY (.dev.vars atau environment). Key tidak pernah dicetak.
// Hasil mentah disimpan di test-results/ (tanpa key dan tanpa gambar).
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BASE_URL, buildScanRequest, callInferHub, normalizeReceipt, parseModelJSON, buildTextRequest,
} from '../src/receipt.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(here, 'fixtures');
const args = process.argv.slice(2);
const opt = (name) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : [])).filter(Boolean);
const has = (name) => args.includes(name);

const KEY = process.env.INFERHUB_API_KEY || '';
const BASE = (process.env.INFERHUB_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
const SCOPE = opt('--scope')[0] || 'any';
const MAX = Number(opt('--max')[0] || 3);

const c = { g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m` };
const pad = (s, n) => String(s).padEnd(n).slice(0, n);

if (!KEY) {
  console.error(c.r('INFERHUB_API_KEY belum diisi.') + ' Salin .dev.vars.example menjadi .dev.vars lalu isi key-nya, atau jalankan:\n  INFERHUB_API_KEY=sk-airo-... npm run test:inferhub');
  process.exit(2);
}

// ---------- 1. Daftar model ----------
console.log(c.b(`\n1) GET ${BASE}/v1/models (Bearer)`));
const mres = await fetch(`${BASE}/v1/models`, { headers: { Authorization: `Bearer ${KEY}` } });
const mjson = await mres.json().catch(() => null);
console.log(`   HTTP ${mres.status}`);
if (!mres.ok) {
  console.error(c.r(`   Gagal mengambil model: ${JSON.stringify(mjson?.error ?? mjson)}`));
  console.error('   401 = key salah; 403 insufficient_key_scope = key bukan key inference.');
  process.exit(1);
}
const models = Array.isArray(mjson?.data) ? mjson.data : [];
const isVision = (m) => String(m.modality || '').split(/[,+\s]+/).includes('image') && (!m.output_modality || m.output_modality === 'text');
const vision = models.filter(isVision);
console.log(`   ${models.length} model tersedia untuk key ini, ${vision.length} menerima gambar dan mengeluarkan teks:`);
for (const m of vision) {
  const p = m.pricing ? `in $${m.pricing.min_ask_in ?? m.pricing.official_in}/M, out $${m.pricing.min_ask_out ?? m.pricing.official_out}/M` : '';
  console.log(`   - ${pad(m.id, 44)} modality=${pad(m.modality, 12)} ${p}`);
}
if (has('--list')) process.exit(0);

let targets = opt('--model');
if (!targets.length && process.env.INFERHUB_VISION_MODEL) targets = [process.env.INFERHUB_VISION_MODEL];
if (!targets.length) targets = vision.slice(0, MAX).map((m) => m.id);
if (!targets.length) {
  console.error(c.r('\nTidak ada model vision untuk key ini.') + ' Kemungkinan: allowlist key membatasi model. Cek pengaturan key di dashboard InferHub.');
  process.exit(1);
}
for (const t of targets) {
  if (!models.some((m) => m.id === t)) console.log(c.y(`   ! "${t}" tidak ada di /v1/models untuk key ini (cek penulisan ID atau allowlist key).`));
  else if (!vision.some((m) => m.id === t)) console.log(c.y(`   ! "${t}" tidak mencantumkan input image di field modality.`));
}

// ---------- 2. Sampel ----------
const files = (await readdir(FIX)).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
if (!files.length) {
  console.error(c.r('\nBelum ada gambar sampel.') + ' Jalankan dulu: npm run fixtures  (butuh Python 3 + Pillow: pip install pillow).\nKamu juga boleh menaruh foto struk asli yang sudah disamarkan di scripts/fixtures/, beserta file .json jawaban yang benar.');
  process.exit(2);
}
const samples = [];
for (const f of files) {
  const base = f.replace(/\.[^.]+$/, '');
  let expected = null;
  try { expected = JSON.parse(await readFile(path.join(FIX, base + '.json'), 'utf8')); } catch {}
  const ext = f.split('.').pop().toLowerCase();
  samples.push({ name: base, mime: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg', b64: (await readFile(path.join(FIX, f))).toString('base64'), expected });
}

// ---------- 3. Penilaian ----------
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const near = (a, b) => (a === null || a === undefined ? b === null || b === undefined : b !== null && b !== undefined && Math.abs(a - b) < 0.5);
function grade(got, exp) {
  if (!exp) return { pass: null, rows: [['(tanpa expected)', '-', '-']] };
  if (exp.expect_unreadable) {
    const ok = got.readable === false || Boolean(got.issue) || got.total === null || got.uncertain.includes('total');
    return { pass: ok, rows: [['tidak mengarang total', ok ? 'ya' : 'TIDAK', `readable=${got.readable} issue=${got.issue} total=${got.total}`], ['pesan', got.message ? 'ada' : 'kosong', got.message || '']] };
  }
  const rows = [];
  const chk = (label, ok, detail) => rows.push([label, ok ? 'ok' : 'SALAH', detail]);
  chk('readable', got.readable === true, String(got.readable));
  const gm = norm(got.merchant), em = norm(exp.merchant);
  chk('merchant', gm.length > 3 && (gm.includes(em) || em.includes(gm)), `${got.merchant} | ${exp.merchant}`);
  chk('date', got.date === exp.date, `${got.date} | ${exp.date}`);
  chk('currency', got.currency === exp.currency, `${got.currency} | ${exp.currency}`);
  chk('jumlah item', got.items.length === exp.items.length, `${got.items.length} | ${exp.items.length}`);
  exp.items.forEach((e, i) => {
    const g = got.items.find((x) => norm(x.name).includes(norm(e.name).slice(0, 6))) || got.items[i];
    chk(`item ${e.name}`, Boolean(g) && g.qty === e.qty && near(g.total, e.total), g ? `${g.qty}x ${g.total} | ${e.qty}x ${e.total}` : 'tidak ada');
  });
  for (const f of ['subtotal', 'service', 'tax', 'discount', 'total']) {
    // null yang diharapkan juga boleh dijawab 0
    const ok = near(got[f], exp[f]) || (exp[f] === null && got[f] === 0);
    chk(f, ok, `${got[f]} | ${exp[f]}`);
  }
  return { pass: rows.every((r) => r[1] === 'ok'), rows };
}

// ---------- 4. Jalankan ----------
const report = { at: new Date().toISOString(), base: BASE, endpoint: '/v1/chat/completions', scope: SCOPE, models: {} };
let anyPass = false;
for (const model of targets) {
  console.log(c.b(`\n2) Model ${model}  (POST ${BASE}/v1/chat/completions, image_url data URL, scope=${SCOPE})`));
  const res = { samples: {}, passed: 0, total: 0 };
  report.models[model] = res;
  for (const s of samples) {
    const t0 = Date.now();
    const entry = { ms: 0 };
    try {
      const { json, text } = await callInferHub({ apiKey: KEY, baseUrl: BASE, body: buildScanRequest({ model, imageBase64: s.b64, mimeType: s.mime, scope: SCOPE }), timeoutMs: 120000 });
      entry.ms = Date.now() - t0;
      entry.usage = json?.usage ?? null;
      entry.raw_text = text;
      let parsed;
      try { parsed = parseModelJSON(text); } catch { entry.error = 'bad_model_output'; }
      if (parsed) {
        entry.normalized = normalizeReceipt(parsed);
        const g = grade(entry.normalized, s.expected);
        entry.pass = g.pass;
        entry.rows = g.rows;
      }
    } catch (e) {
      entry.ms = Date.now() - t0;
      entry.error = `${e.code || 'error'} (HTTP ${e.upstreamStatus ?? '-'}) ${e.message || ''}`;
    }
    res.samples[s.name] = entry;
    if (entry.pass !== null && entry.pass !== undefined) { res.total++; if (entry.pass) res.passed++; }
    const head = entry.error ? c.r(`ERROR ${entry.error}`) : entry.pass ? c.g('LULUS') : entry.pass === false ? c.r('GAGAL') : c.y('tanpa penilaian');
    console.log(`   ${pad(s.name, 22)} ${head}  ${(entry.ms / 1000).toFixed(1)}s${entry.usage?.cost ? `  $${entry.usage.cost}` : ''}`);
    for (const r of entry.rows || []) if (r[1] !== 'ok') console.log(`      ${pad(r[0], 26)} ${r[1].padEnd(6)} ${r[2]}`);
  }

  // Diagnosis bila request gambar gagal total
  const errs = Object.values(res.samples).filter((x) => x.error);
  if (errs.length === samples.length) {
    console.log(c.y('   Semua request gambar gagal. Diagnosis:'));
    try {
      await callInferHub({ apiKey: KEY, baseUrl: BASE, body: buildTextRequest({ model, prompt: 'Balas hanya: {"ok":true}', maxTokens: 20 }) });
      console.log('   - Request TEKS ke model yang sama BERHASIL → masalah ada di input gambar (format request atau model tidak mendukung gambar).');
      res.diagnosis = 'image_input';
    } catch (e) {
      console.log(`   - Request TEKS juga gagal (${e.code}, HTTP ${e.upstreamStatus ?? '-'}) → masalah di izin key, saldo, atau ketersediaan model, bukan format gambar.`);
      res.diagnosis = `text_also_failed:${e.code}`;
    }
  }
  const ok = res.total > 0 && res.passed === res.total;
  anyPass ||= ok;
  console.log(`   Hasil: ${res.passed}/${res.total} sampel lulus ${ok ? c.g('→ model LOLOS') : c.r('→ model BELUM lolos')}`);
}

await mkdir(path.join(here, '..', 'test-results'), { recursive: true });
const out = path.join(here, '..', 'test-results', `inferhub-${report.at.replace(/[:.]/g, '-')}.json`);
await writeFile(out, JSON.stringify(report, null, 2));
console.log(`\nLaporan lengkap (respons mentah model, tanpa key/gambar): ${path.relative(process.cwd(), out)}`);
console.log(anyPass ? c.g('Minimal satu model lolos. Isi INFERHUB_VISION_MODEL dengan ID tersebut.') : c.r('Belum ada model yang lolos semua sampel.'));
process.exit(anyPass ? 0 : 1);
