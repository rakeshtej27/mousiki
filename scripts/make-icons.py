"""Render resources/icon.svg into every icon size. Needs: pip install playwright pillow"""
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
svg = (root / 'resources/icon.svg').read_text()

def render(page, w, h, html):
    page.set_viewport_size({'width': w, 'height': h})
    page.set_content(f'<style>html,body{{margin:0;background:transparent}}</style>{html}')
    return Image.open(BytesIO(page.screenshot(omit_background=True))).convert('RGBA')

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page()
    full = render(page, 1024, 1024, svg.replace('<svg ', '<svg width="1024" height="1024" ', 1))
    banner = render(page, 320, 180,
        '<div style="width:320px;height:180px;background:#000;display:flex;align-items:center;justify-content:center;gap:14px;font:600 40px sans-serif;color:#fff">'
        + svg.replace('<svg ', '<svg width="92" height="92" style="border-radius:22px" ', 1) + 'mousikí</div>')
    browser.close()

def rounded(img, radius):
    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, img.width - 1, img.height - 1), radius, fill=255)
    out = img.copy(); out.putalpha(mask); return out

def save(img, path, size=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    (img.resize((size, size), Image.LANCZOS) if size else img).save(path)

soft = rounded(full, 224)
save(full.convert('RGB'), root / 'resources/icon-ios.png')
save(soft, root / 'build/icon.png')
for s in (16, 32, 48, 64, 128, 256, 512):
    save(soft, root / f'build/icons/{s}x{s}.png', s)
soft.save(root / 'build/icon.ico', sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
for s in (192, 512):
    save(full, root / f'www/icons/icon-{s}.png', s)
save(soft, root / 'www/icons/logo.png', 128)
for density, s in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    base = root / f'resources/android/mipmap-{density}'
    save(soft, base / 'ic_launcher.png', s)
    save(rounded(full, 512), base / 'ic_launcher_round.png', s)
    # Adaptive foreground: artwork on a larger canvas so launcher masks do not clip the lyre.
    side = round(s * 108 / 48)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 255))
    inner = round(side * 0.84)
    canvas.paste(full.resize((inner, inner), Image.LANCZOS), ((side - inner) // 2,) * 2)
    save(canvas, base / 'ic_launcher_foreground.png')
save(banner, root / 'resources/android/drawable-xhdpi/tv_banner.png')
print('icons written')

splash = Image.new('RGB', (2732, 2732), (0, 0, 0))
mark = soft.resize((480, 480), Image.LANCZOS)
splash.paste(mark, ((2732 - 480) // 2,) * 2, mark)
splash.save(root / 'resources/splash.png', optimize=True)
