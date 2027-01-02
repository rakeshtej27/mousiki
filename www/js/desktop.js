// Keeps the desktop mini player and the Windows taskbar buttons in step with playback. Does nothing elsewhere.
const THEME = ['--bg', '--lift', '--accent', '--text', '--muted', '--on-accent'];

export function initDesktop({ player, isFav, toggleFav, lyrics }) {
  const bridge = window.mousikiDesktop?.player;
  if (!bridge) return;
  const title = document.title;
  let sent = '', louder = 1, wantLyrics = false, sentLyrics = '';
  const step = (v) => player.setVolume(Math.round(Math.max(0, Math.min(1, v)) * 100) / 100);

  const snapshot = () => {
    const t = player.current;
    const css = getComputedStyle(document.documentElement);
    return {
      has: !!t,
      title: t?.title || '', artist: t?.artist || '', art: t?.art || '',
      live: t?.type === 'radio',
      playing: !!t && player.playing,
      position: Math.floor(t ? player.time : 0), duration: Math.floor(t ? player.duration : 0),
      liked: !!t && isFav(t), shuffle: player.shuffle, repeat: player.repeat, muted: player.volume === 0, volume: Math.round(player.volume * 100),
      theme: Object.fromEntries(THEME.map((v) => [v.slice(2), css.getPropertyValue(v).trim()])),
    };
  };
  const pushLyrics = () => {
    if (!wantLyrics) return;
    const words = lyrics();
    const key = JSON.stringify(words);
    if (key !== sentLyrics) { sentLyrics = key; bridge.lyrics(words); }
  };
  const push = () => {
    pushLyrics();
    const state = snapshot();
    const key = JSON.stringify(state);
    if (key === sent) return;
    sent = key;
    // The window title is what Windows shows above the taskbar preview.
    document.title = state.has ? [state.artist, state.title].filter(Boolean).join(' - ') : title;
    bridge.update(state);
  };

  bridge.onCommand((name, value) => {
    const t = player.current;
    if (name === 'toggle') player.toggle();
    else if (name === 'next') player.next();
    else if (name === 'prev') player.prev();
    else if (name === 'shuffle') player.setShuffle(!player.shuffle);
    else if (name === 'repeat') player.cycleRepeat();
    else if (name === 'seek') player.seek(value);
    else if (name === 'like' && t) toggleFav(t);
    else if (name === 'mute') {
      if (player.volume > 0) { louder = player.volume; player.setVolume(0); } else player.setVolume(louder);
    } else if (name === 'volume' && Number.isFinite(value)) step(value);
    else if (name === 'volume-step' && Number.isFinite(value)) step(player.volume + value);
    else if (name === 'lyrics') { wantLyrics = !!value; sentLyrics = ''; }
    else if (name === 'sync') sent = '';
    // The bottom bar redraws on these events, so it shows the change too.
    if (['shuffle', 'repeat', 'mute'].includes(name)) player.emit('state');
    setTimeout(push, 0);
  });
  for (const event of ['track', 'state', 'queue', 'time', 'volume']) player.addEventListener(event, push);
  setInterval(push, 500); // favorites, theme and volume changes have no event of their own
  push();
}
