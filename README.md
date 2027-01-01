# Studious-Ai

Join meetings, create notes, and record lectures. This is a cross-platform
[Progressive Web App](https://web.dev/progressive-web-apps/): it runs in the
browser on **phone, tablet, laptop, desktop, and Chromebook**, and can be
**installed** so it launches like a native app and works offline.

This project is **open source** (MIT): fork it, self-host it, and build your own
version. The web/PWA build uses your own Supabase project for meetings and
notes; the Android APK and desktop shell store meetings/notes locally and do
not need Supabase.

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

Download the last complete desktop build from the
[v1.0.1 release](https://github.com/Adit311/Studious-Ai/releases/tag/v1.0.1).
Newer desktop builds, once uploaded, appear on the repository's latest
release instead.

- `Studious-Ai-1.0.1.AppImage` — Linux (about 120 MB)
- `Studious-Ai-1.0.1-win.zip` — Windows (about 147 MB); extract it and run
  `Studious-Ai.exe`
- `Studious-Ai-1.0.1-x64-mac.zip` — macOS Intel (about 116 MB)
- `Studious-Ai-1.0.1-arm64-mac.zip` — macOS Apple Silicon (about 112 MB)

All desktop builds are unsigned Electron builds; macOS Gatekeeper and Windows
SmartScreen may warn on first run. For a universal build or signed/notarized
macOS apps, build from source with `npm run dist` (or use the web/PWA install).

The current source version is **1.0.2**. The
[desktop release workflow](/.github/workflows/upload-desktop-assets.yml)
builds Linux/Windows/macOS x64/arm64 and uploads assets named from
`desktop/package.json` to the repository's current latest GitHub release,
resolved at runtime with the GitHub Releases `latest` endpoint; it does not
hardcode a release ID, release tag, or asset version. There is no
tag/package version match: the workflow replaces the assets on the existing
latest release even if that release is still older (for example `v1.0.1` while
`desktop/package.json` is `1.0.2`). Re-runs use
`gh release upload --clobber`, so duplicate asset names are overwritten instead
of failing. Build/sign the artifacts first, then run the workflow manually from
Actions. If no release exists at all, the workflow fails unless you enable its
"Create release" input, which creates and publishes a release from the
checked-out desktop version. Running it replaces the v1.0.1 assets above with
the current desktop build (named from `desktop/package.json`) on the same
latest release. The Android v1.0.2 APK needs a rebuild
(`cd android && ./gradlew assembleDebug`); the v1.0.1 APK remains the published
debug build until then.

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

## Studio (server mode): recordings, transcripts, summaries and Q&A

Studio is a Fireflies-style pipeline that runs on the Node server, not inside
the static APK/PWA. Start it with `npm start` (or `node server.js`), open
http://localhost:3000, and use the **Studio** card. The badge should read
"server ready". Without the server, meetings and notes still work offline;
Studio shows a notice explaining what is unavailable.

- **Record or upload.** Record in the browser (MediaRecorder) or upload an
  audio/video file. The server stores the media, transcribes it, and derives a
  summary, practice questions and a Q&A history.
- **Transcription.** `TRANSCRIBE_PROVIDER=auto` (default) uses Groq Whisper
  when `GROQ_API_KEY` is set (free tier), otherwise a local Whisper endpoint
  when `WHISPER_URL` is set, or `mock` for a smoke test. Set
  `TRANSCRIBE_PROVIDER=groq|local|mock` explicitly. No paid service is needed.
- **Summaries and questions.** `LLM_PROVIDER=auto` (default) uses Groq
  (`GROQ_API_KEY`, `GROQ_MODEL`) or Ollama (`OLLAMA_URL`, `OLLAMA_MODEL`) when
  configured; otherwise a deterministic extractive summary/question generator
  runs, so the demo and keyless installs still produce structured output.
  Set `LLM_PROVIDER=fallback` to force the local generator.
- **Grounded Q&A.** Answers use only the stored transcript. If the transcript
  does not contain the answer, the API returns "Not found in the transcript."
  Q&A history is stored per session and shown with the session.
- **Google Meet bot.** Playwright joins a Meet link with a persistent,
  already-signed-in browser profile, mutes the mic/camera, enables captions
  when possible, saves the captions, and posts the transcript to the session.
  See [`bot/README.md`](bot/README.md) for profile setup, consent/ToS notes,
  and troubleshooting. The server route needs Playwright installed in `bot/`
  (`cd bot && npm install && npx playwright install chromium`) and
  `MEET_BOT_PROFILE_DIR` (or a `profile_dir` in the join request).
  `STUDIO_BOT_TOKEN` optionally protects transcript imports.
  `auto_join` is a manual-trigger preference, not a background scheduler: use
  **Join** or start the Meet bot when the meeting starts. There is no always-on
  bot process.
- **Demo.** "Try demo" creates a session with a built-in transcript and runs
  the same summary/Q&A pipeline without audio or API keys. It is the fastest
  way to verify the UI.

Studio data lives on the server (`data/` by default; override with
`STUDIO_DATA_DIR`): sessions, transcripts, summaries, Q&A history and uploads.
Deleting a session deletes its audio file and any Meet transcript file.
`/api/studio` is loopback-only by default: a non-loopback request gets 403
unless `STUDIO_API_TOKEN` is set and sent as `X-Studio-Token` or
`Authorization: Bearer ...`. The desktop static server forwards
`STUDIO_API_TOKEN` to the proxy automatically. Use a long random token and your
own authentication/reverse proxy for remote access. Meetings/notes use separate
Supabase (web) or local-storage (native/desktop) endpoints. The static
APK/PWA cannot run this Node pipeline; use the desktop app with
`node server.js` running, a self-hosted server, or another server-mode build.
Desktop: start `node server.js` in the project and keep it running; the
desktop shell proxies `/api/health` and `/api/studio/*` from its static server
to `http://127.0.0.1:3000` (override with `STUDIO_API_URL`).

### Data storage, editing, and long transcripts

- **Web/PWA:** meetings and notes are stored in Supabase through the server.
  Use **Edit**/**Delete** on any item; the server exposes validated
  `PATCH /api/notes/:id` and `DELETE /api/notes/:id` routes (and matching
  meeting routes), and the UI updates the local list after saving.
- **Android APK / desktop shell:** meetings and notes are stored in the
  browser/profile's `localStorage` and work offline. The same Edit/Delete
  actions use a local API; no Supabase project is required.
- **Studio:** sessions, transcripts, summaries, Q&A, and uploads live in
  `data/sessions.json` plus `data/uploads/` by default (override
  `STUDIO_DATA_DIR`). Deleting a session removes its audio and Meet transcript.
- **Long transcripts:** summarization is chunked (12,000 characters per chunk)
  and merged, so the ending of a long meeting is not dropped by a flat 60k
  truncation. Q&A uses lexical retrieval for transcripts over 60k characters.
- **Theme:** Light/Dark/System is stored in `localStorage`
  (`studious-ai:theme:v1`) and applied before first paint.

## Releases

The current source version is **1.0.2** (`package.json`, `/api/health`, the UI
footer, and the desktop build). The desktop workflow
(`.github/workflows/upload-desktop-assets.yml`) builds the current desktop
version and uploads assets named from `desktop/package.json` to the
repository's **current latest GitHub release**, resolved at runtime with the
GitHub Releases `latest` endpoint (`gh release view` with no tag shows the same
release). It does not hardcode a release ID, release tag, or asset version.
There is no latest-release/package version match: the workflow updates the
existing latest release even when its tag is older than `desktop/package.json`
(e.g. `v1.0.1` with `1.0.2` sources), and re-runs overwrite same-named assets
with `gh release upload --clobber`.

To publish desktop assets, build/sign them if needed, then run the workflow
manually from Actions -> "Upload desktop release assets" -> Run workflow. If no
release exists at all, the workflow stops with actionable logs unless you
enable the "Create release" input; when enabled it creates and publishes a
release from the checked-out `desktop/package.json` version. It does not require
publishing a newer release first. Build/sign the artifacts before publishing.

The previous [v1.0.1 release](https://github.com/Adit311/Studious-Ai/releases/tag/v1.0.1)
contains:

- `Studious-Ai-1.0.1-debug.apk` — Android phone/tablet debug build (about 3.6 MB).
- `Studious-Ai-1.0.1.AppImage` — Linux desktop (about 120 MB).
- `Studious-Ai-1.0.1-win.zip` — Windows desktop (about 147 MB); extract it and
  run `Studious-Ai.exe`.
- `Studious-Ai-1.0.1-x64-mac.zip` — macOS Intel desktop (about 116 MB).
- `Studious-Ai-1.0.1-arm64-mac.zip` — macOS Apple Silicon desktop (about 112 MB).

The v1.0.1 Android APK is versionName 1.0.1 / versionCode 2. The current
`android/app/build.gradle` is versionName 1.0.2 / versionCode 3; build and
upload a v1.0.2 debug APK separately when releasing.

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

- `public/index.html` — mobile-first UI (meetings + notes + Studio recording,
  transcript, summary, Q&A and practice questions), install/offline UI.
- `public/manifest.webmanifest` — PWA manifest (standalone display, 192/512/
  maskable/apple-touch icons, shortcuts).
- `public/sw.js` — service worker: precached app shell, offline navigation,
  network-first API reads with last-response fallback, update handling with a
  reload prompt.
- `public/icons/` — generated PNG/SVG icons (`npm run gen:icons` regenerates).
- `server.js` — Express API (`/api/meetings`, `/api/notes`, `/api/studio/*`,
  `/api/health`), validated meeting/note PATCH and DELETE routes, a
  loopback-only Studio guard with optional `STUDIO_API_TOKEN`, startup
  reconciliation of stale Meet bot statuses, static hosting, MIME types, and
  no-cache headers for `sw.js`/the app shell. Loads a local `.env` when present.
- `lib/store.js`, `lib/transcribe.js`, `lib/llm.js`, `lib/studio.js` —
  session/audio storage, Groq or local transcription, chunked/merged summaries,
  grounded Q&A with long-transcript retrieval, question generation with
  deterministic fallbacks, and request orchestration.
- `bot/google-meet-bot.js` + `bot/README.md` — Playwright Meet bot with a
  persistent profile, muted mic/camera, caption capture, transcript save and
  optional server upload.
- `test/studio.test.js` — API integration tests using mock transcription and
  the fallback LLM (demo, upload/playback, grounded Q&A, delete, validation).
- `test/llm.test.js` — chunk-boundary tests proving long transcripts are split
  without losing text.
- `desktop/static-server.js` — dependency-free static server with HTTP Range
  support (206/416/Accept-Ranges) and optional API proxying.

## Notes

- iOS only supports installation via Safari's Add to Home Screen; the app
  detects iOS and shows the steps.
- `auto_join` is a manual-trigger preference. There is no background scheduler
  or always-on Meet bot process.
- `/api/studio` is loopback-only by default. Set `STUDIO_API_TOKEN` for remote
  or proxy access and send it as `X-Studio-Token` or a Bearer token.
- Long transcripts are chunked/merged for summarization; Q&A retrieves relevant
  sections instead of using a flat transcript cap.
- The Light/Dark/System theme is persisted in `localStorage` and applied before
  first paint.
- The service worker requires a secure context. Plain `http://` on a LAN IP
  will not support installation/offline caching.

## Open source and license

- MIT licensed — see [LICENSE](LICENSE).
- Fork the public repo, run it with your own Supabase project, and self-host it
  anywhere Node 18+ runs.
- Keep real Supabase keys out of git (`.env` is git-ignored). Prefer the anon
  key with Row Level Security enabled; never commit a `service_role` key.