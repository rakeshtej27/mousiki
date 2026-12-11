"""Browser test with generated songs and simulated online services.
Needs: pip install playwright && playwright install chromium; ffmpeg on PATH.
Usage: python3 tests/e2e.py [screenshot-dir]"""
import functools, json, subprocess, sys, tempfile, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parent.parent
shots = Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()); shots.mkdir(parents=True, exist_ok=True)
tmp = Path(tempfile.mkdtemp())

def ff(*a): subprocess.run(['ffmpeg', '-v', 'error', '-y', *a], check=True)
songs = []
for i, (title, artist, color) in enumerate([('Olive Hour', 'Demo Ensemble', '0x1f6b4a'), ('Night Ferry', 'Demo Ensemble', '0x24504d'), ('Soft Rain', 'Test Trio', '0x4a5d2a')]):
    cover, out = tmp / f'c{i}.png', tmp / f's{i}.mp3'
    ff('-f', 'lavfi', '-i', f'gradients=s=400x400:c0={color}:c1=0x06120c:x0=0:y0=0:x1=400:y1=400', '-frames:v', '1', str(cover))
    ff('-f', 'lavfi', '-i', f'sine=frequency={300 + i * 90}:duration=20', '-i', str(cover), '-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-id3v2_version', '3',
       '-disposition:v', 'attached_pic', '-metadata', f'title={title}', '-metadata', f'artist={artist}', str(out))
    songs.append(str(out))
broken = tmp / 'Broken - File.mp3'; broken.write_bytes(b'not audio at all' * 50)
tone = (tmp / 's0.mp3').read_bytes()

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(root / 'www')))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{server.server_port}/index.html'

def mock(route):
    u = route.request.url
    def js(data, status=200): route.fulfill(status=status, body=json.dumps(data), content_type='application/json', headers={'access-control-allow-origin': '*'})
    if 'de1.api.radio-browser' in u: return route.abort()  # first mirror down: app must fall over to the next
    if '/stations/search' in u:
        return js([{'stationuuid': str(i), 'name': n, 'country': 'Sample', 'tags': 'jazz,calm', 'url_resolved': f'https://stream.test/{i}.mp3', 'url': '', 'hls': 0, 'favicon': ''}
                   for i, n in enumerate(['Green Room FM', '<img src=x onerror=alert(1)>', 'Late Hours Radio'])
                   if (__import__('urllib.parse').parse.parse_qs(__import__('urllib.parse').parse.urlparse(u).query).get('name', [''])[0] or '').lower() in n.lower()])
    if 'stream.test' in u: return route.fulfill(body=tone, content_type='audio/mpeg')
    if 'advancedsearch' in u: return js({'response': {'docs': [{'identifier': f'demo{i}', 'title': f'Sample Album {i + 1}', 'creator': 'Sample Artist'} for i in range(8)]}})
    if '/metadata/' in u: return js({'files': [{'name': '01 first.mp3', 'title': 'First'}, {'name': '02 second.mp3', 'title': 'Second'}]})
    if 'lrclib' in u: return js({'syncedLyrics': '[00:00.00]Sample line one\n[00:04.00]Sample line two\n[00:08.00]Sample line three', 'plainLyrics': '', 'duration': 20})
    return js({}, 404)

errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, service_workers='block', locale='en-IN')
    ctx.route(lambda u: u.startswith('https://'), mock)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(m.text))
    page.on('dialog', lambda d: (errors.append('script injection: alert fired'), d.dismiss()))
    playing = lambda: expect(page.locator('#mini [aria-label=Pause]')).to_be_visible(timeout=15000)
    nav = lambda name: page.locator('#nav button', has_text=name).click()

    page.goto(URL)
    expect(page.get_by_text('Nothing here yet')).to_be_visible()
    page.screenshot(path=shots / 'phone-empty.png')
    page.locator('#files').set_input_files(songs)
    expect(page.locator('#view li')).to_have_count(3)
    page.get_by_role('button', name='Olive Hour Demo Ensemble').click(); playing()
    page.screenshot(path=shots / 'phone-library.png')

    page.get_by_role('button', name='Open now playing').click()
    assert page.locator('#now .lyrics').count() == 0, 'phones keep lyrics off the player page'
    page.get_by_role('button', name='Lyrics', exact=True).click()
    expect(page.locator('#lyrics-sheet #lyrics button.on')).to_have_text('Sample line one')
    page.get_by_role('button', name='Close lyrics').click()
    expect(page.locator('#lyrics-sheet.open')).to_have_count(0)
    page.wait_for_timeout(500)
    art = page.locator('#now .cover').bounding_box()
    assert abs(art['width'] - art['height']) < 2 and art['width'] > 180, ('cover art not square', art)
    page.screenshot(path=shots / 'phone-now.png')
    page.locator('#now').get_by_role('button', name='Add favorite').click()
    page.locator('#now').get_by_role('button', name='Next', exact=True).click()
    expect(page.locator('#now .panel .title')).to_have_text('Soft Rain')
    page.keyboard.press('Escape'); expect(page.locator('#now')).to_be_hidden()
    nav('Favorites'); expect(page.locator('#view li')).to_have_count(1)

    page.wait_for_timeout(3500)  # let messages clear
    nav('Radio'); expect(page.locator('#view li')).to_have_count(3)
    # searching filters live, and clearing the box brings every station back
    searches = []; page.on('request', lambda r: searches.append(r.url) if '/stations/search' in r.url else None)
    page.locator('#search').evaluate("el => { el.dataset.same = 'yes'; }")
    before = len(searches)
    page.locator('#search').press_sequentially('late', delay=120); page.wait_for_timeout(1500)
    assert len(searches) - before == 1, f'one search for the whole word, got {len(searches) - before}'
    expect(page.locator('#view li')).to_have_count(1)
    expect(page.locator('#search')).to_have_value('late'); expect(page.locator('#search')).to_have_attribute('data-same', 'yes')
    # a Korean-style keyboard builds each letter over several input events: no search until the word is finished
    page.locator('#search').fill('')
    page.wait_for_timeout(900); before = len(searches)
    page.locator('#search').evaluate("""el => { const fire = (t, v) => { if (v !== undefined) el.value = v; el.dispatchEvent(t.startsWith('composition') ? new CompositionEvent(t, { bubbles: true, data: el.value }) : new Event(t, { bubbles: true })); };
      fire('compositionstart'); for (const v of ['ㅋ', '코', '콜', '콜ㅁ']) fire('input', v); }""")
    page.wait_for_timeout(1000); assert len(searches) == before, 'no search while a letter is still being composed'
    page.locator('#search').evaluate("el => { el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: el.value })); }")
    page.wait_for_timeout(1000); assert len(searches) == before + 1
    expect(page.locator('#search')).to_have_value('콜ㅁ')
    page.locator('#search').fill(''); page.wait_for_timeout(900)
    page.locator('#search').press_sequentially('late'); expect(page.locator('#view li')).to_have_count(1)
    expect(page.locator('#search')).to_be_focused()
    page.locator('#search').fill(''); expect(page.locator('#view li')).to_have_count(3)
    # a station can be hidden and brought back
    page.get_by_role('button', name='Options for Late Hours Radio').click(); page.get_by_role('button', name='Hide this station').click()
    expect(page.locator('#view li')).to_have_count(2)
    nav('Settings'); page.get_by_role('button', name='Show 1 hidden station').click()
    page.get_by_role('button', name='Bass boost', exact=True).click()
    expect(page.get_by_role('button', name='Bass boost', exact=True)).to_have_attribute('aria-pressed', 'true')
    expect(page.locator('.eq input').first).to_have_value('8')
    page.get_by_role('button', name='Flat', exact=True).click(); expect(page.locator('.eq input').first).to_have_value('0')
    nav('Radio'); expect(page.locator('#view li')).to_have_count(3)
    page.get_by_role('button', name='Green Room FM Sample').click(); playing()
    page.screenshot(path=shots / 'phone-radio.png')
    nav('Discover'); expect(page.locator('.card')).to_have_count(8)
    page.wait_for_timeout(500)
    page.screenshot(path=shots / 'phone-discover.png')
    page.locator('.card').first.click(); expect(page.locator('#view li')).to_have_count(2)

    nav('Settings'); page.get_by_role('checkbox', name='On (your own files)').check()
    page.screenshot(path=shots / 'phone-settings.png')
    for theme in ['Moss', 'Onyx', 'Tide', 'Ember', 'Plum', 'Paper']:
        page.get_by_role('button', name=theme, exact=True).click()
        nav('Library'); page.wait_for_timeout(400); page.screenshot(path=shots / f'theme-{theme}.png'); nav('Settings')
    expect(page.locator('html')).to_have_attribute('data-theme', 'paper')
    page.reload(); expect(page.locator('html')).to_have_attribute('data-theme', 'paper')  # choice is remembered
    nav('Settings'); page.get_by_role('button', name='Use my wallpaper').click()  # a plain browser cannot read it
    expect(page.locator('#toast')).to_contain_text('does not share its wallpaper')
    paper = tmp / 'wall.png'
    ff('-f', 'lavfi', '-i', 'gradients=s=900x1600:c0=0xc2602b:c1=0x3a1c4a:x0=0:y0=0:x1=900:y1=1600', '-frames:v', '1', str(paper))
    nav('Settings'); page.locator('#wallpaper-file').set_input_files(str(paper))
    expect(page.locator('html')).to_have_attribute('data-theme', 'wallpaper')
    expect(page.locator('html')).to_have_attribute('data-backdrop', 'image')
    nav('Library'); page.wait_for_timeout(500); page.screenshot(path=shots / 'theme-Wallpaper.png')
    page.reload(); expect(page.locator('html')).to_have_attribute('data-theme', 'wallpaper')  # remembered
    nav('Settings'); page.screenshot(path=shots / 'wallpaper-settings.png')
    page.get_by_role('button', name='Moss', exact=True).click(); page.wait_for_timeout(300)
    assert page.evaluate("document.documentElement.style.getPropertyValue('--accent')") == '', 'wallpaper colors not cleared'
    page.screenshot(path=shots / 'phone-settings.png')
    nav('Library'); page.get_by_role('button', name='Night Ferry Demo Ensemble').click(); playing()

    # Session survives a restart, paused.
    page.wait_for_timeout(500); page.reload()
    expect(page.locator('#mini .title')).to_have_text('Night Ferry')
    expect(page.locator('#mini [aria-label=Play]')).to_be_visible()
    expect(page.locator('#view li')).to_have_count(3)

    # Re-import is ignored; a corrupt file is skipped when played.
    page.locator('#files').set_input_files(songs + [str(broken)])
    expect(page.locator('#view li')).to_have_count(4)
    page.get_by_role('button', name='File Broken').click()
    expect(page.locator('#toast')).to_contain_text('Could not play')
    expect(page.locator('#mini .title')).not_to_have_text('File')

    # Layout follows the window; nothing may overflow sideways.
    for name, w, h in [('phone-small', 360, 640), ('phone-landscape', 844, 390), ('tablet', 820, 1180), ('desktop', 1366, 768), ('tv-android', 960, 540), ('tv-1080p', 1920, 1080), ('tv-4k', 3840, 2160)]:
        page.set_viewport_size({'width': w, 'height': h})
        nav('Library'); page.wait_for_timeout(400)
        over = page.evaluate("[document.documentElement.scrollWidth - innerWidth, document.querySelector('#view').scrollWidth - document.querySelector('#view').clientWidth]")
        assert max(over) <= 1, (name, 'horizontal overflow', over)
        box = page.locator('#nav').bounding_box()
        assert box['x'] >= -1 and box['y'] >= -1 and box['x'] + box['width'] <= w + 1 and box['y'] + box['height'] <= h + 1, (name, 'navigation off screen', box)
        page.screenshot(path=shots / f'{name}-library.png')
        page.get_by_role('button', name='Open now playing').click(); page.wait_for_timeout(500)
        play = page.locator('#now .controls .play').bounding_box()
        assert play['x'] >= 0 and play['x'] + play['width'] <= w and play['y'] + play['height'] <= h, (name, 'play button off screen', play)
        page.screenshot(path=shots / f'{name}-now.png')
        page.keyboard.press('Escape')

    # Desktop path: the system hands the wallpaper to the page as a data URL.
    import base64
    data = 'data:image/png;base64,' + base64.b64encode((tmp / 'wall.png').read_bytes()).decode()
    page.add_init_script(f"window.mousikiDesktop = {{ wallpaper: async () => ({{ image: '{data}' }}) }};")
    page.reload(); page.set_viewport_size({'width': 1366, 'height': 768})
    nav('Settings'); page.get_by_role('button', name='Use my wallpaper').click()
    expect(page.locator('html')).to_have_attribute('data-theme', 'wallpaper')
    nav('Library'); page.wait_for_timeout(500); page.screenshot(path=shots / 'wallpaper-desktop.png')

    # Sleep timer: beyond 3 hours, adjustable, and it really stops playback (clock is simulated).
    page.set_viewport_size({'width': 390, 'height': 844}); page.clock.install(); page.reload()
    nav('Library'); page.get_by_role('button', name='Night Ferry Demo Ensemble').click(); playing()
    page.get_by_role('button', name='Open now playing').click()
    page.locator('#now').get_by_role('button', name='Sleep').click()
    box = page.locator('#dialog')
    box.get_by_label('Hours').fill('3'); box.get_by_label('Minutes').fill('30')
    box.get_by_role('button', name='Start timer').click()
    expect(box.locator('.sleep-status')).to_contain_text('Stops in 3:')
    box.get_by_role('button', name='+15').click()
    expect(box.locator('.sleep-status')).to_contain_text('Stops in 3:4')
    page.wait_for_timeout(300); page.screenshot(path=shots / 'sleep-timer.png')
    box.get_by_role('button', name='Turn off').click()
    expect(box.locator('.sleep-status')).to_have_text('Off')
    box.get_by_label('Hours').fill('0'); box.get_by_label('Minutes').fill('1')
    box.get_by_role('button', name='Start timer').click()
    page.keyboard.press('Escape'); page.keyboard.press('Escape')
    page.clock.fast_forward('01:05')
    expect(page.locator('#mini [aria-label=Play]')).to_be_visible()

    # Swipe: does nothing while off, changes songs once turned on (real touch events).
    phone = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, service_workers='block')
    m = phone.new_page(); m.on('pageerror', lambda e: errors.append(str(e)))
    m.goto(URL); m.locator('#files').set_input_files(songs); expect(m.locator('#view li')).to_have_count(3)
    m.get_by_role('button', name='Night Ferry Demo Ensemble').click()
    title = m.locator('#mini .title'); expect(title).to_have_text('Night Ferry')
    cdp = phone.new_cdp_session(m)
    def swipe(dx, y):
        x = 195 - dx // 2
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
        for i in range(1, 6): cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x + dx * i / 5, 'y': y}]})
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); m.wait_for_timeout(400)
    mini_y = lambda: m.locator('#mini').bounding_box()['y'] + 20
    swipe(-200, mini_y()); expect(title).to_have_text('Olive Hour')  # on by default for the player
    swipe(200, mini_y()); expect(title).to_have_text('Night Ferry')
    m.locator('#nav button', has_text='Settings').click(); m.get_by_role('button', name='Off', exact=True).click()
    swipe(-200, mini_y()); expect(title).to_have_text('Night Ferry')  # off means off
    m.locator('#nav button', has_text='Settings').click(); m.get_by_role('button', name='On the player').click()
    swipe(-200, mini_y()); expect(title).to_have_text('Olive Hour')
    swipe(200, mini_y()); expect(title).to_have_text('Night Ferry')
    swipe(-200, 120); expect(title).to_have_text('Night Ferry')  # outside the player
    m.get_by_role('button', name='Anywhere').click()
    swipe(-200, 120); expect(title).to_have_text('Olive Hour')
    m.reload(); expect(m.locator('html')).to_have_attribute('data-swipe', 'anywhere')
    m.get_by_role('button', name='Open now playing').click(); m.wait_for_timeout(400)
    swipe(-200, 250); expect(m.locator('#now .panel .title')).to_have_text('Soft Rain')
    m.screenshot(path=shots / 'icon-and-now.png')
    phone.close()

    # TV remote: arrows alone can move focus and open a screen.
    page.set_viewport_size({'width': 960, 'height': 540})
    page.locator('#nav button', has_text='Library').focus()
    page.keyboard.press('ArrowDown'); page.keyboard.press('Enter')
    expect(page.locator('#view h1')).to_have_text('Radio')
    page.keyboard.press('ArrowRight')
    assert page.evaluate("document.querySelector('#view').contains(document.activeElement)"), 'D-pad did not reach content'
    browser.close()
server.shutdown()
assert not errors, errors
print('ALL END-TO-END CHECKS PASSED. Screenshots in', shots)
