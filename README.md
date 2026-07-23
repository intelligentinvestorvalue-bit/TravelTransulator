# Via — friends-only English ↔ Spanish (Cloudflare)

Repo: [TravelTransulator](https://github.com/intelligentinvestorvalue-bit/TravelTransulator)

Private PWA for you + one friend. **One access code. Voice-first. Works on cellular.**

## Caps (shared)

- **40 voice turns / day**
- **800 voice turns / month** (keeps you inside Groq free-tier headroom)
- **30 text translates / day**
- **~12s** max hold-to-talk clip
- Kill switch + rate limits

## Quick paths

- **Anywhere (recommended):** see **[DEPLOY.md](./DEPLOY.md)** → Cloudflare Workers  
- **Same Wi‑Fi only:** `npm start` on your laptop

## Local

```bash
cp .env.example .env
# GROQ_API_KEY=...
# FRIENDS_ACCESS_CODE=...
npm start
```

## License

MIT — personal / friends use.
