"""ALAC (.m4a) and AIFF files: detected, labelled with their real quality, and actually played (converted on the fly).
Also an AAC .m4a must stay an ordinary, non-lossless song. Needs ffmpeg and playwright chromium.
Usage: python3 tests/e2e_convert.py [screenshot-dir]"""
import functools, subprocess, sys, tempfile, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parent.parent
shots = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()); shots.mkdir(parents=True, exist_ok=True)
tmp = Path(tempfile.mkdtemp())
def ff(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)
tone = lambda f: ['-f', 'lavfi', '-i', f'sine=frequency={f}:duration=14']
meta = lambda t: ['-metadata', f'title={t}', '-metadata', 'artist=Apple Quartet']
alac, alac_end, aiff, aac = tmp / 'Cider Lossless.m4a', tmp / 'Tail Index.m4a', tmp / 'Field Recording.aiff', tmp / 'Plain AAC.m4a'
ff(*tone(440), '-ac', '2', '-ar', '96000', '-sample_fmt', 's32p', '-c:a', 'alac', *meta('Cider Lossless'), '-movflags', '+faststart', str(alac))
ff(*tone(300), '-ac', '2', '-ar', '44100', '-c:a', 'alac', *meta('Tail Index'), str(alac_end))  # the index box sits at the end
ff(*tone(330), '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s24be', *meta('Field Recording'), str(aiff))
ff(*tone(220), '-ac', '2', '-c:a', 'aac', *meta('Plain AAC'), str(aac))

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(root / 'www')))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{server.server_port}/index.html'

with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    page = b.new_context(viewport={'width': 393, 'height': 852}).new_page()
    errors = []
    page.add_init_script("window.__els = new Set(); const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { window.__els.add(this); return play.call(this); };")
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL)
    page.locator('#files').set_input_files([str(alac), str(alac_end), str(aiff), str(aac)])
    expect(page.locator('#view li')).to_have_count(4)
    rows = {r.locator('.title').inner_text(): r.locator('.sub').inner_text() for r in page.locator('#view li .item').all()}
    print(rows)
    assert rows['Cider Lossless'].endswith('· ALAC'), rows
    assert rows['Tail Index'].endswith('· ALAC'), rows
    assert rows['Field Recording'].endswith('· AIFF'), rows
    assert 'ALAC' not in rows['Plain AAC'] and 'AIFF' not in rows['Plain AAC'], rows
    page.screenshot(path=shots / 'convert-library.png')

    for title in ['Cider Lossless', 'Tail Index', 'Field Recording']:
        page.get_by_role('button', name=title).first.click()
        expect(page.locator('#mini [aria-label=Pause]')).to_be_visible(timeout=20000)
        page.wait_for_timeout(1500)
        st = page.evaluate("""() => { const a = [...window.__els].find(x => x.src && !x.paused); return a && { t: a.currentTime, d: a.duration, src: a.src.slice(0, 5) }; }""")
        print(title, st)
        assert st and st['t'] > 0.8 and 13 < st['d'] < 15 and st['src'] == 'blob:', (title, st)
        page.locator('#mini [aria-label=Pause]').click()

    # the plain AAC file plays as it is, with no conversion step
    page.get_by_role('button', name='Plain AAC').first.click()
    expect(page.locator('#mini [aria-label=Pause]')).to_be_visible(timeout=20000)
    page.wait_for_timeout(1000)
    assert page.evaluate("() => [...window.__els].some(a => a.src && !a.paused && a.currentTime > 0.5)")

    # An .m4a that was stored without being recognised as ALAC (a song found on a phone, say) still plays: the error
    # it causes triggers one try as a converted file.
    page.evaluate("""async () => {
      const db = await import('./js/db.js');
      const t = (await db.allTracks()).find((x) => x.title === 'Cider Lossless');
      delete t.format; delete t.quality;
      await db.addTrack(t, await db.getBlob(t.id));
    }""")
    page.reload()
    expect(page.locator('#view li')).to_have_count(4)
    assert 'ALAC' not in page.locator('#view li', has_text='Cider Lossless').inner_text()
    page.get_by_role('button', name='Cider Lossless').first.click()
    expect(page.locator('#mini [aria-label=Pause]')).to_be_visible(timeout=20000)
    page.wait_for_timeout(3000)
    st = page.evaluate("() => { const a = [...window.__els].find(x => x.src.startsWith('blob:') && !x.paused && x.duration > 13); return a && a.currentTime; }")
    print('unrecognised ALAC after fallback:', st)
    assert st and st > 0.8, st
    assert not errors, errors
    print('CONVERT E2E PASSED')
    b.close()
