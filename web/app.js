/* app.js - connects the browser (microphone, speech recognition, speech output, screen)
   to the coaching logic in engine.js. Mellora coaches the SPEAKER, never the listener.
   Nothing is recorded or saved: audio is only measured live, and numbers are kept in memory. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const LANG_CODES = { en: 'en-IN', ta: 'ta-IN', hi: 'hi-IN' };
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const TICK_MS = 100;
  const REDUCE_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Scripted timeline for the clearly-labelled SIMULATED DEMO (no microphone needed).
  const SIM_SCRIPT = [
    { secs: 4 },                       // calm
    { secs: 7, pace: 165 },            // too fast
    { secs: 7, shout: true },          // too loud
    { secs: 7, noisy: true },          // noisy room
    { secs: 7, longSentences: 3 },     // long sentences
    { secs: 7, quickRestarts: 3 },     // talking again too soon (language mode)
    { secs: 8 },                       // calm again -> praise
  ];
  const SIM_CONFIG = Object.assign({}, CONFIG, { NUDGE_COOLDOWN_S: 6, PRAISE_AFTER_S: 6 });

  // ---------- state ----------
  const S = {
    lang: 'en', mode: 'hearing', phase: 'idle', sim: false,
    stream: null, ctx: null, analyser: null, buf: null,
    rec: null, recWanted: false,
    speaking: false, ttsBusyUntil: 0,
    timer: null, askTimer: null, askTries: 0, lastTick: 0, evalMs: 0,
    needle: 180, recId: 0,
  };
  let X; // data for the current session

  function resetSession() {
    X = {
      frames: [], speakLog: [], segMap: {}, segList: [], lastResultT: 0, paceT: 0, calibrated: false,
      longLog: [], restartLog: [], paceSamples: [], nudgeCounts: {},
      noiseFloor: -90, noisySince: null, shoutSince: null, quietSince: null,
      lastSpeechT: 0, lastSpeechEndT: 0, wasSpeaking: false, speakingNow: false,
      baseline: -30, calibFrames: [], calibActive: false, calibStart: 0, calibRetried: false,
      startT: 0, endT: 0, noisyMs: 0, lastPaceSampleT: 0, simStart: 0,
      lastNudge: { key: null, t: -1e9, repeat: 0 }, lastProblemT: 0,
      M: { pace: null, levelDb: -90, shoutSeconds: 0, quietSeconds: 0, noisy: false, longSentences: 0, quickRestarts: 0 },
    };
  }
  resetSession();

  const tr = () => T[S.lang];

  // ---------- screen ----------
  function notice(text) { $('notice').textContent = text || ''; }

  function showNudge(text, kind) {
    const prefix = kind === 'alert' || kind === 'warn' ? '\u26A0 ' : kind === 'good' ? '\u2713 ' : '';
    $('nudge').textContent = prefix + text;
    $('nudge').dataset.kind = kind || 'info';
  }

  function nudgeKind(key) {
    if (key === 'noise' || key === 'shout') return 'alert';
    if (key === 'praise') return 'good';
    return 'warn';
  }

  function paceAngle(wpm) {
    return 180 - clamp(wpm, 0, CONFIG.GAUGE_MAX_WPM) / CONFIG.GAUGE_MAX_WPM * 180;
  }

  function arc(cx, cy, r, a0, a1) {
    const pt = (a) => [cx + r * Math.cos(a * Math.PI / 180), cy - r * Math.sin(a * Math.PI / 180)];
    const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
    const large = Math.abs(a0 - a1) > 180 ? 1 : 0;
    return 'M ' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + x1.toFixed(1) + ' ' + y1.toFixed(1);
  }

  function drawGauge() {
    const limit = CONFIG.PACE_MAX_WPM[S.mode];
    $('gaugeArcs').innerHTML =
      '<path class="track" d="' + arc(150, 150, 120, 180, 0.01) + '"/>' +
      '<path class="calm" d="' + arc(150, 150, 120, 180, paceAngle(limit)) + '"/>';
    $('calmText').textContent = tr().calmZone.replace('{n}', limit);
  }

  function setNeedle(angle) {
    const rad = angle * Math.PI / 180;
    $('needle').setAttribute('x2', (150 + 105 * Math.cos(rad)).toFixed(1));
    $('needle').setAttribute('y2', (150 - 105 * Math.sin(rad)).toFixed(1));
  }

  function updateStatus() {
    const t = tr();
    const noisy = S.phase === 'coaching' && X.M.noisy;
    const key = noisy ? 'noisy' : S.phase;
    const icons = { idle: '\u25CF', ask: '?', calibrating: '\u25D4', coaching: '\u25C9', noisy: '\u26A0', ended: '\u25A0' };
    $('statusIcon').textContent = icons[key];
    $('statusText').textContent = t.status[key];
    const badge = $('simBadge');
    badge.hidden = !(S.sim && S.phase !== 'idle');
    badge.textContent = t.errors.simulated;
  }

  function updateButtons() {
    const running = S.phase !== 'idle' && S.phase !== 'ended';
    $('btnMain').textContent = running ? tr().end : tr().start;
    $('btnMain').classList.toggle('running', running);
    $('btnDemo').hidden = running;
  }

  function render() {
    const t = tr();
    document.documentElement.lang = S.lang;
    $('tagline').textContent = t.tagline;
    $('modeHearingLabel').textContent = t.modeHearing; $('modeHearingSub').textContent = t.modeHearingSub;
    $('modeLanguageLabel').textContent = t.modeLanguage; $('modeLanguageSub').textContent = t.modeLanguageSub;
    $('btnDemo').textContent = t.demo;
    $('paceUnit').textContent = t.paceUnit;
    $('lblLoud').textContent = t.loudness; $('lblNoise').textContent = t.noise; $('lblTime').textContent = t.time;
    $('disclosure').textContent = t.disclosure;
    document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === S.lang)));
    document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === S.mode)));
    drawGauge();
    updateStatus();
    updateButtons();
    if (S.phase === 'idle') showNudge(t.idleNudge, 'info');
    if (!SR) notice(t.errors.asr);
  }

  function updateUi(now) {
    const M = X.M, t = tr();
    const live = S.phase === 'coaching';
    const pace = live && !M.noisy && M.pace != null ? M.pace : null;
    const target = paceAngle(pace == null ? 0 : pace);
    S.needle += (target - S.needle) * (REDUCE_MOTION ? 1 : 0.25);
    setNeedle(S.needle);
    $('paceVal').textContent = pace == null ? '\u2014' : String(Math.round(pace));

    // loudness bar (dBFS -60..-10) with a marker at your own baseline
    const pos = (db) => clamp((db + 60) / 50, 0, 1) * 100;
    $('loudFill').style.width = (live && X.speakingNow ? pos(M.levelDb) : 0) + '%';
    $('loudMark').style.left = pos(X.baseline) + '%';
    let loud = '\u2014';
    if (live && X.speakingNow && !M.noisy) {
      const rel = M.levelDb - X.baseline;
      loud = rel > CONFIG.SHOUT_DB_ABOVE_BASELINE ? t.loudLoud : rel < -CONFIG.QUIET_DB_BELOW_BASELINE ? t.loudQuiet : t.loudOk;
    }
    $('loudState').textContent = loud;

    const high = S.sim ? M.noisy : X.noiseFloor > CONFIG.NOISE_MAX_DBFS;
    $('noiseState').textContent = (high ? '\u26A0 ' + t.noiseHigh : '\u2713 ' + t.noiseLow);
    $('timeVal').textContent = fmtTime(live ? (now - X.startT) / 1000 : 0);
    updateStatus();
  }

  // ---------- speaking out loud ----------
  const isTtsBusy = () => S.speaking || Date.now() < S.ttsBusyUntil;

  function pickVoice(lang) {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    const l = lang.toLowerCase();
    return voices.find((v) => v.lang.replace('_', '-').toLowerCase() === l) ||
           voices.find((v) => v.lang.toLowerCase().startsWith(l.slice(0, 2))) || null;
  }

  function chime() {
    try {
      const ctx = S.ctx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = 660; gain.gain.value = 0.08;
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.15);
    } catch (e) { /* no sound available: the screen still shows the nudge */ }
  }

  function speak(text, onDone) {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      S.speaking = false;
      S.ttsBusyUntil = Date.now() + 700; // ignore the app's own voice in the microphone for a moment
      if (onDone) onDone();
    };
    const voice = text ? pickVoice(LANG_CODES[S.lang]) : null;
    if (!voice) {
      if (text) { notice(tr().errors.tts); chime(); }
      setTimeout(finish, 600);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice; u.lang = voice.lang; u.rate = 0.9;
      u.onend = finish; u.onerror = finish;
      S.speaking = true;
      setTimeout(() => window.speechSynthesis.speak(u), 60);
      setTimeout(finish, 3000 + text.length * 120); // safety net if the browser never fires "end"
    } catch (e) { finish(); }
  }

  // ---------- microphone loudness ----------
  async function setupAudio() {
    S.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
    });
    S.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (S.ctx.state === 'suspended') await S.ctx.resume();
    const src = S.ctx.createMediaStreamSource(S.stream);
    S.analyser = S.ctx.createAnalyser();
    S.analyser.fftSize = 2048;
    src.connect(S.analyser);
    S.buf = new Float32Array(S.analyser.fftSize);
  }

  function releaseAudio() {
    if (S.stream) S.stream.getTracks().forEach((tk) => tk.stop());
    if (S.ctx) { try { S.ctx.close(); } catch (e) { /* already closed */ } }
    S.stream = null; S.ctx = null; S.analyser = null;
  }

  function analyse(now) {
    S.analyser.getFloatTimeDomainData(S.buf);
    let sum = 0;
    for (let i = 0; i < S.buf.length; i++) sum += S.buf[i] * S.buf[i];
    const db = rmsToDb(Math.sqrt(sum / S.buf.length));

    // Noise floor = the quietest 10% of the last 30 seconds.
    const recent = X.frames.filter((f) => now - f.t <= CONFIG.NOISE_WINDOW_MS).map((f) => f.db);
    if (recent.length > 20) X.noiseFloor = percentile(recent, 10);
    let threshold = Math.max(X.noiseFloor + CONFIG.SPEECH_MARGIN_DB, CONFIG.MIN_SPEECH_DBFS);
    // Once we know your normal voice level, never let continuous talking push the threshold above it.
    if (X.calibrated) threshold = Math.min(threshold, X.baseline - CONFIG.SPEECH_BELOW_BASELINE_DB);
    const speaking = db > threshold && !isTtsBusy();

    X.frames.push({ t: now, db, speaking });
    while (X.frames.length && now - X.frames[0].t > 30000) X.frames.shift();

    if (speaking) { X.lastSpeechT = now; X.speakLog.push(now); }
    X.speakingNow = now - X.lastSpeechT < 300;
    if (X.speakingNow && !X.wasSpeaking) {
      const gap = now - X.lastSpeechEndT;
      if (S.phase === 'coaching' && gap >= CONFIG.RESTART_GAP_MIN_MS && gap <= CONFIG.RESTART_GAP_MAX_MS) X.restartLog.push(now);
    }
    if (!X.speakingNow && X.wasSpeaking) X.lastSpeechEndT = X.lastSpeechT;
    X.wasSpeaking = X.speakingNow;

    // Your own loudness over the last 3 seconds of speech.
    const mine = X.frames.filter((f) => f.speaking && now - f.t <= 3000).map((f) => f.db);
    if (mine.length >= 5) X.M.levelDb = percentile(mine, 80);
    X.M.noiseFloor = X.noiseFloor;
  }

  // ---------- calibration ----------
  function beginCalibration() {
    if (S.phase !== 'calibrating') return;
    X.calibFrames = []; X.calibStart = Date.now(); X.calibActive = true;
  }

  function calibrate(now) {
    if (!X.calibActive) return;
    const last = X.frames[X.frames.length - 1];
    if (last && last.speaking) X.calibFrames.push(last.db);
    if (now - X.calibStart < CONFIG.CALIBRATION_S * 1000) return;
    X.calibActive = false;
    if (X.calibFrames.length >= 15) {
      X.baseline = median(X.calibFrames);
      X.calibrated = true;
      startCoaching();
    } else if (!X.calibRetried) {
      X.calibRetried = true;
      speak(tr().sayCalibrate, beginCalibration);
    } else {
      notice(tr().errors.baseline);
      X.baseline = -30;
      X.calibrated = true;
      startCoaching();
    }
  }

  function startCoaching() {
    const now = Date.now();
    X.startT = now; X.lastProblemT = now; X.lastPaceSampleT = now;
    X.segMap = {}; X.segList = []; X.longLog = []; X.restartLog = []; X.speakLog = []; X.lastResultT = now; X.paceT = now;
    showNudge(tr().sayReady, 'info');
    speak(tr().sayReady, () => { if (S.phase === 'calibrating') setPhase('coaching'); });
  }

  // ---------- live coaching ----------
  // Turn one recognised phrase into "words added" over "milliseconds". While a phrase is still being
  // recognised, the words keep growing, which tells us the real speed. If the browser only gives the
  // finished phrase, fall back to the speaking time measured by the microphone.
  function segmentToPace(s) {
    if (s.n - s.n0 >= 1 && s.t1 - s.t0 >= 1000) return { t1: s.t1, words: s.n - s.n0, ms: s.t1 - s.t0 };
    if (s.audioMs > 0) return { t1: s.t1, words: s.n, ms: s.audioMs };
    return null;
  }

  function coachStep(now, dt) {
    const M = X.M;
    const win = 20000;
    const p = paceFromSegments(X.segList.map(segmentToPace).filter(Boolean), now, CONFIG);
    if (p != null) { M.pace = p; X.paceT = now; }
    else if (now - X.paceT > CONFIG.PACE_HOLD_MS) M.pace = null; // pause in speech: keep the last reading briefly
    M.longSentences = X.longLog.filter((t) => now - t <= win).length;
    M.quickRestarts = X.restartLog.filter((t) => now - t <= 30000).length;

    // loud / quiet for long enough
    const rel = M.levelDb - X.baseline;
    const speakingNow = X.speakingNow;
    if (speakingNow && rel > CONFIG.SHOUT_DB_ABOVE_BASELINE) { X.shoutSince = X.shoutSince || now; } else if (!speakingNow || rel <= CONFIG.SHOUT_DB_ABOVE_BASELINE) { X.shoutSince = null; }
    if (speakingNow && rel < -CONFIG.QUIET_DB_BELOW_BASELINE) { X.quietSince = X.quietSince || now; } else { X.quietSince = null; }
    M.shoutSeconds = X.shoutSince ? (now - X.shoutSince) / 1000 : 0;
    M.quietSeconds = X.quietSince ? (now - X.quietSince) / 1000 : 0;

    // noisy room for long enough
    if (X.noiseFloor > CONFIG.NOISE_MAX_DBFS) { X.noisySince = X.noisySince || now; } else { X.noisySince = null; }
    M.noisy = X.noisySince !== null && now - X.noisySince >= CONFIG.NOISE_SECONDS * 1000;

    // keep the logs short
    X.segList = X.segList.filter((s) => now - s.t1 <= 60000);
    for (const k of Object.keys(X.segMap)) if (now - X.segMap[k].t1 > 60000) delete X.segMap[k];
    X.speakLog = X.speakLog.filter((t) => now - t <= 60000);
    bookkeeping(now, dt);
  }

  function bookkeeping(now, dt) {
    const M = X.M;
    if (M.noisy) X.noisyMs += dt;
    if (now - X.lastPaceSampleT >= 5000) {
      X.lastPaceSampleT = now;
      if (M.pace != null && !M.noisy) X.paceSamples.push(M.pace);
    }
  }

  function evaluate(now) {
    if (S.phase !== 'coaching' || isTtsBusy()) return;
    const M = X.M;
    const key = chooseNudge({
      noisy: M.noisy, pace: M.pace, shoutSeconds: M.shoutSeconds, quietSeconds: M.quietSeconds,
      longSentences: M.longSentences, quickRestarts: M.quickRestarts,
      lastKey: X.lastNudge.key, repeat: X.lastNudge.repeat, lastNudgeT: X.lastNudge.t, lastProblemT: X.lastProblemT,
      speakingRecently: S.sim || now - X.lastSpeechT < 5000,
    }, now, S.mode, S.sim ? SIM_CONFIG : CONFIG);
    if (key) deliver(key, now);
  }

  function deliver(key, now) {
    const text = tr().nudges[key];
    X.lastNudge = { key, t: now, repeat: key === X.lastNudge.key ? X.lastNudge.repeat + 1 : 1 };
    X.lastProblemT = now;
    X.nudgeCounts[key] = (X.nudgeCounts[key] || 0) + 1;
    showNudge(text, nudgeKind(key));
    speak(text);
  }

  // ---------- speech recognition ----------
  function onResult(e) {
    if (isTtsBusy()) return; // ignore the app's own voice
    const now = Date.now();
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      const text = res[0].transcript || '';
      if (S.phase === 'ask' && pickModeFromWords(text)) return;
      if (S.phase === 'coaching' && matchKeyword(text, KEYWORDS.wake) && matchKeyword(text, KEYWORDS.end)) {
        endSession();
        return;
      }
      if (S.phase === 'coaching') {
        const n = countWords(text);
        const key = S.recId + ':' + i; // one record per phrase, so a phrase is never counted twice
        let seg = X.segMap[key];
        if (!seg) {
          const audioMs = clamp(X.speakLog.filter((t) => t > X.lastResultT).length * TICK_MS, 0, 10000);
          seg = X.segMap[key] = { t0: now, t1: now, n0: n, n: n, audioMs, counted: false };
          X.segList.push(seg);
        } else if (n !== seg.n) {
          seg.n = n; seg.t1 = now;
        }
        X.lastResultT = now;
        if (res.isFinal && n > CONFIG.MAX_WORDS_PER_SENTENCE && !seg.counted) { X.longLog.push(now); seg.counted = true; }
      }
    }
  }

  function startRecognition() {
    S.recWanted = true;
    if (!S.rec) {
      const r = new SR();
      r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
      r.onresult = onResult;
      r.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { S.recWanted = false; notice(tr().errors.mic); }
        else if (e.error === 'network') notice(tr().errors.network);
        else if (e.error === 'language-not-supported') notice(tr().errors.asrLang);
      };
      r.onend = () => { // Chrome stops listening every so often: restart safely
        if (!S.recWanted) return;
        setTimeout(() => { try { r.lang = LANG_CODES[S.lang]; S.recId += 1; r.start(); } catch (err) { /* already running */ } }, 300);
      };
      S.rec = r;
    }
    try { S.rec.lang = LANG_CODES[S.lang]; S.recId += 1; S.rec.start(); } catch (err) { /* already running */ }
  }

  function stopRecognition() {
    S.recWanted = false;
    try { if (S.rec) S.rec.abort(); } catch (err) { /* nothing to stop */ }
  }

  // ---------- session flow ----------
  function setPhase(p) { S.phase = p; updateStatus(); updateButtons(); }

  function pickModeFromWords(text) {
    if (matchKeyword(text, KEYWORDS.hearing)) { selectMode('hearing'); return true; }
    if (matchKeyword(text, KEYWORDS.language)) { selectMode('language'); return true; }
    return false;
  }

  function selectMode(mode) {
    clearTimeout(S.askTimer);
    S.mode = mode;
    render();
    setPhase('calibrating');
    const t = tr();
    const line = (mode === 'hearing' ? t.sayHearing : t.sayLanguage) + ' ' + t.sayCalibrate;
    showNudge(t.sayCalibrate, 'info');
    speak(line, beginCalibration);
  }

  function armAskTimer() {
    clearTimeout(S.askTimer);
    if (S.phase !== 'ask') return;
    S.askTimer = setTimeout(() => {
      if (S.phase !== 'ask') return;
      S.askTries += 1;
      if (S.askTries <= 2) { notice(tr().sayAgain); speak(tr().sayAgain, armAskTimer); }
    }, 8000); // if nothing is understood, the two mode buttons stay on screen as the manual fallback
  }

  async function startSession() {
    if (!SR) { notice(tr().errors.asr); $('btnDemo').classList.add('emphasis'); return; }
    resetSession();
    S.sim = false; S.askTries = 0;
    notice(''); $('summary').hidden = true;
    try { await setupAudio(); } catch (err) { notice(tr().errors.mic); return; }
    startRecognition();
    setPhase('ask');
    showNudge(tr().sayAskMode, 'info');
    speak(tr().sayStart + ' ' + tr().sayAskMode, armAskTimer);
  }

  function startSim() {
    resetSession();
    S.sim = true;
    notice(''); $('summary').hidden = true;
    const now = Date.now();
    X.startT = now; X.simStart = now; X.lastProblemT = now; X.lastPaceSampleT = now;
    setPhase('coaching');
    showNudge(tr().errors.simulated, 'info');
  }

  function simStep(now, dt) {
    const el = (now - X.simStart) / 1000;
    let acc = 0, phase = null, phaseStart = 0;
    for (const p of SIM_SCRIPT) {
      if (el < acc + p.secs) { phase = p; phaseStart = acc; break; }
      acc += p.secs;
    }
    if (!phase) { endSession(); return; }
    const M = X.M;
    M.pace = (phase.pace || 105) + Math.sin(el * 2) * 5;
    M.shoutSeconds = phase.shout ? el - phaseStart : 0;
    M.quietSeconds = 0;
    M.levelDb = X.baseline + (phase.shout ? 12 : Math.sin(el) * 1.5);
    M.noisy = !!phase.noisy;
    M.longSentences = phase.longSentences || 0;
    M.quickRestarts = phase.quickRestarts || 0;
    X.lastSpeechT = now; X.speakingNow = true;
    bookkeeping(now, dt);
  }

  function endSession() {
    if (S.phase === 'idle' || S.phase === 'ended') return;
    X.endT = Date.now();
    clearTimeout(S.askTimer);
    stopRecognition();
    releaseAudio();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    S.speaking = false;
    X.speakingNow = false; X.M.noisy = false;
    const coached = X.startT > 0;
    setPhase('ended');
    if (coached) showSummary(); else showNudge(tr().sayEnded, 'info');
  }

  function showSummary() {
    const t = tr();
    const r = summarise({ paceSamples: X.paceSamples, noisyMs: X.noisyMs, durationMs: X.endT - X.startT, nudgeCounts: X.nudgeCounts });
    const posKey = !r.weakest ? 'posClear' : r.noisePct <= 20 ? 'posQuiet' : 'posKept';
    const tip = r.weakest ? t.nudges[r.weakest] : t.tipNone;
    $('sumTitle').textContent = t.summary.title;
    $('sumDurL').textContent = t.summary.duration;   $('sumDur').textContent = fmtTime((X.endT - X.startT) / 1000);
    $('sumPaceL').textContent = t.summary.avgPace;   $('sumPace').textContent = r.avgPace == null ? '\u2014' : '~' + r.avgPace + ' ' + t.paceUnit;
    $('sumNoiseL').textContent = t.summary.noise;    $('sumNoise').textContent = '~' + r.noisePct + '%';
    $('sumGoodL').textContent = t.summary.good;      $('sumGood').textContent = t.positives[posKey];
    $('sumNextL').textContent = t.summary.next;      $('sumNext').textContent = tip;
    $('summary').hidden = false;
    showNudge(t.sayEnded, 'info');
    speak([t.sayEnded, t.positives[posKey], tip].join(' '));
  }

  // ---------- main loop ----------
  function tick() {
    const now = Date.now();
    const dt = S.lastTick ? now - S.lastTick : TICK_MS;
    S.lastTick = now;
    if (S.sim) {
      if (S.phase === 'coaching') simStep(now, dt);
    } else if (S.analyser) {
      analyse(now);
      if (S.phase === 'calibrating') calibrate(now);
      if (S.phase === 'coaching') coachStep(now, dt);
    }
    S.evalMs += dt;
    if (S.evalMs >= 500) { S.evalMs = 0; evaluate(now); }
    updateUi(now);
  }

  // ---------- buttons ----------
  document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => {
    S.lang = b.dataset.lang;
    render();
    if (S.recWanted && S.rec) { try { S.rec.abort(); } catch (err) { /* restarts itself in the new language */ } }
  }));

  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    if (S.phase === 'ask') selectMode(b.dataset.mode);
    else if (S.phase === 'idle' || S.phase === 'ended') { S.mode = b.dataset.mode; render(); }
  }));

  $('btnMain').addEventListener('click', () => {
    if (S.phase === 'idle' || S.phase === 'ended') startSession(); else endSession();
  });
  $('btnDemo').addEventListener('click', startSim);

  // ---------- go ----------
  if ('speechSynthesis' in window) window.speechSynthesis.getVoices(); // warm up the voice list
  render();
  S.timer = setInterval(tick, TICK_MS);
})();
