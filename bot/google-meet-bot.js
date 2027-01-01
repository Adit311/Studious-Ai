#!/usr/bin/env node
'use strict';

/**
 * Google Meet companion bot.
 *
 * Opens a meeting in a persistent Chrome/Chromium profile, mutes the local
 * microphone and camera, turns on captions when possible, and writes the
 * caption transcript it can read from the page. When --api-url is provided it
 * POSTs the transcript to the Studious Studio pipeline so the summary, Q&A and
 * practice questions are generated server-side.
 *
 * This is a helper for meetings you are invited to and allowed to record.
 * Automated browser use may be restricted by Google Meet/Google terms and by
 * your organization. Always get the organizer's and participants' consent
 * before joining or recording a meeting.
 */

const fs = require('fs');
const path = require('path');

function getChromium() {
  try {
    return require('playwright').chromium;
  } catch (error) {
    console.error('Playwright is not installed. Run: cd bot && npm install && npx playwright install chromium');
    process.exit(2);
  }
}

function parseArgs(argv) {
  const args = {
    timeoutSeconds: Number(process.env.MEET_BOT_TIMEOUT_SECONDS || 3600),
    headless: process.env.MEET_BOT_HEADLESS === 'true',
    apiUrl: process.env.STUDIO_API_URL || '',
    token: process.env.STUDIO_BOT_TOKEN || '',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => argv[index + 1];
    switch (arg) {
      case '--url':
        args.url = value();
        index += 1;
        break;
      case '--profile':
        args.profile = value();
        index += 1;
        break;
      case '--session-id':
        args.sessionId = value();
        index += 1;
        break;
      case '--api-url':
        args.apiUrl = value();
        index += 1;
        break;
      case '--out':
        args.out = value();
        index += 1;
        break;
      case '--token':
        args.token = value();
        index += 1;
        break;
      case '--timeout':
        args.timeoutSeconds = Number(value());
        index += 1;
        break;
      case '--headless':
        args.headless = true;
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return args;
}

function usage() {
  return [
    'Usage: node google-meet-bot.js --url https://meet.google.com/xyz --profile <chrome-profile> --session-id <id> [--out <file>] [--api-url <url>] [--token <token>] [--timeout <seconds>] [--headless]',
    '',
    '  --url         Google Meet link (https://meet.google.com/...)',
    '  --profile     Persistent Chrome/Chromium profile that is already signed in',
    '  --session-id  Studious Studio session id',
    '  --out         Local transcript JSON path (required)',
    '  --api-url     Optional Studious server base URL for POST /api/studio/sessions/:id/transcript',
    '  --token       Optional STUDIO_BOT_TOKEN when the server requires one',
    '  --timeout     Max meeting/bot lifetime in seconds (default 3600)',
    '  --headless    Run without a visible window (only after the profile is signed in)',
  ].join('\n');
}

function isMeetUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'meet.google.com' || url.hostname.endsWith('.meet.google.com'));
  } catch {
    return false;
  }
}

function log(message) {
  const stamp = new Date().toISOString();
  console.log(`[meet-bot ${stamp}] ${message}`);
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    process.exit(2);
  }

  if (args.help) {
    console.log(usage());
    return;
  }

  const missing = [];
  if (!args.url) missing.push('--url');
  if (!args.profile) missing.push('--profile');
  if (!args.sessionId) missing.push('--session-id');
  if (!args.out) missing.push('--out');
  if (missing.length > 0) {
    console.error(`Missing required argument(s): ${missing.join(', ')}\n${usage()}`);
    process.exit(2);
  }
  if (!isMeetUrl(args.url)) {
    console.error('--url must be an https://meet.google.com/ meeting link.');
    process.exit(2);
  }
  if (!Number.isFinite(args.timeoutSeconds) || args.timeoutSeconds <= 0) {
    console.error('--timeout must be a positive number of seconds.');
    process.exit(2);
  }
  if (!fs.existsSync(path.resolve(args.profile))) {
    console.error(`Profile not found: ${args.profile}`);
    console.error('Sign in once in a visible window first, e.g.:');
    console.error('  node google-meet-bot.js --url <meet-url> --profile <profile> --out <file> --session-id <id>');
    process.exit(2);
  }

  run(args).catch((error) => {
    console.error(`[meet-bot] Fatal: ${error.message}`);
    process.exit(1);
  });
}

async function run(args) {
  const chromium = getChromium();
  const startedAt = new Date();
  const startedMs = Date.now();
  const segments = [];
  const seen = new Set();
  let page = null;
  let context = null;
  let finishing = false;
  let saveTimer = null;
  let timeout = null;

  const saveTranscript = () => {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      writeTranscript();
    }, 2000);
  };

  function writeTranscript() {
    const endedAt = new Date();
    const transcript = segments.map((segment) => segment.text).join('\n');
    const payload = {
      session_id: args.sessionId,
      meeting_url: args.url,
      engine: 'playwright-meet-captions',
      started_at: startedAt.toISOString(),
      ended_at: endedAt.toISOString(),
      duration_seconds: Math.round((endedAt - startedAt) / 1000),
      segments,
      transcript,
    };
    const target = path.resolve(args.out);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
    fs.renameSync(tmp, target);
    log(`Transcript saved (${segments.length} caption chunk(s), ${transcript.length} chars): ${target}`);
  }

  function mergeText(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean.length < 2 || clean.length > 2000) return;
    const last = segments[segments.length - 1];
    if (last && (last.text.includes(clean) || clean.includes(last.text))) {
      if (clean !== last.text) {
        last.text = clean.length >= last.text.length ? clean : last.text;
        last.ended_at = new Date().toISOString();
      }
      return;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    segments.push({
      start_seconds: Math.round((Date.now() - startedMs) / 1000),
      text: clean,
      ended_at: new Date().toISOString(),
    });
  }

  async function capture() {
    if (!page) return;
    const texts = await page.evaluate(() => {
      const found = new Set();
      const consider = (element) => {
        const text = (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
        if (text.length >= 2 && text.length <= 2000) found.add(text);
      };

      document.querySelectorAll('[aria-live="polite"], [data-text-asr]').forEach(consider);
      document.querySelectorAll('[class*="caption" i]').forEach((element) => {
        if (element.children.length === 0) {
          consider(element);
          return;
        }
        element.querySelectorAll('span, div').forEach((child) => {
          if (child.children.length === 0) consider(child);
        });
      });

      return [...found];
    });

    for (const text of texts) mergeText(text);
    if (segments.length > 0) saveTranscript();
  }

  async function clickFirst(selectors, timeout = 5000) {
    for (const selector of selectors) {
      const locator = page.locator(selector).first();
      let count = 0;
      try {
        count = await locator.count();
      } catch {
        count = 0;
      }
      if (count === 0) continue;
      try {
        await locator.click({ timeout });
        return selector;
      } catch {
        /* try the next selector */
      }
    }
    return null;
  }

  async function clickJoin() {
    return clickFirst(
      [
        'button:has-text("Join now")',
        'button:has-text("Ask to join")',
        'button:has-text("Join meeting")',
        'text=Join now',
        'text=Ask to join',
      ],
      4000
    );
  }

  async function muteControl(kind) {
    const key = kind === 'mic' ? /microphone|\bmic\b/i : /camera|\bvideo\b/i;
    const off = kind === 'mic' ? /\b(mute|muted|off)\b/i : /\b(mute|muted|stop|off)\b/i;
    const buttons = page.locator('button[aria-label]');
    const count = await buttons.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const label = await buttons.nth(index).getAttribute('aria-label').catch(() => null);
      if (!label || !key.test(label) || !off.test(label)) continue;
      try {
        await buttons.nth(index).click({ timeout: 2000 });
        return label;
      } catch {
        /* try the next control */
      }
    }
    return null;
  }

  async function ensureCaptions() {
    const buttons = page.locator('button[aria-label]');
    const count = await buttons.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const label = await buttons.nth(index).getAttribute('aria-label').catch(() => null);
      if (!label || !/caption/i.test(label)) continue;
      if (!/(turn on|enable|show)/i.test(label)) continue;
      try {
        await buttons.nth(index).click({ timeout: 2000 });
        return label;
      } catch {
        /* try the next control */
      }
    }
    return null;
  }

  async function finish(reason) {
    if (finishing) return;
    finishing = true;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    log(`Finishing (${reason})`);

    try {
      const leave = await clickFirst(
        ['button[aria-label*="Leave" i]', 'button:has-text("Leave")', 'text=Leave'],
        3000
      );
      if (leave) log(`Left the meeting using: ${leave}`);
      await page.waitForTimeout(1000);
    } catch {
      /* the page may already be closed */
    }

    try {
      await capture();
    } catch {
      /* ignore final capture errors */
    }

    try {
      writeTranscript();
    } catch (error) {
      log(`Could not write the transcript file: ${error.message}`);
    }
    await postTranscript();

    try {
      if (context) await context.close();
    } catch {
      /* ignore close errors */
    }

    log('Done.');
    process.exit(0);
  }

  async function postTranscript() {
    if (!args.apiUrl) return;
    const transcript = segments.map((segment) => segment.text).join('\n').trim();
    if (!transcript) return;

    try {
      const response = await fetch(
        `${args.apiUrl.replace(/\/+$/, '')}/api/studio/sessions/${encodeURIComponent(args.sessionId)}/transcript`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(args.token ? { 'x-bot-token': args.token } : {}),
          },
          body: JSON.stringify({ transcript, source: 'meet' }),
          signal: AbortSignal.timeout(15000),
        }
      );
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        log(`Server transcript post failed (${response.status}): ${body.slice(0, 300)}`);
        return;
      }
      log('Transcript delivered to Studious Studio.');
    } catch (error) {
      log(`Could not deliver transcript to the server (saved locally instead): ${error.message}`);
    }
  }

  try {
    log(`Opening ${args.url}`);
    context = await chromium.launchPersistentContext(path.resolve(args.profile), {
      headless: args.headless,
      viewport: { width: 1280, height: 900 },
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--use-fake-ui-for-media-stream',
        '--disable-features=Translate',
      ],
    });

    page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(30000);

    await page.goto(args.url, { waitUntil: 'domcontentloaded', timeout: 60000 });

    const joinedBy = await clickJoin();
    if (!joinedBy) {
      // Maybe the meeting already started, or the profile opened a different tab.
      const leave = await clickFirst(['button[aria-label*="Leave" i]', 'button:has-text("Leave")'], 3000);
      if (!leave) {
        throw new Error('Could not find a "Join now" / "Leave" control. Check the link, the profile sign-in, and that you are allowed to join.');
      }
      log('Meeting was already in progress; using the existing tab.');
    } else {
      log(`Clicked join control: ${joinedBy}`);
    }

    await page
      .waitForSelector('button[aria-label*="Leave" i], button:has-text("Leave")', { timeout: 120000 })
      .catch(() => log('Meeting controls did not appear yet; continuing while captions are read.'));

    const mutedMic = await muteControl('mic');
    const mutedCamera = await muteControl('camera');
    if (mutedMic) log(`Microphone state: ${mutedMic}`);
    if (mutedCamera) log(`Camera state: ${mutedCamera}`);
    const captions = await ensureCaptions();
    if (captions) log(`Captions control: ${captions}`);

    const poll = setInterval(() => {
      capture().catch((error) => log(`Caption read failed: ${error.message}`));
    }, 2000);

    timeout = setTimeout(() => finish(`timeout after ${args.timeoutSeconds}s`), args.timeoutSeconds * 1000);

    const onSignal = (signal) => finish(signal);
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    log('Bot is running. Press Ctrl+C to stop and save the transcript.');
  } catch (error) {
    clearTimeout(saveTimer);
    clearTimeout(timeout);
    try {
      if (page) await capture();
    } catch {
      /* ignore */
    }
    try {
      writeTranscript();
    } catch {
      /* ignore */
    }
    try {
      if (context) await context.close();
    } catch {
      /* ignore */
    }
    console.error(`[meet-bot] ${error.message}`);
    process.exit(1);
  }
}

main();