const TYPES = ['homework', 'classwork', 'reminder', 'deadline'];

/** Deterministic offline extraction: no network, no API keys required. */
function extractActionsDeterministic(text, sessionId = null) {
  const source = String(text || '');
  const actions = [];
  const seen = new Set();

  const duePattern = /\b(by|before|on|due|until)\s+((?:today|tomorrow|yesterday)|(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{0,4})|(?:\d{4}-\d{2}-\d{2}))/i;

  const push = (type, title, dueDate, quote) => {
    const key = `${type}|${title.trim().toLowerCase()}|${dueDate || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    actions.push({ type, title: title.trim(), due_date: dueDate || null, source_session_id: sessionId, quote: quote.trim() });
  };

  const sentences = source.match(/[^.!?\n]+[.!?]?/g) || [source];
  for (const sentence of sentences) {
    const clean = sentence.trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const dueMatch = clean.match(duePattern);
    const dueDate = dueMatch ? dueMatch[2] : null;

    if (/\b(homework|assignment|essay|problem set|lab report)\b/.test(lower)) {
      push('homework', clean.replace(/[.!?]+$/, ''), dueDate, clean);
    } else if (/\b(classwork|exercise|quiz|exam|test|project)\b/.test(lower)) {
      push('classwork', clean.replace(/[.!?]+$/, ''), dueDate, clean);
    } else if (/\b(reminder|remember|don't forget|dont forget|remind me)\b/.test(lower)) {
      push('reminder', clean.replace(/[.!?]+$/, ''), dueDate, clean);
    } else if (/\b(deadline|due (?:on|by)|submit by|must (?:submit|hand in))\b/.test(lower)) {
      push('deadline', clean.replace(/[.!?]+$/, ''), dueDate, clean);
    }
  }

  return actions;
}

/** Try an LLM when explicitly configured, otherwise fall back to deterministic extraction. */
async function extractActions(text, sessionId = null) {
  const apiKey = process.env.LLM_API_KEY;
  const endpoint = process.env.LLM_ENDPOINT;
  if (!apiKey || !endpoint) return extractActionsDeterministic(text, sessionId);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.LLM_MODEL || 'default',
        input: `Extract actions as JSON array with fields type (homework|classwork|reminder|deadline), title, due_date, quote. Text:\n${text}`,
      }),
    });
    if (!response.ok) throw new Error(`LLM ${response.status}`);
    const payload = await response.json();
    const raw = payload.output || payload.choices?.[0]?.message?.content || payload.content || '';
    const parsed = JSON.parse(String(raw).match(/\[[\s\S]*\]/)?.[0] || '[]');
    return parsed
      .filter((a) => a && a.type && TYPES.includes(a.type))
      .map((a) => ({
        type: a.type,
        title: String(a.title || '').trim(),
        due_date: a.due_date || null,
        source_session_id: sessionId,
        quote: String(a.quote || text.slice(0, 240)),
      }));
  } catch {
    return extractActionsDeterministic(text, sessionId);
  }
}

module.exports = { extractActions, extractActionsDeterministic, TYPES };
