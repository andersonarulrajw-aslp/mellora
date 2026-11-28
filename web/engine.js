/* engine.js - thresholds and the coaching decision logic.
   Pure functions (no microphone, no screen), so they can be tested in Node.

   ALL NUMBERS BELOW ARE EXPERIMENTAL PROTOTYPE VALUES, NOT CLINICAL STANDARDS.
   Change them freely; nothing else in the app needs to change. */

const CONFIG = {
  PACE_MAX_WPM: { hearing: 130, language: 110 }, // speaking pace above this triggers "slower"
  MAX_WORDS_PER_SENTENCE: 8,                       // longer spoken chunks count as "long"
  NOISE_MAX_DBFS: -45,                             // background noise louder than this is "noisy"
  NOISE_SECONDS: 5,                                // ...if it lasts this long
  SHOUT_DB_ABOVE_BASELINE: 10,                     // louder than your own normal voice by this much
  SHOUT_SECONDS: 3,
  QUIET_DB_BELOW_BASELINE: 6,                      // quieter than your own normal voice by this much
  QUIET_SECONDS: 3,
  NUDGE_COOLDOWN_S: 12,                            // at most one nudge every 12 seconds
  MAX_SAME_NUDGE_IN_A_ROW: 3,
  PRAISE_AFTER_S: 30,                              // praise after this long without a problem
  CALIBRATION_S: 5,                                // how long we listen to your normal voice first
  SPEECH_MARGIN_DB: 8,                             // speech must be this far above the noise floor
  MIN_SPEECH_DBFS: -55,
  LONG_SENTENCES_TRIGGER: 2,                       // long chunks needed within 20 s
  QUICK_RESTARTS_TRIGGER: 3,                       // "talked again too soon" events within 30 s
  RESTART_GAP_MIN_MS: 1200,
  RESTART_GAP_MAX_MS: 3000,
  GAUGE_MAX_WPM: 200,
  PACE_WINDOW_MS: 8000,                            // pace uses the last 8 seconds of recognised phrases
  PACE_MIN_WORDS: 4,                               // ignore phrases shorter than this (wild numbers)
  PACE_MIN_MS: 2500,                               // ...or shorter than this many milliseconds
  PACE_HOLD_MS: 6000,                              // keep showing the last pace this long when speech pauses
  SPEECH_BELOW_BASELINE_DB: 12,                    // speech threshold never above (your normal level - 12 dB)
  NOISE_WINDOW_MS: 30000,                          // noise floor = quietest 10% of the last 30 seconds
};

const PROBLEM_KEYS = ['noise', 'fast', 'shout', 'quiet', 'short', 'ideas', 'wait'];

/* Which problems exist right now, most important first.
   s = snapshot of the live measurements (see app.js). mode = 'hearing' or 'language'. */
function candidateNudges(s, mode, cfg) {
  // Too much noise: measurements are unreliable, so only warn about the noise.
  if (s.noisy) return ['noise'];

  const out = [];
  if (s.pace != null && s.pace > cfg.PACE_MAX_WPM[mode]) out.push('fast');
  if (s.shoutSeconds >= cfg.SHOUT_SECONDS) out.push('shout');
  if (s.quietSeconds >= cfg.QUIET_SECONDS) out.push('quiet');
  if (s.longSentences >= cfg.LONG_SENTENCES_TRIGGER) out.push(mode === 'hearing' ? 'short' : 'ideas');
  if (mode === 'language' && s.quickRestarts >= cfg.QUICK_RESTARTS_TRIGGER) out.push('wait');
  return out;
}

/* Returns the key of the nudge to give now, or null for "say nothing". */
function chooseNudge(s, now, mode, cfg) {
  cfg = cfg || CONFIG;
  if (now - s.lastNudgeT < cfg.NUDGE_COOLDOWN_S * 1000) return null; // one nudge per cooldown

  const candidates = candidateNudges(s, mode, cfg);
  for (const key of candidates) {
    if (key === s.lastKey && s.repeat >= cfg.MAX_SAME_NUDGE_IN_A_ROW) continue; // don't nag
    return key;
  }
  if (candidates.length === 0 && s.speakingRecently && now - s.lastProblemT >= cfg.PRAISE_AFTER_S * 1000) {
    return 'praise';
  }
  return null;
}

/* Speaking pace in words per minute from recognised phrases.
   Each segment is { t1, words, ms }: how many words a phrase gained, and over how many milliseconds
   (t1 = when it last changed). Tiny or very short phrases are ignored because they give wild numbers. */
function paceFromSegments(segments, now, cfg) {
  cfg = cfg || CONFIG;
  let words = 0, ms = 0;
  for (const s of segments) {
    if (now - s.t1 > cfg.PACE_WINDOW_MS) continue;
    if (s.words < cfg.PACE_MIN_WORDS || s.ms < cfg.PACE_MIN_MS) continue;
    words += s.words;
    ms += s.ms;
  }
  return words > 0 && ms > 0 ? words / (ms / 60000) : null;
}

/* End-of-session numbers. No scores, no diagnosis. */
function summarise(st) {
  const n = st.paceSamples.length;
  const avgPace = n ? Math.round(st.paceSamples.reduce((a, b) => a + b, 0) / n) : null;
  const noisePct = st.durationMs > 0 ? Math.round((st.noisyMs / st.durationMs) * 100) : 0;
  let weakest = null, most = 0;
  for (const k of PROBLEM_KEYS) {
    const c = st.nudgeCounts[k] || 0;
    if (c > most) { most = c; weakest = k; }
  }
  return { avgPace, noisePct, weakest };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CONFIG, PROBLEM_KEYS, candidateNudges, chooseNudge, paceFromSegments, summarise };
}
