// Arrow-key / D-pad navigation for TVs and keyboards, plus global shortcuts.
const FOCUSABLE = 'button:not([disabled]), input:not([type="file"]):not([disabled]), select';

export const isTv = () => /\b(Android TV|GoogleTV|AFT\w+|BRAVIA|SmartTV|SMART-TV|HbbTV|Tizen|Web0S)\b/i.test(navigator.userAgent)
  || (/Android/i.test(navigator.userAgent) && navigator.maxTouchPoints === 0);

function scope() {
  const dialog = document.querySelector('dialog[open]');
  const now = document.getElementById('now');
  return dialog || (now.hidden ? document.getElementById('app') : now);
}

function move(key) {
  const items = [...scope().querySelectorAll(FOCUSABLE)].filter((e) => e.offsetParent !== null || e.getClientRects().length);
  const from = document.activeElement;
  if (!items.includes(from)) { items[0]?.focus(); return; }
  const a = from.getBoundingClientRect();
  const [axis, sign] = { ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['y', -1], ArrowDown: ['y', 1] }[key];
  let best, score = Infinity;
  for (const el of items) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const dx = b.x + b.width / 2 - (a.x + a.width / 2);
    const dy = b.y + b.height / 2 - (a.y + a.height / 2);
    const main = (axis === 'x' ? dx : dy) * sign;
    const cross = Math.abs(axis === 'x' ? dy : dx);
    if (main <= 4) continue;
    const s = main + cross * 3;
    if (s < score) { score = s; best = el; }
  }
  if (best) { best.focus(); best.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}

export function initKeys(player, { back, search }) {
  const tv = isTv();
  document.documentElement.classList.toggle('tv', tv);
  document.addEventListener('keydown', (e) => {
    const el = document.activeElement;
    const text = el?.matches('input:not([type="range"]):not([type="checkbox"]), textarea');
    if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') { if (back()) e.preventDefault(); return; }
    if (tv && e.key.startsWith('Media')) {
      if (e.key === 'MediaPlayPause') player.toggle();
      if (e.key === 'MediaTrackNext') player.next();
      if (e.key === 'MediaTrackPrevious') player.prev();
      return;
    }
    if (/^Arrow/.test(e.key)) {
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'ArrowRight') player.next();
        if (e.key === 'ArrowLeft') player.prev();
        e.preventDefault();
        return;
      }
      const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      if ((text || el?.type === 'range' || el?.tagName === 'SELECT') && horizontal) return;
      e.preventDefault();
      move(e.key);
      return;
    }
    if (text || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ' && !el?.matches('button, input, select')) { e.preventDefault(); player.toggle(); }
    if (e.key === '/') { e.preventDefault(); search(); }
  });
}
