# Studious-Ai

Join meetings, create notes, and record lectures. This is a cross-platform
[Progressive Web App](https://web.dev/progressive-web-apps/): it runs in the
browser on **phone, tablet, laptop, desktop, and Chromebook**, and can be
**installed** so it launches like a native app and works offline.

This project is **open source** (MIT): fork it, self-host it, and build your own
version. You need your own Supabase project for data.

## Run it

```bash
npm install
cp .env.example .env   # then set SUPABASE_URL / SUPABASE_KEY
npm start              # http://localhost:3000
```

Required environment variables (Supabase):

```bash
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_KEY=your-anon-or-service-key
```

Without them the app still loads, but meeting/note endpoints return errors.

### Android / tablet APK

The app can also be packaged as an Android app with Capacitor. The APK wraps
the same UI in a WebView and, in the app build, stores meetings and notes on
the device (localStorage), so it works without a server, Supabase project, or
internet connection. Meeting join links still open in the phone's browser.
The APK starts with its own local data and does not sync with the web app's
Supabase data; use the web/PWA version when you need cloud data.

Build requirements: JDK 17, Android SDK Platform 34, Build Tools 34, and the
Android command-line tools. Then:

```bash
npm ci
npx cap sync android
cd android
./gradlew assembleDebug
```

The debug APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.
The same build is attached to the [v1.0.1 release](https://github.com/Adit311/Studious-Ai/releases/tag/v1.0.1)
as `Studious-Ai-1.0.1-debug.apk`. Install it by transferring the file to the
phone/tablet and allowing installs from that source (or use `adb install`).
Debug builds are signed with the Android debug key; for distribution you would
sign with your own key.

If Google Play Protect shows "App scan recommended" or "Play Protect hasn't
seen this app before", that is normal for a side-loaded/debug APK and is not
caused by a bug in Studious-Ai. The app cannot suppress this Google/device
check. To install, tap "More details", then "Install anyway" (or use "Scan
app" and install after the scan). If you tapped "Don't install app", reopen
the APK and choose "Install anyway".

Make sure you are installing the `.apk` asset, not the source archive:
`Studious-Ai-1.0.1-debug.apk` is the app; `Studious-Ai-main.zip` is source
code for editing/rebuilding and cannot be installed as an app.

With adb (USB debugging enabled) you can install/update directly and skip the
installer prompt:

  adb install Studious-Ai-1.0.1-debug.apk
  adb install -r Studious-Ai-1.0.1-debug.apk   # update

Disabling Play Protect is possible on some devices but reduces protection and
is not recommended.

### Desktop (Windows, macOS, Linux)

The desktop app is an Electron build of the same UI. It runs offline and stores
meetings and notes locally on that machine; it does not sync with the Android
APK or the web app.

Download the latest build from the
[v1.0.1 release](https://github.com/Adit311/Studious-Ai/releases/tag/v1.0.1):

- `Studious-Ai-1.0.1.AppImage` — Linux (about 120 MB)
- `Studious-Ai-1.0.1-win.zip` — Windows (about 147 MB); extract it and run
  `Studious-Ai.exe`
- `Studious-Ai-1.0.1-x64-mac.zip` — macOS Intel (about 116 MB)
- `Studious-Ai-1.0.1-arm64-mac.zip` — macOS Apple Silicon (about 112 MB)

All desktop builds are unsigned Electron builds; macOS Gatekeeper and Windows
SmartScreen may warn on first run. For a universal build or signed/notarized
macOS apps, build from source with `npm run dist` (or use the web/PWA install).

Electron apps bundle Chromium, so they are large. The Linux AppImage and
Windows zip are portable; no installer is required for the zip.

Build from source:

```bash
cd desktop
npm install
npm run dist
```

See `desktop/README.md` for the available targets, signing notes, and the
automated desktop test. macOS builds are unsigned/not notarized unless you add
your own signing certificates, so Gatekeeper may block them on first run.

## Releases

The [v1.0.1 release](https://github.com/Adit311/Studious-Ai/releases/tag/v1.0.1)
contains:

- `Studious-Ai-1.0.1-debug.apk` — Android phone/tablet debug build (about 3.6 MB).
- `Studious-Ai-1.0.1.AppImage` — Linux desktop (about 120 MB).
- `Studious-Ai-1.0.1-win.zip` — Windows desktop (about 147 MB); extract it and
  run `Studious-Ai.exe`.
- `Studious-Ai-1.0.1-x64-mac.zip` — macOS Intel desktop (about 116 MB).
- `Studious-Ai-1.0.1-arm64-mac.zip` — macOS Apple Silicon desktop (about 112 MB).

The source code, MIT license, and issue tracker are in the
[repository](https://github.com/Adit311/Studious-Ai). Download the source
archive or clone the repo to edit and rebuild; GitHub also generates a source
archive for the tag on the release page.

## Make it available on other devices

Service workers and install prompts require **HTTPS or localhost**. For a quick
test on a phone, expose the local server over HTTPS, e.g.:

```bash
npx cloudflared tunnel --url http://localhost:3000
# or
ngrok http 3000
```

Then open the HTTPS URL on the device and install it (below).

## Install on each platform

| Device / browser | How to install |
| --- | --- |
| Android (Chrome, Edge) | Open the site → **Install app** / **Add to Home screen** (or the install button in the app) |
| Desktop / laptop (Chrome, Edge, Edge on Windows/macOS) | Address-bar install icon, or the **Install app** button |
| iPad / iPhone (Safari) | Share sheet → **Add to Home Screen** (iOS has no automatic install prompt; the app shows the steps) |
| iPad / iPhone (Chrome/Firefox) | Use Safari for the best install experience, or use the on-screen instructions |
| Chromebook | Chrome's install prompt / **Install** in the side panel |

Once installed it appears in the app launcher / home screen, runs standalone,
and serves the cached app shell offline. The last loaded meetings and notes
are also cached, so lists stay readable without a connection; new data and any
edits still need one.

## What's included

- `public/index.html` — mobile-first UI (meetings + notes), install/offline UI.
- `public/manifest.webmanifest` — PWA manifest (standalone display, 192/512/
  maskable/apple-touch icons, shortcuts).
- `public/sw.js` — service worker: precached app shell, offline navigation,
  network-first API reads with last-response fallback, update handling with a
  reload prompt.
- `public/icons/` — generated PNG/SVG icons (`npm run gen:icons` regenerates).
- `server.js` — Express API (`/api/meetings`, `/api/notes`, `/api/health`),
  correct MIME types, and no-cache headers for `sw.js`/the app shell.

## Notes

- iOS only supports installation via Safari's Add to Home Screen; the app
  detects iOS and shows the steps.
- The service worker requires a secure context. Plain `http://` on a LAN IP
  will not support installation/offline caching.

## Open source and license

- MIT licensed — see [LICENSE](LICENSE).
- Fork the public repo, run it with your own Supabase project, and self-host it
  anywhere Node 18+ runs.
- Keep real Supabase keys out of git (`.env` is git-ignored). Prefer the anon
  key with Row Level Security enabled; never commit a `service_role` key.