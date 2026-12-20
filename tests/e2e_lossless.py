"""Lossless audio in the browser: quality shown for FLAC/WAV, Library filter, and the Discover setting.
Needs: pip install playwright && playwright install chromium; ffmpeg on PATH.
Usage: python3 tests/e2e_lossless.py [screenshot-dir]"""
import functools, json, subprocess, sys, tempfile, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parent.parent
shots = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()); shots.mkdir(parents=True, exist_ok=True)
tmp = Path(tempfile.mkdtemp())
def ff(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)
tone = lambda f: ['-f', 'lavfi', '-i', f'sine=frequency={f}:duration=12']
flac, wav, mp3 = tmp / 'Studio Master.flac', tmp / 'Vinyl Rip.wav', tmp / 'Radio Edit.mp3'
ff(*tone(440), '-ac', '2', '-ar', '96000', '-sample_fmt', 's32', '-c:a', 'flac', '-metadata', 'title=Studio Master', '-metadata', 'artist=Hi Res Trio', str(flac))
ff(*tone(330), '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', str(wav))
ff(*tone(220), '-metadata', 'title=Radio Edit', '-metadata', 'artist=Hi Res Trio', str(mp3))

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(root / 'www')))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{server.server_port}/index.html'

asked = []
def mock(route):
    u = route.request.url
    js = lambda d: route.fulfill(status=200, body=json.dumps(d), content_type='application/json', headers={'access-control-allow-origin': '*'})
    if 'advancedsearch' in u: return js({'response': {'docs': [{'identifier': 'live1', 'title': 'Live Album', 'creator': 'Band'}]}})
    if '/metadata/' in u:
        asked.append(u)
        return js({'files': [{'name': '01 intro.mp3', 'title': 'Intro'}, {'name': '01 intro.flac', 'title': 'Intro'}]})
    return route.abort()

with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    page = b.new_context(viewport={'width': 393, 'height': 852}).new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', lambda r: mock(r) if ('archive.org' in r.request.url) else r.continue_())
    page.goto(URL)
    page.locator('#files').set_input_files([str(flac), str(wav), str(mp3)])
    expect(page.locator('#view li')).to_have_count(3)
    rows = {r.locator('.title').inner_text(): r.locator('.sub').inner_text() for r in page.locator('#view li .item').all()}
    print(rows)
    assert rows['Studio Master'] == 'Hi Res Trio · FLAC', rows
    assert rows['Vinyl Rip'].endswith('· WAV'), rows
    assert 'FLAC' not in rows['Radio Edit'] and 'WAV' not in rows['Radio Edit'], rows
    page.screenshot(path=shots / 'lossless-library.png')

    chip = page.get_by_role('button', name='Lossless · 2')
    expect(chip).to_be_visible()
    chip.click(); expect(page.locator('#view li')).to_have_count(2)
    assert 'Radio Edit' not in page.locator('#view').inner_text()
    page.get_by_role('button', name='Lossless · 2').click(); expect(page.locator('#view li')).to_have_count(3)

    # the real specs are read from the file header and shown on the player
    page.get_by_role('button', name='Studio Master').first.click()
    expect(page.locator('#mini [aria-label=Pause]')).to_be_visible(timeout=15000)
    page.locator('#mini').click(); page.wait_for_timeout(500)
    expect(page.locator('#quality')).to_have_text('Lossless · FLAC · 24-bit / 96 kHz')
    page.screenshot(path=shots / 'lossless-player.png')
    page.get_by_role('button', name='Close').click()

    page.locator('#nav button', has_text='Settings').click()
    sw = page.get_by_role('checkbox', name='Prefer lossless in Discover')
    expect(sw).not_to_be_checked(); sw.check()
    page.screenshot(path=shots / 'lossless-settings.png')
    page.reload(); page.locator('#nav button', has_text='Settings').click()
    expect(page.get_by_role('checkbox', name='Prefer lossless in Discover')).to_be_checked()   # remembered

    page.locator('#nav button', has_text='Discover').click(); page.locator('.card').first.click()
    expect(page.locator('#view li')).to_have_count(1)
    assert page.locator('#view li .sub').inner_text().endswith('FLAC'), page.locator('#view li .sub').inner_text()
    page.locator('#nav button', has_text='Settings').click(); page.get_by_role('checkbox', name='Prefer lossless in Discover').uncheck()
    page.locator('#nav button', has_text='Discover').click(); page.locator('.card').first.click()
    expect(page.locator('#view li')).to_have_count(1)
    assert 'FLAC' not in page.locator('#view li .sub').inner_text(), 'MP3 again when the setting is off'
    assert not errors, errors
    print('LOSSLESS E2E PASSED')
    b.close()
