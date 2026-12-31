// Looks like an <audio> element to the player, but plays through Android's own media player (the NativePlayer
// plugin). The web view's player cannot reliably jump around inside long files, and the system can pause it.
const plugin = () => (NativeAudio.plugin ||= window.capacitorExports.registerPlugin('NativePlayer'));
const localTransfers = new Map();

export class NativeAudio extends EventTarget {
  constructor() {
    super();
    this.error = null;
    this.readyState = 0;
    this.networkState = 0;
    this.preload = '';
    this._src = '';
    this._gen = 0;
    this._paused = true;
    this._time = 0;
    this._dur = NaN;
    this._vol = 1;
    this._sent = 1;
    this._loading = Promise.resolve(false);
    this._timer = 0;
    this._wired = false;
    this.meta = null; // { title, artist } for the lock screen, set before src
  }

  get paused() { return this._paused; }
  get ended() { return false; }
  get currentTime() { return this._time; }
  set currentTime(t) {
    this._time = t;
    plugin().seek({ ms: Math.max(0, Math.round(t * 1000)) }).catch(() => {});
    this._fire('timeupdate');
  }
  get duration() { return this._dur; }
  get volume() { return this._vol; }
  set volume(v) {
    this._vol = v;
    if (Math.abs(v - this._sent) < 0.005) return;
    this._sent = v;
    plugin().setVolume({ volume: v }).catch(() => {});
  }
  get src() { return this._src; }
  set src(uri) { this._open(uri); }

  getAttribute(name) { return name === 'src' && this._src ? this._src : null; }
  removeAttribute(name) {
    if (name !== 'src' || !this._src) return;
    this._gen++;
    this._src = '';
    this._paused = true;
    this._stopTimer();
    this._loading = Promise.resolve(false);
    plugin().release().catch(() => {});
  }
  load() { /* nothing to reload: removeAttribute already released the player */ }
  canPlayType() { return ''; }

  /** Experimental: asks a USB DAC for bit-perfect output (Android 14+). Resolves { supported, active, message }. */
  bitPerfect(on, rate = 0, bits = 16) {
    return plugin().setBitPerfect({ on, rate, bits }).catch((e) => ({ supported: false, active: false, message: String(e?.message || e) }));
  }
  setEq(on, gains) { plugin().setEq({ on, gains }).catch(() => {}); }
  /**
   * The songs around the current one ({ uri, title, artist } each; previous nearest first), so Android's player can
   * go to the next or previous song and show its title by itself while the page is asleep with the screen off.
   */
  setWindow(after, next, previous) { plugin().setWindow({ after, next, previous }).catch(() => {}); }
  /** Removes the lock-screen controls: straight away (now) or after a while. */
  finish(now = false) { plugin().finish({ now }).catch(() => {}); }
  setLoop(on) { plugin().setLoop({ on }).catch(() => {}); }
  /** Sleep timer kept in the native player: at = time in ms since 1970 (0 for none). */
  setSleep(at, afterTrack = false) { plugin().sleep({ at, afterTrack }).catch(() => {}); }

  /** Copies an imported file into Android's private files a piece at a time for native MediaPlayer playback. */
  storeLocal(id, blob) {
    if (localTransfers.has(id)) return localTransfers.get(id);
    const transfer = this.#storeLocal(id, blob);
    localTransfers.set(id, transfer);
    transfer.finally(() => { if (localTransfers.get(id) === transfer) localTransfers.delete(id); }).catch(() => {});
    return transfer;
  }

  async #storeLocal(id, blob) {
    const p = plugin();
    const partSize = 256 * 1024;
    await p.beginLocal({ id });
    try {
      for (let offset = 0; offset < blob.size; offset += partSize) {
        const bytes = new Uint8Array(await blob.slice(offset, Math.min(blob.size, offset + partSize)).arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        await p.writeLocal({ id, offset, data: btoa(binary) });
      }
      return (await p.finishLocal({ id, size: blob.size })).uri;
    } catch (e) {
      p.removeLocal({ id }).catch(() => {});
      throw e;
    }
  }

  removeLocal(id) { return plugin().removeLocal({ id }).catch(() => {}); }

  _fire(type) { this.dispatchEvent(new Event(type)); }

  _wire() {
    if (this._wired) return;
    this._wired = true;
    const p = plugin();
    p.addListener('ended', () => { this._time = this._dur || this._time; this._paused = true; this._stopTimer(); this._fire('ended'); });
    p.addListener('error', () => { this.error = { code: 3, message: 'The player stopped with an error' }; this._fire('error'); });
    p.addListener('advanced', (e) => {
      // Android's player moved on to another song without the page: by itself, or from the lock screen buttons.
      this._gen++;
      this._src = e.uri;
      this._dur = (e.duration || 0) / 1000;
      this._time = 0;
      this._paused = false;
      this.error = null;
      this.readyState = 4;
      this._startTimer();
      this.dispatchEvent(new CustomEvent('advanced', { detail: { uri: e.uri, duration: this._dur, direction: e.direction || 1, button: !!e.button } }));
    });
    p.addListener('sleepstop', () => {
      this._paused = true;
      this._stopTimer();
      this._fire('pause');
      this._fire('sleepstop');
    });
    // Pause and play pressed on the lock screen, the notification or a headset, or the system taking the audio away.
    p.addListener('paused', () => {
      if (this._paused) return;
      this._paused = true;
      this._stopTimer();
      this._fire('pause');
      this.dispatchEvent(new CustomEvent('external', { detail: { playing: false } }));
    });
    p.addListener('resumed', () => {
      if (!this._paused || !this._src) return;
      this._paused = false;
      this._startTimer();
      this._fire('play');
      this._fire('playing');
      this.dispatchEvent(new CustomEvent('external', { detail: { playing: true } }));
    });
  }

  _open(uri) {
    this._wire();
    const gen = ++this._gen;
    this._src = uri;
    this._time = 0;
    this._dur = NaN;
    this.error = null;
    this.readyState = 0;
    this.networkState = 2;
    this._paused = true;
    this._loading = plugin().open({ uri, volume: this._vol, title: this.meta?.title || '', artist: this.meta?.artist || '' }).then((r) => {
      if (gen !== this._gen) return false;
      this._dur = (r.duration || 0) / 1000;
      this.readyState = 4;
      this.networkState = 1;
      this._fire('loadedmetadata');
      this._fire('durationchange');
      return true;
    }).catch((e) => {
      if (gen !== this._gen) return false;
      this.error = { code: 4, message: e?.message || String(e) };
      this.networkState = 3;
      this._fire('error');
      return false;
    });
  }

  async play() {
    const gen = this._gen;
    if (!(await this._loading)) throw Object.assign(new Error(this.error?.message || 'Could not load the song'), { name: gen === this._gen ? 'NotSupportedError' : 'AbortError' });
    if (!NativeAudio.asked) { NativeAudio.asked = true; plugin().askNotifications().catch(() => {}); } // Android 13+: lock-screen controls
    await plugin().play();
    if (gen !== this._gen) return;
    this._paused = false;
    this._fire('play');
    this._fire('playing');
    this._startTimer();
  }

  pause() {
    if (this._paused) return;
    this._paused = true;
    this._stopTimer();
    plugin().pause().catch(() => {});
    this._fire('pause');
  }

  _startTimer() {
    this._stopTimer();
    const gen = this._gen;
    this._timer = setInterval(async () => {
      try {
        const s = await plugin().status();
        if (gen !== this._gen || this._paused) return;
        this._time = (s.position || 0) / 1000;
        if (s.duration) this._dur = s.duration / 1000;
        this._fire('timeupdate');
      } catch { /* the next tick will try again */ }
    }, 500);
  }

  _stopTimer() { clearInterval(this._timer); this._timer = 0; }
}
