# Deploy Via on Cloudflare Workers (works off Wi‑Fi)

Friends-only English ↔ Spanish PWA with **one shared access code**.
Voice-first caps stay well under Groq’s free Whisper allowance.

## Caps (shared by you + friend)

| Limit | Value | Why |
|---|---|---|
| Voice turns / day | **40** | Whisper is the scarce free resource |
| Voice turns / month | **800** | ~26/day average — free-tier safe |
| Text-only / day | **30** | Backup when mic is awkward |
| Ops / day ceiling | **100** | Extra safety net |
| Clip length | **~12 seconds** | Short utterances, lower audio burn |
| Access | **1 shared code** | Simple for two people |

Groq free Whisper is far higher (~2000 req/day); these app caps are intentionally tighter so you don’t get surprised.

## One-time Cloudflare setup

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com)
2. Install deps / login:

```bash
cd TravelTransulator   # this repo
npx wrangler login
```

3. Create KV for usage counters:

```bash
npm run kv:create
```

Copy the printed **id** into `wrangler.toml` replacing `REPLACE_WITH_KV_NAMESPACE_ID` (both `id` and `preview_id` are fine with the same id for personal use).

4. Set secrets:

```bash
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put FRIENDS_ACCESS_CODE
# optional emergency stop later:
# echo 1 | npx wrangler secret put API_KILL_SWITCH
```

Use one strong shared code (8+ characters). Same code for you and your friend.

5. Deploy:

```bash
npm run deploy:worker
```

Wrangler prints a URL like:

`https://via-friends.<your-subdomain>.workers.dev`

## Use on phones (any network)

1. Open that URL in **Safari** (cellular or any Wi‑Fi)
2. Enter the shared access code
3. Share → **Add to Home Screen**
4. Tap **English → ES** / **Spanish → EN**, hold mic, talk

No laptop / home Wi‑Fi required after deploy.

## Local test (optional)

```bash
cp .env.example .env
# fill GROQ_API_KEY + FRIENDS_ACCESS_CODE
npm start
```

## Kill switch

```bash
echo 1 | npx wrangler secret put API_KILL_SWITCH
```

Set back to `0` the same way to resume.

## Rotate the code

```bash
npx wrangler secret put FRIENDS_ACCESS_CODE
```

Then tell your friend the new code.
