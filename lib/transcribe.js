const fs = require('fs');
const path = require('path');

const MOCK_TRANSCRIPT = [
  'Team sync for the new onboarding flow.',
  'The design team is using a four point grid across the product.',
  'The onboarding score is calculated as zero point four times quality plus zero point six times speed.',
  'Sofia owns the migration to API version two and needs QA review before Friday.',
  'The next sync is scheduled for the tenth of January.',
].join(' ');

function cleanText(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function provider() {
  return (process.env.TRANSCRIBE_PROVIDER || 'auto').toLowerCase();
}

function missingProviderError() {
  return new Error(
    'No transcription provider configured. Set GROQ_API_KEY for Groq Whisper (free tier), ' +
      'set WHISPER_URL for a local Whisper/next-word server, or set TRANSCRIBE_PROVIDER=mock for a smoke test.'
  );
}

async function groqTranscription(filePath, mime) {
  if (!process.env.GROQ_API_KEY) throw new Error('GROQ_API_KEY is not set');

  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(filePath)], { type: mime || 'application/octet-stream' }), path.basename(filePath));
  form.append('model', process.env.GROQ_WHISPER_MODEL || 'whisper-large-v3');
  form.append('response_format', 'json');

  const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(120000),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Groq Whisper failed (${response.status}): ${text.slice(0, 500)}`);
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`Groq Whisper returned invalid JSON: ${text.slice(0, 500)}`);
  }
  if (!payload.text) throw new Error('Groq Whisper returned an empty transcript');
  return { text: cleanText(payload.text), engine: 'groq-whisper' };
}

async function localTranscription(filePath, mime) {
  if (!process.env.WHISPER_URL) throw new Error('WHISPER_URL is not set');

  const base = process.env.WHISPER_URL.replace(/\/+$/, '');
  const response = await fetch(`${base}/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': mime || 'application/octet-stream' },
    body: fs.readFileSync(filePath),
    signal: AbortSignal.timeout(120000),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Local Whisper failed (${response.status}): ${text.slice(0, 500)}`);
  }

  try {
    const payload = JSON.parse(text);
    const value = payload.text || payload.transcription || payload.result;
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('Local Whisper response did not contain text');
    }
    return { text: cleanText(value), engine: 'local-whisper' };
  } catch (error) {
    if (error.message.includes('did not contain text')) throw error;
    // Some local servers return plain text instead of JSON.
    return { text: cleanText(text), engine: 'local-whisper' };
  }
}

async function transcribeFile(filePath, mime) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Audio file not found');
  }

  const selected = provider();
  if (selected === 'mock') {
    return { text: MOCK_TRANSCRIPT, engine: 'mock' };
  }
  if (selected === 'groq') return groqTranscription(filePath, mime);
  if (selected === 'local') return localTranscription(filePath, mime);
  if (selected === 'auto') {
    if (process.env.GROQ_API_KEY) return groqTranscription(filePath, mime);
    if (process.env.WHISPER_URL) return localTranscription(filePath, mime);
    throw missingProviderError();
  }
  throw new Error(`Unknown TRANSCRIBE_PROVIDER: ${selected}`);
}

module.exports = { MOCK_TRANSCRIPT, transcribeFile };