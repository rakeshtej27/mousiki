// Android draws the app behind the status and navigation bars; this keeps controls clear of them.
let plugin;
const native = () => {
  if (window.Capacitor?.getPlatform?.() !== 'android') return null;
  plugin ||= window.capacitorExports.registerPlugin('Screen');
  return plugin;
};

export async function syncScreen() {
  const screen = native();
  if (!screen) return;
  try {
    const insets = await screen.insets();
    for (const side of ['top', 'right', 'bottom', 'left']) {
      if (Number.isFinite(insets[side])) document.documentElement.style.setProperty(`--safe-area-inset-${side}`, `${insets[side]}px`);
    }
    await screen.appearance({ light: document.documentElement.dataset.theme === 'paper' });
  } catch (e) {
    console.warn('Screen insets unavailable', e);
  }
}

export function initScreen() {
  if (!native()) return;
  // Insets can arrive a moment after start-up or rotation, so ask again shortly afterwards.
  const soon = () => { syncScreen(); setTimeout(syncScreen, 250); setTimeout(syncScreen, 1200); };
  window.addEventListener('resize', soon);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(); });
  new MutationObserver(syncScreen).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  soon();
}
