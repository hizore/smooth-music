# Included download helper

`yt-dlp.exe` is the official Windows standalone release, downloaded from:

- https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe
- Version verified: **2026.12.12**
- SHA-256: **4ECF269CF8D492DF9A1E5C8B52658A2B531BB18CB7739045229707FA3D8C76B6**

The downloaded file was checked against the release's official `SHA2-256SUMS` before installation. Its Unlicense is included in `LICENSE-yt-dlp.txt`.

Electron packaging must unpack `server/bin/**`. `server/binaries.mjs` maps `app.asar` to `app.asar.unpacked` when resolving this helper, because executable files cannot be spawned from inside an asar archive.

ffmpeg is resolved from PATH or known WinGet installations. If absent, the first requested download can prepare the official yt-dlp/FFmpeg-Builds Windows GPL release, verify its published SHA-256 and retain its license in the application's private `bin` directory.
