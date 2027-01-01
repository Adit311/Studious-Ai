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
A ready debug build is also supplied separately as `Studious-Ai-debug.apk`.
Install it by transferring the file to the phone/tablet and allowing installs
from that source (or use `adb install`). Debug builds are signed with the
Android debug key; for distribution you would sign with your own key.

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