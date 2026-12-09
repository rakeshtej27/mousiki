// Swipe left for the next song, right for the previous one. Touch screens only, on the player by default; the setting can turn it off or widen it.
const read = () => { try { return localStorage.getItem('swipe') || 'player'; } catch { return 'off'; } };
export let swipeMode = read(); // 'off' | 'player' | 'anywhere'
export function setSwipeMode(mode) {
  swipeMode = mode;
  try { localStorage.setItem('swipe', mode); } catch { /* not saved */ }
  document.documentElement.dataset.swipe = mode;
}

/** Decide what a finger movement means. Returns 'next', 'prev' or null. */
export function swipeAction(dx, dy, ms) {
  if (ms > 700 || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2) return null;
  return dx < 0 ? 'next' : 'prev';
}

export function initSwipe(onSwipe) {
  setSwipeMode(swipeMode);
  let start = null;
  document.addEventListener('touchstart', (e) => {
    start = null;
    if (swipeMode === 'off' || e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    // Leave sliders, scrolling chip rows, dialogs and the system's edge gestures alone.
    if (x < 24 || x > window.innerWidth - 24) return;
    if (e.target.closest('input, select, dialog, .chips, li[data-id], #lyrics-sheet')) return;
    if (swipeMode === 'player' && !e.target.closest('#now, #mini')) return;
    start = { x, y, at: e.timeStamp };
  }, { passive: true });
  document.addEventListener('touchcancel', () => { start = null; }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!start) return;
    const t = e.changedTouches[0];
    const action = swipeAction(t.clientX - start.x, t.clientY - start.y, e.timeStamp - start.at);
    start = null;
    if (!action) return;
    if (e.cancelable) e.preventDefault(); // do not also tap whatever was under the finger
    onSwipe(action);
  }, { passive: false });
}
