const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'studious-studio-test-'));

let server;
let serverLogs = '';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(pathname, options = {}) {
  const response = await fetch(`${BASE}${pathname}`, options);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch {
      /* server not up yet */
    }
    await sleep(100);
  }
  throw new Error(`Server did not start.\n${serverLogs}`);
}

async function waitForSession(id) {
  let last;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const response = await request(`/api/studio/sessions/${id}`);
    last = response.body;
    if (response.status === 200 && last && (last.status === 'ready' || last.status === 'error')) {
      return last;
    }
    await sleep(100);
  }
  throw new Error(`Session ${id} did not finish.\n${JSON.stringify(last, null, 2)}`);
}

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      STUDIO_DATA_DIR: DATA_DIR,
      TRANSCRIBE_PROVIDER: 'mock',
      LLM_PROVIDER: 'fallback',
      SUPABASE_URL: '',
      SUPABASE_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { serverLogs += chunk.toString(); });
  server.stderr.on('data', (chunk) => { serverLogs += chunk.toString(); });
  await waitForServer();
});

after(() => {
  if (server) server.kill();
});

test('demo session creates transcript, summary, and unanswered practice questions', async () => {
  const demo = await request('/api/studio/demo', { method: 'POST' });
  assert.equal(demo.status, 202);
  assert.ok(demo.body.id);

  const session = await waitForSession(demo.body.id);
  assert.equal(session.status, 'ready');
  assert.match(session.transcript, /four point grid/i);
  assert.ok(session.summary, 'summary should exist');
  assert.ok(session.summary.key_points.length > 0, 'summary should have key points');
  assert.ok(
    session.summary.action_items.some((item) => /sofia|migration/i.test(item)),
    'summary should extract the action item'
  );
  assert.ok(
    session.summary.definitions_formulas.some((item) => /formula|calculated|score/i.test(item)),
    'summary should extract the definition/formula'
  );
  assert.ok(session.questions.length >= 3, 'should generate several practice questions');
  assert.ok(session.questions.every((question) => typeof question === 'string'));
});

test('audio upload is stored, transcribed, and playable', async () => {
  const created = await request('/api/studio/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Upload smoke test', source: 'upload' }),
  });
  assert.equal(created.status, 201);
  assert.ok(created.body.id);

  const upload = await fetch(`${BASE}/api/studio/sessions/${created.body.id}/audio`, {
    method: 'POST',
    headers: {
      'Content-Type': 'audio/webm',
      'X-File-Name': 'sample-meeting.webm',
      'X-Duration-Seconds': '12',
    },
    body: Buffer.from('fake audio bytes for the smoke test'),
  });
  assert.equal(upload.status, 202);

  const session = await waitForSession(created.body.id);
  assert.equal(session.status, 'ready');
  assert.match(session.transcript, /team sync/i);
  assert.ok(session.audio, 'audio metadata should exist');
  assert.match(session.audio.filename, /sample-meeting\.webm$/);
  assert.equal(session.audio.duration_seconds, 12);

  const audio = await fetch(`${BASE}/api/studio/sessions/${created.body.id}/audio`);
  assert.equal(audio.status, 200);
  assert.match(audio.headers.get('content-type') || '', /audio\/webm/);
  assert.equal((await audio.text()).length, Buffer.from('fake audio bytes for the smoke test').length);
});

test('Q&A is grounded in the transcript and refuses outside answers', async () => {
  const created = await request('/api/studio/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Q&A smoke test', source: 'upload' }),
  });
  assert.equal(created.status, 201);

  await fetch(`${BASE}/api/studio/sessions/${created.body.id}/audio`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/webm', 'X-File-Name': 'qa.webm' },
    body: Buffer.from('fake audio'),
  });
  const session = await waitForSession(created.body.id);

  const relevant = await request(`/api/studio/sessions/${created.body.id}/qa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Who owns the migration?' }),
  });
  assert.equal(relevant.status, 200);
  assert.match(relevant.body.answer, /sofia|migration/i);

  const missing = await request(`/api/studio/sessions/${created.body.id}/qa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'What is the color of the sky?' }),
  });
  assert.equal(missing.status, 200);
  assert.match(missing.body.answer, /Not found in the transcript/i);
  assert.equal(missing.body.session.qa.length, 2);
});

test('unsafe upload content types are stored and served as inert data', async () => {
  const created = await request('/api/studio/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Content type smoke', source: 'upload' }),
  });
  assert.equal(created.status, 201);

  const upload = await fetch(`${BASE}/api/studio/sessions/${created.body.id}/audio`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/html', 'X-File-Name': 'payload.html' },
    body: Buffer.from('<script>alert("xss")</script>'),
  });
  assert.equal(upload.status, 202);

  const session = await waitForSession(created.body.id);
  assert.equal(session.audio.mime, 'application/octet-stream');

  const audio = await fetch(`${BASE}/api/studio/sessions/${created.body.id}/audio`);
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get('content-type'), 'application/octet-stream');
  assert.match(audio.headers.get('x-content-type-options') || '', /nosniff/);
  assert.match(audio.headers.get('content-disposition') || '', /attachment/);
});

test('sessions can be deleted and audio is removed', async () => {
  const created = await request('/api/studio/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Delete me', source: 'upload' }),
  });
  assert.equal(created.status, 201);

  await fetch(`${BASE}/api/studio/sessions/${created.body.id}/audio`, {
    method: 'POST',
    headers: { 'Content-Type': 'audio/webm', 'X-File-Name': 'delete.webm' },
    body: Buffer.from('delete me'),
  });
  const session = await waitForSession(created.body.id);
  assert.ok(session.audio);

  const deleted = await request(`/api/studio/sessions/${created.body.id}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  const after = await request(`/api/studio/sessions/${created.body.id}`);
  assert.equal(after.status, 404);

  const uploads = fs.readdirSync(path.join(DATA_DIR, 'uploads'));
  assert.equal(uploads.filter((name) => name.startsWith(created.body.id)).length, 0);
});

test('session list is public and hides transcript/summary bodies', async () => {
  const created = await request('/api/studio/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'List smoke', source: 'upload' }),
  });
  assert.equal(created.status, 201);

  const list = await request('/api/studio/sessions');
  assert.equal(list.status, 200);
  const item = list.body.find((session) => session.id === created.body.id);
  assert.ok(item, 'created session should appear in the list');
  assert.equal('transcript' in item, false);
  assert.equal('summary' in item, false);
  assert.equal(item.has_summary, false);
  assert.equal(item.audio, null);
});

test('validation returns JSON errors', async () => {
  const invalidTitle = await request('/api/studio/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '   ', source: 'upload' }),
  });
  assert.equal(invalidTitle.status, 400);
  assert.match(invalidTitle.body.error, /title is required/);

  const demo = await request('/api/studio/demo', { method: 'POST' });
  const emptyQuestion = await request(`/api/studio/sessions/${demo.body.id}/qa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: '  ' }),
  });
  assert.equal(emptyQuestion.status, 400);
  assert.match(emptyQuestion.body.error, /Question is required/);
});