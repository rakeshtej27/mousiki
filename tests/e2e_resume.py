"""Tapping a song: the paused song you left off with plays again after reopening the app; the playing song opens the player.
Needs: playwright, ffmpeg. Usage: python3 tests/e2e_resume.py"""
import functools, subprocess, sys, tempfile, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root = Path(__file__).resolve().parent.parent; tmp = Path(tempfile.mkdtemp())
def ff(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)
files = []
for i, t in enumerate(['Olive Hour', 'Night Ferry']):
    f = tmp / f's{i}.mp3'; ff('-f', 'lavfi', '-i', f'sine=frequency={300+i*90}:duration=20', '-metadata', f'title={t}', '-metadata', 'artist=Demo Ensemble', str(f)); files.append(str(f))
class Q(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=str(root / 'www')))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/index.html'
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    page = b.new_context(viewport={'width': 390, 'height': 844}).new_page()
    page.goto(URL); page.locator('#files').set_input_files(files); expect(page.locator('#view li')).to_have_count(2)
    page.get_by_role('button', name='Night Ferry Demo Ensemble').click()
    expect(page.locator('#mini [aria-label=Pause]')).to_be_visible(timeout=15000)
    page.locator('#mini [aria-label=Pause]').click(); page.wait_for_timeout(1500)   # paused, then the app is reopened
    page.reload(); page.wait_for_timeout(1500)
    page.get_by_role('button', name='Night Ferry Demo Ensemble').click()
    # tapping the song that is current but paused plays it again
    expect(page.locator('#mini [aria-label=Pause]')).to_be_visible(timeout=15000)
    # tapping the song that is already playing opens the player and does not restart it
    page.get_by_role('button', name='Night Ferry Demo Ensemble').click(); page.wait_for_timeout(500)
    expect(page.locator('#now')).to_be_visible()
    expect(page.locator('#now [aria-label=Pause]')).to_be_visible()
    print('RESUME E2E PASSED')
    b.close()
