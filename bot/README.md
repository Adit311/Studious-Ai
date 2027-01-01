# Google Meet bot (Playwright)

Joins a Google Meet in a persistent browser profile, mutes the local microphone
and camera, turns on captions when it can, and saves the caption transcript.
When a Studious server URL is supplied, it also posts the transcript to
`/api/studio/sessions/:id/transcript` so the summary, grounded Q&A and practice
questions are generated.

> Use this only for meetings you are invited to and have permission to record.
> Automated browser use may be limited by Google Meet/Google terms and by your
> organization. Get the organizer's and participants' consent first.

## Requirements

- Node.js 18 or newer (uses global `fetch`)
- A Chrome/Chromium user-data directory that is already signed in to Google
- Playwright browsers: `npx playwright install chromium`

Install:

```bash
cd bot
npm install
npx playwright install chromium
```

## First run: create and sign in to a dedicated profile

Do not reuse a Chrome profile while Chrome is open (the profile is locked, and
cookies/sessions can be stale). Create a dedicated profile once, visibly:

```bash
node google-meet-bot.js \
  --url "https://meet.google.com/your-meeting-link" \
  --profile "$HOME/.local/share/studious-meet-profile" \
  --out /tmp/first-run.json \
  --session-id manual
```

A browser opens. Sign in to Google, allow microphone/camera/captions, join (or
just open Meet), then close the window. The profile now keeps the sign-in.

For later runs you can add `--headless` once the profile is signed in and the
meeting opens without a visible window. Keep it headed initially; headless mode
can trigger Google's "this browser may not be supported" or consent checks.

## Regular use

```bash
node google-meet-bot.js \
  --url "https://meet.google.com/abc-defg-hij" \
  --profile "$HOME/.local/share/studious-meet-profile" \
  --session-id "6f1c2a9e-0000-4000-8000-000000000000" \
  --api-url "http://127.0.0.1:3000" \
  --out "$HOME/studious-meet-transcript.json" \
  --timeout 3600
```

- `--url`: `https://meet.google.com/...` link (required, https only).
- `--profile`: signed-in profile directory (required).
- `--session-id`: Studious Studio session id (required).
- `--out`: local JSON transcript path (required). The file is written
  incrementally and again on exit, so a crash still leaves partial captions.
- `--api-url`: optional Studious server base URL. The transcript is POSTed to
  `/api/studio/sessions/<session-id>/transcript`; the server derives the summary,
  Q&A and questions.
- `--token`: optional `STUDIO_BOT_TOKEN` when the server requires bot auth.
- `--timeout`: stop and save after N seconds (default 3600).
- `--headless`: run without a window.

Press `Ctrl+C` to leave, save, and post the transcript immediately.

The bot reads Meet captions from the page. Captions must be available (enable
"Captions" in the meeting if needed). Meet's DOM and caption behavior can change;
the bot is best-effort and logs what it finds. It does not capture a separate
audio stream, so captions are the transcript source.

## Server-side setup

1. Put `STUDIO_BOT_PROFILE_DIR` (or pass `profile_dir` in the UI's join request)
   to the signed-in profile directory.
2. Install Playwright in `bot/` and its Chromium browser as shown above.
3. Set `STUDIO_BOT_TOKEN` to a long random value. The `/join` route passes it
   to the bot automatically when it is set on the server; you can also pass
   `--token` when starting the bot manually.
4. In Studio, open a session that has a Meet link and choose **Join with Meet
   bot**. The bot runs as a child process; **Stop bot** terminates it.

The server command is roughly:

```bash
node bot/google-meet-bot.js \
  --url "https://meet.google.com/abc-defg-hij" \
  --profile "$HOME/.local/share/studious-meet-profile" \
  --session-id "<session-id>" \
  --api-url "http://127.0.0.1:3000" \
  --token "$STUDIO_BOT_TOKEN" \
  --out "<data-dir>/uploads/<session-id>-meet-transcript.json" \
  --timeout 3600
```

## Troubleshooting

- **Sign-in loop / "browser not supported":** run headed, complete the Google
  consent, and use a dedicated profile. Do not use a profile that is open in
  Chrome.
- **Microphone/camera not muted:** check the browser's site settings and the
  meeting's device controls. The bot clicks the controls whose labels it can
  find; Meet labels change between languages/versions.
- **No transcript:** captions may be off or the caption DOM may not match.
  Turn captions on in the meeting, keep the tab visible (or headless with a
  working profile), and check the console output for "Caption read failed".
- **401 from the server:** `STUDIO_BOT_TOKEN` is set on the server but not
  passed to the bot (or values differ).
- **Transcription errors:** the server needs `TRANSCRIBE_PROVIDER`/Groq or a
  local Whisper URL, or use a demo session. See the main README.

## Security

- The profile contains Google cookies and session tokens. Keep it private, and
  do not commit it or put it inside the repository.
- `STUDIO_BOT_TOKEN` protects the transcript import endpoint; use a long random
  value and keep it server-side.
- The bot only writes the JSON path you give it and calls the API URL you give
  it. Review these values before running unattended.