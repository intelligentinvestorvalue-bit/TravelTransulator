# Via — friends-only English ↔ Spanish

Repo: [TravelTransulator](https://github.com/intelligentinvestorvalue-bit/TravelTransulator)

Private PWA for you + a friend. **Not public. Not monetized.**

## What it does

- **Two-way talk:** English → Spanish and Spanish → English
- Hand the phone back and forth (or type)
- Hold-to-talk + auto speak of the translation
- Conversation thread on screen

## Hard limits (burn / abuse protection)

| Guard | Default |
|---|---|
| Access code required | `FRIENDS_ACCESS_CODE` (8+ chars) |
| Kill switch | `API_KILL_SWITCH=1` pauses API |
| Max text | 400 chars |
| Max audio | ~1.5 MB |
| Per IP / minute | 8 |
| Per IP / day | 80 |
| Shared global / day | 200 |
| Shared voice / day | 40 |
| Languages | **EN ↔ ES only** |

Wrong access codes still consume a little IP rate budget (slows guessing).

## Setup (laptop → two iPhones)

```bash
cd TravelTransulator   # or via/
cp .env.example .env
```

Edit `.env`:

```env
GROQ_API_KEY=gsk_...          # https://console.groq.com/keys
FRIENDS_ACCESS_CODE=some-long-shared-secret
API_KILL_SWITCH=0
PORT=3000
```

```bash
npm start
```

1. Open `http://YOUR_LAN_IP:3000` in **Safari** on both phones (same Wi‑Fi)
2. Enter the shared access code
3. Share → **Add to Home Screen**
4. Tap **English → ES** or **Spanish → EN**, then talk or type

## How two-way works

1. You tap **English → ES**, say/type English → friend hears/sees Spanish  
2. Friend taps **Spanish → EN**, says/types Spanish → you hear/see English  
3. Keep alternating; thread stays on the phone for the session  

## Emergency stop

Set in `.env` and restart:

```env
API_KILL_SWITCH=1
```

All translate/transcribe calls return paused until you set it back to `0`.

## Deploy (optional, still friends-only)

Cloudflare Worker free tier:

```bash
cp .dev.vars.example .dev.vars
# fill GROQ_API_KEY + FRIENDS_ACCESS_CODE
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put FRIENDS_ACCESS_CODE
npm run deploy:worker
```

Only share the URL + code with people you trust. Rotate the code if it leaks.

## Not included (on purpose)

- Public signup / App Store billing  
- Hindi (removed for this friends test)  
- BYOK / payments  

## License

MIT — personal / friends use.
