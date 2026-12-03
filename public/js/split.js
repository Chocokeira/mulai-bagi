// Perhitungan split bill. Semua pembagian dihitung di sini (bukan oleh AI),
// dalam satuan terkecil mata uang supaya jumlah bagian selalu sama persis dengan total.

export function minorDigits(currency = 'IDR') {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
}
const pow = (d) => 10 ** d;
export const roundTo = (n, d) => Math.round((Number(n) || 0) * pow(d)) / pow(d);

/** Ubah input teks pengguna jadi angka uang. "28.000" → 28000 (IDR), "12,50" → 12.5 (SGD). */
export function toMoney(v, digits = 0) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? roundTo(v, digits) : null;
  let s = String(v).replace(/[^\d.,-]/g, '');
  if (!s) return null;
  if (digits === 0) {
    s = s.replace(/[.,]00$/, '').replace(/[.,]/g, '');
  } else {
    const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    s = last >= 0 && s.length - last - 1 <= digits ? s.slice(0, last).replace(/[.,]/g, '') + '.' + s.slice(last + 1) : s.replace(/[.,]/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? roundTo(n, digits) : null;
}

const fmtCache = new Map();
function nf(currency) {
  const d = minorDigits(currency);
  if (!fmtCache.has(d)) fmtCache.set(d, new Intl.NumberFormat('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d }));
  return fmtCache.get(d);
}
/** Angka tanpa simbol, mis. 28.000 atau 12,50 */
export const fmtNum = (n, currency = 'IDR') => nf(currency).format(roundTo(n, minorDigits(currency)));
/** Angka dengan simbol: "Rp 28.000", "SGD 12,50" */
export function fmtMoney(n, currency = 'IDR') {
  const neg = n < 0 ? '−' : '';
  const body = fmtNum(Math.abs(n || 0), currency);
  return neg + (currency === 'IDR' ? 'Rp ' : currency + ' ') + body;
}

export function billTotals(b) {
  const d = minorDigits(b.currency);
  const sub = roundTo(b.items.reduce((a, it) => a + (Number(it.total) || 0), 0), d);
  const extra = roundTo((b.service || 0) + (b.tax || 0) - (b.discount || 0), d);
  const grand = Math.max(0, roundTo(sub + extra, d));
  return { sub, extra, grand, digits: d };
}

/** Bandingkan angka yang sudah diedit dengan subtotal/total yang tercetak di struk. */
export function checkBill(b) {
  const { sub, grand, digits } = billTotals(b);
  const unit = pow(-digits);
  const itemTol = Math.max(1, b.items.length) * unit + 1e-9;
  const totalTol = Math.max(itemTol, digits === 0 ? 100 : 0.05); // pembulatan kasir
  const has = (v) => v !== null && v !== undefined && v !== '';
  const subDiff = has(b.printedSubtotal) ? roundTo(sub - b.printedSubtotal, digits) : null;
  const totDiff = has(b.printedTotal) ? roundTo(grand - b.printedTotal, digits) : null;
  return {
    sub, grand,
    subtotal: subDiff === null ? 'unknown' : Math.abs(subDiff) <= itemTol ? 'ok' : 'mismatch',
    total: totDiff === null ? 'unknown' : Math.abs(totDiff) <= totalTol ? 'ok' : 'mismatch',
    subDiff, totDiff,
  };
}

/**
 * Hitung bagian tiap orang.
 * bill: {items:[{name,total}], service, tax, discount, currency}
 * assign: array per item {nama: bobot}
 * Hasil: list [{name, amt, exact, base, items:[{name, part, f}]}], un (indeks item tanpa pemilik), grand.
 * Jika semua item punya pemilik, jumlah amt === grand (dijamin, dalam satuan terkecil).
 */
export function computeSplit(bill, people, assign) {
  const { sub, extra, grand, digits } = billTotals(bill);
  const M = pow(digits);
  const subM = Math.round(sub * M), extraM = Math.round(extra * M), grandM = Math.round(grand * M);
  const P = new Map(people.map((p) => [p, { name: p, baseM: 0, items: [] }]));
  const un = [];
  bill.items.forEach((it, i) => {
    const sh = assign[i] || {};
    const ks = Object.keys(sh).filter((k) => P.has(k) && sh[k] > 0);
    if (!ks.length) { un.push(i); return; }
    const tw = ks.reduce((a, k) => a + sh[k], 0);
    const totM = Math.round((Number(it.total) || 0) * M);
    ks.forEach((k) => {
      const partM = (totM * sh[k]) / tw;
      const p = P.get(k);
      p.baseM += partM;
      p.items.push({ name: it.name, part: partM / M, f: sh[k] === tw ? '' : `${fmtW(sh[k])}/${fmtW(tw)}` });
    });
  });
  const list = [...P.values()].filter((p) => p.items.length);
  list.forEach((p) => {
    p.exactM = subM ? p.baseM + (extraM * p.baseM) / subM : 0;
    p.amtM = Math.floor(p.exactM + 1e-9);
  });
  const target = un.length ? Math.round(list.reduce((a, p) => a + p.exactM, 0)) : grandM;
  let rem = target - list.reduce((a, p) => a + p.amtM, 0);
  [...list].sort((a, b) => (b.exactM - b.amtM) - (a.exactM - a.amtM) || a.name.localeCompare(b.name))
    .forEach((p) => { if (rem > 0) { p.amtM++; rem--; } });
  // rem < 0 hanya mungkin jika target < jumlah floor; kurangi dari yang terbesar.
  [...list].sort((a, b) => b.amtM - a.amtM).forEach((p) => { if (rem < 0 && p.amtM > 0) { p.amtM--; rem++; } });
  const out = list.map((p) => ({ name: p.name, items: p.items, base: p.baseM / M, exact: p.exactM / M, amt: p.amtM / M, amtMinor: p.amtM }));
  const sumMinor = out.reduce((a, p) => a + p.amtMinor, 0);
  return { list: out, un, grand, sub, extra, digits, balanced: !un.length && sumMinor === grandM };
}
const fmtW = (w) => String(Math.round(w * 100) / 100);
