"""Tes browser end-to-end: browser -> Worker (src/worker.js) -> InferHub tiruan; Supabase diganti modul palsu.
Butuh: dev server di 8701 (lokal), 8702 (Supabase), 8703 (scope any + total salah). Lihat README bagian Tes.
"""
import os, sys, json
from playwright.sync_api import sync_playwright

FIX = os.path.join(os.path.dirname(__file__), '..', '..', 'scripts', 'fixtures')
FAKE_SB = open(os.path.join(os.path.dirname(__file__), 'fake-supabase.js')).read()
SHOTS = os.environ.get('SHOTS', '/tmp')
results = []

def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail and not cond else ''))

def page_for(browser, port, width=390):
    ctx = browser.new_context(viewport={'width': width, 'height': 860})
    ctx.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm', lambda r: r.fulfill(status=200, content_type='text/javascript', body=FAKE_SB))
    ctx.route('https://fonts.googleapis.com/**', lambda r: r.abort())
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    return ctx, pg, errs

def upload(pg, name, hub=4100):
    import urllib.request; urllib.request.urlopen(f'http://localhost:{hub}/__next?name=' + name.rsplit('.',1)[0]).read()
    pg.set_input_files('#file', os.path.join(FIX, name))
    pg.wait_for_function("() => !document.querySelector('.dots')", timeout=15000)
    pg.wait_for_timeout(200)

with sync_playwright() as p:
    b = p.chromium.launch()

    # ---------- 1. Mode lokal, struk Cafe Mula ----------
    ctx, pg, errs = page_for(b, 8701)
    pg.goto('http://localhost:8701/#chat'); pg.wait_for_selector('#log .bubble')
    check('welcome umum + tombol kamera/galeri', 'restoran, kafe, minimarket, atau toko' in pg.inner_text('#log') and pg.query_selector('[data-act=camera]') is not None and pg.query_selector('[data-act=pick]') is not None)
    upload(pg, '01-cafe-mula.jpg')
    t = pg.inner_text('#log')
    check('foto terbaca: 4 item dari Cafe Mula', 'Ketemu 4 item dari Cafe Mula' in t, t[-300:])
    check('merchant terisi', pg.input_value('#g-merchant') == 'Cafe Mula')
    check('tanggal dari struk', pg.input_value('#g-date') == '2026-11-28')
    check('cocok dengan total struk', 'Cocok dengan total di struk' in pg.inner_text('#totBox'))
    pg.screenshot(path=f'{SHOTS}/e2e-1-items.png', full_page=True)
    pg.click('[data-act=toAssign]')
    pg.fill('#txt', 'kopi sama matcha punyaku, sisanya budi, nasgor bagi dua'); pg.press('#txt', 'Enter')
    pg.wait_for_selector('[data-act=save]', timeout=10000)
    res = pg.inner_text('#log')
    check('hasil split muncul dengan total 184.800', 'Rp 184.800' in res, res[-400:])
    pg.click('[data-act=save]'); pg.wait_for_timeout(300)
    check('simpan lokal berhasil', 'tersimpan di perangkat ini' in pg.inner_text('#log').lower())
    pg.click('[data-act=save]'); pg.wait_for_timeout(300)
    n = pg.evaluate("JSON.parse(localStorage.getItem('mula.exp')).length")
    check('simpan dua kali tetap 1 catatan (lokal)', n == 1, str(n))
    pg.goto('http://localhost:8701/#pengeluaran'); pg.wait_for_timeout(300)
    check('halaman pengeluaran menampilkan Cafe Mula', 'Cafe Mula' in pg.inner_text('#exp'))
    check('tanpa error JS (lokal)', not errs, '; '.join(errs))
    ctx.close()

    # ---------- 2. Foto buram/terpotong ----------
    ctx, pg, errs = page_for(b, 8701)
    pg.goto('http://localhost:8701/#chat'); pg.wait_for_selector('#log .bubble')
    upload(pg, '04-buram-terpotong.jpg')
    t = pg.inner_text('#log')
    check('foto buram: pesan jelas + minta foto ulang', 'terpotong' in t and 'Foto ulang' in t, t[-300:])
    check('foto buram: tidak lanjut ke kartu struk', pg.query_selector('#itemsCard') is None)
    pg.screenshot(path=f'{SHOTS}/e2e-2-blurry.png')
    ctx.close()

    # ---------- 3. Scope any + total tidak cocok ----------
    ctx, pg, errs = page_for(b, 8703, width=1200)
    pg.goto('http://localhost:8703/#beranda'); pg.wait_for_timeout(300)
    check('scope any: copy landing berubah', 'Foto struknya' in pg.inner_text('h1'))
    pg.goto('http://localhost:8703/#chat'); pg.wait_for_selector('#log .bubble')
    check('scope any: welcome tidak menyebut Cafe Mula', 'Mula' not in pg.inner_text('#log').replace('Mulai', ''))
    upload(pg, '02-restoran.jpg', hub=4101)
    check('restoran: merchant terbaca', pg.input_value('#g-merchant') == 'Rumah Makan Daun Pisang')
    check('total salah: peringatan muncul', 'beda' in pg.inner_text('#totBox'))
    pg.click('[data-act=toAssign]'); pg.wait_for_timeout(200)
    check('total salah: diminta konfirmasi sebelum lanjut', pg.query_selector('[data-act=confirmGo]') is not None and pg.query_selector('#assignCard') is None)
    pg.screenshot(path=f'{SHOTS}/e2e-3-mismatch.png', full_page=True)
    pg.fill('#g-ptot', '136.620'); pg.press('#g-ptot', 'Tab'); pg.wait_for_timeout(100)
    check('setelah dikoreksi: cocok', 'Cocok dengan total di struk' in pg.inner_text('#totBox'))
    pg.click('#itemsCard [data-act=toAssign]'); pg.wait_for_timeout(200)
    check('setelah dikoreksi: lanjut tanpa konfirmasi', pg.query_selector('#assignCard') is not None)
    check('tanpa error JS (any)', not errs, '; '.join(errs))
    ctx.close()

    # ---------- 4. Supabase: tamu -> login -> simpan; dua akun terpisah ----------
    ctx, pg, errs = page_for(b, 8702)
    pg.goto('http://localhost:8702/#chat'); pg.wait_for_selector('#log .bubble')
    check('supabase client dibuat dengan publishable key', pg.evaluate('window.__sbInit && window.__sbInit.key') == 'sb_publishable_test')
    pg.click('[data-act=demo]'); pg.click('[data-act=toAssign]')
    pg.fill('#txt', 'bagi'); pg.press('#txt', 'Enter'); pg.wait_for_selector('[data-act=save]')
    pg.click('[data-act=save]'); pg.wait_for_timeout(200)
    check('tamu: diminta login saat simpan', pg.query_selector('#log [data-auth=form]') is not None)
    pg.fill('#log [data-auth=form] input[type=email]', 'a@example.test'); pg.click('#log [data-auth=form] button'); pg.wait_for_timeout(200)
    otp = pg.evaluate('window.__lastOtp')
    check('redirect magic link = /auth/callback', otp and otp['redirect'] == 'http://localhost:8702/auth/callback', json.dumps(otp))
    pg.goto('http://localhost:8702/auth/callback?code=a@example.test'); pg.wait_for_timeout(800)
    check('callback kembali ke #chat', pg.url.endswith('/#chat'), pg.url)
    rows = pg.evaluate("JSON.parse(localStorage.getItem('fake-sb-rows')||'[]')")
    check('jatah tertunda tersimpan otomatis setelah login', len(rows) == 1 and rows[0]['user_id'] == 'user-a@example.test', json.dumps(rows))
    check('data minimum: tanpa foto/item', set(rows[0].keys()) <= {'id', 'user_id', 'client_ref', 'spent_on', 'title', 'amount', 'currency', 'owed_amount', 'settled', 'created_at'}, str(rows[0].keys()))
    # split kedua, simpan dua kali -> 1 baris baru saja
    pg.click('[data-act=demo]'); pg.click('[data-act=toAssign]')
    pg.fill('#txt', 'bagi'); pg.press('#txt', 'Enter'); pg.wait_for_selector('[data-act=save]')
    pg.click('[data-act=save]'); pg.wait_for_timeout(300); pg.click('[data-act=save]'); pg.wait_for_timeout(300)
    rows = pg.evaluate("JSON.parse(localStorage.getItem('fake-sb-rows')||'[]')")
    check('simpan ulang tidak membuat entri ganda', len(rows) == 2, str(len(rows)))
    pg.goto('http://localhost:8702/#pengeluaran'); pg.wait_for_timeout(400)
    e = pg.inner_text('#exp')
    check('pengeluaran dari akun: 2 catatan', e.count('Kedai Contoh') >= 2, e[:300])
    pg.screenshot(path=f'{SHOTS}/e2e-4-expenses.png', full_page=True)
    pg.click('[data-auth=out]'); pg.wait_for_timeout(300)
    check('setelah keluar: riwayat disembunyikan', 'Masuk untuk menyimpan' in pg.inner_text('#exp'))
    pg.goto('http://localhost:8702/auth/callback?code=b@example.test'); pg.wait_for_timeout(800)
    pg.goto('http://localhost:8702/#pengeluaran'); pg.wait_for_timeout(400)
    e = pg.inner_text('#exp')
    check('akun B tidak melihat riwayat akun A', 'Belum ada pengeluaran' in e and 'b@example.test' in e, e[:300])
    check('tanpa error JS (supabase)', not errs, '; '.join(errs))
    ctx.close()
    b.close()

fails = [r for r in results if not r[1]]
print(f'\n{len(results) - len(fails)}/{len(results)} cek lulus')
sys.exit(1 if fails else 0)
