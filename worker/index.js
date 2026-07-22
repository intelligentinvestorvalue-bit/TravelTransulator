/**
 * Via API — Cloudflare Worker
 * Proxies Groq (Whisper + LLM) so API keys stay off the phone.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const LANGS = {
  es: { name: "Spanish", code: "es" },
  hi: { name: "Hindi", code: "hi" },
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

function hasValidKey(env) {
  const key = String(env.GROQ_API_KEY || "").trim();
  if (!key) return false;
  if (/your_key_here|changeme|placeholder|example/i.test(key)) return false;
  return key.startsWith("gsk_");
}

function buildTranslatePrompt(text, target) {
  const lang = LANGS[target] || LANGS.es;
  const hindiExtra =
    target === "hi"
      ? `\n2) Romanization (ASCII, easy to pronounce)\n3) Brief word-by-word gloss`
      : `\n2) Brief word-by-word gloss (optional, short)`;

  return `You are Via, a compact travel translator + tutor for a phone app.
Source language: English
Target language: ${lang.name}

User said:
"""${text}"""

Return ONLY valid JSON (no markdown) with this shape:
{
  "translation": "natural short travel translation",
  "romanization": "${target === "hi" ? "latin pronunciation guide" : ""}",
  "gloss": "very short gloss",
  "polite": "one polite alternative (or same if already polite)",
  "tip": "one short usage tip for a traveler"
}

Rules:
- Keep translation natural and useful for travel (restaurants, transit, hotels).
- Be compact for mobile screens.
- ${target === "hi" ? "Always include romanization." : "Leave romanization empty."}
- Do not invent meaning; if input is unclear, translate best effort and note in tip.`;
}

async function translateWithGroq(apiKey, text, target) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "llama-3.1-8b-instant",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "You output only compact JSON for a travel phone app.",
        },
        { role: "user", content: buildTranslatePrompt(text, target) },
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
    parsed = { translation: raw, romanization: "", gloss: "", polite: "", tip: "" };
  }

  return {
    translation: String(parsed.translation || "").trim(),
    romanization: String(parsed.romanization || "").trim(),
    gloss: String(parsed.gloss || "").trim(),
    polite: String(parsed.polite || "").trim(),
    tip: String(parsed.tip || "").trim(),
    target,
    model: data.model || "llama-3.1-8b-instant",
  };
}

async function transcribeWithGroq(apiKey, audioBlob, filename = "audio.webm") {
  const form = new FormData();
  form.append("file", audioBlob, filename);
  form.append("model", "whisper-large-v3-turbo");
  form.append("language", "en");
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
  return { text: String(data.text || "").trim() };
}

async function handleRequest(request, env) {
  const url = new URL(request.url);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }

  if (url.pathname === "/api/health") {
    return json({
      ok: true,
      app: "via",
      hasKey: hasValidKey(env),
      targets: Object.keys(LANGS),
    });
  }

  if (!hasValidKey(env)) {
    return json(
      {
        error:
          "Missing GROQ_API_KEY. Add a real key to .env (local) or `wrangler secret put GROQ_API_KEY`. Free key: https://console.groq.com/keys",
      },
      500
    );
  }

  if (url.pathname === "/api/translate" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const text = String(body.text || "").trim();
    const target = body.target === "hi" ? "hi" : "es";
    if (!text) return json({ error: "text is required" }, 400);
    if (text.length > 800) return json({ error: "text too long (max 800)" }, 400);

    try {
      const result = await translateWithGroq(env.GROQ_API_KEY, text, target);
      return json(result);
    } catch (err) {
      return json({ error: err.message || "translate failed" }, 502);
    }
  }

  if (url.pathname === "/api/transcribe" && request.method === "POST") {
    try {
      const form = await request.formData();
      const file = form.get("file") || form.get("audio");
      if (!file || typeof file === "string") {
        return json({ error: "audio file is required" }, 400);
      }
      const result = await transcribeWithGroq(
        env.GROQ_API_KEY,
        file,
        file.name || "audio.webm"
      );
      return json(result);
    } catch (err) {
      return json({ error: err.message || "transcribe failed" }, 502);
    }
  }

  // Static assets (Cloudflare Workers assets binding)
  if (env.ASSETS) {
    return env.ASSETS.fetch(request);
  }

  return json({ error: "not found", paths: ["/api/health", "/api/translate", "/api/transcribe"] }, 404);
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
