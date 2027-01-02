const fs = require('fs');
const path = require('path');
const { extractActions } = require('./llm');

const DATA_DIR = process.env.STUDIO_DATA_DIR || path.join(__dirname, '..', 'data');
const REMINDERS_FILE = path.join(DATA_DIR, 'reminders.json');

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function read() {
  try {
    const parsed = JSON.parse(fs.readFileSync(REMINDERS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function write(items) {
  ensureDir();
  fs.writeFileSync(REMINDERS_FILE, JSON.stringify(items, null, 2));
}

function normalizeAction(action, sessionId) {
  return {
    type: ['homework', 'classwork', 'reminder', 'deadline'].includes(action.type)
      ? action.type
      : 'reminder',
    title: String(action.title || '').trim(),
    due_date: action.due_date || null,
    source_session_id: action.source_session_id || sessionId || null,
    quote: String(action.quote || '').slice(0, 500),
    created_at: new Date().toISOString(),
  };
}

/** Extract actions from text and persist them, returning stored records. */
async function extractAndStore(text, sessionId = null) {
  const extracted = await extractActions(text, sessionId);
  const existing = read();
  const stored = [];
  for (const action of extracted) {
    if (!action.title) continue;
    const record = normalizeAction(action, sessionId);
    const duplicate = existing.some(
      (item) =>
        item.type === record.type &&
        item.title.toLowerCase() === record.title.toLowerCase() &&
        (item.due_date || '') === (record.due_date || '')
    );
    if (duplicate) continue;
    record.id = `act_${Date.now()}_${stored.length}`;
    existing.push(record);
    stored.push(record);
  }
  write(existing);
  return stored;
}

function listReminders() {
  return read().sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
}

function getReminder(id) {
  return read().find((item) => String(item.id) === String(id)) || null;
}

function updateReminder(id, patch) {
  const items = read();
  const index = items.findIndex((item) => String(item.id) === String(id));
  if (index < 0) return null;
  items[index] = { ...items[index], ...patch, id: items[index].id };
  write(items);
  return items[index];
}

function deleteReminder(id) {
  const items = read();
  const next = items.filter((item) => String(item.id) !== String(id));
  if (next.length === items.length) return false;
  write(next);
  return true;
}

module.exports = {
  DATA_DIR,
  REMINDERS_FILE,
  extractAndStore,
  listReminders,
  getReminder,
  updateReminder,
  deleteReminder,
  read,
  write,
};
