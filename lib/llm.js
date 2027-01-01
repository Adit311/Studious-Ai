const SUMMARY_SYSTEM = [
  'You are an expert meeting analyst.',
  'Read the transcript and produce a structured study summary.',
  'Use only information from the transcript. Do not invent names, dates, numbers, or decisions.',
  'Return only a JSON object with these keys:',
  '{"overview":"string","key_points":["string"],"action_items":["string"],"definitions_formulas":["string"]}',
  'Keep overview under 2 sentences. Limit key_points, action_items, and definitions_formulas to 8 items each.',
  'If a category has no matching information, use an empty array.',
].join('\n');

const QA_SYSTEM = [
  'You answer questions about a meeting or lecture transcript.',
  'Use only the transcript below. Do not use outside knowledge.',
  'If the transcript does not contain the answer, reply exactly: Not found in the transcript.',
  'Be concise and accurate. Quote short phrases from the transcript when useful.',
].join('\n');

const QUESTIONS_SYSTEM = [
  'You create practice/revision questions from a transcript.',
  'Return only a JSON array of concise questions.',
  'Do not include answers. Base every question only on the transcript.',
  'Mix recall, comprehension, and application questions. Avoid duplicate questions.',
].join('\n');

const MERGE_SYSTEM = [
  'You merge partial meeting summaries into one complete structured summary.',
  'Use only information in the partial summaries. Do not invent names, dates, numbers, or decisions.',
  'Return only a JSON object with these keys:',
  '{"overview":"string","key_points":["string"],"action_items":["string"],"definitions_formulas":["string"]}',
  'Keep overview under 2 sentences. Limit each list to 12 items.',
  'Include details from the final/ending sections, not only the beginning.',
  'If a category has no matching information, use an empty array.',
].join('\n');

const SUMMARY_CHUNK_CHARS = 12000;
const MERGED_LIST_LIMIT = 12;

function extractJson(text) {
  const value = String(text || '');
  const start = value.search(/[{[]/);
  if (start === -1) return null;

  const open = value[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < value.length; index += 1) {
    const char = value[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(value.slice(start, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function cleanList(value, limit = 8) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => item.trim().slice(0, 1000))
    .slice(0, limit);
}

function normalizeSummary(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const overview = typeof payload.overview === 'string' ? payload.overview.trim() : '';
  if (!overview) return null;
  return {
    overview: overview.slice(0, 4000),
    key_points: cleanList(payload.key_points),
    action_items: cleanList(payload.action_items),
    definitions_formulas: cleanList(payload.definitions_formulas),
  };
}

function splitSentences(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 15);
}

const STOPWORDS = new Set(
  (
    'a an and are as at be been but by for from has have him his her i it its of on or that the their them there these this to was we were what when where who why will with you your can could should would please now not no yes if then than so too very into over under about after before during without within within'
  )
    .split(' ')
    .filter(Boolean)
);

function terms(text) {
  const found = new Map();
  for (const word of String(text).toLowerCase().match(/[a-z][a-z0-9'-]{2,}/g) || []) {
    if (STOPWORDS.has(word)) continue;
    found.set(word, (found.get(word) || 0) + 1);
  }
  return found;
}

function extractiveSummary(transcript) {
  const sentences = splitSentences(transcript);
  if (sentences.length === 0) {
    return {
      overview: String(transcript || '').trim().slice(0, 1000) || 'No transcript content was available.',
      key_points: [],
      action_items: [],
      definitions_formulas: [],
      engine: 'fallback',
    };
  }

  const scores = new Map();
  for (const [index, sentence] of sentences.entries()) {
    const sentenceTerms = terms(sentence);
    let score = Math.min(sentence.length / 120, 2);
    if (index === 0) score += 1.5;
    for (const [term, count] of sentenceTerms) {
      score += Math.min(count, 3) * 0.8;
    }
    scores.set(index, score);
  }

  const picks = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([index]) => sentences[index]);

  const uniquePicks = [...new Set(picks)];
  const actionItems = sentences.filter((sentence) =>
    /\b(todo|action item|follow[\s-]?up|should|needs?|must|will|owner|deadline|before (?:friday|monday|tomorrow|end of day))\b/i.test(
      sentence
    )
  );
  const definitions = sentences.filter((sentence) =>
    /\b(is defined as|refers to|means|formula|equation|calculated as|is the (?:process|rate|score|percentage|value))\b/i.test(
      sentence
    )
  );

  return {
    overview: sentences.slice(0, 2).join(' ').slice(0, 2000),
    key_points: uniquePicks.slice(0, 8),
    action_items: [...new Set(actionItems)].slice(0, 8),
    definitions_formulas: [...new Set(definitions)].slice(0, 8),
    engine: 'fallback',
  };
}

function fallbackQuestions(transcript, count = 5) {
  const sentences = splitSentences(transcript);
  const questions = [];
  const seen = new Set();

  const add = (question) => {
    const clean = String(question || '').trim();
    if (clean.length < 12 || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    questions.push(clean);
  };

  for (const sentence of sentences) {
    if (questions.length >= count) break;
    const topic = sentence.replace(/[.!?]$/, '').slice(0, 240);
    if (/\b(formula|equation|calculated as|score is|rate is)\b/i.test(sentence)) {
      add(`What formula or calculation is described in: ${topic}?`);
    } else if (/\b(is defined as|refers to|means|is the (?:process|rate|score|percentage|value))\b/i.test(sentence)) {
      add(`What is defined or explained in: ${topic}?`);
    } else if (/\b(todo|action item|follow[\s-]?up|should|needs? to|must|owner|deadline)\b/i.test(sentence)) {
      add(`What action or follow-up is mentioned regarding: ${topic}?`);
    } else {
      add(`What is the main point about: ${topic}?`);
    }
  }

  while (questions.length < count) {
    const generic = `What should I remember from the transcript point ${questions.length + 1}?`;
    if (seen.has(generic.toLowerCase())) break;
    seen.add(generic.toLowerCase());
    questions.push(generic);
  }

  return questions.slice(0, count);
}

async function chat(system, user, { maxTokens = 2000 } = {}) {
  const provider = (process.env.LLM_PROVIDER || 'auto').toLowerCase();
  const model = process.env.GROQ_MODEL || 'llama-3.1-8b-instant';

  if (provider === 'groq' || (provider === 'auto' && process.env.GROQ_API_KEY)) {
    if (!process.env.GROQ_API_KEY) throw new Error('GROQ_API_KEY is not set');
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.2,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(60000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Groq LLM failed (${response.status}): ${text.slice(0, 500)}`);
    const payload = JSON.parse(text);
    return payload.choices?.[0]?.message?.content || '';
  }

  if (provider === 'ollama' || (provider === 'auto' && process.env.OLLAMA_URL)) {
    const base = process.env.OLLAMA_URL.replace(/\/+$/, '');
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.OLLAMA_MODEL || 'llama3.2',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        stream: false,
      }),
      signal: AbortSignal.timeout(120000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Ollama LLM failed (${response.status}): ${text.slice(0, 500)}`);
    const payload = JSON.parse(text);
    return payload.message?.content || '';
  }

  return '';
}

function chunkTranscript(transcript) {
  const text = String(transcript || '').trim();
  if (!text) return [];
  if (text.length <= SUMMARY_CHUNK_CHARS) return [text];

  const chunks = [];
  let start = 0;

  while (start < text.length) {
    const maxEnd = Math.min(text.length, start + SUMMARY_CHUNK_CHARS);
    let end = maxEnd;

    if (maxEnd < text.length) {
      const breakpoints = [
        text.lastIndexOf('\n', maxEnd),
        text.lastIndexOf('. ', maxEnd),
        text.lastIndexOf('! ', maxEnd),
        text.lastIndexOf('? ', maxEnd),
      ].filter((index) => index > start + Math.floor(SUMMARY_CHUNK_CHARS * 0.6));
      const breakpoint = breakpoints.length ? Math.max(...breakpoints) : -1;
      if (breakpoint !== -1) end = breakpoint + 1;
    }

    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= text.length) break;
    start = end;
  }

  return chunks.length ? chunks : [text];
}

async function summarizeChunk(chunk) {
  try {
    const content = await chat(
      SUMMARY_SYSTEM,
      `Transcript:\n${chunk}`,
      { maxTokens: 2500 }
    );
    const summary = normalizeSummary(extractJson(content));
    if (summary) return summary;
  } catch {
    /* Fall through to the extractive summary for this chunk. */
  }
  return extractiveSummary(chunk);
}

function mergeSummariesDeterministic(summaries) {
  if (!summaries.length) return extractiveSummary('');
  if (summaries.length === 1) return summaries[0];

  const combine = (key) => {
    const cleanItem = (value) => {
      const clean = String(value || '').trim();
      return clean ? clean.slice(0, 1000) : null;
    };
    const finalItems = (summaries[summaries.length - 1][key] || [])
      .map(cleanItem)
      .filter(Boolean);
    const items = [];
    const seen = new Set();
    const reserve = Math.min(MERGED_LIST_LIMIT, finalItems.length);
    const room = MERGED_LIST_LIMIT - reserve;

    // Fill earlier sections first, but always reserve room for the final chunk
    // so a long meeting's ending cannot be pushed out by the 12-item cap.
    for (const summary of summaries) {
      if (items.length >= room) break;
      for (const item of summary[key] || []) {
        const clean = cleanItem(item);
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        items.push(clean);
        if (items.length >= room) break;
      }
    }

    for (const item of finalItems) {
      if (items.length >= MERGED_LIST_LIMIT) break;
      if (seen.has(item.toLowerCase())) continue;
      seen.add(item.toLowerCase());
      items.push(item);
    }

    return items.slice(0, MERGED_LIST_LIMIT);
  };

  const first = summaries[0];
  const last = summaries[summaries.length - 1];
  const overviewParts = [first.overview, last.overview].filter(
    (value, index) => value && (index === 0 || value !== first.overview)
  );

  return {
    overview: overviewParts.join(' ').slice(0, 2000) || first.overview,
    key_points: combine('key_points'),
    action_items: combine('action_items'),
    definitions_formulas: combine('definitions_formulas'),
    engine: 'fallback-merged',
  };
}

async function mergeSummaries(summaries) {
  const partial = summaries
    .map(
      (summary, index) =>
        `PART ${index + 1}\nOVERVIEW: ${summary.overview}\nKEY POINTS:\n${(
          summary.key_points || []
        ).join('\n')}\nACTION ITEMS:\n${(summary.action_items || []).join(
          '\n'
        )}\nDEFINITIONS / FORMULAS:\n${(
          summary.definitions_formulas || []
        ).join('\n')}`
    )
    .join('\n\n');

  try {
    const content = await chat(MERGE_SYSTEM, partial, { maxTokens: 2500 });
    const merged = normalizeSummary(extractJson(content));
    if (merged) return merged;
  } catch {
    /* Use the deterministic merge below. */
  }

  return mergeSummariesDeterministic(summaries);
}

async function summarizeTranscript(transcript) {
  const source = String(transcript || '').trim();
  if (!source) return extractiveSummary(source);

  const chunks = chunkTranscript(source);
  if (chunks.length === 1) return summarizeChunk(chunks[0]);

  const summaries = [];
  for (const chunk of chunks) summaries.push(await summarizeChunk(chunk));
  return mergeSummaries(summaries);
}

function buildQuestionContext(transcript, question) {
  const text = String(transcript || '').trim();
  if (!text) return '';
  // Short transcripts can be sent whole; long ones use lexical retrieval so
  // the beginning, middle, and ending all remain reachable without a flat cap.
  if (text.length <= 60000) return text;

  const sentences = splitSentences(text);
  if (sentences.length === 0) return text;

  const questionTerms = terms(question);
  if (questionTerms.size === 0) {
    return [
      sentences.slice(0, 20).join(' '),
      '[middle omitted]',
      sentences.slice(-20).join(' '),
    ].join('\n\n');
  }

  const scored = sentences.map((sentence, index) => {
    const sentenceTerms = terms(sentence);
    let score = 0;
    for (const [term, weight] of questionTerms) {
      score += (sentenceTerms.get(term) || 0) * weight;
    }
    return { sentence, index, score };
  });

  const relevant = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  const picked = relevant.length
    ? relevant.slice(0, 32)
    : [...scored.slice(0, 20), ...scored.slice(-20)];

  const indices = new Set();
  for (const item of picked) {
    for (const offset of [-1, 0, 1]) {
      const index = item.index + offset;
      if (index >= 0 && index < sentences.length) indices.add(index);
    }
  }

  return [...indices]
    .sort((a, b) => a - b)
    .map((index) => sentences[index])
    .join(' ');
}

async function answerQuestion(transcript, question) {
  const source = String(transcript || '').trim();
  if (!source) return { answer: 'Not found in the transcript.', engine: 'fallback' };

  try {
    const answer = await chat(
      QA_SYSTEM,
      `Transcript:\n${buildQuestionContext(source, question)}\n\nQuestion: ${question}`,
      { maxTokens: 800 }
    );
    const value = String(answer || '').trim();
    if (value) return { answer: value, engine: 'llm' };
  } catch {
    /* Fall through to transcript retrieval. */
  }

  const sentences = splitSentences(source);
  const questionTerms = terms(question);
  if (questionTerms.size === 0 || sentences.length === 0) {
    return { answer: 'Not found in the transcript.', engine: 'fallback' };
  }

  const scored = sentences.map((sentence) => {
    const sentenceTerms = terms(sentence);
    let score = 0;
    for (const [term, weight] of questionTerms) score += (sentenceTerms.get(term) || 0) * weight;
    return { sentence, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  if (!best || best.score <= 0) {
    return { answer: 'Not found in the transcript.', engine: 'fallback' };
  }

  const answer = [best.sentence];
  if (second && second.score > 0 && second.score >= best.score * 0.85) answer.push(second.sentence);
  return { answer: answer.join(' '), engine: 'fallback' };
}

async function generateQuestions(transcript, count = 5) {
  const limit = Math.max(1, Math.min(12, Number(count) || 5));
  const source = String(transcript || '').trim();
  if (!source) return { questions: [], engine: 'fallback' };

  const chunks = chunkTranscript(source);
  const perChunk = chunks.length > 1 ? Math.max(1, Math.min(8, limit)) : limit;
  const questions = [];
  const seen = new Set();

  for (const chunk of chunks) {
    if (questions.length >= limit) break;
    try {
      const content = await chat(
        QUESTIONS_SYSTEM,
        `Transcript:\n${chunk}\n\nCreate ${perChunk} questions.`,
        { maxTokens: 1600 }
      );
      const parsed = extractJson(content);
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (questions.length >= limit) break;
        if (typeof item !== 'string') continue;
        const clean = item.trim().slice(0, 1000);
        if (clean.length < 12 || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        questions.push(clean);
      }
    } catch {
      /* Try the next chunk; the deterministic fallback covers the whole transcript. */
    }
  }

  if (questions.length === 0) {
    return { questions: fallbackQuestions(source, limit), engine: 'fallback' };
  }
  return { questions: questions.slice(0, limit), engine: 'llm' };
}

module.exports = {
  answerQuestion,
  generateQuestions,
  summarizeTranscript,
  chunkTranscript,
  mergeSummariesDeterministic,
};