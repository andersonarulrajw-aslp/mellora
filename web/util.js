/* util.js - small helper functions. Pure code: they work in the browser and in Node (for tests). */

function levenshtein(a, b) {
  // Number of single-letter edits needed to turn word a into word b ("melora" -> "mellora" = 1).
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[n];
}

function isLatin(s) {
  return /^[a-z0-9' -]+$/i.test(s);
}

function normalise(text) {
  return String(text)
    .toLowerCase()
    .replace(/[.,!?;:"'\u201c\u201d\u2018\u2019\u0964]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Fuzzy keyword matching so accents and small mishearings still work.
   Latin keywords: whole-word match allowing 1-2 letter errors.
   Tamil / Hindi script keywords: simple "contains" match. */
function matchKeyword(text, keywords) {
  const norm = normalise(text);
  if (!norm) return false;
  const tokens = norm.split(' ');
  for (const kw of keywords) {
    const k = normalise(kw);
    if (!k) continue;
    if (isLatin(k)) {
      const maxDist = k.length >= 7 ? 2 : k.length >= 4 ? 1 : 0;
      for (const t of tokens) {
        if (levenshtein(t, k) <= maxDist) return true;
      }
    } else if (norm.includes(k)) {
      return true;
    }
  }
  return false;
}

function percentile(values, p) {
  if (!values.length) return NaN;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function median(values) {
  return percentile(values, 50);
}

function rmsToDb(rms) {
  // Loudness in dBFS (0 = loudest the microphone can record, quiet rooms are about -60).
  return rms > 1e-5 ? 20 * Math.log10(rms) : -100;
}

function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

function countWords(text) {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}

function fmtTime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return mm + ':' + ss;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { levenshtein, matchKeyword, percentile, median, rmsToDb, clamp, countWords, fmtTime };
}
