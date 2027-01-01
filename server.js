const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { spawn } = require('child_process');

// Load a local .env when present so "cp .env.example .env" works with
// `npm start`. Existing environment variables always win.
function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  let contents;
  try {
    contents = fs.readFileSync(envPath, 'utf8');
  } catch {
    return;
  }

  contents.split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!match) return;
    const key = match[1];
    if (process.env[key] !== undefined) return;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  });
}

loadEnvFile();

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const INDEX_HTML = path.join(PUBLIC_DIR, 'index.html');
const STUDIO_DATA_DIR = process.env.STUDIO_DATA_DIR || path.join(__dirname, 'data');
const BOT_SCRIPT = path.join(__dirname, 'bot', 'google-meet-bot.js');
const APP_VERSION = require('./package.json').version;
const STUDIO_API_TOKEN = process.env.STUDIO_API_TOKEN || '';

const studio = require('./lib/studio');
const reconciledBots = studio.reconcileBotStates();
if (reconciledBots > 0) {
  console.log(`🔁 Reconciled ${reconciledBots} stale bot status(es) after server startup.`);
}

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;

app.use(express.json({ limit: '2mb' }));

/* ------------------------------- Supabase helper ------------------------------ */

/**
 * Call the Supabase REST API with the built-in http/https modules.
 * Rejects on non-2xx responses so callers can tell "not configured / bad
 * request / outage" apart.
 */
function supabaseRequest(restPath, method = 'GET', body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    if (!SUPABASE_URL) return reject(new Error('SUPABASE_URL is not configured'));
    if (!SUPABASE_KEY) return reject(new Error('SUPABASE_KEY is not configured'));

    let target;
    try {
      target = new URL(restPath, SUPABASE_URL);
    } catch {
      return reject(new Error(`Invalid Supabase path: ${restPath}`));
    }

    const client = target.protocol === 'http:' ? http : https;
    const options = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === 'http:' ? 80 : 443),
      path: `${target.pathname}${target.search}`,
      method,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
    };

    if (body) options.headers['Content-Length'] = Buffer.byteLength(body);

    const request = client.request(options, (response) => {
      let data = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        data += chunk;
      });
      response.on('end', () => {
        if (response.statusCode < 200 || response.statusCode >= 300) {
          let message = data || `Supabase responded with ${response.statusCode}`;
          try {
            const parsed = JSON.parse(data);
            message = parsed.message || parsed.error || parsed.hint || message;
          } catch {
            /* not JSON, keep the raw body */
          }
          const error = new Error(message);
          error.status = response.statusCode;
          return reject(error);
        }
        if (!data) return resolve(null);
        try {
          resolve(JSON.parse(data));
        } catch {
          resolve(data);
        }
      });
    });

    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });
}

/** Ask PostgREST to return the created/updated row instead of an empty body. */
const RETURN_REPRESENTATION = { Prefer: 'return=representation' };

function handleSupabaseError(res, error) {
  if (error.status && error.status >= 400 && error.status < 500) {
    return res.status(400).json({ error: error.message });
  }
  return res.status(502).json({ error: error.message });
}

function asArray(value) {
  return Array.isArray(value) ? value : value ? [value] : [];
}

/* ---------------------------------- Meetings --------------------------------- */

app.get('/api/meetings', async (req, res) => {
  try {
    const params = new URLSearchParams({
      order: 'meeting_time.asc',
    });
    const meetings = await supabaseRequest(`/rest/v1/meeting_preferences?${params}`);
    res.json(asArray(meetings));
  } catch (error) {
    handleSupabaseError(res, error);
  }
});

app.post('/api/meetings', async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Expected a JSON object' });
    }
    if (typeof req.body.title !== 'string' || !req.body.title.trim()) {
      return res.status(400).json({ error: 'title is required' });
    }
    if (typeof req.body.meeting_time !== 'string' || Number.isNaN(Date.parse(req.body.meeting_time))) {
      return res.status(400).json({ error: 'meeting_time must be an ISO date string' });
    }
    const created = await supabaseRequest(
      '/rest/v1/meeting_preferences',
      'POST',
      JSON.stringify(req.body),
      RETURN_REPRESENTATION
    );
    const rows = asArray(created);
    res.status(201).json(rows[0] || {});
  } catch (error) {
    handleSupabaseError(res, error);
  }
});

function meetingPatchFromBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Expected a JSON object' };
  }

  const allowed = new Set(['title', 'meeting_time', 'meeting_url', 'auto_join']);
  const unexpected = Object.keys(body).find((key) => !allowed.has(key));
  if (unexpected) return { error: `Unexpected field: ${unexpected}` };

  const patch = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

  if (has('title')) {
    if (typeof body.title !== 'string' || !body.title.trim()) {
      return { error: 'title cannot be empty' };
    }
    patch.title = body.title.trim();
  }
  if (has('meeting_time')) {
    if (typeof body.meeting_time !== 'string' || Number.isNaN(Date.parse(body.meeting_time))) {
      return { error: 'meeting_time must be an ISO date string' };
    }
    patch.meeting_time = body.meeting_time;
  }
  if (has('meeting_url')) {
    if (
      body.meeting_url !== null &&
      body.meeting_url !== undefined &&
      (typeof body.meeting_url !== 'string' || !body.meeting_url.trim())
    ) {
      return { error: 'meeting_url must be a string or null' };
    }
    patch.meeting_url = body.meeting_url ? body.meeting_url : null;
  }
  if (has('auto_join')) {
    if (typeof body.auto_join !== 'boolean') return { error: 'auto_join must be a boolean' };
    patch.auto_join = body.auto_join;
  }

  if (Object.keys(patch).length === 0) {
    return { error: 'No updatable fields provided' };
  }
  return { patch };
}

app.patch('/api/meetings/:id', async (req, res) => {
  try {
    if (!req.params.id) return res.status(400).json({ error: 'Missing meeting id' });
    const result = meetingPatchFromBody(req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    const updated = await supabaseRequest(
      `/rest/v1/meeting_preferences?id=eq.${encodeURIComponent(req.params.id)}`,
      'PATCH',
      JSON.stringify(result.patch),
      RETURN_REPRESENTATION
    );
    const rows = asArray(updated);
    res.json(rows[0] || {});
  } catch (error) {
    handleSupabaseError(res, error);
  }
});

app.delete('/api/meetings/:id', async (req, res) => {
  try {
    if (!req.params.id) return res.status(400).json({ error: 'Missing meeting id' });
    await supabaseRequest(
      `/rest/v1/meeting_preferences?id=eq.${encodeURIComponent(req.params.id)}`,
      'DELETE'
    );
    res.json({ success: true });
  } catch (error) {
    handleSupabaseError(res, error);
  }
});

/* ----------------------------------- Notes ----------------------------------- */

app.get('/api/notes', async (req, res) => {
  try {
    const params = new URLSearchParams({ order: 'created_at.desc' });
    if (req.query.meeting_id) params.set('meeting_id', `eq.${req.query.meeting_id}`);
    const notes = await supabaseRequest(`/rest/v1/meeting_notes?${params}`);
    res.json(asArray(notes));
  } catch (error) {
    // The notes table may not exist yet; an empty list keeps the UI usable.
    if (error.status === 404 || error.status === 400) return res.json([]);
    handleSupabaseError(res, error);
  }
});

app.post('/api/notes', async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Expected a JSON object' });
    }
    const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
    if (!content) return res.status(400).json({ error: 'content is required' });

    const { content: _content, ...rest } = req.body;
    const created = await supabaseRequest(
      '/rest/v1/meeting_notes',
      'POST',
      JSON.stringify({ ...rest, content }),
      RETURN_REPRESENTATION
    );
    const rows = asArray(created);
    res.status(201).json(rows[0] || { content });
  } catch (error) {
    handleSupabaseError(res, error);
  }
});

app.patch('/api/notes/:id', async (req, res) => {
  try {
    if (!req.params.id) return res.status(400).json({ error: 'Missing note id' });
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Expected a JSON object' });
    }

    const patch = {};
    const allowed = new Set(['content', 'meeting_id']);
    const unexpected = Object.keys(req.body).find((key) => !allowed.has(key));
    if (unexpected) return res.status(400).json({ error: `Unexpected field: ${unexpected}` });

    if (Object.prototype.hasOwnProperty.call(req.body, 'content')) {
      const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
      if (!content) return res.status(400).json({ error: 'content cannot be empty' });
      patch.content = content;
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'meeting_id')) {
      if (req.body.meeting_id !== null && req.body.meeting_id !== undefined &&
          (typeof req.body.meeting_id !== 'string' || !req.body.meeting_id.trim())) {
        return res.status(400).json({ error: 'meeting_id must be a string or null' });
      }
      patch.meeting_id = req.body.meeting_id ? req.body.meeting_id : null;
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ error: 'No updatable fields provided' });
    }

    const updated = await supabaseRequest(
      `/rest/v1/meeting_notes?id=eq.${encodeURIComponent(req.params.id)}`,
      'PATCH',
      JSON.stringify(patch),
      RETURN_REPRESENTATION
    );
    const rows = asArray(updated);
    res.json(rows[0] || {});
  } catch (error) {
    handleSupabaseError(res, error);
  }
});

app.delete('/api/notes/:id', async (req, res) => {
  try {
    if (!req.params.id) return res.status(400).json({ error: 'Missing note id' });
    await supabaseRequest(
      `/rest/v1/meeting_notes?id=eq.${encodeURIComponent(req.params.id)}`,
      'DELETE'
    );
    res.json({ success: true });
  } catch (error) {
    handleSupabaseError(res, error);
  }
});

/* ---------------------------------- Studio --------------------------------- */

const activeBots = new Map();

function isLoopbackAddress(address) {
  if (!address) return false;
  const value = String(address).toLowerCase();
  return (
    value === '::1' ||
    value === '::ffff:127.0.0.1' ||
    value === '127.0.0.1' ||
    value === '0:0:0:0:0:0:0:1'
  );
}

function safeTokenEquals(provided, expected) {
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(String(expected || ''));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Studio data is sensitive and has no user login. Keep it loopback-only by
// default. Set STUDIO_API_TOKEN and call from a trusted proxy/client when remote
// access is genuinely required. The browser UI uses the desktop/proxy localhost
// path, so existing local flows keep working.
function requireStudioAccess(req, res, next) {
  if (isLoopbackAddress(req.socket.remoteAddress)) return next();

  const headerToken =
    req.get('x-studio-token') ||
    (req.get('authorization') || '').replace(/^Bearer\s+/i, '');

  if (STUDIO_API_TOKEN && safeTokenEquals(headerToken, STUDIO_API_TOKEN)) {
    return next();
  }

  return res.status(403).json({
    error:
      'Studio API is localhost-only. Set STUDIO_API_TOKEN and use an authorized proxy/client for remote access.',
  });
}

app.use('/api/studio', requireStudioAccess);

function studioError(res, error) {
  const status = Number(error && error.status) || 500;
  return res.status(status).json({ error: error && error.message ? error.message : 'Studio request failed' });
}

function isGoogleMeetUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'meet.google.com' || url.hostname.endsWith('.meet.google.com'))
    );
  } catch {
    return false;
  }
}

function botDependenciesReady() {
  return fs.existsSync(path.join(__dirname, 'bot', 'node_modules', 'playwright'));
}

app.get('/api/studio/sessions', (req, res) => {
  try {
    res.json(studio.listSessions());
  } catch (error) {
    studioError(res, error);
  }
});

app.post('/api/studio/sessions', (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (typeof body.title !== 'string' || !body.title.trim()) {
      return res.status(400).json({ error: 'title is required' });
    }
    const source = ['upload', 'record', 'meet', 'demo'].includes(body.source) ? body.source : 'upload';
    if (source === 'meet' && !isGoogleMeetUrl(body.meeting_url)) {
      return res.status(400).json({ error: 'A valid https://meet.google.com/ meeting link is required when source is meet' });
    }
    const session = studio.createSession({
      title: body.title,
      source,
      meetingUrl: body.meeting_url || null,
    });
    res.status(201).json(session);
  } catch (error) {
    studioError(res, error);
  }
});

app.get('/api/studio/sessions/:id', (req, res) => {
  const session = studio.getSessionDetail(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json(session);
});

app.post('/api/studio/sessions/:id/audio', express.raw({ type: () => true, limit: '512mb' }), async (req, res) => {
  try {
    const session = studio.getSessionDetail(req.params.id);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'Empty audio body' });
    }
    const filename = req.headers['x-file-name'] || 'audio';
    const mime = req.headers['content-type'] || 'application/octet-stream';
    const duration = Number(req.headers['x-duration-seconds'] || 0);
    const updated = await studio.attachAudio(
      req.params.id,
      req.body,
      { filename, mime, durationSeconds: Number.isFinite(duration) ? duration : 0 }
    );
    res.status(202).json(updated);
  } catch (error) {
    studioError(res, error);
  }
});

app.get('/api/studio/sessions/:id/audio', (req, res) => {
  const session = studio.getSessionDetail(req.params.id);
  if (!session || !session.audio) return res.status(404).json({ error: 'Audio not found' });
  const filePath = studio.getAudioFilePath(req.params.id);
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'Audio file not found' });
  res.setHeader('Content-Type', session.audio.mime || 'application/octet-stream');
  res.setHeader('Content-Length', session.audio.size_bytes);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', session.audio.mime === 'application/octet-stream' ? 'attachment' : 'inline');
  fs.createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
});

app.post('/api/studio/sessions/:id/transcribe', async (req, res) => {
  try {
    await studio.startTranscription(req.params.id);
    res.status(202).json(studio.getSessionDetail(req.params.id));
  } catch (error) {
    studioError(res, error);
  }
});

app.post('/api/studio/sessions/:id/summarize', async (req, res) => {
  try {
    res.json(await studio.summarizeSession(req.params.id));
  } catch (error) {
    studioError(res, error);
  }
});

app.post('/api/studio/sessions/:id/questions', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const count = Number(body.count) || 5;
    res.json(await studio.generateQuestionsSession(req.params.id, count));
  } catch (error) {
    studioError(res, error);
  }
});

app.post('/api/studio/sessions/:id/qa', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    res.json(await studio.askQuestion(req.params.id, body.question));
  } catch (error) {
    studioError(res, error);
  }
});

app.post('/api/studio/sessions/:id/transcript', async (req, res) => {
  try {
    if (process.env.STUDIO_BOT_TOKEN && req.get('x-bot-token') !== process.env.STUDIO_BOT_TOKEN) {
      return res.status(401).json({ error: 'Invalid bot token' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (typeof body.transcript !== 'string') return res.status(400).json({ error: 'transcript is required' });
    await studio.importTranscript(req.params.id, body.transcript, body.source || 'meet');
    res.status(202).json(studio.getSessionDetail(req.params.id));
  } catch (error) {
    studioError(res, error);
  }
});

app.post('/api/studio/sessions/:id/join', (req, res) => {
  try {
    const session = studio.getSessionDetail(req.params.id);
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (session.bot && (session.bot.status === 'running' || session.bot.status === 'starting')) {
      return res.status(409).json({ error: 'A Meet bot is already running for this session' });
    }
    const url = session.meeting_url || (req.body && req.body.meeting_url);
    if (!isGoogleMeetUrl(url)) return res.status(400).json({ error: 'A valid https://meet.google.com/ meeting link is required' });
    const profileDir = (req.body && req.body.profile_dir) || process.env.MEET_BOT_PROFILE_DIR || '';
    if (!profileDir) {
      return res.status(400).json({
        error: 'No browser profile configured. Set MEET_BOT_PROFILE_DIR to a Chrome/Chromium profile that is signed in to Google Meet.',
      });
    }
    if (!botDependenciesReady()) {
      return res.status(503).json({
        error: 'Playwright is not installed for the Meet bot. Run: cd bot && npm install && npx playwright install chromium',
      });
    }

    studio.setBot(req.params.id, {
      status: 'starting',
      started_at: new Date().toISOString(),
      ended_at: null,
      error: null,
    });

    const out = path.join(STUDIO_DATA_DIR, 'uploads', `${req.params.id}-meet-transcript.json`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const args = [
      BOT_SCRIPT,
      '--url',
      url,
      '--profile',
      profileDir,
      '--session-id',
      req.params.id,
      '--api-url',
      `http://127.0.0.1:${PORT}`,
      '--out',
      out,
      '--timeout',
      String(process.env.MEET_BOT_TIMEOUT_SECONDS || 3600),
    ];
    if (process.env.MEET_BOT_HEADLESS === 'true') args.push('--headless');
    if (process.env.STUDIO_BOT_TOKEN) args.push('--token', process.env.STUDIO_BOT_TOKEN);

    const child = spawn(process.execPath, args, { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (chunk) => { log += chunk.toString(); });
    child.stderr.on('data', (chunk) => { log += chunk.toString(); });
    child.on('error', (error) => {
      activeBots.delete(req.params.id);
      studio.setBot(req.params.id, { status: 'error', error: error.message });
    });
    child.on('exit', (code, signal) => {
      activeBots.delete(req.params.id);
      const ok = code === 0;
      studio.setBot(req.params.id, {
        status: ok ? 'ended' : 'error',
        ended_at: new Date().toISOString(),
        error: ok
          ? null
          : `Bot exited ${code || signal}${log ? `\n${log.slice(-2000)}` : ''}`,
      });
    });

    activeBots.set(req.params.id, child);
    res.status(202).json(studio.getSessionDetail(req.params.id));
  } catch (error) {
    studioError(res, error);
  }
});

app.post('/api/studio/sessions/:id/stop', (req, res) => {
  const child = activeBots.get(req.params.id);
  if (!child) return res.status(404).json({ error: 'No running Meet bot for this session' });
  child.kill('SIGTERM');
  studio.setBot(req.params.id, { status: 'stopping' });
  res.json({ success: true });
});

app.delete('/api/studio/sessions/:id', (req, res) => {
  const child = activeBots.get(req.params.id);
  if (child) {
    child.kill('SIGTERM');
    activeBots.delete(req.params.id);
  }
  const deleted = studio.deleteSession(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Session not found' });
  res.json({ success: true });
});

app.post('/api/studio/demo', async (req, res) => {
  try {
    res.status(202).json(await studio.createDemoSession());
  } catch (error) {
    studioError(res, error);
  }
});

/* ----------------------------------- Health ---------------------------------- */

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    pwa: true,
    version: APP_VERSION,
    supabase: Boolean(SUPABASE_URL && SUPABASE_KEY),
    studio: true,
  });
});

// Unknown API route.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

/* ------------------------------ App shell & assets ---------------------------- */

// The service worker must never be cached, or updates won't be picked up.
app.get('/sw.js', (req, res) => {
  res
    .type('application/javascript')
    .set('Cache-Control', 'no-cache, no-store, must-revalidate')
    .sendFile(path.join(PUBLIC_DIR, 'sw.js'));
});

// Manifest needs a JSON MIME type for installability.
app.get('/manifest.webmanifest', (req, res) => {
  res
    .type('application/manifest+json')
    .set('Cache-Control', 'no-cache')
    .sendFile(path.join(PUBLIC_DIR, 'manifest.webmanifest'));
});

// Browsers request /favicon.ico; serve the app icon instead.
app.get('/favicon.ico', (req, res) => {
  res
    .type('image/png')
    .set('Cache-Control', 'public, max-age=86400')
    .sendFile(path.join(PUBLIC_DIR, 'icons', 'favicon-32.png'));
});

// App shell: always revalidate so deploys show up immediately.
app.get('/', (req, res) => {
  res.set('Cache-Control', 'no-cache').sendFile(INDEX_HTML);
});

app.use(
  express.static(PUBLIC_DIR, {
    index: false,
    setHeaders: (res, filePath) => {
      if (/\.(?:png|svg|webmanifest)$/.test(filePath)) {
        res.set('Cache-Control', 'public, max-age=86400');
      }
    },
  })
);

// SPA fallback for client-side routes.
app.get('*', (req, res) => {
  res.set('Cache-Control', 'no-cache').sendFile(INDEX_HTML);
});

// Malformed JSON bodies should return JSON, not an HTML error page.
app.use((error, req, res, next) => {
  if (error && error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  return next(error);
});

app.listen(PORT, () => {
  console.log(`🎓 Studious-Ai server running on port ${PORT}`);
  console.log(`   PWA: http://localhost:${PORT}/ (installable, works offline)`);
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.log('   ⚠️  SUPABASE_URL / SUPABASE_KEY not set — data endpoints will return errors.');
  }
});