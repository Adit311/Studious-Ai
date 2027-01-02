const express = require('express');
const http = require('http');
const https = require('https');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const INDEX_HTML = path.join(PUBLIC_DIR, 'index.html');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;

app.use(express.json({ limit: '256kb' }));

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
      auto_join: 'eq.true',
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

app.patch('/api/meetings/:id', async (req, res) => {
  try {
    if (!req.params.id) return res.status(400).json({ error: 'Missing meeting id' });
    const updated = await supabaseRequest(
      `/rest/v1/meeting_preferences?id=eq.${encodeURIComponent(req.params.id)}`,
      'PATCH',
      JSON.stringify(req.body),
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

/* ----------------------------------- Health ---------------------------------- */

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    pwa: true,
    version: '1.0.0',
    supabase: Boolean(SUPABASE_URL && SUPABASE_KEY),
  });
});

const memory = require('./lib/memory');
const actions = require('./lib/actions');

/* --------------------------------- Memory --------------------------------- */

app.post('/api/memory/retrieve', (req, res) => {
  try {
    const query = req.body && typeof req.body.query === 'string' ? req.body.query : '';
    const limit = Number(req.body && req.body.limit) || 5;
    res.json({ query, results: memory.retrieveMemory(query, Math.max(1, Math.min(20, limit))) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/* -------------------------------- Reminders -------------------------------- */

app.get('/api/reminders', (_req, res) => {
  res.json(actions.listReminders());
});

app.post('/api/reminders', (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Expected a JSON object' });
    }
    const type = ['homework', 'classwork', 'reminder', 'deadline'].includes(req.body.type)
      ? req.body.type
      : 'reminder';
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if (!title) return res.status(400).json({ error: 'title is required' });
    const record = actions.normalizeAction({
      type,
      title,
      due_date: req.body.due_date || null,
      source_session_id: req.body.source_session_id || null,
      quote: req.body.quote || '',
    }, req.body.source_session_id || null);
    record.id = 'act_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const items = actions.read();
    items.push(record);
    actions.write(items);
    res.status(201).json(record);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.patch('/api/reminders/:id', (req, res) => {
  try {
    const updated = actions.updateReminder(req.params.id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Not found' });
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/reminders/:id', (req, res) => {
  try {
    if (!actions.deleteReminder(req.params.id)) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/* ---------------------------------- Planner -------------------------------- */

app.get('/api/planner/today', async (_req, res) => {
  try {
    let meetings = [];
    try {
      const rows = await supabaseRequest('/rest/v1/meeting_preferences?order=meeting_time.asc');
      meetings = asArray(rows);
    } catch {
      meetings = [];
    }

    const reminders = actions.listReminders().filter((item) => !item.done);
    const recent = memory.read().slice(-5).map((item) => ({
      id: item.id,
      title: item.title,
      text: item.text.slice(0, 240),
      sessionId: item.sessionId,
      createdAt: item.createdAt,
    }));

    const today = new Date().toISOString().slice(0, 10);
    const upcomingMeetings = meetings
      .filter((m) => m.meeting_time && new Date(m.meeting_time) >= new Date(today))
      .sort((a, b) => new Date(a.meeting_time) - new Date(b.meeting_time))
      .slice(0, 10);
    const dueReminders = reminders
      .filter((r) => !r.due_date || r.due_date >= today)
      .slice(0, 10);

    res.json({
      date: today,
      meetings: upcomingMeetings,
      reminders: dueReminders,
      memory: recent,
      suggestedPlan: [
        ...upcomingMeetings.map((m) => 'Meeting: ' + (m.title || 'Meeting') + ' at ' + m.meeting_time),
        ...dueReminders.map((r) => (r.type === 'homework' ? 'Study' : 'Reminder') + ': ' + r.title),
        'Review recent memory and open one focused session.',
      ],
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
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