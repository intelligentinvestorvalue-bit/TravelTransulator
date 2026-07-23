/**
 * Via API — friends-only EN ↔ ES on Cloudflare Workers
 * One shared access code · voice-first caps inside Groq free-tier headroom
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Via-Access",
};

/**
 * Voice-first limits (shared by you + friend, one access code).
 * Sized under Groq free Whisper (~2000 req/day) with a monthly ceiling.
 * Each voice turn = 1 Whisper + 1 small LLM call.
 */
const LIMITS = {
  maxTextChars: 280,
  maxAudioBytes: 400_000, // short hold-to-talk clips
  maxRecordSeconds: 12,
  perIpPerMinute: 6,
  perIpPerDay: 50,
  /** Shared voice turns / day (Whisper). */
  voicePerDay: 40,
  /** Shared voice turns / calendar month. */
  voicePerMonth: 800,
  /** Text-only translates / day (no mic). */
  textPerDay: 30,
  /** All translate+voice ops / day (hard ceiling). */
  opsPerDay: 100,
};

/** Local/dev memory fallback when KV is not bound. */
const mem = {
  ipMinute: new Map(),
  day: { key: "", voice: 0, text: 0, ops: 0, ips: new Map() },
  month: { key: "", voice: 0 },
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

function dayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function monthKey(d = new Date()) {
  return d.toISOString().slice(0, 7);
}

function clientIp(request) {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local"
  );
}

function hasValidKey(env) {
  const key = String(env.GROQ_API_KEY || "").trim();
  if (!key) return false;
  if (/your_key_here|changeme|placeholder|example/i.test(key)) return false;
  return key.startsWith("gsk_");
}

function accessConfigured(env) {
  const code = String(env.FRIENDS_ACCESS_CODE || "").trim();
  return code.length >= 8 && !/changeme|password|example|friends123/i.test(code);
}

function checkAccess(request, env) {
  if (!accessConfigured(env)) {
    return {
      ok: false,
      status: 503,
      error: "Set FRIENDS_ACCESS_CODE (8+ chars) as a Worker secret / .env value.",
    };
  }
  const provided = String(request.headers.get("X-Via-Access") || "").trim();
  const expected = String(env.FRIENDS_ACCESS_CODE || "").trim();
  if (!provided || provided !== expected) {
    return { ok: false, status: 401, error: "Friends-only. Enter the access code." };
  }
  return { ok: true };
}

function checkKillSwitch(env) {
  const v = String(env.API_KILL_SWITCH || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "yes";
}

async function kvGetNum(env, key) {
  if (!env.USAGE) return null;
  const raw = await env.USAGE.get(key);
  if (raw == null) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

async function kvPutNum(env, key, value) {
  if (!env.USAGE) return;
  // Expire a bit over a month so keys don't live forever
  await env.USAGE.put(key, String(value), { expirationTtl: 60 * 60 * 24 * 40 });
}

function ensureMemBuckets() {
  const d = dayKey();
  const m = monthKey();
  if (mem.day.key !== d) mem.day = { key: d, voice: 0, text: 0, ops: 0, ips: new Map() };
  if (mem.month.key !== m) mem.month = { key: m, voice: 0 };
}

/**
 * @param {"voice"|"text"} kind
 */
async function consumeQuota(env, ip, kind) {
  const now = Date.now();
  const d = dayKey();
  const m = monthKey();
  ensureMemBuckets();

  // Per-IP minute (memory only — anti-spam)
  const min = mem.ipMinute.get(ip) || { count: 0, windowStart: now };
  if (now - min.windowStart > 60_000) {
    min.count = 0;
    min.windowStart = now;
  }
  min.count += 1;
  mem.ipMinute.set(ip, min);
  if (min.count > LIMITS.perIpPerMinute) {
    return { ok: false, status: 429, error: "Too many requests. Wait a minute." };
  }

  let voiceDay;
  let textDay;
  let opsDay;
  let voiceMonth;
  let ipDay;

  if (env.USAGE) {
    voiceDay = await kvGetNum(env, `voice:${d}`);
    textDay = await kvGetNum(env, `text:${d}`);
    opsDay = await kvGetNum(env, `ops:${d}`);
    voiceMonth = await kvGetNum(env, `voice:${m}`);
    ipDay = await kvGetNum(env, `ip:${d}:${ip}`);
  } else {
    voiceDay = mem.day.voice;
    textDay = mem.day.text;
    opsDay = mem.day.ops;
    voiceMonth = mem.month.voice;
    ipDay = mem.day.ips.get(ip) || 0;
  }

  if (ipDay >= LIMITS.perIpPerDay) {
    return { ok: false, status: 429, error: "Daily device limit reached." };
  }
  if (opsDay >= LIMITS.opsPerDay) {
    return { ok: false, status: 429, error: "Shared daily capacity reached. Try tomorrow." };
  }
  if (kind === "voice") {
    if (voiceDay >= LIMITS.voicePerDay) {
      return {
        ok: false,
        status: 429,
        error: `Shared daily voice limit (${LIMITS.voicePerDay}) reached.`,
      };
    }
    if (voiceMonth >= LIMITS.voicePerMonth) {
      return {
        ok: false,
        status: 429,
        error: `Monthly voice budget (${LIMITS.voicePerMonth}) reached — keeps Groq free-tier safe.`,
      };
    }
  } else if (textDay >= LIMITS.textPerDay) {
    return {
      ok: false,
      status: 429,
      error: `Shared daily text limit (${LIMITS.textPerDay}) reached.`,
    };
  }

  // commit
  ipDay += 1;
  opsDay += 1;
  if (kind === "voice") {
    voiceDay += 1;
    voiceMonth += 1;
  } else {
    textDay += 1;
  }

  if (env.USAGE) {
    await Promise.all([
      kvPutNum(env, `voice:${d}`, voiceDay),
      kvPutNum(env, `text:${d}`, textDay),
      kvPutNum(env, `ops:${d}`, opsDay),
      kvPutNum(env, `voice:${m}`, voiceMonth),
      kvPutNum(env, `ip:${d}:${ip}`, ipDay),
    ]);
  } else {
    mem.day.voice = voiceDay;
    mem.day.text = textDay;
    mem.day.ops = opsDay;
    mem.day.ips.set(ip, ipDay);
    mem.month.voice = voiceMonth;
  }

  return {
    ok: true,
    remaining: {
      voiceDay: Math.max(0, LIMITS.voicePerDay - voiceDay),
      voiceMonth: Math.max(0, LIMITS.voicePerMonth - voiceMonth),
      textDay: Math.max(0, LIMITS.textPerDay - textDay),
      opsDay: Math.max(0, LIMITS.opsPerDay - opsDay),
      ipDay: Math.max(0, LIMITS.perIpPerDay - ipDay),
    },
  };
}

async function readUsageSnapshot(env) {
  const d = dayKey();
  const m = monthKey();
  if (env.USAGE) {
    return {
      voiceDay: await kvGetNum(env, `voice:${d}`),
      textDay: await kvGetNum(env, `text:${d}`),
      opsDay: await kvGetNum(env, `ops:${d}`),
      voiceMonth: await kvGetNum(env, `voice:${m}`),
    };
  }
  ensureMemBuckets();
  return {
    voiceDay: mem.day.voice,
    textDay: mem.day.text,
    opsDay: mem.day.ops,
    voiceMonth: mem.month.voice,
  };
}

function normalizePair(sourceLang, targetLang) {
  const s = sourceLang === "es" ? "es" : "en";
  const t = targetLang === "es" ? "es" : "en";
  if (s === t) return null;
  if (!((s === "en" && t === "es") || (s === "es" && t === "en"))) return null;
  return { sourceLang: s, targetLang: t };
}

function buildTranslatePrompt(text, sourceLang, targetLang) {
  const from = sourceLang === "es" ? "Spanish" : "English";
  const to = targetLang === "es" ? "Spanish" : "English";
  return `You are Via, a compact two-way travel conversation translator for friends.
Translate from ${from} to ${to}.

User said (${from}):
"""${text}"""

Return ONLY valid JSON (no markdown):
{
  "translation": "natural short conversational translation",
  "polite": "one polite alternative if useful, else same as translation"
}

Rules:
- Preserve meaning; keep it natural for face-to-face talk.
- Compact for mobile.
- Do not add explanations outside JSON.`;
}

async function translateWithGroq(apiKey, text, sourceLang, targetLang) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "llama-3.1-8b-instant",
      temperature: 0.2,
      max_tokens: 220,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "You output only compact JSON for a friends-only phone translator.",
        },
        { role: "user", content: buildTranslatePrompt(text, sourceLang, targetLang) },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq chat error ${res.status}: ${errText}`);
  }

  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content || "{}";
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = { translation: raw, polite: "" };
  }

  return {
    translation: String(parsed.translation || "").trim(),
    polite: String(parsed.polite || "").trim(),
    sourceLang,
    targetLang,
    model: data.model || "llama-3.1-8b-instant",
  };
}

async function transcribeWithGroq(apiKey, audioBlob, language, filename = "audio.webm") {
  const form = new FormData();
  form.append("file", audioBlob, filename);
  form.append("model", "whisper-large-v3-turbo");
  form.append("language", language === "es" ? "es" : "en");
  form.append("response_format", "json");

  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq whisper error ${res.status}: ${errText}`);
  }

  const data = await res.json();
  return { text: String(data.text || "").trim(), language };
}

async function handleRequest(request, env) {
  const url = new URL(request.url);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (url.pathname === "/api/health") {
    const usage = await readUsageSnapshot(env);
    return json({
      ok: true,
      app: "via",
      mode: "friends-only-cloud",
      pair: ["en", "es"],
      hasKey: hasValidKey(env),
      accessConfigured: accessConfigured(env),
      killSwitch: checkKillSwitch(env),
      kvBound: Boolean(env.USAGE),
      limits: LIMITS,
      usage,
    });
  }

  if (url.pathname === "/api/unlock" && request.method === "POST") {
    if (checkKillSwitch(env)) return json({ error: "API paused by kill switch." }, 503);
    if (!accessConfigured(env)) {
      return json({ error: "FRIENDS_ACCESS_CODE not configured on server." }, 503);
    }
    const body = await request.json().catch(() => ({}));
    const code = String(body.code || "").trim();
    if (!code || code !== String(env.FRIENDS_ACCESS_CODE).trim()) {
      // light IP minute bump only
      const ip = clientIp(request);
      const now = Date.now();
      const min = mem.ipMinute.get(ip) || { count: 0, windowStart: now };
      if (now - min.windowStart > 60_000) {
        min.count = 0;
        min.windowStart = now;
      }
      min.count += 2;
      mem.ipMinute.set(ip, min);
      return json({ error: "Wrong access code." }, 401);
    }
    const usage = await readUsageSnapshot(env);
    return json({
      ok: true,
      pair: ["en", "es"],
      mode: "friends-only-cloud",
      limits: LIMITS,
      usage,
    });
  }

  if (url.pathname === "/api/translate" && request.method === "POST") {
    if (checkKillSwitch(env)) return json({ error: "API paused by kill switch." }, 503);
    const access = checkAccess(request, env);
    if (!access.ok) return json({ error: access.error }, access.status);

    const body = await request.json().catch(() => ({}));
    const text = String(body.text || "").trim();
    const pair = normalizePair(body.sourceLang, body.targetLang);
    if (!text) return json({ error: "text is required" }, 400);
    if (text.length > LIMITS.maxTextChars) {
      return json({ error: `text too long (max ${LIMITS.maxTextChars})` }, 400);
    }
    if (!pair) return json({ error: "Only English ↔ Spanish is allowed." }, 400);
    if (!hasValidKey(env)) return json({ error: "Missing GROQ_API_KEY on server." }, 500);

    const quota = await consumeQuota(env, clientIp(request), "text");
    if (!quota.ok) return json({ error: quota.error }, quota.status);

    try {
      const result = await translateWithGroq(
        env.GROQ_API_KEY,
        text,
        pair.sourceLang,
        pair.targetLang
      );
      return json({ ...result, remaining: quota.remaining });
    } catch (err) {
      return json({ error: err.message || "translate failed" }, 502);
    }
  }

  // Preferred path for mic use: one quota unit for whisper+translate
  if (url.pathname === "/api/voice-turn" && request.method === "POST") {
    if (checkKillSwitch(env)) return json({ error: "API paused by kill switch." }, 503);
    const access = checkAccess(request, env);
    if (!access.ok) return json({ error: access.error }, access.status);
    if (!hasValidKey(env)) return json({ error: "Missing GROQ_API_KEY on server." }, 500);

    try {
      const form = await request.formData();
      const file = form.get("file") || form.get("audio");
      const language = form.get("language") === "es" ? "es" : "en";
      const targetLang = language === "es" ? "en" : "es";
      if (!file || typeof file === "string") {
        return json({ error: "audio file is required" }, 400);
      }
      if (typeof file.size === "number" && file.size > LIMITS.maxAudioBytes) {
        return json({ error: "audio too large — keep clips under ~12 seconds" }, 400);
      }

      const quota = await consumeQuota(env, clientIp(request), "voice");
      if (!quota.ok) return json({ error: quota.error }, quota.status);

      const heard = await transcribeWithGroq(
        env.GROQ_API_KEY,
        file,
        language,
        file.name || "audio.webm"
      );
      if (!heard.text) {
        return json({ error: "Couldn’t hear that — try again", remaining: quota.remaining }, 400);
      }

      const translated = await translateWithGroq(
        env.GROQ_API_KEY,
        heard.text,
        language,
        targetLang
      );

      return json({
        source: heard.text,
        translation: translated.translation,
        polite: translated.polite,
        sourceLang: language,
        targetLang,
        remaining: quota.remaining,
      });
    } catch (err) {
      return json({ error: err.message || "voice turn failed" }, 502);
    }
  }

  if (env.ASSETS) {
    return env.ASSETS.fetch(request);
  }

  return json(
    {
      error: "not found",
      paths: ["/api/health", "/api/unlock", "/api/translate", "/api/voice-turn"],
    },
    404
  );
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      return json({ error: err.message || "server error" }, 500);
    }
  },
};
