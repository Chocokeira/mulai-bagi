import { minorDigits, toMoney, fmtNum, fmtMoney, billTotals, checkBill, computeSplit, roundTo } from './split.js';

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONL = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const fdate = (s) => { const [y, m, d] = String(s || today()).split('-'); return (+d) + ' ' + MON[(+m) - 1] + ' ' + y; };
const SELFW = ['aku', 'saya', 'gue', 'gw', 'me', 'ane'];
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const CURRENCIES = ['IDR', 'SGD', 'MYR', 'USD', 'EUR', 'JPY', 'THB', 'AUD'];
const toInt = (v) => parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10) || 0;

/* ---------- konfigurasi dari Worker ---------- */
let CFG = { scope: 'mula', ai: false, supabase: null };
try {
  const r = await fetch('/api/config', { cache: 'no-store' });
  if (r.ok) { const j = await r.json(); CFG = { ...CFG, ...j }; }
} catch {}
const ANY = CFG.scope === 'any';
const T = (mula, any) => (ANY ? any : mula);
if (ANY) document.querySelectorAll('[data-any]').forEach((el) => { el.textContent = el.dataset.any; });
const DEFAULT_MERCHANT = T('Cafe Mula', '');

/* ---------- penyimpanan lokal (profil & rekening, plus catatan lama) ---------- */
const LS = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
let PROF = { name: '', accounts: [], def: '' };
let LOCAL_EXP = [];
function loadLocal() {
  const p = LS.get('mula.prof', {});
  PROF = { name: String(p?.name || ''), accounts: Array.isArray(p?.accounts) ? p.accounts : [], def: String(p?.def || '') };
  const e = LS.get('mula.exp', []);
  LOCAL_EXP = Array.isArray(e) ? e : [];
}
const saveProf = () => { LS.set('mula.prof', PROF); renderAll(); };
const saveLocalExp = () => { LS.set('mula.exp', LOCAL_EXP); };
window.addEventListener('storage', (e) => { if (e.key && e.key.startsWith('mula.')) { loadLocal(); renderAll(); } });
const selfName = () => PROF.name.trim() || 'Aku';
const norm = (n) => {
  n = String(n || '').trim().replace(/\s+/g, ' ').slice(0, 30); if (!n) return '';
  const l = n.toLowerCase(); const pn = PROF.name.trim().toLowerCase();
  if (SELFW.includes(l) || (pn && (l === pn || l === pn.split(' ')[0]))) return 'Aku';
  return n.charAt(0).toUpperCase() + n.slice(1);
};
const shown = (n) => (n === 'Aku' ? selfName() : n);

/* ---------- akun (Supabase) ---------- */
const CLOUD = Boolean(CFG.supabase);
let SB = null, USER = null, AUTH_READY = !CLOUD, AUTH_MSG = '', LINK_SENT = '';
let EXP = [], EXP_STATE = 'idle', EXP_ERR = '';

function toast(text) {
  const t = $('#toast'); if (!t) return;
  t.textContent = text; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 5000);
}

async function initAuth() {
  if (!CLOUD) return;
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    SB = createClient(CFG.supabase.url, CFG.supabase.publishableKey, {
      auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true },
    });
  } catch {
    AUTH_MSG = 'Modul login gagal dimuat. Periksa koneksi lalu muat ulang halaman.';
    AUTH_READY = true; renderAll(); return;
  }
  const onCallback = location.pathname === '/auth/callback';
  const q = new URLSearchParams(location.search);
  const { data } = await SB.auth.getSession(); // menukar ?code= menjadi sesi (PKCE)
  if (onCallback) {
    const err = q.get('error_description') || new URLSearchParams(location.hash.slice(1)).get('error_description');
    if (err) AUTH_MSG = 'Login gagal: ' + err + '. Kirim ulang link masuk.';
    else if (!data.session) AUTH_MSG = 'Link masuk tidak valid atau sudah kedaluwarsa. Buka link di browser yang sama dengan tempat kamu memintanya, atau kirim ulang.';
    const back = LS.get('mula.returnHash', '#pengeluaran');
    history.replaceState(null, '', '/' + (/^#[a-z]+$/.test(back) ? back : '#pengeluaran'));
    route();
  }
  AUTH_READY = true;
  await setUser(data.session?.user || null);
  SB.auth.onAuthStateChange((_ev, session) => { setUser(session?.user || null); });
}

async function setUser(u) {
  const changed = (u?.id || null) !== (USER?.id || null);
  USER = u;
  if (changed) {
    EXP = []; EXP_STATE = 'idle';
    if (USER) { await loadCloud(); await processPending(); }
  }
  renderAll();
}

async function sendLink(email) {
  if (!SB) return;
  LS.set('mula.returnHash', location.hash || '#pengeluaran');
  AUTH_MSG = ''; LINK_SENT = '';
  const { error } = await SB.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + '/auth/callback' } });
  if (error) AUTH_MSG = error.status === 429 ? 'Terlalu sering meminta link. Tunggu sebentar lalu coba lagi.' : 'Gagal mengirim link: ' + error.message;
  else LINK_SENT = email;
  renderAll();
}

async function loadCloud() {
  if (!SB || !USER) return;
  EXP_STATE = 'loading'; renderExp();
  const { data, error } = await SB.from('expenses')
    .select('id,client_ref,spent_on,title,amount,currency,owed_amount,settled,created_at')
    .order('spent_on', { ascending: false }).order('created_at', { ascending: false }).limit(2000);
  if (error) { EXP_STATE = 'error'; EXP_ERR = error.message; renderExp(); return; }
  EXP = data.map((r) => ({ key: r.id, ref: r.client_ref, date: r.spent_on, title: r.title, amount: Number(r.amount) || 0, currency: r.currency || 'IDR', owed: Number(r.owed_amount) || 0, settled: !!r.settled, createdAt: Date.parse(r.created_at) || 0 }));
  EXP_STATE = 'ready';
}

/** Simpan jatah pribadi. Idempoten: client_ref sama → baris yang sama diperbarui. */
async function saveShare(rec) {
  if (!CLOUD) {
    const i = LOCAL_EXP.findIndex((e) => e.id === rec.ref);
    const prev = i >= 0 ? LOCAL_EXP[i] : null;
    const row = { id: rec.ref, date: rec.date, amount: rec.amount, currency: rec.currency, note: rec.title, items: rec.items || [], people: rec.people || 0, billTotal: rec.billTotal || 0, paidByMe: rec.owed > 0, owed: rec.owed, settled: prev ? !!prev.settled : false, createdAt: prev?.createdAt || Date.now() };
    if (i >= 0) LOCAL_EXP[i] = row; else LOCAL_EXP.push(row);
    saveLocalExp(); renderAll();
    return { ok: true, where: 'perangkat ini' };
  }
  if (!USER) { LS.set('mula.pending', rec); return { ok: false, login: true }; }
  const { error } = await SB.from('expenses').upsert({
    user_id: USER.id, client_ref: rec.ref, spent_on: rec.date, title: rec.title.slice(0, 120) || 'Split bill',
    amount: rec.amount, currency: rec.currency, owed_amount: rec.owed,
  }, { onConflict: 'user_id,client_ref' });
  if (error) return { ok: false, error: error.message };
  await loadCloud(); renderAll();
  return { ok: true, where: 'akunmu' };
}

async function processPending() {
  const p = LS.get('mula.pending', null);
  if (!p || !USER) return;
  const r = await saveShare(p);
  if (r.ok) { LS.del('mula.pending'); toast(`Jatahmu ${fmtMoney(p.amount, p.currency)} di ${p.title} tersimpan ke akunmu.`); markResultSaved(p.ref); }
}

async function importLocal() {
  if (!USER || !LOCAL_EXP.length) return;
  const rows = LOCAL_EXP.filter((e) => e && typeof e.date === 'string').map((e) => ({
    user_id: USER.id, client_ref: String(e.id).slice(0, 64).padEnd(6, '0'), spent_on: e.date, title: String(e.note || 'Cafe Mula').slice(0, 120),
    amount: Number(e.amount) || 0, currency: e.currency || 'IDR', owed_amount: Number(e.owed) || 0, settled: !!e.settled,
  }));
  const { error } = await SB.from('expenses').upsert(rows, { onConflict: 'user_id,client_ref' });
  if (error) { toast('Gagal memindahkan catatan: ' + error.message); return; }
  LOCAL_EXP = []; saveLocalExp(); await loadCloud(); renderAll();
  toast(`${rows.length} catatan dipindahkan ke akunmu.`);
}

function accountBox(compact = false) {
  if (!CLOUD) return '';
  if (!AUTH_READY) return '<p class="note">Memeriksa login…</p>';
  if (USER) return `<div class="acct"><span>Masuk sebagai <b>${esc(USER.email || 'akunmu')}</b></span><button class="btn sm" data-auth="out">Keluar</button></div>`;
  return `<form class="acct-form" data-auth="form">
   ${compact ? '' : '<p class="note" style="margin:0 0 8px">Masuk dengan email. Kami kirim link sekali pakai, tanpa kata sandi.</p>'}
   <div class="addp"><input type="email" name="email" required placeholder="email@kamu.com" aria-label="Email" autocomplete="email"><button class="btn sm pri">Kirim link masuk</button></div>
   ${LINK_SENT ? `<p class="hint good">Link masuk dikirim ke ${esc(LINK_SENT)}. Buka dari browser ini.</p>` : ''}
   ${AUTH_MSG ? `<p class="hint warn">${esc(AUTH_MSG)}</p>` : ''}</form>`;
}
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-auth=form]'); if (!f) return;
  e.preventDefault(); const email = f.querySelector('input[type=email]').value.trim(); if (email) sendLink(email);
}, true);
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-auth=out]'); if (!b || !SB) return;
  await SB.auth.signOut(); LINK_SENT = ''; renderAll();
});
function setStatus() {
  const st = $('#st');
  if (!CLOUD) { st.textContent = 'Tersimpan di perangkat ini'; st.removeAttribute('href'); return; }
  st.textContent = USER ? (USER.email || 'Akun') : 'Masuk';
  st.setAttribute('href', '#rekening');
}

/* ---------- AI (lewat Worker) ---------- */
async function api(path, body) {
  let r;
  try { r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw { code: 'network' }; }
  let j = null; try { j = await r.json(); } catch {}
  if (!r.ok) throw { code: j?.error?.code || (r.status === 429 ? 'rate_limited' : 'server'), message: j?.error?.message, status: r.status };
  if (!j || typeof j.data !== 'object' || !j.data) throw { code: 'server' };
  return j.data;
}
const blobB64 = (b) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1] || ''); fr.onerror = no; fr.readAsDataURL(b); });

/* ---------- state chat ---------- */
const S = { msgs: [], stage: 'idle', bill: null, people: ['Aku'], assign: [], payer: 'Aku', acc: '', billId: null, busy: false, partial: null };
const BOT_AV = '<img class="av" src="/img/mulai-bagi-logo.png" alt="">';
const push = (m) => { S.msgs.push(m); renderLog(); return m; };
const say = (html) => push({ role: 'bot', kind: 'text', html });
const me = (text) => push({ role: 'me', kind: 'text', html: '<p>' + esc(text) + '</p>' });
const typing = () => push({ role: 'bot', kind: 'typing' });
const untype = (m) => { S.msgs = S.msgs.filter((x) => x !== m); };
const startBtns = '<div class="btns" style="margin-top:10px"><button class="btn sm pri" data-act="camera">Foto struk</button><button class="btn sm" data-act="pick">Unggah dari galeri</button><button class="btn sm" data-act="manual">Isi manual</button><button class="btn sm" data-act="demo">Coba bill contoh</button></div>';
function welcome() {
  S.msgs = [];
  say(`<p>Halo${PROF.name ? ' ' + esc(PROF.name.split(' ')[0]) : ''}! Foto struk dari restoran, kafe, minimarket, atau toko, atau unggah dari galeri. Nanti aku bacakan isinya.</p>${startBtns}`);
}
const money = (n) => fmtMoney(n, S.bill?.currency || 'IDR');
const num = (n) => fmtNum(n, S.bill?.currency || 'IDR');
const dig = () => minorDigits(S.bill?.currency || 'IDR');

function startBill(b) {
  b.unc = Array.isArray(b.unc) ? b.unc : [];
  b.items.forEach((i) => { i.unc = !!i.unc; });
  b.confirmed = false;
  S.msgs.forEach((m) => { if (m.kind === 'items' && !m.snap) { m.locked = true; m.snap = JSON.parse(JSON.stringify(S.bill || b)); } });
  S.msgs = S.msgs.filter((m) => m.kind !== 'assign' && m.kind !== 'result');
  S.people = ['Aku']; S.assign = b.items.map(() => ({})); S.payer = 'Aku';
  S.acc = PROF.def || PROF.accounts[0]?.id || ''; S.billId = 'bill-' + uid(); S.stage = 'items';
  S.bill = b;
  push({ role: 'bot', kind: 'items' });
}
const DEMO = { merchant: 'Kedai Contoh', date: null, currency: 'IDR', demo: true, items: [{ name: 'Kopi Susu', qty: 2, total: 56000 }, { name: 'Americano', qty: 1, total: 25000 }, { name: 'Matcha Latte', qty: 1, total: 32000 }, { name: 'Croissant Butter', qty: 1, total: 27000 }, { name: 'Nasi Goreng', qty: 1, total: 45000 }, { name: 'French Fries', qty: 1, total: 30000 }], service: 10750, tax: 22575, discount: 0, printedSubtotal: 215000, printedTotal: 248325 };

function fromScan(v) {
  return {
    merchant: v.merchant || DEFAULT_MERCHANT, date: v.date, currency: CURRENCIES.includes(v.currency) || /^[A-Z]{3}$/.test(v.currency || '') ? v.currency : 'IDR',
    items: (v.items || []).map((i) => ({ name: String(i.name || 'Item').slice(0, 60), qty: Math.max(1, toInt(i.qty) || 1), total: Number(i.total) || 0, unc: !!i.uncertain })),
    service: v.service || 0, tax: v.tax || 0, discount: v.discount || 0,
    serviceLines: Array.isArray(v.service_lines) ? v.service_lines.map((l) => ({ label: String(l.label || 'Service').slice(0, 60), amount: Number(l.amount) || 0 })) : [],
    printedSubtotal: v.subtotal ?? null, printedTotal: v.total ?? null,
    unc: Array.isArray(v.uncertain) ? v.uncertain.filter((f) => f !== 'merchant' || !DEFAULT_MERCHANT || v.merchant) : [],
  };
}

async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = url; });
    const k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    return { blob: blob || file, url };
  } catch { return { blob: file, url }; }
}

const ISSUE_TEXT = {
  blurry: 'Fotonya terlalu buram untuk dibaca dengan yakin.',
  cropped: 'Sebagian struk terpotong, jadi total atau beberapa item tidak terlihat.',
  not_receipt: 'Sepertinya itu bukan foto struk.',
  unreadable: 'Aku tidak bisa membaca daftar item dari foto itu.',
  partial: 'Hanya sebagian struk yang terbaca.',
};
const ERR_TEXT = {
  not_configured: 'Fitur baca foto belum dikonfigurasi di server (INFERHUB_API_KEY / INFERHUB_VISION_MODEL).',
  rate_limited: 'Lagi ramai, coba kirim lagi sebentar lagi ya.',
  bad_image: 'Gambarnya tidak bisa dikirim (format atau ukuran tidak didukung). Coba foto JPG/PNG lain.',
  bad_model_output: 'Hasil bacaan AI tidak bisa diproses. Coba foto ulang dengan pencahayaan lebih terang.',
  network: 'Koneksi terputus. Cek internet lalu coba lagi.',
  upstream_timeout: 'Layanan AI terlalu lama merespons. Coba lagi sebentar.',
  upstream_unreachable: 'Layanan AI tidak bisa dihubungi. Coba lagi sebentar.',
};

async function readBill(file) {
  if (S.busy) return; S.busy = true;
  try {
    const { blob, url } = await shrink(file);
    push({ role: 'me', kind: 'img', url });
    await scanPhoto(blob);
  } finally { S.busy = false; renderLog(); }
}
// Kirim foto ke Worker. Dipakai upload galeri, kamera, dan "Kirim ulang foto ini".
async function scanPhoto(blob) {
  const t = typing();
  try {
    const v = await api('/api/scan', { image: await blobB64(blob), mimeType: blob.type || 'image/jpeg' });
    untype(t);
    S.lastPhoto = null;
    if (!v.readable) {
      S.partial = v.items?.length ? v : null;
      const why = v.message || ISSUE_TEXT[v.issue] || ISSUE_TEXT.unreadable;
      say(`<p>${esc(why)}</p><p>Coba foto ulang: seluruh struk masuk bingkai, tegak, dan cukup terang.</p><div class="btns" style="margin-top:8px"><button class="btn sm pri" data-act="camera">Foto ulang</button><button class="btn sm" data-act="pick">Unggah dari galeri</button>${S.partial ? `<button class="btn sm" data-act="usePartial">Pakai ${S.partial.items.length} item yang terbaca</button>` : ''}<button class="btn sm" data-act="manual">Isi manual</button></div>`);
      return;
    }
    const b = fromScan(v);
    const flagged = b.items.filter((i) => i.unc).length + b.unc.filter((f) => !['merchant', 'date'].includes(f)).length;
    const ck = checkBill(b);
    say(`<p>Ketemu ${b.items.length} item${b.merchant ? ' dari <b>' + esc(b.merchant) + '</b>' : ''}. Cek dulu ya, semua angka bisa diedit.</p>${flagged ? `<p class="warn">${flagged} nilai ditandai kuning karena aku kurang yakin membacanya.</p>` : ''}${ck.total === 'mismatch' || ck.subtotal === 'mismatch' ? '<p class="warn">Jumlah yang terbaca belum cocok dengan total di struk. Periksa angkanya sebelum lanjut.</p>' : ''}`);
    startBill(b);
  } catch (e) {
    untype(t);
    S.lastPhoto = blob;
    say(`<p>${esc(ERR_TEXT[e?.code] || e?.message || 'Foto gagal dikirim.')}</p><p>Fotonya masih tersimpan, kamu bisa kirim ulang tanpa memotret lagi.</p><div class="btns" style="margin-top:8px"><button class="btn sm pri" data-act="resend">Kirim ulang foto ini</button><button class="btn sm" data-act="camera">Foto ulang</button><button class="btn sm" data-act="pick">Unggah dari galeri</button><button class="btn sm" data-act="manual">Isi manual</button></div>`);
  }
}
/* ---------- render ---------- */
const uncCls = (f) => (S.bill?.unc?.includes(f) ? ' unc' : '');
function itemsCard(m) {
  const b = (m.locked && m.snap) || S.bill;
  const cur = b.currency || 'IDR';
  const { sub, grand } = billTotals(b);
  if (m.locked || S.stage !== 'items') {
    return `<div class="card rc"><h3>${esc((b.merchant || 'STRUK').toUpperCase())}</h3><div class="sub">${b.demo ? 'Bill contoh, bukan harga asli' : esc(fdate(b.date || today()))}</div><table class="it">${b.items.map((i) => `<tr><td>${esc(i.qty)}× ${esc(i.name)}</td><td class="num" style="text-align:right">${fmtNum(i.total, cur)}</td></tr>`).join('')}</table>
    <div class="tot"><span>Subtotal</span><span class="num r">${fmtNum(sub, cur)}</span><span>Service</span><span class="num r">${fmtNum(b.service, cur)}</span><span>Pajak</span><span class="num r">${fmtNum(b.tax, cur)}</span>${b.discount ? `<span>Diskon</span><span class="num r">-${fmtNum(b.discount, cur)}</span>` : ''}<span class="big">Total</span><span class="num r big">${fmtMoney(grand, cur)}</span></div></div>`;
  }
  const curOpts = [...new Set([cur, ...CURRENCIES])].map((c) => `<option${c === cur ? ' selected' : ''}>${esc(c)}</option>`).join('');
  return `<div class="card" id="itemsCard"><h3>Isi struk${b.demo ? ' <span class="tag">contoh</span>' : ''}</h3>
  <div class="meta">
   <div><label for="g-merchant">Merchant</label><input id="g-merchant" data-g="merchant" class="${uncCls('merchant').trim()}" value="${esc(b.merchant || '')}" placeholder="Nama tempat"></div>
   <div><label for="g-date">Tanggal</label><input id="g-date" type="date" data-g="date" class="${uncCls('date').trim()}" value="${esc(b.date || today())}"></div>
   <div><label for="g-currency">Mata uang</label><select id="g-currency" data-g="currency" class="${uncCls('currency').trim()}">${curOpts}</select></div>
  </div>
  <table class="it"><thead><tr><td class="n"></td><td><label>Item</label></td><td class="q"><label>Qty</label></td><td class="p"><label style="text-align:right">Harga</label></td><td class="x"></td></tr></thead><tbody>
  ${b.items.map((it, i) => `<tr${it.unc ? ' class="unc-row"' : ''}><td class="n">${i + 1}</td><td><input data-f="name" data-i="${i}" class="${it.unc ? 'unc' : ''}" value="${esc(it.name)}" aria-label="Nama item ${i + 1}"></td><td class="q"><input data-f="qty" data-i="${i}" inputmode="numeric" class="${it.unc ? 'unc' : ''}" value="${esc(it.qty)}" aria-label="Jumlah item ${i + 1}"></td><td class="p"><input data-f="total" data-i="${i}" inputmode="decimal" class="${it.unc ? 'unc' : ''}" value="${esc(fmtNum(it.total, cur))}" aria-label="Harga baris item ${i + 1}"></td><td class="x"><button class="x" data-act="delItem" data-i="${i}" aria-label="Hapus item ${i + 1}">×</button></td></tr>`).join('')}
  </tbody></table>
  <button class="btn sm" data-act="addItem" style="margin-top:8px">+ Tambah item</button>
  <div class="extra">
   <div><label for="g-service">Service</label><input id="g-service" data-g="service" inputmode="decimal" class="${uncCls('service').trim()}" value="${esc(fmtNum(b.service, cur))}"></div>
   <div><label for="g-tax">Pajak</label><input id="g-tax" data-g="tax" inputmode="decimal" class="${uncCls('tax').trim()}" value="${esc(fmtNum(b.tax, cur))}"></div>
      <div><label for="g-discount">Diskon</label><input id="g-discount" data-g="discount" inputmode="decimal" class="${uncCls('discount').trim()}" value="${esc(fmtNum(b.discount, cur))}"></div>
  </div>
  ${b.serviceLines?.length > 1 ? `<p class="hint">Service dari struk: ${b.serviceLines.map((l) => esc(l.label) + ' ' + esc(fmtMoney(l.amount, cur))).join(' + ')}</p>` : ''}
  <div class="chips" style="margin-top:8px"><button class="chip" data-act="pct" data-k="service" data-p="5">Service 5%</button><button class="chip" data-act="pct" data-k="service" data-p="10">Service 10%</button><button class="chip" data-act="pct" data-k="tax" data-p="10">Pajak 10% (setelah service)</button></div>
  <div class="extra two">
   <div><label for="g-psub">Subtotal di struk</label><input id="g-psub" data-g="printedSubtotal" inputmode="decimal" class="${uncCls('subtotal').trim()}" value="${b.printedSubtotal == null ? '' : esc(fmtNum(b.printedSubtotal, cur))}" placeholder="opsional"></div>
   <div><label for="g-ptot">Total di struk</label><input id="g-ptot" data-g="printedTotal" inputmode="decimal" class="${uncCls('total').trim()}" value="${b.printedTotal == null ? '' : esc(fmtNum(b.printedTotal, cur))}" placeholder="opsional"></div>
  </div>
  <div class="tot" id="totBox"></div>
  <div class="btns" style="margin-top:14px"><button class="btn pri" data-act="toAssign">Lanjut: siapa pesan apa</button></div></div>`;
}
function totHTML() {
  const b = S.bill, cur = b.currency, ck = checkBill(b);
  const rows = [];
  if (ck.subtotal === 'mismatch') rows.push(`<p class="hint warn" style="grid-column:1/-1">Jumlah item ${fmtMoney(ck.sub, cur)} beda ${fmtMoney(Math.abs(ck.subDiff), cur)} dari subtotal di struk.</p>`);
  if (ck.total === 'mismatch') rows.push(`<p class="hint warn" style="grid-column:1/-1">Total hitungan beda ${fmtMoney(Math.abs(ck.totDiff), cur)} dari total di struk (${fmtMoney(b.printedTotal, cur)}). Cek harga, pajak, atau diskonnya.</p>`);
  if (ck.total === 'ok') rows.push('<p class="hint good" style="grid-column:1/-1">Cocok dengan total di struk.</p>');
  const unc = b.items.filter((i) => i.unc).length + (b.unc || []).length;
  if (unc) rows.push(`<p class="hint warn" style="grid-column:1/-1">${unc} nilai bertanda kuning perlu dicek. Edit atau biarkan jika sudah benar.</p>`);
  return `<span>Subtotal</span><span class="num r">${fmtMoney(ck.sub, cur)}</span><span class="big">Total bill</span><span class="num r big">${fmtMoney(ck.grand, cur)}</span>${rows.join('')}`;
}
function assignCard() {
  const b = S.bill, P = S.people, accs = PROF.accounts, cur = b.currency;
  return `<div class="card" id="assignCard"><h3>Siapa pesan apa?</h3>
  <div class="chips">${P.map((p) => `<span class="chip pp"><b>${esc(shown(p))}</b>${p === 'Aku' ? '' : `<button data-act="rmP" data-p="${esc(p)}" aria-label="Hapus ${esc(p)}">×</button>`}</span>`).join('')}</div>
  <div class="addp"><input id="newP" placeholder="Tambah nama teman" aria-label="Nama teman"><button class="btn sm" data-act="addP">Tambah</button></div>
  <div class="grid2">
   <div><label for="payer">Yang bayar ke kasir</label><select id="payer" data-s="payer">${P.map((p) => `<option value="${esc(p)}"${p === S.payer ? ' selected' : ''}>${esc(shown(p))}</option>`).join('')}</select></div>
   <div><label for="accSel">Rekening tujuan transfer</label>${S.payer !== 'Aku' ? `<p class="hint" style="margin-top:12px">Transfer ke ${esc(shown(S.payer))}.</p>` : accs.length ? `<select id="accSel" data-s="acc"><option value="">Tanpa rekening</option>${accs.map((a) => `<option value="${esc(a.id)}"${a.id === S.acc ? ' selected' : ''}>${esc(a.bank)} · ${esc(a.number)}</option>`).join('')}</select>` : '<p class="hint" style="margin-top:12px"><a href="#rekening">Simpan rekening dulu</a> supaya ikut di pesan.</p>'}</div>
  </div>
  ${b.items.map((it, i) => {
    const sh = S.assign[i] || {}; const has = Object.keys(sh).some((k) => sh[k] > 0 && P.includes(k));
    return `<div class="arow${has ? '' : ' un'}"><div class="h"><b>${i + 1}. ${esc(it.qty > 1 ? it.qty + '× ' : '')}${esc(it.name)}</b><span class="num">${fmtNum(it.total, cur)}</span></div><div class="chips">${P.map((p) => `<button class="chip" data-act="tog" data-i="${i}" data-p="${esc(p)}" aria-pressed="${sh[p] > 0}">${esc(shown(p))}${sh[p] > 1 ? ' ×' + esc(sh[p]) : ''}</button>`).join('')}${P.length > 1 ? `<button class="chip" data-act="all" data-i="${i}">Semua</button>` : ''}</div></div>`;
  }).join('')}
  <p class="hint">Bisa juga ketik di kolom chat, misalnya: <i>"Budi 2 dan 4, Sari 3, fries dibagi semua"</i>.</p>
  <div class="btns" style="margin-top:12px"><button class="btn pri" data-act="calc">Hitung</button><button class="btn" data-act="evenRest">Bagi rata yang belum ada pemiliknya</button><button class="btn" data-act="editItems">Edit struk</button></div></div>`;
}
function waText(r, only) {
  const b = S.bill, acc = S.payer === 'Aku' ? PROF.accounts.find((a) => a.id === S.acc) : null;
  const L = []; const d = fdate(b.date || today()); const place = b.merchant || 'split bill';
  const transfer = acc ? `Transfer ke *${acc.bank} ${acc.number}*${acc.holder ? ' a.n. ' + acc.holder : ''}` : (S.payer !== 'Aku' ? `Transfer ke ${shown(S.payer)}` : '');
  const block = (p) => { L.push(`*${shown(p.name)}*: ${money(p.amt)}${p.name === S.payer ? ' (sudah bayar ke kasir)' : ''}`); p.items.forEach((i) => L.push(`  • ${i.name}${i.f ? ' (' + i.f + ')' : ''}`)); };
  if (only) { L.push(`Hai ${shown(only.name)}! Ini bagianmu di ${place} (${d}):`); L.push(''); block(only); L.push(''); L.push('Sudah termasuk service charge & pajak.'); if (transfer) L.push(transfer); L.push('Makasih!'); return L.join('\n'); }
  L.push(`*Split Bill ${place}* · ${d}`);
  L.push(`Total: ${money(r.grand)} (termasuk service ${money(b.service)} & pajak ${money(b.tax)}${b.discount ? ', diskon ' + money(b.discount) : ''})`); L.push('');
  r.list.forEach((p) => { block(p); L.push(''); });
  if (transfer) L.push(transfer);
  return L.join('\n').trim();
}
const waHref = (t) => 'https://wa.me/?text=' + encodeURIComponent(t);
function saveBox(m) {
  const mine = m.r.list.find((p) => p.name === 'Aku');
  if (!mine && !m.owed) return '<p class="hint">Kamu tidak ada di daftar pemesan, jadi tidak ada jatah pribadi untuk disimpan.</p>';
  const label = `Simpan jatahku (${money(mine ? mine.amt : 0)}) ke pengeluaran`;
  if (m.save === 'saved') return `<p class="hint good">Jatahmu tersimpan di ${esc(m.where)}. <a href="#pengeluaran">Lihat pengeluaran</a>. Menyimpan lagi hanya memperbarui catatan yang sama.</p><div class="btns"><button class="btn sm" data-act="save">Simpan ulang</button></div>`;
  if (m.save === 'login') return `<div class="savebox"><p class="hint">Masuk dulu untuk menyimpan ke akunmu. Setelah login, jatah ini tersimpan otomatis.</p>${accountBox(true)}</div>`;
  return `<div class="btns"><button class="btn pri" data-act="save"${m.save === 'saving' ? ' disabled' : ''}>${m.save === 'saving' ? 'Menyimpan…' : esc(label)}</button></div>${m.save === 'error' ? `<p class="hint warn">Gagal menyimpan: ${esc(m.err)}. Coba lagi.</p>` : ''}`;
}
function resultCard(m) {
  const r = m.r, b = S.bill;
  return `<div class="card rc"><h3>${esc((b.merchant || 'SPLIT BILL').toUpperCase())}</h3><div class="sub">${esc(fdate(b.date || today()))} · bayar ke kasir: ${esc(shown(S.payer))}</div>
  ${r.list.map((p) => `<div class="person"><div class="h"><b>${esc(shown(p.name))}</b><span class="num">${money(p.amt)}</span></div><ul>${p.items.map((i) => `<li><span>${esc(i.name)}${i.f ? ' (' + esc(i.f) + ')' : ''}</span><span class="num">${num(i.part)}</span></li>`).join('')}<li><span>Service + pajak${b.discount ? ' − diskon' : ''}</span><span class="num">${num(p.exact - p.base)}</span></li></ul>
  ${p.name !== S.payer ? `<div class="btns"><a class="btn sm wa" href="${esc(waHref(waText(r, p)))}" target="_blank" rel="noopener">Kirim ke ${esc(shown(p.name))}</a></div>` : ''}</div>`).join('')}
  <div class="tot"><span class="big">Total</span><span class="num r big">${money(r.list.reduce((a, p) => a + p.amt, 0))}</span></div>
  <div class="btns" style="margin-top:14px"><a class="btn wa" href="${esc(waHref(waText(r)))}" target="_blank" rel="noopener">Share ke grup WhatsApp</a><button class="btn" data-act="copy">Salin teks</button></div>
  <div class="save-area">${saveBox(m)}</div></div>`;
}
function renderMsg(m) {
  if (m.kind === 'typing') return `<div class="msg bot">${BOT_AV}<div class="bubble dots" aria-label="Sedang membaca"><span></span><span></span><span></span></div></div>`;
  if (m.kind === 'img') return `<div class="msg me"><div class="bubble ph"><img src="${esc(m.url)}" alt="Foto struk"></div></div>`;
  if (m.kind === 'text') return `<div class="msg ${m.role}">${m.role === 'bot' ? BOT_AV : ''}<div class="bubble">${m.html}</div></div>`;
  const body = m.kind === 'items' ? itemsCard(m) : m.kind === 'assign' ? (S.stage === 'assign' || S.stage === 'result' ? assignCard() : '') : resultCard(m);
  return `<div class="msg bot">${BOT_AV}${body}</div>`;
}
const log = $('#log');
function renderLog() {
  const atEnd = window.innerHeight + window.scrollY >= document.body.scrollHeight - 160;
  log.innerHTML = S.msgs.map(renderMsg).join('');
  const tb = $('#totBox'); if (tb) tb.innerHTML = totHTML();
  if (atEnd || S._scroll) { S._scroll = false; requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight })); }
}
const scrollEnd = () => { S._scroll = true; };

/* ---------- aksi chat ---------- */
function billIssues(b) {
  const ck = checkBill(b);
  const out = [];
  if (ck.subtotal === 'mismatch') out.push(`jumlah item beda ${fmtMoney(Math.abs(ck.subDiff), b.currency)} dari subtotal di struk`);
  if (ck.total === 'mismatch') out.push(`total hitungan beda ${fmtMoney(Math.abs(ck.totDiff), b.currency)} dari total di struk`);
  const u = b.items.filter((i) => i.unc).length + (b.unc || []).filter((f) => !['merchant', 'date'].includes(f)).length;
  if (u) out.push(`${u} nilai masih bertanda ragu`);
  return out;
}
function goAssign() {
  S.stage = 'assign';
  S.msgs.forEach((m) => { if (m.kind === 'items' && !m.locked) { m.locked = true; m.snap = JSON.parse(JSON.stringify(S.bill)); } });
  if (!S.msgs.some((m) => m.kind === 'assign')) { say('<p>Sekarang tulis siapa pesan apa, atau tap nama di tiap item. Tambahkan dulu nama teman-temanmu.</p>'); push({ role: 'bot', kind: 'assign' }); }
  else { const a = S.msgs.find((m) => m.kind === 'assign'); S.msgs = S.msgs.filter((m) => m !== a && m.kind !== 'result'); S.msgs.push(a); }
  scrollEnd(); renderLog();
}
function doCalc() {
  const r = computeSplit(S.bill, S.people, S.assign);
  if (r.un.length) { say(`<p class="warn">Masih ada ${r.un.length} item tanpa pemilik: ${esc(r.un.map((i) => (i + 1) + '. ' + S.bill.items[i].name).join(', '))}.</p><p>Tap nama di item itu, atau pilih "Bagi rata yang belum ada pemiliknya".</p>`); scrollEnd(); renderLog(); return; }
  if (!r.list.length) return;
  if (!r.balanced) { say('<p class="warn">Pembagian tidak seimbang dengan total. Cek ulang angka di struk.</p>'); renderLog(); return; }
  S.stage = 'result';
  S.msgs = S.msgs.filter((m) => m.kind !== 'result');
  const owed = S.payer === 'Aku' ? roundTo(r.list.filter((p) => p.name !== 'Aku').reduce((a, p) => a + p.amt, 0), r.digits) : 0;
  push({ role: 'bot', kind: 'result', r, owed });
  scrollEnd(); renderLog();
}
function shareRecord(m) {
  const mine = m.r.list.find((p) => p.name === 'Aku'), b = S.bill;
  return { ref: S.billId, date: b.date || today(), title: (b.merchant || 'Split bill').slice(0, 120), amount: mine ? mine.amt : 0, currency: b.currency || 'IDR', owed: m.owed || 0, items: mine ? mine.items.map((i) => i.name + (i.f ? ' (' + i.f + ')' : '')) : [], people: m.r.list.length, billTotal: m.r.grand };
}
function markResultSaved(ref) {
  if (S.billId !== ref) return;
  const m = S.msgs.filter((x) => x.kind === 'result').pop(); if (!m) return;
  m.save = 'saved'; m.where = CLOUD ? 'akunmu' : 'perangkat ini'; renderLog();
}
async function doSave(m) {
  m.save = 'saving'; renderLog();
  const res = await saveShare(shareRecord(m));
  if (res.ok) { m.save = 'saved'; m.where = res.where; }
  else if (res.login) m.save = 'login';
  else { m.save = 'error'; m.err = res.error || 'tidak diketahui'; }
  renderLog();
}
function localAssign(text) {
  const seg = text.split(/[;\n]+|,(?=\s*[A-Za-z][A-Za-z ]*\s*[:=])/); let hit = false;
  seg.forEach((s) => {
    const m = s.match(/^\s*([A-Za-z][A-Za-z .']*?)\s*[:=]?\s*((?:\d+\s*(?:,|dan|&|\s)\s*)*\d+)\s*$/i); if (!m) return;
    const who = norm(m[1]); const nums = (m[2].match(/\d+/g) || []).map(Number).filter((n) => n >= 1 && n <= S.bill.items.length); if (!nums.length) return;
    const all = /^(semua|all|bareng|rame)$/i.test(m[1].trim());
    if (!all && !S.people.includes(who)) S.people.push(who);
    nums.forEach((n) => { const a = S.assign[n - 1]; if (all) S.people.forEach((p) => { a[p] = 1; }); else a[who] = (a[who] || 0) + 1; }); hit = true;
  });
  return hit;
}
async function textAssign(text) {
  const t = typing();
  try {
    const b = S.bill;
    const v = await api('/api/assign', { items: b.items.map((it) => ({ name: it.name, qty: it.qty, total: it.total })), people: S.people, assign: S.assign, payer: S.payer, selfName: PROF.name, text: text.slice(0, 1500) });
    untype(t);
    (Array.isArray(v.people) ? v.people.map(norm).filter(Boolean) : []).forEach((p) => { if (!S.people.includes(p)) S.people.push(p); });
    const A = b.items.map(() => ({}));
    Object.entries(v.assign || {}).forEach(([k, o]) => {
      const i = toInt(k) - 1; if (i < 0 || i >= A.length || !o || typeof o !== 'object') return;
      Object.entries(o).forEach(([n, w]) => { const p = norm(n); w = Number(w) || 0; if (!p || w <= 0) return; if (!S.people.includes(p)) S.people.push(p); A[i][p] = (A[i][p] || 0) + Math.round(w * 100) / 100; });
    });
    S.assign = A;
    if (v.payer) { const p = norm(v.payer); if (S.people.includes(p)) S.payer = p; }
    say('<p>' + esc(String(v.reply || 'Siap, sudah aku atur.').slice(0, 200)) + '</p>');
  } catch {
    untype(t);
    if (!localAssign(text)) { say('<p>Aku belum paham. Coba format seperti <i>"Budi: 2, 4; Sari: 3; semua: 6"</i>, atau tap nama di tiap item.</p>'); scrollEnd(); renderLog(); return; }
    say('<p>Sudah aku atur dari pesanmu.</p>');
  }
  goAssign();
  if (computeSplit(S.bill, S.people, S.assign).un.length === 0) doCalc();
}
async function onSend(text) {
  text = text.trim(); if (!text || S.busy) return; me(text); scrollEnd();
  if (/^(mulai|baru|reset|ulang)\b/i.test(text)) { welcome(); renderLog(); return; }
  if (S.stage === 'assign' || S.stage === 'result') { S.busy = true; try { await textAssign(text); } finally { S.busy = false; } return; }
  if (S.stage === 'items') { say('<p>Cek dan edit isi struk di kartu di atas, lalu tekan <b>Lanjut</b>. Setelah itu kamu bisa ketik siapa pesan apa.</p>'); return; }
  say(`<p>Kirim foto struk dulu ya, lewat tombol kamera. Atau mulai dengan bill contoh.</p>${startBtns}`);
}
$('#comp').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#txt').value; $('#txt').value = ''; onSend(v); });
$('#attach').addEventListener('click', () => $('#file').click());
$('#camBtn').addEventListener('click', () => openCamera());
$('#file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { scrollEnd(); readBill(f); } });

log.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, i = +el.dataset.i, p = el.dataset.p;
  if (a === 'pick') return $('#file').click();
  if (a === 'camera') return openCamera();
  if (a === 'resend') {
    if (S.busy || !S.lastPhoto) return;
    S.busy = true; scrollEnd();
    try { await scanPhoto(S.lastPhoto); } finally { S.busy = false; renderLog(); }
    return;
  }
  if (a === 'demo') { say('<p>Ini bill contoh (bukan harga asli) supaya kamu bisa coba alurnya.</p>'); startBill(JSON.parse(JSON.stringify(DEMO))); scrollEnd(); return renderLog(); }
  if (a === 'manual') { say('<p>Isi item dan harganya di bawah. Harga diisi per baris (qty × harga satuan).</p>'); startBill({ merchant: DEFAULT_MERCHANT, items: [{ name: '', qty: 1, total: 0 }], service: 0, tax: 0, discount: 0, printedSubtotal: null, printedTotal: null, date: today(), currency: 'IDR' }); scrollEnd(); return renderLog(); }
  if (a === 'usePartial' && S.partial) { const b = fromScan(S.partial); b.items.forEach((x) => { x.unc = true; }); say('<p>Oke, aku pakai item yang terbaca. Semuanya bertanda kuning, lengkapi yang kurang ya.</p>'); startBill(b); S.partial = null; scrollEnd(); return renderLog(); }
  if (a === 'save') { const m = S.msgs.filter((x) => x.kind === 'result').pop(); if (m) await doSave(m); return; }
  const b = S.bill; if (!b) return;
  if (a === 'delItem') { b.items.splice(i, 1); S.assign.splice(i, 1); b.confirmed = false; return renderLog(); }
  if (a === 'addItem') { b.items.push({ name: '', qty: 1, total: 0, unc: false }); S.assign.push({}); renderLog(); const ins = log.querySelectorAll('[data-f=name]'); ins[ins.length - 1]?.focus(); return; }
  if (a === 'pct') {
    const { sub } = billTotals(b); const k = el.dataset.k;
    b[k] = roundTo((k === 'tax' ? sub + (b.service || 0) - (b.discount || 0) : sub) * el.dataset.p / 100, dig());
    if (k === 'service') b.serviceLines = [];
    b.unc = (b.unc || []).filter((f) => f !== k); b.confirmed = false; return renderLog();
  }
  if (a === 'toAssign' || a === 'confirmGo') {
    b.items = b.items.filter((x) => x.total > 0 || x.name.trim()); b.items.forEach((x) => { if (!x.name.trim()) x.name = 'Item'; });
    while (S.assign.length > b.items.length) S.assign.pop();
    if (!b.items.length || billTotals(b).sub <= 0) { say('<p class="warn">Isi minimal satu item dengan harganya dulu.</p>'); return renderLog(); }
    if (a === 'confirmGo') b.confirmed = true;
    const issues = billIssues(b);
    if (issues.length && !b.confirmed) {
      say(`<p class="warn">Sebelum lanjut, cek dulu: ${esc(issues.join('; '))}.</p><p>Perbaiki di kartu struk, atau lanjut kalau angkanya memang sudah benar.</p><div class="btns" style="margin-top:8px"><button class="btn sm" data-act="confirmGo">Angka sudah benar, lanjut</button></div>`);
      scrollEnd(); return renderLog();
    }
    return goAssign();
  }
  if (a === 'editItems') { S.stage = 'items'; S.msgs = S.msgs.filter((m) => m.kind !== 'assign' && m.kind !== 'result'); const it = S.msgs.filter((m) => m.kind === 'items').pop(); if (it) { it.locked = false; it.snap = null; S.msgs = S.msgs.filter((m) => m !== it); S.msgs.push(it); } b.confirmed = false; scrollEnd(); return renderLog(); }
  if (a === 'addP') { const v = norm($('#newP').value); if (v && !S.people.includes(v)) S.people.push(v); renderLog(); $('#newP')?.focus(); return; }
  if (a === 'rmP') { S.people = S.people.filter((x) => x !== p); S.assign.forEach((o) => delete o[p]); if (S.payer === p) S.payer = 'Aku'; return renderLog(); }
  if (a === 'tog') { const o = S.assign[i]; if (o[p] > 0) delete o[p]; else o[p] = 1; return renderLog(); }
  if (a === 'all') { const o = S.assign[i]; const on = S.people.every((x) => o[x] > 0); S.people.forEach((x) => { if (on) delete o[x]; else o[x] = 1; }); return renderLog(); }
  if (a === 'evenRest') { S.assign.forEach((o) => { if (!Object.keys(o).some((k) => o[k] > 0 && S.people.includes(k))) S.people.forEach((x) => { o[x] = 1; }); }); renderLog(); return doCalc(); }
  if (a === 'calc') return doCalc();
  if (a === 'copy') {
    const m = S.msgs.filter((x) => x.kind === 'result').pop(); if (!m) return; const t = waText(m.r);
    try { await navigator.clipboard.writeText(t); el.textContent = 'Tersalin'; } catch { const ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'width:100%;min-height:160px;margin-top:10px;font:14px monospace'; ta.readOnly = true; el.closest('.card').appendChild(ta); ta.select(); el.textContent = 'Pilih teks di bawah lalu salin'; }
    setTimeout(() => { el.textContent = 'Salin teks'; }, 2500);
  }
});
log.addEventListener('change', (e) => {
  const el = e.target; const b = S.bill; if (!b) return;
  const refresh = () => { const tb = $('#totBox'); if (tb) tb.innerHTML = totHTML(); };
  if (el.dataset.f) {
    const it = b.items[+el.dataset.i]; if (!it) return; const f = el.dataset.f;
    if (f === 'name') it.name = el.value.slice(0, 60);
    else if (f === 'qty') it.qty = Math.max(1, toInt(el.value));
    else { it.total = Math.abs(toMoney(el.value, dig()) ?? 0); el.value = fmtNum(it.total, b.currency); }
    it.unc = false; b.confirmed = false;
    el.closest('tr')?.querySelectorAll('.unc').forEach((x) => x.classList.remove('unc'));
    return refresh();
  }
  if (el.dataset.g) {
    const g = el.dataset.g; const uncKey = { printedSubtotal: 'subtotal', printedTotal: 'total' }[g] || g;
    if (g === 'merchant') b.merchant = el.value.trim().slice(0, 80);
    else if (g === 'date') b.date = el.value || today();
    else if (g === 'currency') { b.currency = el.value; b.unc = (b.unc || []).filter((f) => f !== 'currency'); b.confirmed = false; return renderLog(); }
    else if (g === 'printedSubtotal' || g === 'printedTotal') { const v = toMoney(el.value, dig()); b[g] = v === null ? null : Math.abs(v); el.value = v === null ? '' : fmtNum(b[g], b.currency); }
    else { b[g] = Math.abs(toMoney(el.value, dig()) ?? 0); el.value = fmtNum(b[g], b.currency); if (g === 'service') b.serviceLines = []; }
    b.unc = (b.unc || []).filter((f) => f !== uncKey); el.classList.remove('unc'); b.confirmed = false;
    return refresh();
  }
  if (el.dataset.s === 'payer') { S.payer = el.value; if (S.stage === 'result') return doCalc(); return renderLog(); }
  if (el.dataset.s === 'acc') { S.acc = el.value; if (S.stage === 'result') doCalc(); }
});
log.addEventListener('keydown', (e) => { if (e.target.id === 'newP' && e.key === 'Enter') { e.preventDefault(); log.querySelector('[data-act=addP]').click(); } });

/* ---------- kamera ---------- */
// Alur: buka kamera -> ambil foto -> pratinjau (Ambil ulang / Kirim ke chatbot) -> readBill (alur yang sama dengan upload galeri).
const CAM = { stream: null, blob: null, url: null, src: 'live', lastFocus: null };
const camEl = $('#cam'), camVideo = $('#camVideo'), camShot = $('#camShot'), camMsg = $('#camMsg'), camBar = $('#camBar'), camGuide = $('#camGuide');
const camLiveOk = () => Boolean(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
function stopStream() {
  if (CAM.stream) { CAM.stream.getTracks().forEach((t) => t.stop()); CAM.stream = null; }
  camVideo.srcObject = null;
}
function clearShot() {
  if (CAM.url) URL.revokeObjectURL(CAM.url);
  CAM.url = null; CAM.blob = null; camShot.removeAttribute('src');
}
function camRender(state, msg = '') {
  camVideo.hidden = state !== 'live';
  camShot.hidden = state !== 'preview';
  camGuide.hidden = state !== 'live';
  camMsg.hidden = !['starting', 'error', 'paused'].includes(state);
  camMsg.textContent = state === 'starting' ? 'Membuka kamera…' : msg;
  const gallery = '<button type="button" class="btn sm" data-cam="gallery">Unggah dari galeri</button>';
  camBar.innerHTML = state === 'live' ? `${gallery}<button type="button" class="shutter" data-cam="snap" aria-label="Ambil foto"></button>`
    : state === 'preview' ? '<button type="button" class="btn" data-cam="retake">Ambil ulang</button><button type="button" class="btn pri" data-cam="send">Kirim ke chatbot</button>'
    : state === 'error' ? `<button type="button" class="btn pri" data-cam="native">Buka kamera bawaan</button>${gallery}${camLiveOk() ? '<button type="button" class="btn sm" data-cam="retry">Coba lagi</button>' : ''}`
    : state === 'paused' ? `<button type="button" class="btn pri" data-cam="retry">Buka kamera lagi</button>${gallery}`
    : '';
}
async function startStream() {
  stopStream(); camRender('starting');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
    if (camEl.hidden) { stream.getTracks().forEach((t) => t.stop()); return; } // ditutup saat menunggu izin
    CAM.stream = stream; CAM.src = 'live';
    camVideo.srcObject = stream;
    await camVideo.play().catch(() => {});
    camRender('live');
  } catch (e) {
    stopStream();
    const why = {
      NotAllowedError: 'Izin kamera ditolak. Izinkan kamera untuk situs ini di pengaturan browser, atau pakai kamera bawaan perangkat / galeri.',
      SecurityError: 'Izin kamera ditolak oleh browser. Pakai kamera bawaan perangkat atau unggah dari galeri.',
      NotFoundError: 'Kamera tidak ditemukan di perangkat ini.',
      OverconstrainedError: 'Kamera tidak ditemukan di perangkat ini.',
      NotReadableError: 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi.',
    }[e?.name];
    camRender('error', why || 'Kamera tidak bisa dibuka di browser ini.');
  }
}
async function openCamera() {
  if (S.busy || !camEl.hidden) return;
  CAM.lastFocus = document.activeElement;
  clearShot();
  camEl.hidden = false; document.body.style.overflow = 'hidden';
  $('#camClose').focus();
  if (!camLiveOk()) { camRender('error', 'Browser ini tidak mendukung kamera langsung. Pakai kamera bawaan perangkat atau unggah dari galeri.'); return; }
  await startStream();
}
function closeCamera() {
  stopStream(); clearShot();
  if (camEl.hidden) return;
  camEl.hidden = true; document.body.style.overflow = '';
  camRender('closed');
  if (CAM.lastFocus && document.contains(CAM.lastFocus)) CAM.lastFocus.focus();
}
function showShot(blob, src) {
  clearShot();
  CAM.blob = blob; CAM.src = src; CAM.url = URL.createObjectURL(blob);
  camShot.src = CAM.url; camRender('preview');
}
async function snap() {
  const w = camVideo.videoWidth, h = camVideo.videoHeight;
  if (!w || !h) return;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(camVideo, 0, 0, w, h);
  stopStream(); // kamera dimatikan begitu foto diambil
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
  if (!blob) { camRender('error', 'Foto gagal diambil. Coba lagi.'); return; }
  showShot(blob, 'live');
}
function sendShot() {
  const blob = CAM.blob;
  if (!blob || S.busy) return;
  CAM.blob = null; // dikirim satu kali saja
  closeCamera();
  scrollEnd();
  readBill(blob);
}
camBar.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cam]'); if (!b) return;
  const k = b.dataset.cam;
  if (k === 'snap') return snap();
  if (k === 'send') { b.disabled = true; return sendShot(); }
  if (k === 'retake') { if (CAM.src === 'native') { clearShot(); return $('#fileCam').click(); } return startStream(); }
  if (k === 'retry') return startStream();
  if (k === 'native') return $('#fileCam').click();
  if (k === 'gallery') { closeCamera(); return $('#file').click(); }
});
$('#camClose').addEventListener('click', closeCamera);
$('#fileCam').addEventListener('change', (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (camEl.hidden) { CAM.lastFocus = document.activeElement; camEl.hidden = false; document.body.style.overflow = 'hidden'; }
  showShot(f, 'native');
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !camEl.hidden) closeCamera(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && CAM.stream) { stopStream(); camRender('paused', 'Kamera dijeda karena halaman ditinggalkan.'); }
});
window.addEventListener('pagehide', stopStream);

/* ---------- pengeluaran ---------- */
let EM = today().slice(0, 7), EM_AUTO = true; const PEND = {};
function monthsBack(n) { const d = new Date(); const out = []; for (let k = n - 1; k >= 0; k--) { const x = new Date(d.getFullYear(), d.getMonth() - k, 1); out.push(x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0')); } return out; }
const mLabel = (k) => { const [y, m] = k.split('-'); return MON[+m - 1] + (y !== today().slice(0, 4) ? ' ' + y.slice(2) : ''); };
const localRows = () => LOCAL_EXP.filter((e) => e && typeof e.date === 'string').map((e) => ({ key: e.id, ref: e.id, date: e.date, title: e.note || 'Cafe Mula', amount: Number(e.amount) || 0, currency: e.currency || 'IDR', owed: Number(e.owed) || 0, settled: !!e.settled, items: e.items, people: e.people, billTotal: e.billTotal, createdAt: e.createdAt || 0 }));
const rows = () => (CLOUD ? EXP : localRows());
function sumByCur(list, field = 'amount') { const o = {}; list.forEach((e) => { o[e.currency] = roundTo((o[e.currency] || 0) + e[field], minorDigits(e.currency)); }); return o; }
const curList = (o) => Object.entries(o).filter(([, v]) => v).sort((a, b) => (a[0] === 'IDR' ? -1 : b[0] === 'IDR' ? 1 : b[1] - a[1]));
function renderExp() {
  const head = `<h1>${T('Pengeluaranku di Mula', 'Pengeluaranku')}</h1>`;
  if (CLOUD && !USER) {
    $('#exp').innerHTML = `${head}<p class="lead">Masuk untuk menyimpan dan melihat riwayat jatah pribadimu dari setiap split bill. Split bill tetap bisa dipakai tanpa login.</p><div class="card">${accountBox()}</div>${LOCAL_EXP.length ? `<p class="note" style="margin-top:14px">Ada ${LOCAL_EXP.length} catatan lama di perangkat ini. Setelah masuk, kamu bisa memindahkannya ke akunmu.</p>` : ''}`;
    return;
  }
  if (CLOUD && EXP_STATE === 'loading') { $('#exp').innerHTML = `${head}<p class="lead">Memuat riwayat…</p>`; return; }
  if (CLOUD && EXP_STATE === 'error') { $('#exp').innerHTML = `${head}<p class="lead warn">Riwayat gagal dimuat: ${esc(EXP_ERR)}</p><button class="btn" data-x="reload">Coba lagi</button>`; return; }
  const E = rows();
  // Pertama kali dibuka: kalau bulan ini kosong, tampilkan bulan terakhir yang ada catatannya.
  if (EM_AUTO && E.length && !E.some((e) => e.date.startsWith(EM))) EM = E.map((e) => e.date.slice(0, 7)).sort().pop();
  const counts = {}; E.forEach((e) => { counts[e.currency] = (counts[e.currency] || 0) + 1; });
  const main = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || 'IDR';
  const inMonth = (k) => E.filter((e) => e.date.startsWith(k));
  const ms = monthsBack(6); if (!ms.includes(EM)) ms.push(EM);
  const [y, mm] = EM.split('-').map(Number);
  const pk = mm === 1 ? (y - 1) + '-12' : y + '-' + String(mm - 1).padStart(2, '0');
  const cur = sumByCur(inMonth(EM)), prev = sumByCur(inMonth(pk));
  const owed = sumByCur(E.filter((e) => e.owed > 0 && !e.settled), 'owed');
  const list = inMonth(EM).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const mainVal = (o) => o[main] || 0;
  const max = Math.max(1, ...ms.map((k) => mainVal(sumByCur(inMonth(k)))));
  const others = curList(cur).filter(([c]) => c !== main);
  let delta = '';
  if (mainVal(prev) > 0) { const p = Math.round((mainVal(cur) - mainVal(prev)) / mainVal(prev) * 100); delta = p === 0 ? 'Sama dengan bulan lalu' : `${p > 0 ? 'Naik' : 'Turun'} ${Math.abs(p)}% dari ${MONL[(mm === 1 ? 12 : mm - 1) - 1]}`; }
  else delta = mainVal(cur) ? 'Belum ada data bulan lalu' : '';
  const owedTxt = curList(owed).map(([c, v]) => fmtMoney(v, c)).join(' + ') || fmtMoney(0, main);
  const importBox = CLOUD && USER && LOCAL_EXP.length ? `<div class="card" style="margin-bottom:16px"><p style="margin:0 0 8px">Ada <b>${LOCAL_EXP.length}</b> catatan lama yang tersimpan di perangkat ini.</p><button class="btn sm pri" data-x="import">Pindahkan ke akunku</button></div>` : '';
  $('#exp').innerHTML = `${head}<p class="lead">${CLOUD ? 'Riwayat jatah pribadimu yang tersimpan di akun.' : 'Jatahmu dari setiap split bill yang kamu simpan.'}</p>${CLOUD ? `<div class="note" style="margin:-10px 0 16px">${accountBox()}</div>` : ''}${importBox}
  <div class="stats"><div class="stat main"><div class="k">Total ${esc(MONL[mm - 1])} ${y}</div><div class="v">${fmtMoney(mainVal(cur), main)}</div><div class="d">${esc(delta)}${others.length ? `<br>${others.map(([c, v]) => esc(fmtMoney(v, c))).join(' · ')}` : ''}</div></div>
  <div class="stat"><div class="k">Catatan bulan ini</div><div class="v">${list.length}</div></div>
  <div class="stat"><div class="k">Talangan belum kembali</div><div class="v" style="color:${curList(owed).length ? 'var(--acc2)' : 'inherit'}">${esc(owedTxt)}</div></div></div>
  <div class="bars" role="list">${ms.map((k) => { const v = mainVal(sumByCur(inMonth(k))); return `<button class="brow${k === EM ? ' on' : ''}" data-m="${k}" role="listitem" aria-label="${esc(mLabel(k))} ${esc(fmtMoney(v, main))}"><span>${esc(mLabel(k))}</span><span class="t"><i style="width:${(v / max * 100).toFixed(1)}%"></i></span><span class="num">${fmtMoney(v, main)}</span></button>`; }).join('')}</div>
  <p class="note">Grafik dalam ${esc(main)}${Object.keys(counts).length > 1 ? '; mata uang lain dijumlah terpisah' : ''}. Tap bulan untuk melihat rinciannya.</p>
  <div class="elist">${list.length ? list.map((e) => `<div class="erow"><div><b>${esc(e.title)}</b><div class="m">${esc(fdate(e.date))}${e.people ? ' · ' + esc(e.people) + ' orang' : ''}${e.billTotal ? ' · bill ' + esc(fmtMoney(e.billTotal, e.currency)) : ''}</div>${Array.isArray(e.items) && e.items.length ? `<div class="m">${esc(e.items.join(', '))}</div>` : ''}</div><div class="a">${fmtMoney(e.amount, e.currency)}</div>
  <div class="act">${e.owed > 0 ? (e.settled ? `<span class="tag ok">Talangan ${fmtMoney(e.owed, e.currency)} lunas</span><button class="btn sm" data-x="unsettle" data-id="${esc(e.key)}">Batalkan lunas</button>` : `<span class="tag o">Talangan ${fmtMoney(e.owed, e.currency)}</span><button class="btn sm" data-x="settle" data-id="${esc(e.key)}">Tandai lunas</button>`) : ''}<button class="btn sm" data-x="del" data-id="${esc(e.key)}">${PEND[e.key] ? 'Yakin hapus?' : 'Hapus'}</button></div></div>`).join('') : `<div class="empty">Belum ada pengeluaran di ${esc(MONL[mm - 1])}. <a href="#chat">Split bill sekarang</a></div>`}</div>
  <details><summary>Catat pengeluaran manual</summary><form class="form" id="manForm"><div><label for="mDate">Tanggal</label><input type="date" id="mDate" value="${today()}" required></div><div><label for="mNote">Keterangan</label><input id="mNote" value="${esc(DEFAULT_MERCHANT)}" placeholder="mis. Makan siang"></div><div><label for="mAmt">Jumlah</label><div class="addp" style="margin:0"><select id="mCur" style="width:92px">${CURRENCIES.map((c) => `<option${c === main ? ' selected' : ''}>${c}</option>`).join('')}</select><input id="mAmt" inputmode="decimal" required placeholder="35.000"></div></div><button class="btn pri">Simpan</button></form></details>`;
}
$('#exp').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-m]'); if (b) { EM = b.dataset.m; EM_AUTO = false; return renderExp(); }
  const x = e.target.closest('[data-x]'); if (!x) return;
  if (x.dataset.x === 'reload') { await loadCloud(); return renderExp(); }
  if (x.dataset.x === 'import') { x.disabled = true; return importLocal(); }
  const id = x.dataset.id; const rec = rows().find((r) => r.key === id); if (!rec) return;
  if (x.dataset.x === 'del') {
    if (!PEND[id]) { PEND[id] = 1; renderExp(); setTimeout(() => { delete PEND[id]; renderExp(); }, 4000); return; }
    delete PEND[id];
    if (CLOUD) { const { error } = await SB.from('expenses').delete().eq('id', id); if (error) toast('Gagal menghapus: ' + error.message); await loadCloud(); }
    else { LOCAL_EXP = LOCAL_EXP.filter((r) => r.id !== id); saveLocalExp(); }
    return renderAll();
  }
  const settled = x.dataset.x === 'settle';
  if (CLOUD) { const { error } = await SB.from('expenses').update({ settled }).eq('id', id); if (error) toast('Gagal menyimpan: ' + error.message); await loadCloud(); }
  else { const r = LOCAL_EXP.find((r) => r.id === id); if (r) r.settled = settled; saveLocalExp(); }
  renderAll();
});
$('#exp').addEventListener('submit', async (e) => {
  if (e.target.id !== 'manForm') return;
  e.preventDefault();
  const currency = $('#mCur').value; const amt = Math.abs(toMoney($('#mAmt').value, minorDigits(currency)) ?? 0); if (!amt) return;
  const d = $('#mDate').value || today();
  const res = await saveShare({ ref: 'manual-' + uid(), date: d, title: $('#mNote').value.trim().slice(0, 120) || 'Pengeluaran', amount: amt, currency, owed: 0 });
  if (!res.ok) toast(res.error ? 'Gagal menyimpan: ' + res.error : 'Masuk dulu untuk menyimpan.');
  EM = d.slice(0, 7); EM_AUTO = false; renderExp();
});

/* ---------- rekening & akun ---------- */
const BANKS = ['BCA', 'BRI', 'BNI', 'Mandiri', 'BSI', 'CIMB Niaga', 'Permata', 'SeaBank', 'Bank Jago', 'blu by BCA', 'GoPay', 'OVO', 'DANA', 'ShopeePay', 'Lainnya'];
function renderRek() {
  $('#rek').innerHTML = `<h1>${CLOUD ? 'Akun, rekening & profil' : 'Rekening & profil'}</h1>
  ${CLOUD ? `<div class="sec" style="margin-top:8px"><h2>Akun</h2>${accountBox()}<p class="note">Akun dipakai untuk menyimpan riwayat pengeluaran. Split bill tetap bisa dipakai tanpa login.</p></div>` : ''}
  <div class="sec"><h2>Profil & rekening</h2><p class="lead" style="margin-bottom:12px">Rekening yang dipilih dicantumkan di pesan WhatsApp sebagai tujuan transfer. Data ini tersimpan di browser perangkatmu saja dan tidak dikirim ke server.</p>
  <form id="profForm" class="form" style="grid-template-columns:minmax(0,1fr) auto"><div><label for="pName">Namamu (dipakai menggantikan "Aku" di pesan)</label><input id="pName" value="${esc(PROF.name)}" placeholder="mis. Salwa"></div><button class="btn">Simpan nama</button></form></div>
  <div class="sec"><h2>Rekening tersimpan</h2>
  ${PROF.accounts.length ? PROF.accounts.map((a) => `<div class="acc"><div class="bk">${esc(a.bank.slice(0, 4))}</div><div><div class="nm">${esc(a.bank)}${a.id === PROF.def ? ' <span class="tag">Utama</span>' : ''}</div><div class="no">${esc(a.number)}</div><div class="note">a.n. ${esc(a.holder || '-')}</div></div><div class="btns">${a.id !== PROF.def ? `<button class="btn sm" data-r="def" data-id="${esc(a.id)}">Jadikan utama</button>` : ''}<button class="btn sm" data-r="del" data-id="${esc(a.id)}">${PEND['r' + a.id] ? 'Yakin hapus?' : 'Hapus'}</button></div></div>`).join('') : '<div class="empty">Belum ada rekening. Tambahkan di bawah.</div>'}
  <form class="form" id="accForm"><div><label for="aBank">Bank / e-wallet</label><select id="aBank">${BANKS.map((b) => `<option>${b}</option>`).join('')}</select></div><div><label for="aNo">Nomor rekening / HP</label><input id="aNo" inputmode="numeric" required></div><div><label for="aHolder">Atas nama</label><input id="aHolder" value="${esc(PROF.name)}"></div><button class="btn pri">Tambah</button></form></div>`;
}
$('#rek').addEventListener('submit', (e) => {
  if (e.target.id === 'profForm') { e.preventDefault(); PROF.name = $('#pName').value.trim().slice(0, 40); saveProf(); return; }
  if (e.target.id === 'accForm') { e.preventDefault(); const no = $('#aNo').value.replace(/[^\d\- ]/g, '').trim(); if (!no) return; const id = 'a' + uid(); PROF.accounts.push({ id, bank: $('#aBank').value, number: no.slice(0, 30), holder: $('#aHolder').value.trim().slice(0, 60) }); if (!PROF.def) PROF.def = id; saveProf(); }
});
$('#rek').addEventListener('click', (e) => {
  const x = e.target.closest('[data-r]'); if (!x) return; const id = x.dataset.id;
  if (x.dataset.r === 'def') { PROF.def = id; return saveProf(); }
  if (PEND['r' + id]) { delete PEND['r' + id]; PROF.accounts = PROF.accounts.filter((a) => a.id !== id); if (PROF.def === id) PROF.def = PROF.accounts[0]?.id || ''; if (S.acc === id) S.acc = PROF.def; saveProf(); }
  else { PEND['r' + id] = 1; renderRek(); setTimeout(() => { delete PEND['r' + id]; renderRek(); }, 4000); }
});

/* ---------- routing ---------- */
// Jangan render ulang area yang sedang diketik pengguna (agar input tidak hilang).
const typingIn = (el) => { const a = document.activeElement; return a && el.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName); };
function renderAll() {
  setStatus();
  if (!typingIn($('#exp'))) renderExp();
  if (!typingIn($('#rek'))) renderRek();
  if (S.msgs.length && !typingIn(log)) renderLog();
}
const VIEWS = ['beranda', 'chat', 'pengeluaran', 'rekening'];
function route() {
  const h = location.hash.slice(1); const v = VIEWS.includes(h) ? h : 'beranda';
  if (v !== 'chat') closeCamera();
  VIEWS.forEach((x) => $('#v-' + x).classList.toggle('on', x === v));
  document.querySelectorAll('[data-nav]').forEach((a) => { if (a.dataset.nav === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (v === 'chat' && !S.msgs.length) { welcome(); renderLog(); }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
loadLocal(); route(); renderAll();
initAuth();
