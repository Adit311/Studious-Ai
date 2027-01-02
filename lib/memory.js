const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.STUDIO_DATA_DIR || path.join(__dirname, '..', 'data');
const MEMORY_FILE = path.join(DATA_DIR, 'memory.json');

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function read() {
  try {
    const parsed = JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(items) {
  ensureDir();
  fs.writeFileSync(MEMORY_FILE, JSON.stringify(items, null, 2));
}

/** Split transcript text into bounded chunks with stable indices. */
function chunkTranscript(text, maxChars = 1200) {
  const source = String(text || '');
  if (!source.trim()) return [];
  const sentences = source.match(/[^.!?\n]+[.!?]?\s*/g) || [source];
  const chunks = [];
  let current = '';
  let index = 0;
  for (const sentence of sentences) {
    if (current && (current + sentence).length > maxChars) {
      chunks.push({ index: index++, text: current.trim() });
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current.trim()) chunks.push({ index: index, text: current.trim() });
  return chunks;
}

/** Persist a lecture/meeting transcript as chunked memory entries. */
function addTranscript({ sessionId, title = 'Untitled session', text, createdAt = new Date().toISOString() } = {}) {
  const chunks = chunkTranscript(text);
  if (!chunks.length) return [];
  const existing = read();
  const added = chunks.map((chunk) => ({
    id: `${sessionId || 'session'}-${chunk.index}`,
    sessionId: sessionId || null,
    title,
    text: chunk.text,
    chunkIndex: chunk.index,
    createdAt,
    source: { type: 'transcript', sessionId: sessionId || null, chunkIndex: chunk.index },
  }));
  write(existing.concat(added));
  return added;
}

/** Keyword/term retrieval with source citations. */
function retrieveMemory(query, limit = 5) {
  const terms = String(query || '')
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length > 2);
  const items = read();
  const scored = items
    .map((item) => {
      const hay = item.text.toLowerCase();
      const score = terms.reduce((sum, term) => sum + (hay.includes(term) ? 1 : 0), 0);
      return { item, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return scored.map(({ item, score }) => ({
    ...item,
    score,
    citation: {
      sessionId: item.sessionId,
      title: item.title,
      chunkIndex: item.chunkIndex,
      quote: item.text.slice(0, 240),
    },
  }));
}

module.exports = { DATA_DIR, MEMORY_FILE, chunkTranscript, addTranscript, retrieveMemory, read, write };
