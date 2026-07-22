const STORAGE_KEY = "via.phrases.v1";
const TARGET_KEY = "via.target.v1";
const CATEGORIES = ["Food", "Directions", "Hotel", "Small talk", "Other"];

const $ = (id) => document.getElementById(id);

const state = {
  target: localStorage.getItem(TARGET_KEY) || "es",
  lastResult: null,
  recording: false,
  mediaRecorder: null,
  chunks: [],
  learnQueue: [],
  learnIndex: 0,
  flipped: false,
};

function setStatus(msg) {
  $("status").textContent = msg || "";
}

function loadPhrases() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function savePhrases(list) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

function seedStarterPhrases() {
  const existing = loadPhrases();
  if (existing.length) return;
  const starters = [
    {
      id: crypto.randomUUID(),
      en: "Where is the train station?",
      translation: "¿Dónde está la estación de tren?",
      romanization: "",
      target: "es",
      category: "Directions",
      createdAt: Date.now(),
    },
    {
      id: crypto.randomUUID(),
      en: "How much does this cost?",
      translation: "यह कितने का है?",
      romanization: "Yeh kitne ka hai?",
      target: "hi",
      category: "Food",
      createdAt: Date.now(),
    },
    {
      id: crypto.randomUUID(),
      en: "Do you speak English?",
      translation: "¿Habla inglés?",
      romanization: "",
      target: "es",
      category: "Small talk",
      createdAt: Date.now(),
    },
    {
      id: crypto.randomUUID(),
      en: "I need a doctor.",
      translation: "मुझे डॉक्टर चाहिए।",
      romanization: "Mujhe doctor chahiye.",
      target: "hi",
      category: "Other",
      createdAt: Date.now(),
    },
    {
      id: crypto.randomUUID(),
      en: "The check, please.",
      translation: "La cuenta, por favor.",
      romanization: "",
      target: "es",
      category: "Food",
      createdAt: Date.now(),
    },
  ];
  savePhrases(starters);
}

function initTabs() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const name = tab.dataset.tab;
      document.querySelectorAll(".tab").forEach((t) => {
        t.classList.toggle("is-active", t === tab);
        t.setAttribute("aria-selected", t === tab ? "true" : "false");
      });
      document.querySelectorAll(".panel").forEach((panel) => {
        const active = panel.id === `panel-${name}`;
        panel.hidden = !active;
        panel.classList.toggle("is-active", active);
      });
      if (name === "phrases") renderPhrases();
      if (name === "learn") startLearn();
    });
  });
}

function initLangChips() {
  document.querySelectorAll(".lang-chip").forEach((chip) => {
    chip.classList.toggle("is-active", chip.dataset.target === state.target);
    chip.addEventListener("click", () => {
      state.target = chip.dataset.target;
      localStorage.setItem(TARGET_KEY, state.target);
      document.querySelectorAll(".lang-chip").forEach((c) => {
        c.classList.toggle("is-active", c.dataset.target === state.target);
      });
    });
  });
}

async function translateText() {
  const text = $("sourceInput").value.trim();
  if (!text) {
    setStatus("Type or dictate something in English first.");
    return;
  }

  const btn = $("translateBtn");
  btn.disabled = true;
  setStatus("Translating…");

  try {
    const res = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, target: state.target }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Translate failed");

    state.lastResult = { en: text, ...data };
    showResult(state.lastResult);
    setStatus("Done");
  } catch (err) {
    setStatus(err.message || "Something went wrong");
  } finally {
    btn.disabled = false;
  }
}

function showResult(result) {
  const box = $("result");
  box.hidden = false;
  $("translationOut").textContent = result.translation || "";

  const roma = $("romanizationOut");
  if (result.romanization) {
    roma.hidden = false;
    roma.textContent = result.romanization;
  } else {
    roma.hidden = true;
    roma.textContent = "";
  }

  $("glossOut").textContent = result.gloss ? `Gloss: ${result.gloss}` : "";
  $("politeOut").textContent = result.polite ? `Polite: ${result.polite}` : "";
  $("tipOut").textContent = result.tip ? `Tip: ${result.tip}` : "";
}

function speakTranslation() {
  if (!state.lastResult?.translation) return;
  if (!window.speechSynthesis) {
    setStatus("Speech not available in this browser.");
    return;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(state.lastResult.translation);
  utter.lang = state.lastResult.target === "hi" ? "hi-IN" : "es-ES";
  utter.rate = 0.95;
  window.speechSynthesis.speak(utter);
}

function guessCategory(en) {
  const t = en.toLowerCase();
  if (/eat|food|menu|water|coffee|bill|check|restaurant|spicy/.test(t)) return "Food";
  if (/where|left|right|station|bus|taxi|map|street|airport/.test(t)) return "Directions";
  if (/hotel|room|key|check.?in|reservation|wifi|towel/.test(t)) return "Hotel";
  if (/hello|thanks|please|sorry|name|speak|help/.test(t)) return "Small talk";
  return "Other";
}

function saveCurrentPhrase() {
  if (!state.lastResult?.translation) {
    setStatus("Translate something before saving.");
    return;
  }
  const list = loadPhrases();
  const item = {
    id: crypto.randomUUID(),
    en: state.lastResult.en,
    translation: state.lastResult.translation,
    romanization: state.lastResult.romanization || "",
    target: state.lastResult.target || state.target,
    category: guessCategory(state.lastResult.en),
    createdAt: Date.now(),
  };
  list.unshift(item);
  savePhrases(list);
  setStatus("Saved to phrasebook");
  renderPhrases();
}

let activeCategory = "All";

function renderCategoryFilters() {
  const host = $("categoryFilters");
  const cats = ["All", ...CATEGORIES];
  host.innerHTML = "";
  cats.forEach((cat) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `lang-chip${cat === activeCategory ? " is-active" : ""}`;
    btn.textContent = cat;
    btn.addEventListener("click", () => {
      activeCategory = cat;
      renderCategoryFilters();
      renderPhrases();
    });
    host.appendChild(btn);
  });
}

function renderPhrases() {
  renderCategoryFilters();
  const list = loadPhrases().filter(
    (p) => activeCategory === "All" || p.category === activeCategory
  );
  const ul = $("phraseList");
  const empty = $("phraseEmpty");
  ul.innerHTML = "";
  empty.hidden = list.length > 0;

  list.forEach((p) => {
    const li = document.createElement("li");
    li.className = "phrase-item";
    li.innerHTML = `
      <p class="phrase-en">${escapeHtml(p.en)} · ${p.target === "hi" ? "Hindi" : "Spanish"}</p>
      <p class="phrase-tr">${escapeHtml(p.translation)}</p>
      ${p.romanization ? `<p class="phrase-roma">${escapeHtml(p.romanization)}</p>` : ""}
      <div class="phrase-tools">
        <button type="button" class="icon-btn" data-act="speak">Speak</button>
        <button type="button" class="icon-btn" data-act="use">Use</button>
        <button type="button" class="icon-btn" data-act="delete">Delete</button>
      </div>
    `;
    li.querySelector('[data-act="speak"]').addEventListener("click", () => {
      if (!window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(p.translation);
      u.lang = p.target === "hi" ? "hi-IN" : "es-ES";
      window.speechSynthesis.speak(u);
    });
    li.querySelector('[data-act="use"]').addEventListener("click", () => {
      $("sourceInput").value = p.en;
      state.target = p.target;
      localStorage.setItem(TARGET_KEY, state.target);
      initLangChips();
      document.querySelector('.tab[data-tab="translate"]').click();
    });
    li.querySelector('[data-act="delete"]').addEventListener("click", () => {
      savePhrases(loadPhrases().filter((x) => x.id !== p.id));
      renderPhrases();
    });
    ul.appendChild(li);
  });
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function startLearn() {
  const phrases = loadPhrases();
  const empty = $("learnEmpty");
  const card = $("flashcard");
  const actions = $("learnActions");

  if (!phrases.length) {
    empty.hidden = false;
    card.hidden = true;
    actions.hidden = true;
    $("learnStatus").textContent = "";
    return;
  }

  empty.hidden = true;
  card.hidden = false;
  actions.hidden = false;

  state.learnQueue = shuffle(phrases).slice(0, Math.min(5, phrases.length));
  state.learnIndex = 0;
  state.flipped = false;
  showCard();
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function showCard() {
  const item = state.learnQueue[state.learnIndex];
  if (!item) {
    $("flashFront").textContent = "Nice — session done.";
    $("flashHint").textContent = "Come back tomorrow with new phrases.";
    $("learnStatus").textContent = "";
    return;
  }
  state.flipped = false;
  $("flashcard").classList.remove("is-flipped");
  $("flashFront").textContent = item.en;
  $("flashHint").textContent = "Tap to reveal";
  $("learnStatus").textContent = `Card ${state.learnIndex + 1} of ${state.learnQueue.length}`;
}

function flipCard() {
  const item = state.learnQueue[state.learnIndex];
  if (!item) return;
  state.flipped = !state.flipped;
  $("flashcard").classList.toggle("is-flipped", state.flipped);
  if (state.flipped) {
    const roma = item.romanization ? `\n${item.romanization}` : "";
    $("flashFront").textContent = `${item.translation}${roma}`;
    $("flashHint").textContent = "Spanish/Hindi side";
  } else {
    $("flashFront").textContent = item.en;
    $("flashHint").textContent = "Tap to reveal";
  }
}

function nextCard(again = false) {
  if (again) {
    const cur = state.learnQueue[state.learnIndex];
    if (cur) state.learnQueue.push(cur);
  }
  state.learnIndex += 1;
  if (state.learnIndex >= state.learnQueue.length) {
    $("flashFront").textContent = "Nice — session done.";
    $("flashHint").textContent = "Add more phrases when you travel.";
    $("learnStatus").textContent = "Completed today’s five";
    return;
  }
  showCard();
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
    setStatus("Hold… release to transcribe");
  } catch (err) {
    setStatus(err.message || "Mic permission denied");
  }
}

async function stopRecording() {
  if (!state.recording || !state.mediaRecorder) return;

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

  setStatus("Transcribing…");
  try {
    const form = new FormData();
    const ext = blob.type.includes("mp4") ? "mp4" : "webm";
    form.append("file", blob, `speech.${ext}`);
    const res = await fetch("/api/transcribe", { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Transcribe failed");
    if (!data.text) throw new Error("Couldn’t hear that — try again");
    $("sourceInput").value = data.text;
    setStatus("Transcribed — translating…");
    await translateText();
  } catch (err) {
    setStatus(err.message || "Transcription failed");
  }
}

function bindMic() {
  const btn = $("micBtn");
  // Pointer events work better for hold-to-talk on iPhone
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

function bindCore() {
  $("translateBtn").addEventListener("click", translateText);
  $("speakBtn").addEventListener("click", speakTranslation);
  $("saveBtn").addEventListener("click", saveCurrentPhrase);
  $("flashcard").addEventListener("click", flipCard);
  $("againBtn").addEventListener("click", () => nextCard(true));
  $("nextCardBtn").addEventListener("click", () => nextCard(false));

  $("sourceInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      translateText();
    }
  });
}

async function checkApi() {
  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    if (!data.hasKey) {
      setStatus("Add GROQ_API_KEY to .env (see README)");
    }
  } catch {
    setStatus("API not reachable");
  }
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

function showInstallHint() {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    navigator.standalone === true;
  if (isIos && !standalone) {
    const btn = $("installHint");
    btn.hidden = false;
    btn.addEventListener("click", () => {
      setStatus("Safari → Share → Add to Home Screen");
    });
  }
}

seedStarterPhrases();
initTabs();
initLangChips();
bindCore();
bindMic();
registerSW();
showInstallHint();
checkApi();
renderPhrases();
