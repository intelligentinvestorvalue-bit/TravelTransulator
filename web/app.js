const ACCESS_KEY = "via.friends.access.v1";
const THREAD_KEY = "via.friends.thread.v1";

const $ = (id) => document.getElementById(id);

const state = {
  accessCode: sessionStorage.getItem(ACCESS_KEY) || "",
  speakLang: "en", // language the current speaker is using
  recording: false,
  mediaRecorder: null,
  chunks: [],
  recordTimer: null,
  thread: loadThread(),
};

function loadThread() {
  try {
    return JSON.parse(sessionStorage.getItem(THREAD_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveThread() {
  sessionStorage.setItem(THREAD_KEY, JSON.stringify(state.thread.slice(-40)));
}

function setStatus(msg) {
  $("status").textContent = msg || "";
}

function setGateStatus(msg) {
  $("gateStatus").textContent = msg || "";
}

function apiHeaders(json = false) {
  const h = { "X-Via-Access": state.accessCode };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

function targetLang() {
  return state.speakLang === "en" ? "es" : "en";
}

function showApp(unlocked) {
  $("gate").hidden = unlocked;
  $("appShell").hidden = !unlocked;
}

function updateSpeakUi() {
  document.querySelectorAll(".side-chip").forEach((chip) => {
    chip.classList.toggle("is-active", chip.dataset.speak === state.speakLang);
  });
  const label = state.speakLang === "en" ? "English" : "Spanish";
  $("inputLabel").textContent = `Speaking ${label}`;
  $("sourceInput").placeholder =
    state.speakLang === "en"
      ? "Type in English…"
      : "Escribe en español…";
}

function updateQuota(remaining) {
  if (!remaining) return;
  $("quotaLine").textContent =
    `Voice left · today ${remaining.voiceDay} · month ${remaining.voiceMonth} · text ${remaining.textDay}`;
}

function renderThread() {
  const host = $("thread");
  const empty = $("threadEmpty");
  host.innerHTML = "";
  empty.hidden = state.thread.length > 0;

  state.thread.forEach((item) => {
    const div = document.createElement("div");
    div.className = `bubble is-${item.sourceLang}`;
    const from = item.sourceLang === "en" ? "English" : "Spanish";
    const to = item.targetLang === "en" ? "English" : "Spanish";
    div.innerHTML = `
      <p class="bubble-meta">${from} → ${to}</p>
      <p class="bubble-src">${escapeHtml(item.source)}</p>
      <p class="bubble-tr">${escapeHtml(item.translation)}</p>
      <div class="bubble-tools">
        <button type="button" class="icon-btn" data-act="speak">Speak</button>
      </div>
    `;
    div.querySelector('[data-act="speak"]').addEventListener("click", () => {
      speakText(item.translation, item.targetLang);
    });
    host.appendChild(div);
  });
  host.scrollTop = host.scrollHeight;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function speakText(text, lang) {
  if (!text || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang === "es" ? "es-ES" : "en-US";
  u.rate = 0.95;
  window.speechSynthesis.speak(u);
}

async function unlock() {
  const code = $("accessCode").value.trim();
  if (code.length < 8) {
    setGateStatus("Code must be at least 8 characters.");
    return;
  }
  $("unlockBtn").disabled = true;
  setGateStatus("Checking…");
  try {
    const res = await fetch("/api/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Unlock failed");
    state.accessCode = code;
    sessionStorage.setItem(ACCESS_KEY, code);
    showApp(true);
    setGateStatus("");
    await refreshHealth();
  } catch (err) {
    setGateStatus(err.message || "Could not unlock");
  } finally {
    $("unlockBtn").disabled = false;
  }
}

function lock() {
  state.accessCode = "";
  sessionStorage.removeItem(ACCESS_KEY);
  $("accessCode").value = "";
  showApp(false);
  setGateStatus("Locked.");
}

async function refreshHealth() {
  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    if (data.killSwitch) setStatus("API paused by kill switch.");
    if (data.usage && data.limits) {
      const u = data.usage;
      const L = data.limits;
      $("quotaLine").textContent =
        `Voice · day ${u.voiceDay}/${L.voicePerDay} · month ${u.voiceMonth}/${L.voicePerMonth}`;
    }
  } catch {
    /* ignore */
  }
}

async function translateText(sourceOverride) {
  const text = (sourceOverride ?? $("sourceInput").value).trim();
  if (!text) {
    setStatus("Type or dictate something first.");
    return;
  }
  if (!state.accessCode) {
    showApp(false);
    return;
  }

  $("sendBtn").disabled = true;
  setStatus("Translating…");
  try {
    const res = await fetch("/api/translate", {
      method: "POST",
      headers: apiHeaders(true),
      body: JSON.stringify({
        text,
        sourceLang: state.speakLang,
        targetLang: targetLang(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Translate failed");

    const item = {
      id: crypto.randomUUID(),
      source: text,
      translation: data.translation,
      sourceLang: data.sourceLang,
      targetLang: data.targetLang,
      at: Date.now(),
    };
    state.thread.push(item);
    saveThread();
    renderThread();
    $("sourceInput").value = "";
    updateQuota(data.remaining);
    setStatus("Done — hand the phone over");
    speakText(item.translation, item.targetLang);
  } catch (err) {
    setStatus(err.message || "Something went wrong");
  } finally {
    $("sendBtn").disabled = false;
  }
}

async function ensureMic() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone not available. Type instead.");
  }
  return navigator.mediaDevices.getUserMedia({ audio: true });
}

async function startRecording() {
  if (state.recording) return;
  try {
    const stream = await ensureMic();
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";
    const recorder = mime
      ? new MediaRecorder(stream, { mimeType: mime })
      : new MediaRecorder(stream);
    state.chunks = [];
    state.mediaRecorder = recorder;
    recorder.ondataavailable = (e) => {
      if (e.data.size) state.chunks.push(e.data);
    };
    recorder.start();
    state.recording = true;
    $("micBtn").classList.add("is-recording");
    $("micBtn").setAttribute("aria-pressed", "true");
    $("micBtn").innerHTML = '<span class="mic-dot" aria-hidden="true"></span> Listening…';
    setStatus("Hold… max ~12s — release to send");

    // Auto-stop to stay inside free-tier audio budget
    state.recordTimer = setTimeout(() => {
      if (state.recording) stopRecording();
    }, 12_000);
  } catch (err) {
    setStatus(err.message || "Mic permission denied");
  }
}

async function stopRecording() {
  if (!state.recording || !state.mediaRecorder) return;
  if (state.recordTimer) {
    clearTimeout(state.recordTimer);
    state.recordTimer = null;
  }
  const recorder = state.mediaRecorder;
  const stream = recorder.stream;

  const blob = await new Promise((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(state.chunks, { type: recorder.mimeType || "audio/webm" }));
    };
    recorder.stop();
  });

  stream.getTracks().forEach((t) => t.stop());
  state.recording = false;
  state.mediaRecorder = null;
  $("micBtn").classList.remove("is-recording");
  $("micBtn").setAttribute("aria-pressed", "false");
  $("micBtn").innerHTML = '<span class="mic-dot" aria-hidden="true"></span> Hold to talk';

  if (!blob.size) {
    setStatus("No audio captured");
    return;
  }

  setStatus("Voice turn…");
  try {
    const form = new FormData();
    const ext = blob.type.includes("mp4") ? "mp4" : "webm";
    form.append("file", blob, `speech.${ext}`);
    form.append("language", state.speakLang);
    const res = await fetch("/api/voice-turn", {
      method: "POST",
      headers: { "X-Via-Access": state.accessCode },
      body: form,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Voice turn failed");
    if (!data.source || !data.translation) throw new Error("Couldn’t hear that — try again");

    updateQuota(data.remaining);
    $("sourceInput").value = "";

    const item = {
      id: crypto.randomUUID(),
      source: data.source,
      translation: data.translation,
      sourceLang: data.sourceLang,
      targetLang: data.targetLang,
      at: Date.now(),
    };
    state.thread.push(item);
    saveThread();
    renderThread();
    setStatus("Done — hand the phone over");
    speakText(item.translation, item.targetLang);
  } catch (err) {
    setStatus(err.message || "Transcription failed");
  }
}

function bindMic() {
  const btn = $("micBtn");
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    startRecording();
  });
  const end = (e) => {
    e.preventDefault();
    stopRecording();
  };
  btn.addEventListener("pointerup", end);
  btn.addEventListener("pointerleave", end);
  btn.addEventListener("pointercancel", end);
}

function bindUi() {
  document.querySelectorAll(".side-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.speakLang = chip.dataset.speak === "es" ? "es" : "en";
      updateSpeakUi();
    });
  });
  $("unlockBtn").addEventListener("click", unlock);
  $("accessCode").addEventListener("keydown", (e) => {
    if (e.key === "Enter") unlock();
  });
  $("lockBtn").addEventListener("click", lock);
  $("sendBtn").addEventListener("click", () => translateText());
  $("sourceInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      translateText();
    }
  });
  bindMic();
}

async function boot() {
  bindUi();
  updateSpeakUi();
  renderThread();

  if (state.accessCode) {
    // Re-validate stored code
    try {
      const res = await fetch("/api/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: state.accessCode }),
      });
      if (!res.ok) throw new Error("expired");
      showApp(true);
      await refreshHealth();
      return;
    } catch {
      lock();
    }
  }
  showApp(false);
}

boot();
