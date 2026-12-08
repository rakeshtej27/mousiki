// Applies icons, Android TV support and iOS background audio to the generated native projects.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const platform = process.argv[2];

// Replace the template's splash images with ours.
function splash(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) splash(file);
    else if (/^splash.*\.png$/i.test(e.name)) fs.copyFileSync(path.join(root, 'resources/splash.png'), file);
  }
}

function edit(file, marker, fn) {
  let text = fs.readFileSync(file, 'utf8');
  if (text.includes(marker)) return;
  const next = fn(text);
  if (!next.includes(marker)) throw new Error(`Could not patch ${file} (${marker}). The native template may have changed.`);
  fs.writeFileSync(file, next);
}

if (platform === 'android') {
  const main = path.join(root, 'android/app/src/main');
  fs.cpSync(path.join(root, 'resources/android'), path.join(main, 'res'), { recursive: true });
  splash(path.join(main, 'res'));
  // Android 12+ derives a palette from the wallpaper; expose its accent color to the app.
  const java = path.join(main, 'java/app/mousiki/player');
  fs.copyFileSync(path.join(root, 'resources/java/MainActivity.java'), path.join(java, 'MainActivity.java'));
  fs.copyFileSync(path.join(root, 'resources/java/SystemColorsPlugin.java'), path.join(java, 'SystemColorsPlugin.java'));
  const manifest = path.join(main, 'AndroidManifest.xml');
  edit(manifest, 'android.software.leanback', (t) => t.replace('<application',
    '<uses-feature android:name="android.software.leanback" android:required="false" />\n    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />\n\n    <application'));
  edit(manifest, 'LEANBACK_LAUNCHER', (t) => t.replace('<category android:name="android.intent.category.LAUNCHER" />',
    '<category android:name="android.intent.category.LAUNCHER" />\n                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />'));
  edit(manifest, 'android:banner', (t) => t.replace('<application', '<application\n        android:banner="@drawable/tv_banner"'));
} else if (platform === 'ios') {
  const appDir = path.join(root, 'ios/App/App');
  edit(path.join(appDir, 'Info.plist'), 'UIBackgroundModes', (t) => t.replace(/<\/dict>\s*<\/plist>\s*$/,
    '\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>audio</string>\n\t</array>\n</dict>\n</plist>\n'));
  const delegate = path.join(appDir, 'AppDelegate.swift');
  edit(delegate, 'setCategory(.playback', (t) => t.replace('import UIKit', 'import UIKit\nimport AVFoundation')
    .replace(/(didFinishLaunchingWithOptions[^{]*\{)/, '$1\n        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)'));
  splash(path.join(appDir, 'Assets.xcassets/Splash.imageset'));
  const icons = path.join(appDir, 'Assets.xcassets/AppIcon.appiconset');
  const contents = JSON.parse(fs.readFileSync(path.join(icons, 'Contents.json'), 'utf8'));
  for (const image of contents.images) if (image.filename) fs.copyFileSync(path.join(root, 'resources/icon-ios.png'), path.join(icons, image.filename));
} else {
  throw new Error('Usage: node scripts/patch-native.js android|ios');
}
console.log(`${platform} project patched`);
