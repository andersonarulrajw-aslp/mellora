// Run with:  node tests/test.js
const assert = require('assert');
const { levenshtein, matchKeyword, percentile, countWords, fmtTime, rmsToDb } = require('../web/util.js');
const { CONFIG, chooseNudge, candidateNudges, paceFromSegments, summarise } = require('../web/engine.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok  -', name); }

const base = { noisy: false, pace: 100, shoutSeconds: 0, quietSeconds: 0, longSentences: 0, quickRestarts: 0,
  lastKey: null, repeat: 0, lastNudgeT: -1e9, lastProblemT: 99000, speakingRecently: true };
const NOW = 100000;

test('levenshtein basics', () => { assert.strictEqual(levenshtein('melora', 'mellora'), 1); assert.strictEqual(levenshtein('a', 'a'), 0); });
test('wake word tolerates mishearing', () => { assert(matchKeyword('hey melora finish', ['mellora'])); assert(!matchKeyword('hello world', ['mellora'])); });
test('end word is not triggered by words that merely contain it', () => { assert(!matchKeyword('my friend is here', ['end'])); });
test('Tamil and Hindi keywords match by substring', () => { assert(matchKeyword('காது', ['காது'])); assert(matchKeyword('मुझे कान की समस्या है', ['कान'])); });
test('percentile and countWords', () => { assert.strictEqual(percentile([1, 2, 3, 4, 5], 50), 3); assert.strictEqual(countWords('  one two  three '), 3); });
test('time and dB helpers', () => { assert.strictEqual(fmtTime(75), '01:15'); assert(Math.abs(rmsToDb(0.1) + 20) < 0.01); assert.strictEqual(rmsToDb(0), -100); });

test('calm speech gives no nudge before praise time', () => {
  assert.strictEqual(chooseNudge({ ...base, lastProblemT: NOW - 5000 }, NOW, 'hearing', CONFIG), null);
});
test('praise after 30 s without a problem', () => {
  assert.strictEqual(chooseNudge({ ...base, lastProblemT: NOW - 31000 }, NOW, 'hearing', CONFIG), 'praise');
});
test('no praise if nobody is speaking', () => {
  assert.strictEqual(chooseNudge({ ...base, lastProblemT: NOW - 31000, speakingRecently: false }, NOW, 'hearing', CONFIG), null);
});
test('pace limit differs by mode', () => {
  const s = { ...base, pace: 120 };
  assert.strictEqual(chooseNudge(s, NOW, 'hearing', CONFIG), null);
  assert.strictEqual(chooseNudge(s, NOW, 'language', CONFIG), 'fast');
});
test('noise suppresses every other nudge', () => {
  assert.deepStrictEqual(candidateNudges({ ...base, noisy: true, pace: 190, shoutSeconds: 9 }, 'hearing', CONFIG), ['noise']);
});
test('priority: pace before shouting before long sentences', () => {
  const s = { ...base, pace: 190, shoutSeconds: 5, longSentences: 3 };
  assert.deepStrictEqual(candidateNudges(s, 'hearing', CONFIG), ['fast', 'shout', 'short']);
});
test('long sentences: "short" in hearing mode, "ideas" in language mode', () => {
  const s = { ...base, longSentences: 2 };
  assert.deepStrictEqual(candidateNudges(s, 'hearing', CONFIG), ['short']);
  assert.deepStrictEqual(candidateNudges(s, 'language', CONFIG), ['ideas']);
});
test('"wait" nudge only in language mode', () => {
  const s = { ...base, quickRestarts: 3 };
  assert.deepStrictEqual(candidateNudges(s, 'hearing', CONFIG), []);
  assert.deepStrictEqual(candidateNudges(s, 'language', CONFIG), ['wait']);
});
test('cooldown: one nudge per 12 s', () => {
  const s = { ...base, pace: 190, lastNudgeT: NOW - 11000 };
  assert.strictEqual(chooseNudge(s, NOW, 'hearing', CONFIG), null);
  assert.strictEqual(chooseNudge({ ...s, lastNudgeT: NOW - 12000 }, NOW, 'hearing', CONFIG), 'fast');
});
test('same nudge at most 3 times in a row, then the next problem is used', () => {
  const s = { ...base, pace: 190, shoutSeconds: 5, lastKey: 'fast', repeat: 3 };
  assert.strictEqual(chooseNudge(s, NOW, 'hearing', CONFIG), 'shout');
  assert.strictEqual(chooseNudge({ ...s, shoutSeconds: 0 }, NOW, 'hearing', CONFIG), null);
});
test('summary: weakest area is the most frequent nudge; no scores', () => {
  const r = summarise({ paceSamples: [100, 120, 140], noisyMs: 15000, durationMs: 60000, nudgeCounts: { fast: 3, shout: 1, praise: 2 } });
  assert.deepStrictEqual(r, { avgPace: 120, noisePct: 25, weakest: 'fast' });
  assert.deepStrictEqual(summarise({ paceSamples: [], noisyMs: 0, durationMs: 0, nudgeCounts: {} }), { avgPace: null, noisePct: 0, weakest: null });
});

test('pace: 6 words over 3 s is 120 words/min', () => {
  assert.strictEqual(Math.round(paceFromSegments([{ t1: 99000, words: 6, ms: 3000 }], NOW, CONFIG)), 120);
});
test('pace: several phrases are combined by total words / total time', () => {
  const segs = [{ t1: 95000, words: 10, ms: 4000 }, { t1: 99000, words: 5, ms: 2500 }];
  assert.strictEqual(Math.round(paceFromSegments(segs, NOW, CONFIG)), Math.round(15 / (6500 / 60000)));
});
test('pace: tiny, very short and old phrases are ignored', () => {
  assert.strictEqual(paceFromSegments([{ t1: 99000, words: 2, ms: 3000 }], NOW, CONFIG), null);   // too few words
  assert.strictEqual(paceFromSegments([{ t1: 99000, words: 6, ms: 1000 }], NOW, CONFIG), null);   // too short
  assert.strictEqual(paceFromSegments([{ t1: 85000, words: 8, ms: 4000 }], NOW, CONFIG), null);   // older than the pace window
  assert.strictEqual(paceFromSegments([], NOW, CONFIG), null);
});

console.log('\n' + passed + ' tests passed');
