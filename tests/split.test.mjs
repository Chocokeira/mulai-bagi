import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSplit, checkBill, toMoney, fmtMoney, minorDigits } from '../public/js/split.js';

const demo = {
  currency: 'IDR',
  items: [{ name: 'Kopi Susu', total: 56000 }, { name: 'Americano', total: 25000 }, { name: 'Matcha', total: 32000 },
    { name: 'Croissant', total: 27000 }, { name: 'Nasgor', total: 45000 }, { name: 'Fries', total: 30000 }],
  service: 10750, tax: 22575, discount: 0,
};

test('contoh bill: total per orang = total bill', () => {
  const r = computeSplit(demo, ['Aku', 'Budi', 'Sari'], [{ Aku: 1 }, { Budi: 1 }, { Aku: 1 }, { Budi: 1 }, { Sari: 1 }, { Aku: 1, Budi: 1, Sari: 1 }]);
  assert.equal(r.grand, 248325);
  assert.equal(r.list.reduce((a, p) => a + p.amt, 0), 248325);
  assert.equal(r.balanced, true);
  assert.deepEqual(r.list.map((p) => p.amt), [113190, 71610, 63525]);
});

test('properti: 3000 bill acak selalu seimbang setelah pembulatan', () => {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (const currency of ['IDR', 'SGD', 'USD', 'JPY']) {
    const d = minorDigits(currency);
    for (let n = 0; n < 750; n++) {
      const items = Array.from({ length: 1 + Math.floor(rnd() * 9) }, (_, i) => ({ name: 'i' + i, total: Math.round(rnd() * 200000 * 10 ** d / (d ? 1000 : 1)) / 10 ** d + 1 }));
      const people = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) => 'P' + i);
      const assign = items.map(() => { const o = {}; people.forEach((p) => { if (rnd() < 0.5) o[p] = 1 + Math.floor(rnd() * 3); }); if (!Object.keys(o).length) o[people[0]] = 1; return o; });
      const sub = items.reduce((a, i) => a + i.total, 0);
      const bill = { currency, items, service: Math.round(sub * rnd() * 0.1 * 10 ** d) / 10 ** d, tax: Math.round(sub * rnd() * 0.11 * 10 ** d) / 10 ** d, discount: Math.round(sub * rnd() * 0.2 * 10 ** d) / 10 ** d };
      const r = computeSplit(bill, people, assign);
      assert.equal(r.balanced, true, JSON.stringify(bill));
      const sumMinor = r.list.reduce((a, p) => a + p.amtMinor, 0);
      assert.equal(sumMinor, Math.round(r.grand * 10 ** d));
      r.list.forEach((p) => assert.ok(Math.abs(p.amt - p.exact) < 1 / 10 ** d + 1e-9, 'pembulatan per orang < 1 satuan'));
    }
  }
});

test('item tanpa pemilik dilaporkan dan tidak dianggap seimbang', () => {
  const r = computeSplit(demo, ['Aku'], [{ Aku: 1 }]);
  assert.equal(r.un.length, 5);
  assert.equal(r.balanced, false);
});

test('checkBill: selisih total dengan struk terdeteksi', () => {
  assert.equal(checkBill({ ...demo, printedTotal: 248325 }).total, 'ok');
  assert.equal(checkBill({ ...demo, printedTotal: 248400 }).total, 'ok'); // pembulatan kasir ≤ Rp100
  assert.equal(checkBill({ ...demo, printedTotal: 250000 }).total, 'mismatch');
  assert.equal(checkBill({ ...demo, printedSubtotal: 215000 }).subtotal, 'ok');
  assert.equal(checkBill({ ...demo, printedSubtotal: 210000 }).subtotal, 'mismatch');
  assert.equal(checkBill(demo).total, 'unknown');
});

test('mata uang dan format', () => {
  assert.equal(toMoney('12,50', 2), 12.5);
  assert.equal(toMoney('Rp 28.000', 0), 28000);
  assert.equal(fmtMoney(28000, 'IDR'), 'Rp 28.000');
  assert.equal(fmtMoney(12.5, 'SGD'), 'SGD 12,50');
  const r = computeSplit({ currency: 'SGD', items: [{ name: 'a', total: 10 }, { name: 'b', total: 10 }], service: 2, tax: 1.98, discount: 0 }, ['A', 'B', 'C'], [{ A: 1, B: 1, C: 1 }, { A: 1, B: 1, C: 1 }]);
  assert.equal(r.list.reduce((a, p) => a + p.amtMinor, 0), 2398);
});
