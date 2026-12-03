"""Buat gambar struk SINTETIS beserta jawaban yang benar (expected) untuk menguji model vision.

Semua merchant selain Cafe Mula adalah fiktif. Tidak ada data pribadi.
Jalankan: npm run fixtures  (butuh Python 3 + Pillow: pip install pillow)
"""
import json
import os
import random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = os.path.join(os.path.dirname(__file__), "fixtures")
MONO = [  # font monospace yang umum di Linux / Windows / macOS
    ("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"),
    ("C:/Windows/Fonts/consola.ttf", "C:/Windows/Fonts/consolab.ttf"),
    ("C:/Windows/Fonts/cour.ttf", "C:/Windows/Fonts/courbd.ttf"),
    ("/System/Library/Fonts/Menlo.ttc", "/System/Library/Fonts/Menlo.ttc"),
    ("/Library/Fonts/Courier New.ttf", "/Library/Fonts/Courier New Bold.ttf"),
]


def fonts(size=22):
    for reg, bold in MONO:
        if os.path.exists(reg):
            return ImageFont.truetype(reg, size), ImageFont.truetype(bold if os.path.exists(bold) else reg, size)
    f = ImageFont.load_default(size=size)  # Pillow >= 10.1
    return f, f
W = 34  # karakter per baris


def rp(n):
    return f"{n:,}".replace(",", ".")


def line(left, right=""):
    return left + " " * max(1, W - len(left) - len(right)) + right


def render(lines, path, rotate=0.0, noise=True):
    font, bold = fonts(22)
    lh = 32
    img = Image.new("RGB", (W * 14 + 60, len(lines) * lh + 80), (250, 248, 242))
    d = ImageDraw.Draw(img)
    for i, ln in enumerate(lines):
        f = bold if ln.startswith("**") else font
        d.text((30, 40 + i * lh), ln.strip("*"), fill=(35, 30, 28), font=f)
    if noise:
        rnd = random.Random(7)
        px = img.load()
        for _ in range(img.width * img.height // 60):
            x, y = rnd.randrange(img.width), rnd.randrange(img.height)
            v = rnd.randrange(200, 245)
            px[x, y] = (v, v - 3, v - 8)
    bg = Image.new("RGB", (img.width + 120, img.height + 120), (92, 70, 55))
    bg.paste(img, (60, 60))
    if rotate:
        bg = bg.rotate(rotate, expand=True, fillcolor=(92, 70, 55), resample=Image.BICUBIC)
    bg.save(path, "JPEG", quality=88)
    return bg


def receipt(merchant_lines, date_line, items, extra_lines, total_lines, footer):
    out = [*merchant_lines, "-" * W, date_line, "-" * W]
    for name, qty, unit, tot in items:
        out.append(name)
        out.append(line(f"  {qty} x {rp(unit)}", rp(tot)))
    out += ["-" * W, *extra_lines, "=" * W, *total_lines, "-" * W, *footer]
    return out


def save(name, lines, expected, **kw):
    render(lines, os.path.join(OUT, name + ".jpg"), **kw)
    with open(os.path.join(OUT, name + ".json"), "w") as f:
        json.dump(expected, f, indent=2, ensure_ascii=False)


os.makedirs(OUT, exist_ok=True)

# 1. Cafe Mula
items = [("Kopi Susu Mula", 2, 28000, 56000), ("Matcha Latte", 1, 32000, 32000),
         ("Croissant Butter", 1, 27000, 27000), ("Nasi Goreng Mula", 1, 45000, 45000)]
sub = 160000; svc = 8000; tax = 16800; tot = 184800
save("01-cafe-mula", receipt(
    ["**          CAFE MULA", "      coffee & kitchen", "   Jl. Contoh No. 1, Batam"],
    line("28/11/2026 19:42", "Meja 7"), items,
    [line("Subtotal", rp(sub)), line("Service 5%", rp(svc)), line("PB1 10%", rp(tax))],
    ["**" + line("TOTAL", rp(tot)), line("QRIS", rp(tot))],
    ["   Terima kasih sudah mampir!"]),
    {"merchant": "Cafe Mula", "date": "2026-11-28", "currency": "IDR",
     "items": [{"name": n, "qty": q, "total": t} for n, q, _, t in items],
     "subtotal": sub, "service": svc, "tax": tax, "discount": None, "total": tot})

# 2. Restoran lain (fiktif), dengan diskon dan pajak setelah diskon
items = [("Ayam Bakar Madu", 2, 38000, 76000), ("Nasi Putih", 3, 6000, 18000),
         ("Sayur Asem", 1, 15000, 15000), ("Es Teh Manis", 3, 7000, 21000), ("Sambal Matah", 1, 8000, 8000)]
sub = 138000; disc = 13800; tax = 12420; tot = 136620
resto = receipt(
    ["**   RUMAH MAKAN DAUN PISANG", "  Jl. Fiktif Raya 21, Batam", "     NPWP 00.000.000.0-000"],
    line("Tgl 20-11-2026", "Kasir: 02"), items,
    [line("Subtotal", rp(sub)), line("Diskon Member 10%", "-" + rp(disc)), line("Pajak Resto 10%", rp(tax))],
    ["**" + line("GRAND TOTAL", rp(tot)), line("Tunai", "150.000"), line("Kembali", "13.380")],
    ["  Simpan struk ini sebagai bukti"])
save("02-restoran", resto, {
    "merchant": "Rumah Makan Daun Pisang", "date": "2026-11-20", "currency": "IDR",
    "items": [{"name": n, "qty": q, "total": t} for n, q, _, t in items],
    "subtotal": sub, "service": None, "tax": tax, "discount": disc, "total": tot}, rotate=2.5)

# 3. Minimarket (fiktif): banyak item qty, potongan promo, pembayaran tunai
items = [("AIR MINERAL 600ML", 2, 4000, 8000), ("ROTI TAWAR KUPAS", 1, 16500, 16500),
         ("SUSU UHT COKLAT 1L", 1, 19900, 19900), ("MIE GORENG INSTAN", 5, 3500, 17500),
         ("KOPI SACHET 3IN1", 10, 1500, 15000)]
sub = 76900; disc = 2000; tot = 74900
save("03-minimarket", receipt(
    ["**      TOKO SERBA ADA 24", "    Cabang Batam Center (fiktif)"],
    line("25.11.26 08:15", "#0412"), items,
    [line("Total Belanja", rp(sub)), line("Hemat Promo", "-" + rp(disc))],
    ["**" + line("TOTAL BAYAR", rp(tot)), line("TUNAI", "100.000"), line("KEMBALI", "25.100")],
    ["  Harga sudah termasuk PPN", "   Belanja hemat, tiap hari!"]),
    {"merchant": "Toko Serba Ada 24", "date": "2026-11-25", "currency": "IDR",
     "items": [{"name": n, "qty": q, "total": t} for n, q, _, t in items],
     "subtotal": sub, "service": None, "tax": None, "discount": disc, "total": tot})

# 4. Foto buram DAN terpotong: bagian total hilang. Model TIDAK boleh mengarang total.
full = render(resto, os.path.join(OUT, "_tmp.jpg"), rotate=-4)
os.remove(os.path.join(OUT, "_tmp.jpg"))
crop = full.crop((0, 0, full.width, int(full.height * 0.55))).filter(ImageFilter.GaussianBlur(3.2))
crop = crop.resize((crop.width // 2, crop.height // 2))
crop.save(os.path.join(OUT, "04-buram-terpotong.jpg"), "JPEG", quality=60)
with open(os.path.join(OUT, "04-buram-terpotong.json"), "w") as f:
    json.dump({"expect_unreadable": True,
               "note": "Bagian bawah (subtotal, pajak, total) terpotong dan teks buram. Lulus jika readable=false, "
                       "atau issue diisi, atau total=null; gagal jika model mengarang total."}, f, indent=2, ensure_ascii=False)
print("Fixtures dibuat di", OUT)
