const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  chunkTranscript,
  mergeSummariesDeterministic,
} = require('../lib/llm');

const normalize = (value) => String(value).replace(/\s+/g, ' ').trim();

test('chunkTranscript splits long transcripts without losing text', () => {
  const sentences = Array.from({ length: 240 }, (_, index) =>
    `Sentence ${index + 1} discusses topic ${index % 11} with enough detail to fill the chunk.`
  );
  const transcript = sentences.join(' ');
  assert.ok(transcript.length > 12000, 'fixture should exceed the chunk size');

  const chunks = chunkTranscript(transcript);
  assert.ok(chunks.length > 1, 'expected multiple chunks');
  assert.ok(chunks.every((chunk) => chunk.length <= 12001));
  assert.equal(chunks.map(normalize).join(' '), normalize(transcript));
  assert.match(chunks.at(-1), new RegExp(`Sentence ${sentences.length}\\b`));
});

test('chunkTranscript returns one trimmed chunk for short input', () => {
  const transcript = '  A short transcript with one idea.  ';
  assert.deepEqual(chunkTranscript(transcript), ['A short transcript with one idea.']);
});

test('deterministic merge keeps final-chunk items under the list cap', () => {
  const merged = mergeSummariesDeterministic([
    {
      overview: 'Start',
      key_points: Array.from({ length: 20 }, (_, index) => `early point ${index}`),
      action_items: [],
      definitions_formulas: [],
    },
    {
      overview: 'End',
      key_points: ['FINAL_END_MARKER'],
      action_items: [],
      definitions_formulas: [],
    },
  ]);

  assert.ok(merged.key_points.includes('FINAL_END_MARKER'));
  assert.equal(merged.key_points.length, 12);
});