# mousikí

A music player for phones, tablets, computers and TVs. One codebase, no accounts, no tracking.

- **Your files:** MP3, M4A, AAC, FLAC, OGG, Opus, WAV (what each device can decode), plus lossless ALAC and AIFF, which the app converts to WAV sample for sample as they play. Tags and cover art, playlists, favorites, offline.
- **Lossless:** FLAC, WAV, ALAC and AIFF show their real sample rate and bit depth. Experimental bit-perfect output to a USB DAC on Android 14 and newer (off by default, untested on hardware).
- **Radio:** the Radio Browser directory, plus your own https stream addresses.
- **Discover:** netlabel releases and live concerts from the Internet Archive.
- **Looks:** six themes (Moss, Onyx, Tide, Ember, Plum, Paper), frosted or solid panels, layouts that follow the screen from phone to 4K TV.
- **Match wallpaper:** Windows, Linux (GNOME, KDE) and macOS read the desktop wallpaper; Android 12+ uses the system's wallpaper-derived color; anywhere else (iPhone, iPad, browser, older TVs) choose a picture.
- **Swipe:** optional (Settings), left for next and right for previous, on the player or anywhere. Lock screens use the system buttons; apps cannot read gestures there.
- **Playback:** queue, shuffle, repeat, synced lyrics, equalizer (your own files), sleep timer (up to 12 hours, or end of the current song, with fade-out), resumes where you left off.
- **Desktop mini player:** a pop-out window that becomes a tall card, a medium strip or a one-line bar as you resize it, with an upright volume slider (hover or mouse wheel) and lyrics. On Windows the taskbar preview has favorite, volume down and up, previous, play/pause and next buttons.
- **Scanned songs:** a scan lists every song it finds under Scanned; you choose which ones go in the library.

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


## Good to know

- Imported songs are copied into app storage, so they use extra disk space. Removing the app removes them.
- Only https radio streams are listed, because phones and browsers block plain http.
- The equalizer routes audio through Web Audio; on some phones this can affect background playback. Leave it off if so.
- TVs often have no file picker; radio and Discover work there without one.

## Data sources
[Radio Browser](https://www.radio-browser.info), [Internet Archive](https://archive.org), [LRCLIB](https://lrclib.net), Apple iTunes Search (cover art fallback).
Each recording and station keeps its own licence and terms.
