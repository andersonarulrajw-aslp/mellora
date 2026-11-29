# Mellora

A hands-free voice coach for family members and carers who talk to someone who finds speech hard to follow
(hearing loss, or a language difficulty such as aphasia after stroke or brain injury, or dementia).
**Mellora coaches the speaker, never the listener.** Built for the *India Runs on Voice* hackathon
(theme: Everyday access for all). Interface and spoken nudges in Tamil, English and Hindi.

> Mellora is a communication-coaching prototype. It is not a medical device and gives no diagnosis or clinical score.

## Run it (one command, no keys)

```
docker compose up --build
```

Then open **https://localhost:3000** in Chrome. No `.env`, no API keys, no accounts are needed.
(The microphone only works on `localhost` or an `https://` address, not on a plain `http://` network address.)

Without Docker you can also open `web/index.html` through any static server, e.g. `python3 -m http.server -d web 3000`.

## How it works

1. Tap **Start** (browsers require one tap before the microphone can be used). Mellora says "Let's start" and asks for a mode.
2. Say **"hearing"** or **"language"** (or the Tamil/Hindi words), or tap a mode button. Mellora confirms aloud.
3. Speak normally for 5 seconds so Mellora learns *your* normal loudness.
4. Talk to your listener. Mellora measures pace (words per minute), your loudness against your baseline, room noise,
   sentence length and quick restarts, and gives at most one short spoken nudge every 12 seconds.
5. Say **"Mellora, finish"** or tap **End** for a short summary (time, average pace, share of time with noise, one positive, one tip).

## What is real, what is simulated

| Feature | Status |
|---|---|
| Loudness and room-noise measurement (Web Audio) | Real, approximate (dBFS, not calibrated) |
| Pace, sentence length (browser speech recognition) | Real, depends on browser support for the language |
| Spoken nudges (browser speech synthesis) | Real if the device has a voice for that language; otherwise on-screen text and a chime |
| Voice commands for mode and end | Real, fuzzy matching of accents and misheard words |
| **Simulated demo** button | Scripted, clearly labelled, uses no microphone; for browsers without speech recognition |
| Background wake word | **Not implemented.** Browsers cannot listen in the background reliably, so the first tap is required |

## Known limitations

- Browser speech recognition may send audio to Google or another provider. Mellora itself never records, saves or uploads audio.
- Recognition of Tamil-English or Hindi-English mixed speech is not guaranteed. Mellora counts words and never judges them.
- All thresholds (`web/engine.js`, top of file) are **experimental prototype values, not clinical standards**.
- Not yet validated with people who have hearing loss or language disorders. Any such testing needs ethics approval and informed consent.
- Tamil and Hindi text should be proofread by native speakers.

## Files

- `web/index.html`, `web/style.css`: the screen
- `web/app.js`: microphone, speech recognition, speech output, session flow
- `web/engine.js`: thresholds and the coaching rules
- `web/i18n.js`: all text in Tamil, English and Hindi
- `web/util.js`: small helper functions
- `tests/test.js`: `node tests/test.js` checks the coaching rules
- `Dockerfile`, `docker-compose.yml`: serve the app with nginx on port 3000

## Credits

Written during the hackathon with AI assistance, Claude(prompts dictated with Wispr Flow). Team Brain.
