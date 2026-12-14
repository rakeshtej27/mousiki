// Applies icons, Android TV support and iOS background audio to the generated native projects.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const platform = process.argv[2];
const { version } = require(path.join(root, 'package.json'));
const [major, minor, patch] = version.split('.').map(Number);
const code = major * 10000 + minor * 100 + patch;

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
  fs.cpSync(path.join(root, 'resources/java'), java, { recursive: true });
  // Dark window background, so no grey shows behind the app while it draws.
  fs.writeFileSync(path.join(main, 'res/values/mousiki_colors.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="mousikiBg">#070D0A</color>\n</resources>\n');
  edit(path.join(main, 'res/values/styles.xml'), '@color/mousikiBg', (t) => t.replace('<item name="windowNoTitle">true</item>',
    '<item name="windowNoTitle">true</item>\n        <item name="android:windowBackground">@color/mousikiBg</item>'));
  // Same version as package.json, so a newer build installs as an update.
  const gradle = path.join(root, 'android/app/build.gradle');
  fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8').replace(/versionCode \d+/, `versionCode ${code}`).replace(/versionName "[^"]*"/, `versionName "${version}"`));
  const manifest = path.join(main, 'AndroidManifest.xml');
  edit(manifest, 'android.software.leanback', (t) => t.replace('<application',
    '<uses-feature android:name="android.software.leanback" android:required="false" />\n    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />\n\n    <application'));
  edit(manifest, 'LEANBACK_LAUNCHER', (t) => t.replace('<category android:name="android.intent.category.LAUNCHER" />',
    '<category android:name="android.intent.category.LAUNCHER" />\n                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />'));
  edit(manifest, 'READ_MEDIA_AUDIO', (t) => t.replace('</manifest>',
    '    <uses-permission android:name="android.permission.READ_MEDIA_AUDIO" />\n    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />\n</manifest>'));
  // The native player keeps the CPU awake, runs a foreground service for the now-playing notification and asks to show it.
  edit(manifest, 'android.permission.WAKE_LOCK', (t) => t.replace('</manifest>',
    '    <uses-permission android:name="android.permission.WAKE_LOCK" />\n    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />\n    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n</manifest>'));
  edit(manifest, 'app.mousiki.player.PlaybackService', (t) => t.replace('</application>',
    '    <service android:name="app.mousiki.player.PlaybackService" android:exported="false" android:foregroundServiceType="mediaPlayback" />\n    </application>'));
  edit(manifest, 'android:banner', (t) => t.replace('<application', '<application\n        android:banner="@drawable/tv_banner"'));
} else if (platform === 'ios') {
  const appDir = path.join(root, 'ios/App/App');
  edit(path.join(appDir, 'Info.plist'), 'UIBackgroundModes', (t) => t.replace(/<\/dict>\s*<\/plist>\s*$/,
    '\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>audio</string>\n\t</array>\n</dict>\n</plist>\n'));
  const delegate = path.join(appDir, 'AppDelegate.swift');
  edit(delegate, 'setCategory(.playback', (t) => t.replace('import UIKit', 'import UIKit\nimport AVFoundation')
    .replace(/(didFinishLaunchingWithOptions[^{]*\{)/, '$1\n        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)'));
  const project = path.join(root, 'ios/App/App.xcodeproj/project.pbxproj');
  fs.writeFileSync(project, fs.readFileSync(project, 'utf8').replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`)
    .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${code};`));
  splash(path.join(appDir, 'Assets.xcassets/Splash.imageset'));
  const icons = path.join(appDir, 'Assets.xcassets/AppIcon.appiconset');
  const contents = JSON.parse(fs.readFileSync(path.join(icons, 'Contents.json'), 'utf8'));
  for (const image of contents.images) if (image.filename) fs.copyFileSync(path.join(root, 'resources/icon-ios.png'), path.join(icons, image.filename));
} else {
  throw new Error('Usage: node scripts/patch-native.js android|ios');
}
console.log(`${platform} project patched`);
