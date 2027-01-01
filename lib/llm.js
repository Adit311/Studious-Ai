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

async function summarizeTranscript(transcript) {
  try {
    const content = await chat(
      SUMMARY_SYSTEM,
      `Transcript:\n${String(transcript || '').slice(0, 60000)}`,
      { maxTokens: 2500 }
    );
    const summary = normalizeSummary(extractJson(content));
    if (summary) return summary;
  } catch {
    /* Fall back to the deterministic extractive summary. */
  }
  return extractiveSummary(transcript);
}

async function answerQuestion(transcript, question) {
  try {
    const answer = await chat(
      QA_SYSTEM,
      `Transcript:\n${String(transcript || '').slice(0, 60000)}\n\nQuestion: ${question}`,
      { maxTokens: 800 }
    );
    const value = String(answer || '').trim();
    if (value) return { answer: value, engine: 'llm' };
  } catch {
    /* Fall through to transcript retrieval. */
  }

  const sentences = splitSentences(transcript);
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
  try {
    const content = await chat(
      QUESTIONS_SYSTEM,
      `Transcript:\n${String(transcript || '').slice(0, 60000)}\n\nCreate ${limit} questions.`,
      { maxTokens: 1600 }
    );
    const parsed = extractJson(content);
    if (Array.isArray(parsed)) {
      const questions = parsed
        .filter((item) => typeof item === 'string' && item.trim())
        .map((item) => item.trim().slice(0, 1000))
        .slice(0, limit);
      if (questions.length > 0) return { questions, engine: 'llm' };
    }
  } catch {
    /* Fall through to deterministic questions. */
  }
  return { questions: fallbackQuestions(transcript, limit), engine: 'fallback' };
}

module.exports = { answerQuestion, generateQuestions, summarizeTranscript };