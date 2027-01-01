const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AUDIO_EXTENSIONS = {
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'video/webm': '.webm',
  'video/mp4': '.mp4',
  'video/x-m4v': '.m4v',
  'video/quicktime': '.mov',
};

// Never echo an arbitrary client content type back on the audio download: a
// text/html or image/svg upload must not become active content on this origin.
const SERVABLE_AUDIO_MIME = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'video/webm',
  'video/mp4',
  'video/x-m4v',
  'video/quicktime',
]);

function safeAudioMime(mime) {
  const value = String(mime || '').split(';')[0].trim().toLowerCase();
  return SERVABLE_AUDIO_MIME.has(value) ? value : 'application/octet-stream';
}

function dataDir() {
  return process.env.STUDIO_DATA_DIR || path.join(__dirname, '..', 'data');
}

function uploadsDir() {
  return path.join(dataDir(), 'uploads');
}

function sessionsFile() {
  return path.join(dataDir(), 'sessions.json');
}

function ensureDirs() {
  fs.mkdirSync(uploadsDir(), { recursive: true });
}

function readStore() {
  ensureDirs();
  try {
    const parsed = JSON.parse(fs.readFileSync(sessionsFile(), 'utf8'));
    if (!parsed || !Array.isArray(parsed.sessions)) {
      throw new Error('Studio store is missing its sessions array');
    }
    return { version: 1, sessions: parsed.sessions };
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // Keep a copy of a damaged store before starting fresh; never silently
      // claim the old sessions still exist.
      try {
        fs.renameSync(sessionsFile(), `${sessionsFile()}.corrupt-${Date.now()}`);
      } catch {
        /* ignore backup failures */
      }
    }
    return { version: 1, sessions: [] };
  }
}

function writeStore(store) {
  ensureDirs();
  const tmp = `${sessionsFile()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, sessionsFile());
}

function nowIso() {
  return new Date().toISOString();
}

function safeName(name, fallback) {
  const base = path.basename(String(name || '')).replace(/[^\w.\-]+/g, '-').replace(/^\.+/, '');
  const cleaned = base.slice(0, 160).replace(/-+$/, '');
  return cleaned || fallback;
}

function extensionFor(mime, originalName) {
  if (AUDIO_EXTENSIONS[mime]) return AUDIO_EXTENSIONS[mime];
  const ext = path.extname(String(originalName || '')).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '.bin';
}

function publicList(session) {
  return {
    id: session.id,
    title: session.title,
    source: session.source,
    meeting_url: session.meeting_url,
    status: session.status,
    created_at: session.created_at,
    updated_at: session.updated_at,
    duration_seconds: session.duration_seconds,
    audio: session.audio,
    bot: session.bot,
    transcript_chars: (session.transcript || '').length,
    has_summary: Boolean(session.summary),
    has_questions: Array.isArray(session.questions) && session.questions.length > 0,
  };
}

function createSession({ title, source = 'upload', meetingUrl = null } = {}) {
  const timestamp = nowIso();
  const session = {
    id: crypto.randomUUID(),
    title: String(title || 'Untitled session').slice(0, 200),
    source: ['upload', 'record', 'meet', 'demo'].includes(source) ? source : 'upload',
    meeting_url: meetingUrl || null,
    status: 'created',
    transcript: '',
    transcription_engine: null,
    summary: null,
    questions: [],
    qa: [],
    duration_seconds: null,
    audio: null,
    bot: { status: 'idle', started_at: null, ended_at: null, error: null },
    created_at: timestamp,
    updated_at: timestamp,
  };

  const store = readStore();
  store.sessions.unshift(session);
  writeStore(store);
  return session;
}

function getSession(id) {
  const store = readStore();
  return store.sessions.find((session) => session.id === id) || null;
}

function listSessions() {
  return readStore().sessions.map(publicList);
}

function updateSession(id, patch) {
  const store = readStore();
  const session = store.sessions.find((item) => item.id === id);
  if (!session) return null;
  Object.assign(session, patch, { updated_at: nowIso() });
  writeStore(store);
  return session;
}

function saveAudio(id, buffer, originalName, mime, durationSeconds) {
  const store = readStore();
  const session = store.sessions.find((item) => item.id === id);
  if (!session) return null;

  if (session.audio && session.audio.file) {
    try {
      fs.unlinkSync(path.join(uploadsDir(), session.audio.file));
    } catch {
      /* old file may already be gone */
    }
  }

  const safe = safeName(originalName, 'audio');
  const file = `${session.id}${extensionFor(mime, originalName)}`;
  fs.writeFileSync(path.join(uploadsDir(), file), buffer);
  session.audio = {
    file,
    filename: safe,
    mime: safeAudioMime(mime),
    size_bytes: buffer.length,
    duration_seconds:
      Number.isFinite(durationSeconds) && durationSeconds > 0
        ? Math.round(durationSeconds)
        : null,
  };
  session.transcript = '';
  session.summary = null;
  session.questions = [];
  session.qa = [];
  session.status = 'created';
  session.error = null;
  session.updated_at = nowIso();
  writeStore(store);
  return session;
}

function audioFilePath(session) {
  if (!session || !session.audio || !session.audio.file) return null;
  const root = path.resolve(uploadsDir());
  const filePath = path.resolve(root, session.audio.file);
  if (!filePath.startsWith(root + path.sep)) return null;
  return filePath;
}

function deleteSession(id) {
  const store = readStore();
  const index = store.sessions.findIndex((session) => session.id === id);
  if (index === -1) return false;
  const [session] = store.sessions.splice(index, 1);
  if (session.audio && session.audio.file) {
    try {
      fs.unlinkSync(path.join(uploadsDir(), session.audio.file));
    } catch {
      /* ignore */
    }
  }

  // Also remove a Meet bot transcript written next to the audio, if any.
  try {
    fs.unlinkSync(path.join(uploadsDir(), `${id}-meet-transcript.json`));
  } catch {
    /* ignore */
  }

  writeStore(store);
  return true;
}

function setBot(id, patch) {
  const session = getSession(id);
  if (!session) return null;
  return updateSession(id, {
    bot: { ...(session.bot || { status: 'idle' }), ...patch },
  });
}

module.exports = {
  AUDIO_EXTENSIONS,
  createSession,
  deleteSession,
  getSession,
  listSessions,
  saveAudio,
  setBot,
  updateSession,
  audioFilePath,
  publicList,
};