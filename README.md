# mousikí

A music player for phones, tablets, computers and TVs. One codebase, no accounts, no tracking.

- **Your files:** MP3, M4A, AAC, FLAC, OGG, Opus, WAV (what each device can decode). Tags and cover art, playlists, favorites, offline.
- **Radio:** the Radio Browser directory, plus your own https stream addresses.
- **Discover:** netlabel releases and live concerts from the Internet Archive.
- **Looks:** six themes (Moss, Onyx, Tide, Ember, Plum, Paper), frosted or solid panels, layouts that follow the screen from phone to 4K TV.
- **Match wallpaper:** Windows, Linux (GNOME, KDE) and macOS read the desktop wallpaper; Android 12+ uses the system's wallpaper-derived color; anywhere else (iPhone, iPad, browser, older TVs) choose a picture.
- **Swipe:** optional (Settings), left for next and right for previous, on the player or anywhere. Lock screens use the system buttons; apps cannot read gestures there.
- **Playback:** queue, shuffle, repeat, synced lyrics, equalizer (your own files), sleep timer (up to 12 hours, or end of the current song, with fade-out), resumes where you left off.

## Platforms

| Platform | File | Notes |
|---|---|---|
| Windows | `setup.exe`, `portable.exe`, `.zip` | Unsigned: SmartScreen shows "More info" then "Run anyway" |
| Linux | `.AppImage`, `.deb` | `chmod +x` the AppImage |
| macOS | `.dmg` | Unsigned: allow it under System Settings, Privacy & Security |
| Android, Android TV, Google TV | `mousiki-android-and-tv.apk` | Allow installs from unknown sources |
| iPhone, iPad | `mousiki-ios-unsigned.ipa` | Needs signing with an Apple ID (Xcode or a sideloading tool) |
| Any modern browser | host the `www` folder over https | "Add to Home Screen" installs it |

Not supported: Apple TV, and native Samsung (Tizen) or LG (webOS) packages.

## Develop

```
npm install
npm start          # desktop app
npm run serve      # browser, http://localhost:8080
npm test           # unit tests (ffmpeg needed for the tag tests)
python tests/e2e.py   # browser tests (pip install playwright; playwright install chromium)
```

Android: `npm run android:setup`, then open `android` in Android Studio.
iOS (on a Mac): `npm run ios:setup`, then open `ios/App/App.xcodeproj`.
After changing files in `www`, run the same setup command again.

## Release

Push a tag such as `v1.0.0`. GitHub Actions builds every platform and attaches the files to a release.

### Keep Android updates installable
Each CI machine makes a new debug key, and Android refuses to update an app signed with a different key.
Make one key once and store it as the repository secret `ANDROID_KEYSTORE_BASE64`:

```
keytool -genkeypair -keystore debug.keystore -storepass android -keypass android -alias androiddebugkey -keyalg RSA -validity 10000 -dname "CN=mousiki"
```

PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\debug.keystore")) | Set-Clipboard`

This is suitable for sideloading. A Play Store release needs a private release key with its own passwords.

## Good to know

- Imported songs are copied into app storage, so they use extra disk space. Removing the app removes them.
- Only https radio streams are listed, because phones and browsers block plain http.
- The equalizer routes audio through Web Audio; on some phones this can affect background playback. Leave it off if so.
- TVs often have no file picker; radio and Discover work there without one.

## Data sources
[Radio Browser](https://www.radio-browser.info), [Internet Archive](https://archive.org), [LRCLIB](https://lrclib.net), Apple iTunes Search (cover art fallback).
Each recording and station keeps its own licence and terms.
