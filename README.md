# mousikí

A music player for phones, tablets, computers and TVs. No accounts, no tracking.

- **Your files:** MP3, M4A, AAC, FLAC, OGG, Opus, WAV (formats available depend on the operating system), plus playlists and favorites.
- **Lossless:** FLAC, WAV, ALAC and AIFF show their real sample rate and bit depth. Experimental bit-perfect output to a USB DAC on Android 14 and newer (off by default, untested on hardware).
- **Radio:** the Radio Browser directory, plus your own https stream addresses.
- **Discover:** netlabel releases and live concerts from the Internet Archive in the phone and browser app.
- **Looks:** six themes (Moss, Onyx, Tide, Ember, Plum, Paper), frosted or solid panels, layouts that follow the screen from phone to 4K TV.
- **Match wallpaper:** Windows, Linux (GNOME, KDE) and macOS read the desktop wallpaper; Android 12+ uses the system's wallpaper-derived color; anywhere else (iPhone, iPad, browser, older TVs) choose a picture.
- **Swipe:** optional (Settings), left for next and right for previous, on the player or anywhere. Lock screens use the system buttons; apps cannot read gestures there.
- **Playback:** queue, repeat, favorites, playlists, Radio Browser search, and a sleep timer (up to 12 hours with a fade-out, or end of the current song). The native desktop app keeps the timer running when the computer is locked.
- **Desktop controls:** a pop-out mini player (drag it anywhere, resize it, keep it on top) whose controls appear on hover: mute, shuffle, previous, play/pause, next, repeat, copy song name, seek and favorite. On Windows the taskbar hover preview has favorite, previous, play/pause and next.

## Platforms

| Platform | File | Notes |
|---|---|---|
| Windows | `mousiki-windows.zip` | Unzip and run `mousiki.exe` |
| Linux | `mousiki-linux.AppImage` | `chmod +x` the AppImage |
| macOS | `mousiki-macos.dmg` | Unsigned: allow it under System Settings, Privacy & Security |
| Android, Android TV, Google TV | `mousiki-android-and-tv.apk` | Allow installs from unknown sources |
| iPhone, iPad | `mousiki-ios-unsigned.ipa` | Needs signing with an Apple ID (Xcode or a sideloading tool) |
| Any modern browser | host the `www` folder over https | "Add to Home Screen" installs it |

Not supported: Apple TV, and native Samsung (Tizen) or LG (webOS) packages.


## Good to know

- Android imported songs are copied into app storage and Android also keeps a native playback copy so local songs can keep playing with the screen locked. Desktop playback reads local folders directly.
- On PC, the native desktop app scans mounted drives and any extra folders you add. It skips operating-system folders, continues through unreadable directories, and lists each song's full local path in Settings. Audio files stay on disk.
- Windows, macOS, and Linux use a native Qt desktop app with native file dialogs and local audio playback. The desktop packages do not bundle Chromium or an HTML app shell.
- Only https radio streams are listed, because phones and browsers block plain http.
- The equalizer routes audio through Web Audio; on some phones this can affect background playback. Leave it off if so.
- TVs often have no file picker; radio and Discover work there without one.

## Data sources
[Radio Browser](https://www.radio-browser.info), [Internet Archive](https://archive.org), [LRCLIB](https://lrclib.net), Apple iTunes Search (cover art fallback).
Each recording and station keeps its own licence and terms.

