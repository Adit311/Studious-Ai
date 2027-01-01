const store = require('./store');
const llm = require('./llm');
const transcribe = require('./transcribe');
const { MOCK_TRANSCRIPT } = require('./transcribe');

const inflight = new Map();

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function notFound(message = 'Session not found') {
  return fail(message, 404);
}

function locked(id, task) {
  if (inflight.has(id)) return inflight.get(id);
  const promise = task(id).finally(() => inflight.delete(id));
  inflight.set(id, promise);
  return promise;
}

function finalizeDerived(id) {
  const session = store.getSession(id);
  if (!session) return null;
  const ready = Boolean(session.summary && session.questions?.length);
  store.updateSession(id, {
    status: session.transcript ? (ready ? 'ready' : 'transcribed') : 'created',
    error: null,
  });
  return store.getSession(id);
}

async function summarizeNow(id) {
  const session = store.getSession(id);
  if (!session) throw notFound();
  if (!session.transcript || !session.transcript.trim()) throw fail('This session has no transcript yet.');
  const summary = await llm.summarizeTranscript(session.transcript);
  store.updateSession(id, { summary, error: null });
  return summary;
}

async function questionsNow(id, count = 5) {
  const session = store.getSession(id);
  if (!session) throw notFound();
  if (!session.transcript || !session.transcript.trim()) throw fail('This session has no transcript yet.');
  const result = await llm.generateQuestions(session.transcript, count);
  store.updateSession(id, { questions: result.questions, error: null });
  return result.questions;
}

async function deriveNow(id) {
  const results = await Promise.allSettled([summarizeNow(id), questionsNow(id, 5)]);
  const failed = results.filter((result) => result.status === 'rejected');
  if (failed.length === results.length && failed[0]?.reason?.message) {
    store.updateSession(id, { error: failed[0].reason.message });
  }
  return finalizeDerived(id);
}

async function runTranscriptionNow(id) {
  const session = store.getSession(id);
  if (!session) throw notFound();
  if (!session.audio) throw fail('This session has no audio file to transcribe.');

  store.updateSession(id, { status: 'transcribing', error: null });
  try {
    const audioPath = store.audioFilePath(session);
    if (!audioPath) throw fail('The audio file is missing from the server storage.');
    const result = await transcribe.transcribeFile(audioPath, session.audio.mime);
    store.updateSession(id, {
      transcript: result.text,
      transcription_engine: result.engine,
      status: 'transcribed',
      error: null,
    });
    return await deriveNow(id);
  } catch (error) {
    store.updateSession(id, { status: 'error', error: error.message });
    return store.getSession(id);
  }
}

function startTranscription(id) {
  return locked(id, () => runTranscriptionNow(id));
}

async function summarizeSession(id) {
  return locked(id, async () => {
    await summarizeNow(id);
    finalizeDerived(id);
    return store.getSession(id);
  });
}

async function generateQuestionsSession(id, count = 5) {
  return locked(id, async () => {
    await questionsNow(id, count);
    finalizeDerived(id);
    return store.getSession(id);
  });
}

async function askQuestion(id, question) {
  return locked(id, async () => {
    const session = store.getSession(id);
    if (!session) throw notFound();
    if (!session.transcript || !session.transcript.trim()) throw fail('This session has no transcript yet.');
    const clean = String(question || '').trim();
    if (!clean) throw fail('Question is required.');

    const result = await llm.answerQuestion(session.transcript, clean);
    const entry = {
      question: clean,
      answer: result.answer,
      engine: result.engine,
      created_at: new Date().toISOString(),
    };
    const updated = store.updateSession(id, { qa: [...(session.qa || []), entry] });
    return {
      question: clean,
      answer: result.answer,
      engine: result.engine,
      created_at: entry.created_at,
      session: updated,
    };
  });
}

async function importTranscript(id, transcript, source = 'meet') {
  const session = store.getSession(id);
  if (!session) throw notFound();
  const clean = String(transcript || '').trim();
  if (!clean) throw fail('Transcript is required.');

  store.updateSession(id, {
    transcript: clean,
    transcription_engine: 'manual',
    summary: null,
    questions: [],
    qa: [],
    status: 'transcribed',
    error: null,
  });
  return locked(id, deriveNow);
}

function createDemoSession() {
  const session = store.createSession({
    title: 'Demo: product onboarding sync',
    source: 'demo',
  });
  store.updateSession(session.id, {
    transcript: MOCK_TRANSCRIPT,
    transcription_engine: 'demo',
    status: 'transcribed',
  });
  return locked(session.id, deriveNow);
}

function reconcileBotStates() {
  const sessions = store.listSessions();
  let reconciled = 0;

  for (const summary of sessions) {
    const status = summary.bot && summary.bot.status;
    if (status !== 'starting' && status !== 'running' && status !== 'stopping') continue;

    const session = store.getSession(summary.id);
    if (!session) continue;

    store.updateSession(summary.id, {
      bot: {
        ...(session.bot || { status: 'idle' }),
        status: 'idle',
        error: 'Stopped because the server restarted. Start the bot again if needed.',
      },
    });
    reconciled += 1;
  }

  return reconciled;
}

function getAudioFilePath(id) {
  const session = store.getSession(id);
  return session ? store.audioFilePath(session) : null;
}

function sessionDetail(id) {
  const session = store.getSession(id);
  if (!session) return null;
  return {
    ...session,
    audio_url: session.audio ? `/api/studio/sessions/${id}/audio` : null,
  };
}

async function attachAudio(id, buffer, options = {}) {
  const session = store.getSession(id);
  if (!session) throw notFound();
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw fail('Audio body is empty.');

  const saved = store.saveAudio(
    id,
    buffer,
    options.filename || 'audio',
    options.mime,
    options.durationSeconds
  );
  if (!saved) throw notFound();

  startTranscription(id).catch((error) => {
    store.updateSession(id, { status: 'error', error: error.message });
  });
  return sessionDetail(id);
}

module.exports = {
  askQuestion,
  attachAudio,
  createDemoSession,
  createSession: (payload = {}) => store.createSession(payload),
  deleteSession: (id) => store.deleteSession(id),
  generateQuestionsSession,
  getAudioFilePath,
  getSessionDetail: sessionDetail,
  importTranscript,
  listSessions: store.listSessions,
  reconcileBotStates,
  setBot: (id, patch) => store.setBot(id, patch),
  startTranscription,
  summarizeSession,
};