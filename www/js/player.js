// Playback engine: queue, shuffle/repeat, error recovery, equalizer, sleep timer, system media controls.
import * as db from './db.js';
import { pickRoute, playUrl } from './device.js';
import { extOf, isLossless, probe } from './quality.js';
import { NativeAudio } from './native-audio.js';
import { shuffled, clampMinutes, fadeFactor } from './util.js';

export const BANDS = [60, 230, 910, 3600, 14000];

export class Player extends EventTarget {
  constructor() {
    super();
    this.queue = [];
    this.order = [];
    this.pos = -1; // position inside this.order
    this.shuffle = false;
    this.repeat = 'off';
    this.queuedEnd = 0; // end of the songs added with Add to queue
    this.forceConvert = new Set(); // songs the player could not open as they are: tried once as a converted WAV
    this.bitPerfect = false; // experimental: ask a USB DAC for bit-perfect output (Android 14+), set from Settings
    this.bitPerfectNote = ''; // what Android answered, shown in Settings
    this.triedConvert = new Set();
    this.converted = null; // the last converted song, kept so a retry or a replay does not convert again
    this.legacy = new Set(); // device songs that failed through the app's own server and use the older route
    this.log = [];
    this.volume = 1;
    this.gains = BANDS.map(() => 0);
    this.eqOn = false;
    this.wantPlay = false;
    this.failures = 0;
    this.retries = 0;
    this.token = 0;
    this.sleepAt = 0;
    this.sleepAfterTrack = false;
    // Two elements: the equalizer can only process local files (remote audio without CORS goes silent).
    this.localEl = new Audio();
    this.remoteEl = new Audio();
    this.nativeEl = new NativeAudio(); // songs on an Android phone: played by Android's own player
    this.route = '';
    for (const el of [this.localEl, this.remoteEl, this.nativeEl]) this.#wire(el);
    this.nativeEl.addEventListener('advanced', (e) => this.#advanced(e.detail));
    // Pause or play pressed on the lock screen, notification or headset is handled by Android's player itself.
    this.nativeEl.addEventListener('external', (e) => { this.wantPlay = e.detail.playing; this.#state(); this.save(); });
    this.nativeEl.addEventListener('sleepstop', () => {
      // Android owns the deadline while the app is backgrounded, but the current song may be
      // playing in a web audio element. Stop the active route too when Android reports expiry.
      this.pause();
      this.setSleep(0);
      this.#state();
      this.emit('message', 'Sleep timer stopped the music');
    });
    this.el = this.localEl;
    this.#mediaSession();
    // Watchdog: a song that claims to play but whose clock has stopped is restarted where it froze.
    let last = -1, still = 0;
    setInterval(() => {
      const el = this.el;
      // Android's player cannot freeze like the web view's, and with the screen off the page's own timers are slowed down.
      if (!this.current || !this.wantPlay || el.paused || el.ended || !el.src || el === this.nativeEl || document.hidden) { still = 0; last = -1; return; }
      if (el.currentTime === last) {
        if (++still >= (this.current.type === 'local' ? 3 : 6)) { still = 0; this.#fail({ message: 'playback froze' }); }
      } else { still = 0; last = el.currentTime; }
    }, 4000);
    window.addEventListener('online', () => { if (this.wantPlay && this.current?.type !== 'local') this.load(this.time); });
  }

  get current() { return this.queue[this.order[this.pos]] || null; }
  get playing() { return !this.el.paused; }
  get time() { return this.el.currentTime || 0; }
  get duration() { return this.current?.type === 'radio' ? 0 : (Number.isFinite(this.el.duration) ? this.el.duration : 0); }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  #wire(el) {
    el.preload = 'auto';
    const on = (name, fn) => el.addEventListener(name, (e) => { if (el === this.el) fn(e); });
    on('playing', () => { this.failures = 0; this.retries = 0; clearTimeout(this.stall); this.#state(); });
    on('play', () => this.#state());
    on('pause', () => this.#state());
    on('timeupdate', () => {
      this.#sleepTick(); // also checked here because background timers can be slowed down
      this.emit('time');
      if (Math.abs(this.time - (this.savedAt || 0)) > 5) this.save();
      this.#positionState();
    });
    on('durationchange', () => { this.emit('time'); this.#positionState(); });
    on('ended', () => this.#ended());
    // Only a real failure counts: unloading the previous song can raise an error event with nothing wrong.
    on('error', () => { if (this.el.error && this.el.getAttribute('src')) this.#fail(this.el.error); });
    on('waiting', () => {
      this.emit('buffering');
      clearTimeout(this.stall);
      if (this.current?.type === 'radio') this.stall = setTimeout(() => this.#fail(), 15000);
    });
  }

  #state() {
    this.emit('state');
    // The notification service on Android is started and stopped by these updates. Several in a moment (play, playing,
    // a pause between two songs) start it twice at once and crash the app, so only the settled state is sent, once.
    clearTimeout(this.sessionTimer);
    this.sessionTimer = setTimeout(() => {
      const next = this.current ? (this.playing ? 'playing' : 'paused') : 'none';
      if (next === this.sentState) return;
      this.sentState = next;
      this.#session('setPlaybackState', { playbackState: next });
    }, 300);
  }

  setQueue(tracks, start = 0, { play = true } = {}) {
    this.why = 'chosen from a list';
    this.queue = tracks.slice();
    this.order = this.shuffle ? shuffled(tracks.length, start) : [...tracks.keys()];
    this.pos = this.shuffle ? 0 : start;
    this.failures = 0;
    this.queuedEnd = 0;
    this.emit('queue');
    if (!play) return;
    this.wantPlay = true;
    return this.load();
  }

  /** Makes imported Android songs files the native player can open without the WebView. */
  async prepareNativeTrack(track, suppliedBlob = null) {
    if (window.Capacitor?.getPlatform?.() !== 'android' || track.type !== 'local') return '';
    const convert = this.#mustConvert(track);
    if (track.nativeUri && (!convert || track.nativeKey?.endsWith(':native-wav'))) { track.src = track.uri = track.nativeUri; return track.nativeUri; }
    if (track.device && !convert) return track.uri || track.src || '';
    let blob = suppliedBlob;
    if (!blob && !track.device) blob = await db.getBlob(track.id);
    if (!blob && track.device) {
      const response = await fetch(track.src || track.uri);
      if (!response.ok) throw new Error(`Could not read ${track.title} (HTTP ${response.status})`);
      blob = await response.blob();
    }
    if (!blob) throw new Error(`File is missing from storage: ${track.title}`);
    let key = track.id;
    let playable = blob;
    if (convert) {
      const { convertToWav } = await import('./convert.js');
      const ext = extOf(track);
      playable = await convertToWav(await blob.arrayBuffer(), ext === 'aif' || ext === 'aiff' ? 'AIFF' : 'ALAC');
      key += ':native-wav';
    }
    const uri = await this.nativeEl.storeLocal(key, playable);
    track.nativeUri = uri;
    track.nativeKey = key;
    track.src = track.uri = uri;
    if (!track.device && !suppliedBlob) await db.addTrack(track, blob);
    return uri;
  }

  removeNativeTrack(track) {
    if (window.Capacitor?.getPlatform?.() === 'android') {
      this.nativeEl.removeLocal(track.id);
      this.nativeEl.removeLocal(`${track.id}:native-wav`);
    }
  }

  async #prepareAndroidQueue(token) {
    if (window.Capacitor?.getPlatform?.() !== 'android') return;
    const tracks = [...new Map(this.order.map((index) => this.queue[index]).filter(Boolean).map((track) => [track.id, track])).values()];
    const needsCopy = tracks.filter((track) => track.type === 'local' && (!track.device || this.#mustConvert(track))
      && (!track.nativeUri || (this.#mustConvert(track) && !track.nativeKey?.endsWith(':native-wav'))));
    if (needsCopy.length) this.emit('message', `Preparing ${needsCopy.length} local song${needsCopy.length === 1 ? '' : 's'} for Android playback`);
    for (const [index, track] of needsCopy.entries()) {
      if (token !== this.token) return;
      await this.prepareNativeTrack(track);
    }
  }

  /** Adds a song to play next. Several adds line up in the order they were added, ahead of the rest. */
  enqueue(track) {
    if (!this.current) { this.setQueue([track]); return 0; }
    this.queue.push(track);
    const at = Math.min(this.order.length, Math.max(this.pos + 1, this.queuedEnd));
    this.order.splice(at, 0, this.queue.length - 1);
    this.queuedEnd = at + 1;
    this.emit('queue');
    this.save();
    if (window.Capacitor?.getPlatform?.() === 'android' && track.type === 'local' && (!track.device || this.#mustConvert(track)) && !track.nativeUri) {
      this.prepareNativeTrack(track).then(() => this.save()).catch((e) => this.emit('message', `Could not prepare ${track.title} for Android playback: ${e.message || e}`));
    }
    return at - this.pos;
  }

  /** Drop deleted tracks from the queue. */
  forget(id) {
    const cur = this.current;
    const keep = this.order.map((i) => this.queue[i]).filter((t) => t.id !== id);
    this.queue = keep;
    this.order = [...keep.keys()];
    this.queuedEnd = 0;
    if (cur?.id === id) {
      this.stop();
      this.pos = -1;
      this.emit('track');
    } else this.pos = keep.indexOf(cur);
    this.emit('queue');
    this.save();
  }

  jump(pos) {
    if (pos < 0 || pos >= this.order.length) return;
    this.pos = pos;
    this.wantPlay = true;
    return this.load();
  }

  async load(startAt = 0) {
    const track = this.current;
    if (track && startAt === 0) this.#started(track, this.why || 'resumed');
    this.why = '';
    const token = ++this.token; // fast skipping: only the newest load may take effect
    clearTimeout(this.stall);
    clearTimeout(this.retryTimer);
    this.stop();
    if (!track) { if (this.nativeOwned) { this.nativeEl.finish(true); this.nativeOwned = false; } return; }
    try { await this.#prepareAndroidQueue(token); } catch (e) {
      if (token === this.token) {
        this.wantPlay = false;
        this.emit('message', `Could not prepare the playlist for Android playback: ${e.message || e}`);
        this.#state();
      }
      return;
    }
    if (token !== this.token) return;
    if (window.Capacitor?.getPlatform?.() === 'android' && track.type === 'local' && (!track.device || this.#mustConvert(track))) {
      try { await this.prepareNativeTrack(track); } catch (e) { if (token === this.token) this.#fail(e); return; }
      if (token !== this.token) return;
    }
    // ALAC and AIFF are not understood by the browser engine (or reliably by Android's player): they are played as a converted WAV.
    const convert = track.type !== 'radio' && this.#mustConvert(track) && !track.nativeUri;
    const androidNative = window.Capacitor?.getPlatform?.() === 'android' && (track.type === 'radio' || track.type === 'local');
    this.route = androidNative ? 'native' : track.src && !convert ? pickRoute(track, this.legacy.has(track.id)) : '';
    this.el = this.route === 'native' ? this.nativeEl : track.type === 'local' || convert ? this.localEl : this.remoteEl;
    this.#volume(this.volume * (this.sleepAt ? fadeFactor(this.sleepLeft) : 1));
    this.syncKey = '';
    if (this.route === 'native') this.nativeEl.meta = { title: track.title, artist: track.artist || '' };
    else if (this.nativeOwned) { this.nativeEl.finish(true); this.nativeOwned = false; }
    if (this.route === 'native') this.nativeOwned = true;
    this.emit('track');
    this.#metadata();
    try {
      let src = track.url;
      if (track.nativeUri) {
        src = track.nativeUri;
      } else if (convert) {
        src = await this.#convertedUrl(track, token);
        if (token !== this.token) return;
      } else if (track.src) {
        src = playUrl(track, this.route); // found on the device: played in place
      } else if (track.type === 'local') {
        const blob = await db.getBlob(track.id);
        if (token !== this.token) return;
        if (!blob) throw new Error('File is missing from storage');
        this.objectUrl = URL.createObjectURL(blob);
        src = this.objectUrl;
      }
      const isHls = track.hls || /\.m3u8(\?|$)/i.test(track.url || '');
      if (this.route !== 'native' && isHls && window.Hls?.isSupported() && !this.el.canPlayType('application/vnd.apple.mpegurl')) {
        this.hls = new window.Hls();
        this.hls.on(window.Hls.Events.ERROR, (_, d) => { if (d.fatal && token === this.token) this.#fail(); });
        this.hls.loadSource(src);
        this.hls.attachMedia(this.el);
      } else {
        if (this.route === 'native') await this.#bitPerfectFor(track);
        if (token !== this.token) return;
        this.el.src = src;
      }
      if (startAt > 0 && track.type !== 'radio') {
        this.el.addEventListener('loadedmetadata', () => { if (token === this.token) this.el.currentTime = startAt; }, { once: true });
      }
      if (this.wantPlay) await this.#start(token);
    } catch (e) {
      if (token === this.token) this.#fail(e);
    }
    this.save();
  }

  /**
   * Bit-perfect output is requested before a lossless song starts (the stream has to be opened afterwards, in the song's own
   * sample rate) and withdrawn for anything else. A failure here never stops the song.
   */
  async #bitPerfectFor(track) {
    if (!this.bitPerfect && !this.bpActive) return;
    try {
      const wanted = this.bitPerfect && isLossless(track) && track.type !== 'radio';
      const q = wanted ? await probe(track).catch(() => null) : null;
      const r = await this.nativeEl.bitPerfect(wanted, q?.rate || 0, q?.bits || 16);
      this.bpActive = !!r?.active;
      this.bitPerfectNote = wanted ? r?.message || '' : this.bitPerfect ? 'Not used for this song: only lossless songs on the phone play bit-perfect.' : '';
    } catch { this.bpActive = false; }
    this.emit('bitperfect');
  }

  /** Settings switch. Turning it off withdraws the request at once. */
  async setBitPerfect(on) {
    this.bitPerfect = on;
    if (!on) { this.bitPerfectNote = ''; if (this.bpActive) { this.bpActive = false; await this.nativeEl.bitPerfect(false); } this.emit('bitperfect'); }
    else this.bitPerfectNote = 'Takes effect from the next lossless song.';
    this.emit('bitperfect');
  }

  #mustConvert(track) {
    const ext = extOf(track);
    return ext === 'aif' || ext === 'aiff' || ext === 'alac' || this.forceConvert.has(track.id);
  }

  /** Reads the whole file and turns it into WAV (same samples, nothing lost). Returns an address the audio element can play. */
  async #convertedUrl(track, token) {
    if (this.converted?.id !== track.id) {
      this.emit('message', 'Preparing lossless file…');
      let buffer;
      if (track.type === 'local' && !track.src) {
        const blob = await db.getBlob(track.id);
        if (!blob) throw new Error('File is missing from storage');
        buffer = await blob.arrayBuffer();
      } else {
        const res = await fetch(track.src ? playUrl(track, pickRoute(track, true)) : track.url);
        if (!res.ok) throw new Error(`The file could not be read (HTTP ${res.status})`);
        buffer = await res.arrayBuffer();
      }
      if (token !== this.token) return '';
      const ext = extOf(track);
      const { convertToWav } = await import('./convert.js');
      let wav;
      try { wav = await convertToWav(buffer, ext === 'aif' || ext === 'aiff' ? 'AIFF' : 'ALAC'); } catch (e) {
        if (e.message === 'Not an ALAC file') this.forceConvert.delete(track.id); // an ordinary AAC file: the failure was something else
        throw e;
      }
      this.converted = { id: track.id, blob: wav };
    }
    if (token !== this.token) return '';
    this.objectUrl = URL.createObjectURL(this.converted.blob);
    return this.objectUrl;
  }

  async #start(token = this.token) {
    try {
      if (this.ctx?.state === 'suspended') await this.ctx.resume();
      await this.el.play();
    } catch (e) {
      if (token !== this.token || e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') { this.wantPlay = false; this.emit('message', 'Press play to start'); this.#state(); }
      // Other errors also fire the element's error event, which handles recovery.
    }
  }

  stop() {
    this.hls?.destroy();
    this.hls = null;
    for (const el of [this.localEl, this.remoteEl, this.nativeEl]) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }

  play() {
    if (!this.current) return;
    this.wantPlay = true;
    // Live radio and failed sources are reloaded so we never resume stale or dead audio.
    if (!this.el.getAttribute('src') && !this.hls) return this.load(this.savedAt);
    if (this.current.type === 'radio') return this.load();
    return this.#start();
  }
  pause() { this.wantPlay = false; clearTimeout(this.stall); clearTimeout(this.retryTimer); this.el.pause(); this.save(); }
  toggle() { return this.playing ? this.pause() : this.play(); }

  next(why = 'next button, swipe or lock screen') {
    if (!this.order.length) return;
    this.why = why;
    return this.jump((this.pos + 1) % this.order.length);
  }
  /** The button restarts a song that is well under way; a swipe (skip = true) always goes back. */
  prev(skip = false) {
    if (!skip && this.time > 4 && this.duration) { this.seek(0); return; }
    if (!this.order.length) return;
    this.why = 'previous';
    return this.jump((this.pos - 1 + this.order.length) % this.order.length);
  }
  seek(t) { if (this.duration) this.el.currentTime = Math.max(0, Math.min(t, this.duration - 0.2)); }

  /** Remembers what started each song (and why), so a surprise song can be traced in the playback log. */
  #started(track, why) {
    const kind = track.type === 'radio' ? 'radio' : track.src ? 'song on this phone' : track.type;
    this.log.unshift({ at: Date.now(), title: track.title, kind: `started: ${kind}`, reason: `${why}, item ${this.pos + 1} of ${this.order.length}` });
    this.log.length = Math.min(this.log.length, 60);
  }

  /** Android's player moved on to the next song by itself: bring the page's idea of the queue up to date. */
  #advanced({ uri, direction = 1, button = false }) {
    if (!this.order.length) return;
    const n = this.order.length;
    const step = direction < 0 ? -1 : 1;
    const at = (p) => {
      const track = this.queue[this.order[((p % n) + n) % n]];
      return track?.uri || (track?.type === 'radio' ? track.url : '');
    };
    let pos = -1;
    for (let i = 1; i <= n; i++) if (at(this.pos + step * i) === uri) { pos = (((this.pos + step * i) % n) + n) % n; break; }
    if (pos < 0) return;
    this.token++;
    this.pos = pos;
    this.#started(this.current, button ? `${step < 0 ? 'previous' : 'next'} from the lock screen or notification` : 'the Android player moved on by itself');
    this.wantPlay = true;
    this.retries = 0;
    this.failures = 0;
    this.route = 'native';
    this.el = this.nativeEl;
    this.syncKey = '';
    this.emit('track');
    this.#metadata();
    this.#state();
    this.save();
  }

  /** Tells Android's player which songs follow this one, so it can carry on with the screen off. */
  #syncNative() {
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      const now = this.current;
      const uriOf = (track) => track?.uri || (track?.type === 'radio' ? track.url : '');
      const currentUri = uriOf(now);
      if (this.el !== this.nativeEl || !currentUri || !this.nativeEl.getAttribute('src')) return;
      const n = this.order.length;
      const item = (p) => {
        const t = this.queue[this.order[((p % n) + n) % n]];
        const uri = uriOf(t);
        const native = t?.type === 'radio' || (window.Capacitor?.getPlatform?.() === 'android' && t?.type === 'local') || pickRoute(t, this.legacy.has(t.id)) === 'native';
        if (!uri || !native) return null;
        return { uri, title: t.title || '', artist: t.artist || '' };
      };
      // Keep the complete native queue available while Android has the screen off.
      const next = [];
      if (this.repeat !== 'one') {
        const span = n + (this.repeat === 'all' ? 1 : 0);
        for (let i = 1; i < span; i++) {
          const it = item(this.pos + i);
          if (!it) break;
          next.push(it);
        }
      }
      const previous = [];
      for (let i = 1; i < n; i++) {
        const it = item(this.pos - i);
        if (!it) break;
        previous.push(it);
      }
      const loop = this.repeat === 'one' && !this.sleepAfterTrack;
      const key = `${currentUri}|${loop}|${next.map((x) => x.uri).join(',')}|${previous.map((x) => x.uri).join(',')}`;
      if (key === this.syncKey) return;
      this.syncKey = key;
      this.nativeEl.setLoop(loop);
      this.nativeEl.setWindow(currentUri, next, previous);
    }, 200);
  }

  #ended() {
    if (this.current?.type === 'radio') return this.#fail();
    if (this.sleepAfterTrack) {
      this.setSleep(0);
      this.wantPlay = false;
      this.#state();
      return;
    }
    if (this.repeat === 'one') { this.el.currentTime = 0; return this.#start(); }
    this.why = 'the song ended';
    if (this.pos + 1 < this.order.length) return this.jump(this.pos + 1);
    if (this.repeat === 'all') {
      if (this.shuffle) this.order = shuffled(this.queue.length);
      return this.jump(0);
    }
    this.wantPlay = false;
    this.#state();
  }

  /** Short plain-words reason for a playback error, kept in the playback log. */
  #reason(e) {
    const el = this.el;
    const at = `${Math.floor(this.time / 60)}:${String(Math.floor(this.time % 60)).padStart(2, '0')}`;
    const of = this.duration ? ` of ${Math.floor(this.duration / 60)}:${String(Math.floor(this.duration % 60)).padStart(2, '0')}` : '';
    const names = { 1: 'stopped', 2: 'the file stopped arriving', 3: 'the audio could not be decoded', 4: 'format or source not supported' };
    const why = names[e?.code] || e?.message || 'unknown error';
    return `${why} at ${at}${of} (code ${e?.code ?? '-'}, ready ${el.readyState}, network ${el.networkState})`;
  }

  #record(track, reason) {
    const kind = track.src ? 'device file' : track.type === 'local' ? 'imported file' : track.type;
    this.log.unshift({ at: Date.now(), title: track.title, kind: track.src ? `${kind} via ${this.route} route` : kind, reason });
    this.log.length = Math.min(this.log.length, 60);
  }

  #fail(e) {
    clearTimeout(this.stall);
    clearTimeout(this.retryTimer);
    const track = this.current;
    if (!track || !this.wantPlay) return;
    const reason = this.#reason(e);
    this.#record(track, reason);
    // A file the player cannot open may be ALAC or AIFF: it gets one try as a converted WAV before the usual recovery.
    if (track.type !== 'radio' && !this.triedConvert.has(track.id) && /^(m4a|mp4|aif|aiff)$/.test(extOf(track))) {
      this.triedConvert.add(track.id);
      this.forceConvert.add(track.id);
      this.retryTimer = setTimeout(() => this.load(0), 50);
      return;
    }
    if (track.type !== 'local' && navigator.onLine === false) {
      this.emit('message', 'You are offline. Playback resumes when the connection returns.');
      return;
    }
    if (this.retries < 2) {
      this.retries++;
      // A damaged spot in the file is stepped over; a file that streams badly is read in full on the last try.
      const at = this.time + (e?.code === 3 ? this.retries * 2 : 0);
      this.emit('message', track.type === 'local' ? `Hiccup, picking up again (${this.retries}/2)` : `Connection problem, retrying (${this.retries}/2)`);
      this.retryTimer = setTimeout(() => this.load(at), (track.type === 'local' ? 250 : 1500) * this.retries);
      return;
    }
    this.retries = 0;
    this.failures++;
    this.emit('message', `Could not play “${track.title}”: ${reason}`);
    // Skip broken items, but never loop forever over a queue where everything fails.
    if (track.type !== 'radio' && this.failures < Math.min(this.order.length, 5)) return this.next('skipped after an error');
    this.wantPlay = false;
    this.stop();
    this.#state();
  }

  setShuffle(on) {
    this.shuffle = on;
    if (this.current) {
      const cur = this.order[this.pos];
      this.order = on ? shuffled(this.queue.length, cur) : [...this.queue.keys()];
      this.pos = on ? 0 : cur;
    }
    this.queuedEnd = 0;
    this.emit('queue');
    this.save();
  }
  cycleRepeat() { this.repeat = { off: 'all', all: 'one', one: 'off' }[this.repeat]; this.save(); }
  setVolume(v) { this.volume = Math.max(0, Math.min(1, v)); this.#volume(this.volume); this.save(); this.emit('volume'); }
  /** Stop after a number of minutes (up to 12 hours). 0 turns the timer off. */
  setSleep(minutes) {
    minutes = clampMinutes(minutes);
    clearInterval(this.sleepTimer);
    this.sleepAfterTrack = false;
    this.sleepAt = minutes ? Date.now() + minutes * 60000 : 0;
    this.#volume(this.volume);
    if (minutes) this.sleepTimer = setInterval(() => this.#sleepTick(), 1000);
    this.nativeEl.setSleep(this.sleepAt, false);
    this.emit('sleep');
  }

  setSleepAfterTrack() {
    this.setSleep(0);
    this.sleepAfterTrack = true;
    this.nativeEl.setSleep(0, true);
    this.emit('sleep');
  }

  get sleepLeft() { return this.sleepAt ? Math.max(0, this.sleepAt - Date.now()) : 0; }

  #volume(v) {
    this.localEl.volume = this.remoteEl.volume = v;
    this.nativeEl.volume = this.volume; // the native player fades for the sleep timer itself
  }

  #sleepTick() {
    if (!this.sleepAt) return;
    const left = this.sleepAt - Date.now();
    if (left <= 0) {
      this.pause();
      this.setSleep(0); // restores the volume for next time
      this.emit('message', 'Sleep timer stopped the music');
    } else {
      this.#volume(this.volume * fadeFactor(left));
      this.emit('sleep');
    }
  }

  setEq(on, gains = this.gains) {
    this.eqOn = on;
    this.gains = gains.slice();
    this.nativeEl.setEq(on, this.gains); // Android's player has its own equalizer
    if (on && !this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      let node = this.ctx.createMediaElementSource(this.localEl);
      this.filters = BANDS.map((f, i) => {
        const b = this.ctx.createBiquadFilter();
        b.type = i === 0 ? 'lowshelf' : i === BANDS.length - 1 ? 'highshelf' : 'peaking';
        b.frequency.value = f;
        node.connect(b);
        node = b;
        return b;
      });
      node.connect(this.ctx.destination);
      this.ctx.resume();
    }
    this.filters?.forEach((f, i) => { f.gain.value = on ? this.gains[i] : 0; });
    this.save();
  }

  save() {
    this.#syncNative();
    if (!this.ready) return;
    this.savedAt = this.time;
    db.set('player', {
      // Local artwork lives in the library; leaving it out keeps these frequent saves small.
      queue: this.queue.map((t) => (t.type === 'local' ? { ...t, art: '' } : t)), order: this.order, pos: this.pos, time: this.time, shuffle: this.shuffle,
      repeat: this.repeat, volume: this.volume, eqOn: this.eqOn, gains: this.gains,
    }).catch(() => {});
  }

  /** Restore the last session, paused. */
  async restore(library = []) {
    const s = await db.get('player');
    if (s) {
      const byId = new Map(library.map((t) => [t.id, t]));
      Object.assign(this, { queue: s.queue.map((t) => byId.get(t.id) || t), order: s.order, pos: s.pos, shuffle: s.shuffle, repeat: s.repeat, volume: s.volume, gains: s.gains || this.gains });
      this.savedAt = s.time;
      // The audio graph needs a user gesture, so it is created on the first click.
      if (s.eqOn) {
        this.eqOn = true;
        document.addEventListener('click', () => this.setEq(this.eqOn), { once: true, capture: true });
      }
    }
    this.ready = true;
    if (this.current) { this.emit('track'); this.#metadata(); }
    this.emit('queue');
  }

  // ---- Lock screen / notification / media keys ----
  #native() {
    const cap = window.Capacitor;
    if (cap?.getPlatform?.() !== 'android') return null; // iOS and desktop use the web Media Session
    this.nativeSession ||= window.capacitorExports.registerPlugin('MediaSession');
    return this.nativeSession;
  }

  #session(method, options) {
    const native = this.#native();
    if (native && this.el === this.nativeEl && this.route === 'native') {
      // Android's own player keeps the lock screen and notification up to date (the page is asleep with the screen
      // off), so the plugin that follows the page must stay quiet. It is switched off once.
      if (!this.sessionQuiet) { this.sessionQuiet = true; this.sentState = 'none'; native.setPlaybackState({ playbackState: 'none' }).catch(() => {}); }
      return;
    }
    this.sessionQuiet = false;
    if (native) { native[method](options).catch(() => {}); return; }
    const ms = navigator.mediaSession;
    if (!ms) return;
    try {
      if (method === 'setPlaybackState') ms.playbackState = options.playbackState;
      if (method === 'setMetadata') ms.metadata = new window.MediaMetadata(options);
      if (method === 'setPositionState') ms.setPositionState(options);
    } catch { /* unsupported on this platform */ }
  }

  #mediaSession() {
    const actions = {
      play: () => this.play(), pause: () => this.pause(), stop: () => this.pause(),
      nexttrack: () => this.next(), previoustrack: () => this.prev(),
      seekto: (d) => this.seek(d.seekTime), seekforward: () => this.seek(this.time + 10), seekbackward: () => this.seek(this.time - 10),
    };
    const native = this.#native();
    for (const [action, handler] of Object.entries(actions)) {
      try {
        if (native) native.setActionHandler({ action }, handler);
        else navigator.mediaSession?.setActionHandler(action, handler);
      } catch { /* action not supported */ }
    }
  }

  /** Call after a song's artwork arrives late. */
  refreshMetadata() { this.#metadata(); }

  #metadata() {
    const t = this.current;
    if (!t) return;
    const art = t.art && !(this.#native() && t.art.startsWith('blob:')) ? t.art : new URL('icons/icon-512.png', location.href).href;
    // Android's native side cannot fetch app-local URLs, so send artwork only if it is remote or inline.
    const artwork = this.#native() && !/^(https:\/\/(?!localhost)|data:)/.test(art) ? [] : [{ src: art, sizes: '512x512' }];
    this.#session('setMetadata', { title: t.title, artist: t.artist || 'mousikí', album: t.album || '', artwork });
  }

  #positionState() {
    if (!this.duration || Date.now() - (this.positionSent || 0) < 1000) return;
    this.positionSent = Date.now();
    this.#session('setPositionState', { duration: this.duration, position: Math.min(this.time, this.duration), playbackRate: 1 });
  }
}
