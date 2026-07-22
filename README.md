# Via — personal travel translator (iPhone PWA)

Repo: [intelligentinvestorvalue-bit/TravelTransulator](https://github.com/intelligentinvestorvalue-bit/TravelTransulator)

**Via** is a private, low-cost travel companion for occasional use:

- English → **Spanish** or **Hindi**
- Type or **hold-to-talk** (Groq Whisper)
- Hear translations (device TTS)
- **Phrasebook** saved on your phone
- Light **flashcard** practice from your own phrases

Built as a Progressive Web App so you can **Add to Home Screen** in Safari — no App Store fee.

## Cost (personal use)

| Piece | Typical cost |
|---|---|
| Groq free tier (LLM + Whisper) | **$0** for a few requests/day |
| Hosting (local, or Cloudflare free) | **$0** |
| Apple Developer / App Store | **$0** (not required) |

Get a free key: [console.groq.com/keys](https://console.groq.com/keys)

## Quick start (laptop → iPhone)

```bash
cd via
cp .env.example .env
# paste GROQ_API_KEY=gsk_... into .env

npm start
```

Open `http://localhost:3000` on your computer.

On iPhone (same Wi‑Fi):

1. Find your computer’s LAN IP (`ipconfig getifaddr en0` on Mac, or check Wi‑Fi details).
2. Open `http://YOUR_LAN_IP:3000` in **Safari**.
3. Share → **Add to Home Screen**.

## Deploy for $0 (Cloudflare)

One Worker serves the API **and** the static PWA:

```bash
cp .dev.vars.example .dev.vars   # local worker testing
# put GROQ_API_KEY in .dev.vars

npx wrangler login
npx wrangler secret put GROQ_API_KEY
npm run deploy:worker
```

Then open the `*.workers.dev` URL in Safari → Add to Home Screen.

## Project layout

```text
via/
  web/                 # PWA (HTML/CSS/JS, offline shell via service worker)
  worker/index.js      # /api/translate + /api/transcribe (Groq proxy)
  scripts/dev-server.mjs
  wrangler.toml
  .env.example
```

API keys never ship in the frontend — the Worker / local server proxies Groq.

## Features mapped from the plan

1. **Travel translate** — EN→ES / EN→HI, romanization for Hindi, polite variant, tip  
2. **Voice** — hold mic → Whisper → auto-translate  
3. **Phrasebook** — Food / Directions / Hotel / Small talk / Other (localStorage)  
4. **Learn** — “Daily five” flashcards from saved phrases  
5. **PWA** — installable, caches the app shell; phrasebook works offline  

## Privacy notes

- Audio (when you use the mic) and text are sent to **Groq** for transcription/translation.
- Saved phrases stay **on your device** only.
- For fully local STT later, you can swap Whisper for on-device recognition; this MVP stays free/cloud for simplicity.

## Troubleshooting

- **“Missing GROQ_API_KEY”** — copy `.env.example` → `.env` and restart `npm start`.
- **Mic fails on iPhone** — allow microphone permission; prefer Safari. Typing always works.
- **Hindi voice sounds odd** — iOS voice quality varies by installed voices; romanization is shown so you can still pronounce it.
- **CORS / API errors when opened as a file** — always use `npm start` or the deployed Worker URL, not `file://`.

## License

MIT — personal use encouraged.
