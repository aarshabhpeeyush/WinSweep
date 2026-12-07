# WinSweep

A free, open-source app for Windows that shows what fills your PC and helps you tidy it.

- **Space map**: a folder, one drive or the whole PC. Every folder and file is drawn as a box. The bigger the box, the more room it takes. Click a folder's box to go inside it.
- **Junk**: temporary files, browser caches, graphics caches, crash reports, thumbnail caches, Windows Update leftovers, developer caches and old installers, with the size of each.
- **Big files**: everything over 50 MB, sorted by size and kind.
- **Old files**: files over 10 MB that haven't changed in a year.

## Download

Get `WinSweep_x.x.x_x64-setup.exe` from the [latest release](https://github.com/aarshabhpeeyush/WinSweep/releases/latest). Windows 10 and 11, 64-bit. No admin needed.

The installer isn't signed yet, so Windows SmartScreen may warn you. Click "More info", then "Run anyway".

## Safety

- Files and folders you tick go to the **Recycle Bin**, so you can bring them back. If something is too big for the Recycle Bin, Windows asks first.
- WinSweep never removes anything in `Windows`, `Program Files`, `ProgramData`, or system files like `pagefile.sys`.
- Junk cleaning removes the files *inside* cache folders, never the folders themselves. Files in use are skipped. Temporary files from the last day are left alone.
- Logins, history and bookmarks in browsers aren't touched, only their caches.
- Nothing is sent anywhere. WinSweep works offline.

## Build it yourself

You need [Rust](https://rustup.rs) and [Node.js](https://nodejs.org).

```
npm install
npm run build
```

The installer ends up in `src-tauri/target/release/bundle/nsis/`.

`npm run dev` runs it without making an installer. To work on the look only, open `public/` with any static web server. It uses made-up sample data in a normal browser.

## Made with

Rust and [Tauri](https://tauri.app). Fonts: IBM Plex Sans and JetBrains Mono (both under the SIL Open Font License).

## Licence

MIT. See [LICENSE](LICENSE).
