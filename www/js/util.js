// Small pure helpers shared by the app and the tests.
export function formatTime(s) {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Parse LRC text into [{time, text}] sorted by time. */
export function parseLrc(lrc) {
  const out = [];
  for (const line of String(lrc || '').split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of stamps) out.push({ time: +m[1] * 60 + +m[2] + (m[3] ? +`0.${m[3]}` : 0), text });
  }
  return out.sort((a, b) => a.time - b.time);
}

export function shuffled(n, first = -1, random = Math.random) {
  const a = [...Array(n).keys()].filter((i) => i !== first);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return first >= 0 && first < n ? [first, ...a] : a;
}

export function nameFromFile(filename) {
  const base = filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\d{1,3}[\s.\-]+(?=\S)/, '').trim();
  const parts = base.split(/\s+-\s+/);
  return parts.length > 1 ? { artist: parts[0], title: parts.slice(1).join(' - ') } : { artist: '', title: base || filename };
}

/** Strip search-syntax characters so user text cannot break an archive.org query. */
export function cleanQuery(q) {
  return String(q || '').replace(/[+\-&|!(){}\[\]^"~*?:\\/]/g, ' ').replace(/\b(AND|OR|NOT)\b/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export const MAX_SLEEP_MINUTES = 12 * 60;
export const clampMinutes = (m) => Math.max(0, Math.min(MAX_SLEEP_MINUTES, Math.round(Number(m) || 0)));
/** 95 -> "1 h 35 min" */
export function formatMinutes(m) {
  const h = Math.floor(m / 60), min = m % 60;
  return [h && `${h} h`, (min || !h) && `${min} min`].filter(Boolean).join(' ');
}
/** Volume multiplier during the last 30 seconds of the sleep timer. */
export const fadeFactor = (msLeft) => Math.max(0, Math.min(1, msLeft / 30000));
