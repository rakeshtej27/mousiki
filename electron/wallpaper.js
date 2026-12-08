// Finds the current desktop wallpaper. Every path is best effort; the app offers "choose a picture" otherwise.
const { nativeImage, systemPreferences } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 4000 }, (err, out) => resolve(err ? '' : String(out).trim())));

async function wallpaperPath() {
  if (process.platform === 'win32') return path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
  if (process.platform === 'darwin') return run('osascript', ['-e', 'tell application "System Events" to get picture of current desktop']);
  const dark = (await run('gsettings', ['get', 'org.gnome.desktop.interface', 'color-scheme'])).includes('dark');
  let uri = await run('gsettings', ['get', 'org.gnome.desktop.background', dark ? 'picture-uri-dark' : 'picture-uri']);
  uri = uri.replace(/^'|'$/g, '');
  if (!uri) { // KDE Plasma
    const config = await fs.readFile(path.join(os.homedir(), '.config', 'plasma-org.kde.plasma.desktop-appletsrc'), 'utf8').catch(() => '');
    uri = config.match(/^Image=(.+)$/m)?.[1] || '';
  }
  return uri.startsWith('file:') ? fileURLToPath(uri) : uri;
}

module.exports = async function readWallpaper() {
  try {
    const file = await wallpaperPath();
    if (file && (await fs.stat(file)).size < 40 * 1024 * 1024) {
      const image = nativeImage.createFromBuffer(await fs.readFile(file));
      if (!image.isEmpty()) {
        const { width } = image.getSize();
        const small = width > 960 ? image.resize({ width: 960 }) : image;
        return { image: `data:image/jpeg;base64,${small.toJPEG(80).toString('base64')}` };
      }
    }
  } catch { /* fall through to the accent color */ }
  // Formats we cannot decode (for example HEIC): use the system accent color where there is one.
  const accent = process.platform === 'linux' ? '' : systemPreferences.getAccentColor?.();
  return accent ? { color: `#${accent.slice(0, 6)}` } : null;
};
