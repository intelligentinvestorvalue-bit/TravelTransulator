/**
 * Via API — friends-only EN ↔ ES translator
 * Shared access code + hard caps to avoid abuse / accidental burn.
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Via-Access",
};

/** In-memory counters (reset on process/worker restart — fine for friends-only). */
const usage = {
  /** @type {Map<string, { count: number, windowStart: number }>} */
  ipMinute: new Map(),
  /** @type {Map<string, { count: number, day: string }>} */
  ipDay: new Map(),
  globalDay: { count: 0, day: "" },
  voiceDay: { count: 0, day: "" },
};

const LIMITS = {
  maxTextChars: 400,
  maxAudioBytes: 1_500_000, // ~1.5MB
  perIpPerMinute: 8,
  perIpPerDay: 80,
  globalPerDay: 200,
  voicePerDay: 40,
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS, ...extraHeaders },
  });
}

function dayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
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
      error:
        "Friends access not configured. Set a strong FRIENDS_ACCESS_CODE (8+ chars) in .env",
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

function bumpCounters(ip, { isVoice }) {
  const now = Date.now();
  const today = dayKey();

  // reset global day buckets
  if (usage.globalDay.day !== today) usage.globalDay = { count: 0, day: today };
  if (usage.voiceDay.day !== today) usage.voiceDay = { count: 0, day: today };

  // per-IP minute
  const min = usage.ipMinute.get(ip) || { count: 0, windowStart: now };
  if (now - min.windowStart > 60_000) {
    min.count = 0;
    min.windowStart = now;
  }
  min.count += 1;
  usage.ipMinute.set(ip, min);

  // per-IP day
  const day = usage.ipDay.get(ip) || { count: 0, day: today };
  if (day.day !== today) {
    day.count = 0;
    day.day = today;
  }
  day.count += 1;
  usage.ipDay.set(ip, day);

  usage.globalDay.count += 1;
  if (isVoice) usage.voiceDay.count += 1;

  if (min.count > LIMITS.perIpPerMinute) {
    return { ok: false, error: "Too many requests. Wait a minute.", status: 429 };
  }
  if (day.count > LIMITS.perIpPerDay) {
    return { ok: false, error: "Daily personal limit reached (friends-only cap).", status: 429 };
  }
  if (usage.globalDay.count > LIMITS.globalPerDay) {
    return { ok: false, error: "Shared daily capacity reached. Try again tomorrow.", status: 429 };
  }
  if (isVoice && usage.voiceDay.count > LIMITS.voicePerDay) {
    return { ok: false, error: "Shared daily voice limit reached.", status: 429 };
  }
  return {
    ok: true,
    remaining: {
      ipDay: Math.max(0, LIMITS.perIpPerDay - day.count),
      globalDay: Math.max(0, LIMITS.globalPerDay - usage.globalDay.count),
      voiceDay: Math.max(0, LIMITS.voicePerDay - usage.voiceDay.count),
    },
  };
}

function normalizePair(sourceLang, targetLang) {
  const s = sourceLang === "es" ? "es" : "en";
  const t = targetLang === "es" ? "es" : "en";
  if (s === t) return null;
  // only EN↔ES allowed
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
  "detected": "${sourceLang}",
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
      max_tokens: 300,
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

function gateApi(request, env, { isVoice = false } = {}) {
  if (checkKillSwitch(env)) {
    return { ok: false, status: 503, error: "API paused by kill switch." };
  }
  const access = checkAccess(request, env);
  if (!access.ok) return access;
  if (!hasValidKey(env)) {
    return {
      ok: false,
      status: 500,
      error: "Missing GROQ_API_KEY on server.",
    };
  }
  const limits = bumpCounters(clientIp(request), { isVoice });
  if (!limits.ok) return limits;
  return { ok: true, remaining: limits.remaining };
}

async function handleRequest(request, env) {
  const url = new URL(request.url);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (url.pathname === "/api/health") {
    return json({
      ok: true,
      app: "via",
      mode: "friends-only",
      pair: ["en", "es"],
      hasKey: hasValidKey(env),
      accessConfigured: accessConfigured(env),
      killSwitch: checkKillSwitch(env),
      limits: LIMITS,
      usageToday: {
        global: usage.globalDay.day === dayKey() ? usage.globalDay.count : 0,
        voice: usage.voiceDay.day === dayKey() ? usage.voiceDay.count : 0,
      },
    });
  }

  if (url.pathname === "/api/unlock" && request.method === "POST") {
    // Validate access code without spending translation quota heavily
    if (checkKillSwitch(env)) return json({ error: "API paused by kill switch." }, 503);
    if (!accessConfigured(env)) {
      return json({ error: "FRIENDS_ACCESS_CODE not configured on server." }, 503);
    }
    const body = await request.json().catch(() => ({}));
    const code = String(body.code || "").trim();
    if (!code || code !== String(env.FRIENDS_ACCESS_CODE).trim()) {
      // tiny IP bump to slow guessing
      bumpCounters(clientIp(request), { isVoice: false });
      return json({ error: "Wrong access code." }, 401);
    }
    return json({ ok: true, pair: ["en", "es"], mode: "friends-only" });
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

    const limits = bumpCounters(clientIp(request), { isVoice: false });
    if (!limits.ok) return json({ error: limits.error }, limits.status);

    try {
      const result = await translateWithGroq(
        env.GROQ_API_KEY,
        text,
        pair.sourceLang,
        pair.targetLang
      );
      return json({ ...result, remaining: limits.remaining });
    } catch (err) {
      return json({ error: err.message || "translate failed" }, 502);
    }
  }

  if (url.pathname === "/api/transcribe" && request.method === "POST") {
    const gate = gateApi(request, env, { isVoice: true });
    if (!gate.ok) return json({ error: gate.error }, gate.status);

    try {
      const form = await request.formData();
      const file = form.get("file") || form.get("audio");
      const language = form.get("language") === "es" ? "es" : "en";
      if (!file || typeof file === "string") {
        return json({ error: "audio file is required" }, 400);
      }
      if (typeof file.size === "number" && file.size > LIMITS.maxAudioBytes) {
        return json({ error: "audio too large" }, 400);
      }
      const result = await transcribeWithGroq(
        env.GROQ_API_KEY,
        file,
        language,
        file.name || "audio.webm"
      );
      return json({ ...result, remaining: gate.remaining });
    } catch (err) {
      return json({ error: err.message || "transcribe failed" }, 502);
    }
  }

  if (env.ASSETS) {
    return env.ASSETS.fetch(request);
  }

  return json(
    {
      error: "not found",
      paths: ["/api/health", "/api/unlock", "/api/translate", "/api/transcribe"],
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
