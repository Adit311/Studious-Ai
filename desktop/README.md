# Studious-Ai Desktop

Electron desktop build of the same Studious-Ai app. It serves the app from a
local server and stores meetings and notes in the browser profile's local
storage, so it works without a backend, Supabase, or internet connection.
External links (such as meeting Join links) open in the system browser.

## Run from source

```bash
npm install
npm start
```

The app is copied from `../public` into `public/` before it starts.

## Build installers/portables

```bash
npm run dist
```

This builds the current platform (Linux AppImage, Windows zip, or macOS zip)
into `dist/`. To build another platform from this machine:

```bash
npx electron-builder --win zip
npx electron-builder --win nsis
npx electron-builder --linux AppImage
npx electron-builder --linux deb
npx electron-builder --mac zip
npx electron-builder --mac dmg
```

The release workflow builds the current desktop version and uploads assets
named from `desktop/package.json` to the repository's current latest GitHub
release, resolved at runtime; it does not hardcode a release ID, tag, or asset
version. There is no tag/package version match: it replaces the assets on the
existing latest release even when that release is older (for example `v1.0.1`
while `desktop/package.json` is `1.0.2`). Re-runs use
`gh release upload --clobber` to overwrite same-named assets. If no release
exists at all, the workflow fails unless you enable its "Create release" input,
which creates and publishes a release from the checked-out desktop version. It
does not require publishing a newer release first. All builds include
`static-server.js` and the latest `../public` assets (run
`npm run copy:web` after changing the UI). Build a single platform with the
commands above.

Run the automated offline/reload test:

```bash
npm run test:desktop
```

On a headless Linux machine, run it under a virtual display, e.g.
`xvfb-run -a npm run test:desktop`.

## Studio (server mode)

The desktop UI includes the Studio recorder/transcript/summary/Q&A panel, but
the pipeline runs on the Node server. From the repository root, in a second
terminal:

```bash
npm start        # http://localhost:3000
```

Keep the desktop app running; its static server proxies `/api/studio/*` and
`/api/health` to `http://127.0.0.1:3000`. Override the API URL with
`STUDIO_API_URL` before starting the desktop app, e.g.
`STUDIO_API_URL=http://127.0.0.1:3000 npm start`. If the server is not on
loopback, set `STUDIO_API_TOKEN` (and have the server require it); the desktop
static server forwards it as `X-Studio-Token`. Without the server, the Studio
badge shows "server off" and meetings/notes still work.

The Meet bot additionally needs `bot/node_modules` plus Chromium
(`cd bot && npm install && npx playwright install chromium`) and a signed-in
profile in `MEET_BOT_PROFILE_DIR`. See `../bot/README.md`.

## Data and scope

- Meetings and notes are stored locally on that machine/profile. There is no
  cloud sync, backup, or migration to the Android APK or web app.
- The Android APK and the web/PWA app are separate data stores.
- The desktop app includes the app shell and assets; meetings/notes are local
  (the preload exposes a non-web Capacitor platform flag) and do not need a
  server or Supabase project. Studio does need the Node server described
  above (or a self-hosted Studio API via `STUDIO_API_URL`); the desktop shell
  proxies `/api/health` and `/api/studio/*` and forwards `STUDIO_API_TOKEN`
  when set.
- To use cloud data, use the web/PWA app with Supabase configured.

## Project files

- `main.js` — Electron main process, local static server, window, external links.
- `preload.js` — exposes the small platform flag the app uses for offline mode.
- `static-server.js` — dependency-free static file server with MIME types.
- `scripts/copy-web.js` — syncs `../public` into `public/` for dev/packaging.
- `test-main.js` — automated offline/reload test for the desktop shell.