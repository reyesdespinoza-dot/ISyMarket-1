// ISyMarket — CoDIA: recorrido conversacional con turnos rápidos.
// Abre directo en la primera pregunta (sin pantalla previa). CoDIA sólo hace las
// preguntas; la persona responde por voz o texto y decide con [Sí] [Corregir]:
// «Sí» avanza a la pregunta siguiente; «Corregir» reabre el campo para escribir
// o volver a hablar, sin que CoDIA repita nada en voz alta. La clasificación por
// giro sólo aparece en el resumen, como sugerencia corregible o «pendiente de
// revisión». Los enlaces de cabecera (Atrás, marca/Menú) se conservan tal cual.

import { allCategoryChoices, prohibitedMatch } from "./taxonomy.js";
import { STYLE_COVER_ART } from "./escaparate.js";
import { EMAIL_DOMAINS, BUTTON_SIZE_OPTIONS, STYLE_OPTIONS, generateSku, renderLocalPreviewHtml, slugifyStoreName } from "./facil_logic.js";
import { hasConsent } from "./avisos.js";
import { ZONAS_MX } from "./zonas_mx.js";
import {
  CONTACT_ERROR,
  CREATE_ACCOUNT_CTA,
  CREATE_CTA,
  CREATE_ERROR,
  CREATED_TEXT,
  CUSTOMER_OPTIONS,
  DESIRED_QUESTION,
  EDIT_CTA,
  EDIT_CHARGES_CTA,
  EDIT_PROFILE_CTA,
  EDIT_PRODUCTS_CTA,
  MIN_CHARS_REPLY,
  PEY_COBROS_HELP,
  PROHIBITED_REPLY,
  PROPOSAL_NOTE,
  PROPOSAL_TITLE,
  RETRY_CTA,
  SUGGEST_CHIPS_TITLE,
  SUGGESTION_TAG,
  TRANSCRIBE_NOTE,
  WIZARD_ENTRY,
  WIZARD_QUESTIONS,
  buildProposal,
  channelOnly,
  classifyGiro,
  classificationLabel,
  isValidCp,
  migrateAnswers,
  migrateQIndex,
  nameProposals,
  newAnswers,
  newCreateAttempt,
  notSelling,
  needsHelp,
  parseCp,
  parseCustomers,
  parseGoals,
  parsePayments,
  customerExamples,
  phoneDigits,
  questionSpeech,
  readyForSummary,
  runCreateAttempt,
  sloganProposal,
  validEmail,
  validPhoneMx,
  validateQuestion,
  zoneDisplay,
} from "./descubre_logic.js";
import { codiaSay, codiaStop, codiaTtsTrack, codiaTrack, codiaVisual, continuousDictation, voiceSupported } from "./voz.js";

const PROGRESS_KEY = "ism.descubre.progress.v2";
const STUDIO_STORE_KEY = "ism.studio.v1";
const FACIL_DRAFT_KEY = "ism.facil.draft.v1";
const ATTEMPT_KEY = "ism.descubre.attempt.v1";
const CREATED_KEY = "ism.descubre.created.v1";

const $ = (sel) => document.querySelector(sel);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "checked" || k === "disabled" || k === "selected" || k === "hidden" || k === "value") el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

const state = {
  screen: "q", // q | building | proposal
  qIndex: 0,
  answers: newAnswers(),
  resolvedWhat: null, // corrección del giro hecha en el resumen
  showChoices: false, // chips de giro abiertos en el resumen
  editing: null, // "name" | "what" | "slogan" | "zone" en el resumen
  editDraft: "",
  editError: "",
  zoneAlt: false, // editor de ubicación: estado + municipio en vez de CP
  zoneSelection: { estado: "", municipio: "" },
  contact: { email: "", phone: "" },
  contactError: "",
  created: null, // { siteId, slug, account, draft, published, publishedUrl, publishing, error }
  namePicks: [],
  qError: "",
  creating: false,
  createError: "",
  config: { dev_signup: false },
  proposal: null,
  // Turnos rápidos: CoDIA pregunta -> persona responde -> [Sí] [Corregir]. Sin eco hablado.
  phase: "asking", // asking | answering | validating | confirm
  pendingAnswer: null,
  draft: "", // transcripción editable del turno actual
  submode: null, // null | "desired" | "examples" | "channel"
  confirmText: "", // texto que se va a confirmar (para mostrar en fase confirm)
  examples: [],
  examplePicks: [],
  choiceOverrides: new Map(),
  followup: "",
  voiceMode: voiceSupported() ? "listen" : "type",
  voicePermissionPending: false,
  voiceStatus: "paused",
  voiceError: "",
};

const visual = codiaVisual({ size: 210 });
let speaking = false;
const REPLY_SILENCE_MS = 1000;
let silenceTimer = 0;
let speechActive = false;
let speechEndedAt = null;
let silenceAction = null;
let finishingSpeech = false;
let voiceConfirmation = false;
const DIGIT_WORDS = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"];

const dictation = continuousDictation({
  onSpeechActivity: (active) => {
    if (active) speechEndedAt = null;
    else if (speechActive) speechEndedAt = performance.now();
    speechActive = active;
    clearTimeout(silenceTimer);
    if (!active && silenceAction && !finishingSpeech) afterSpeech(silenceAction.action, silenceAction.interim);
  },
  onText: (text, { interim }) => {
    if (state.phase === "confirm") {
      if (interim) return;
      const decision = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\s]/gu, "").trim();
      if (/^(si|si es correcto|si correcto|correcto)$/.test(decision)) confirmYes();
      else if (/^(no|no es correcto|no corrige|corrige|corregir)$/.test(decision)) confirmCorrect();
      else restartConfirmation();
      return;
    }
    clearTimeout(silenceTimer);
    silenceAction = null;
    const input = $("[data-dz-dictation]");
    if (!input) return;
    const question = WIZARD_QUESTIONS[state.qIndex];
    if (question.id === "zone") {
      if (needsHelp(text)) { if (!finishingSpeech) afterSpeech(openAltZone, interim); return; }
      text = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).map(word => {
        if (/^\d+$/.test(word)) return word;
        const digit = DIGIT_WORDS.indexOf(word);
        return digit < 0 ? "" : String(digit);
      }).join("").slice(0, 5);
    }
    input.value = text.slice(0, 160);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const transcript = $("[data-dz-transcript]");
    if (transcript) transcript.textContent = input.value || "Tu respuesta aparecerá aquí.";
    const response = input.value.trim();
    if (!finishingSpeech && response && (question.id !== "zone" || isValidCp(response))) {
      afterSpeech(confirmSpokenAnswer, interim);
    }
  },
  onStatus: setVoiceStatus,
  onError: (code) => {
    state.voiceMode = "type";
    state.voiceError = code === "not-allowed" || code === "service-not-allowed"
      ? "El micrófono está bloqueado. Puedes responder escribiendo."
      : "El dictado se interrumpió. Puedes escribir o volver a tocar Hablar.";
    render();
    focusAnswer(); // Nodo 6: al caer a modo texto, el campo toma el foco
  },
});

function voiceStatusLabel() {
  if (speaking) return "CoDIA está hablando";
  if (state.voiceMode !== "listen") return "Micrófono apagado";
  if (state.voicePermissionPending) return "Activando micrófono";
  return { listening: "Micrófono activo", starting: "Activando micrófono", paused: "Micrófono en pausa" }[state.voiceStatus];
}

function setVoiceStatus(status) {
  state.voiceStatus = status;
  const label = $("#dz-voice-status");
  if (label) {
    label.textContent = voiceStatusLabel();
    label.dataset.live = String(status === "listening");
  }
  if (!speaking) visual.setState(status === "listening" ? "listening" : "rest");
}

function syncDictation() {
  const canListen = (state.phase === "answering" && $("[data-dz-dictation]")) ||
    (state.phase === "confirm" && voiceConfirmation);
  if (state.voiceMode === "listen" && state.screen === "q" && canListen && !state.voicePermissionPending && !speaking && !document.hidden) {
    dictation.listen(`${state.qIndex}:${state.submode || ""}:${state.phase}`, state.phase === "confirm" ? "" : state.draft);
  } else {
    clearTimeout(silenceTimer);
    silenceAction = null;
    speechActive = false;
    speechEndedAt = null;
    dictation.pause();
    setVoiceStatus("paused");
  }
}

function afterSpeech(action, interim = false) {
  clearTimeout(silenceTimer);
  silenceAction = { action, interim };
  if (speechActive) return;
  const index = state.qIndex;
  const phase = state.phase;
  const submode = state.submode;
  const elapsed = speechEndedAt === null ? 0 : performance.now() - speechEndedAt;
  const remaining = Math.max(0, REPLY_SILENCE_MS - elapsed);
  const isSameTurn = () => state.voiceMode === "listen" && state.screen === "q" && !speaking && !document.hidden &&
    state.qIndex === index && state.phase === phase && state.submode === submode;
  silenceTimer = setTimeout(async () => {
    if (!isSameTurn()) return;
    silenceAction = null;
    speechActive = false;
    speechEndedAt = null;
    if (interim) {
      finishingSpeech = true;
      const complete = await dictation.finish();
      finishingSpeech = false;
      if (!complete || !isSameTurn()) return;
    } else dictation.pause();
    action();
  }, remaining);
}

async function confirmSpokenAnswer() {
  const index = state.qIndex;
  voiceConfirmation = false;
  await showConfirm();
  if (state.screen !== "q" || state.qIndex !== index || state.phase !== "confirm" || state.voiceMode !== "listen") {
    syncDictation();
    return;
  }
  voiceConfirmation = true;
  if (silent) syncDictation();
  else await sayDalia("Entendí: " + state.confirmText + ". ¿Es correcto?");
}

function restartConfirmation() {
  dictation.pause();
  state.voiceError = "Di «sí» o «no». También puedes elegir un botón.";
  render();
}

async function requestInitialMic() {
  if (state.voiceMode !== "listen" || !navigator.mediaDevices?.getUserMedia) return;
  state.voicePermissionPending = true;
  syncDictation();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
  } catch {
    if (state.voiceMode === "listen") {
      state.voiceMode = "type";
      state.voiceError = "El micrófono no está disponible. Puedes escribir o volver a tocar Hablar.";
    }
  } finally {
    state.voicePermissionPending = false;
    if (state.screen === "q" && state.voiceError) render();
    else syncDictation();
  }
}

let toastTimer = null;
function toast(msg) {
  const el = $("#dz-toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

function saveProgress() {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ qIndex: state.qIndex, answers: state.answers, resolvedWhat: state.resolvedWhat }));
  } catch {}
}

function loadProgress() {
  try {
    const current = localStorage.getItem(PROGRESS_KEY);
    const raw = JSON.parse(current ?? localStorage.getItem("ism.descubre.progress.v1") ?? "null");
    if (!raw || typeof raw !== "object") return false;
    const answers = migrateAnswers(raw.answers);
    const has = Boolean(String(answers.what || "").trim() || (raw.qIndex ?? 0) > 0);
    if (!has) return false;
    state.answers = answers;
    state.resolvedWhat = raw.resolvedWhat || null;
    const old = Number(raw.qIndex) || 0;
    // Sólo v1 usa los índices anteriores a la pregunta del eslogan.
    state.qIndex = current === null ? migrateQIndex(old) : (WIZARD_QUESTIONS[old] ? old : 0);
    if (old >= 6 && readyForSummary(answers) && (answers.goals?.length || answers.goalsNote)) {
      state.screen = "proposal";
      state.proposal = buildProposal(state.answers, state.resolvedWhat);
      return true;
    }
    state.screen = "q";
    return true;
  } catch {
    return false;
  }
}

function resetAll() {
  codiaStop();
  state.screen = "q";
  state.qIndex = 0;
  state.answers = newAnswers();
  state.resolvedWhat = null;
  state.showChoices = false;
  state.editing = null;
  state.editDraft = "";
  state.editError = "";
  state.zoneAlt = false;
  state.created = null;
  state.contact = { email: "", phone: "" };
  state.namePicks = [];
  state.qError = "";
  state.proposal = null;
  state.phase = "asking";
  state.draft = "";
  state.submode = null;
  state.followup = "";
  state.choiceOverrides.clear();
  try { localStorage.removeItem(PROGRESS_KEY); localStorage.removeItem("ism.descubre.progress.v1"); } catch {}
  restartAttempt();
  askCurrent();
}

async function api(method, path, body, tokenOverride, idempotencyKey) {
  const headers = { "content-type": "application/json" };
  const tok = tokenOverride !== undefined ? tokenOverride : state.config?.token;
  if (tok) headers.authorization = `Bearer ${tok}`;
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  const r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j?.error?.message || `HTTP ${r.status}`);
    err.status = r.status;
    throw err;
  }
  return j;
}

// ---------- Voz de CoDIA ----------

let speakToken = 0;
const SILENT_KEY = "ism.descubre.silent";
let silent = false;
try { silent = sessionStorage.getItem(SILENT_KEY) === "1"; } catch {}
if (silent) state.voiceMode = "type";

/** CoDIA dice `text` (pista local si existe; síntesis dinámica si no). No toca fases. */
async function say(text, trackId = null, { dalia = false } = {}) {
  const token = ++speakToken;
  if (silent) return false;
  codiaStop();
  speaking = true;
  syncDictation();
  visual.setState("speaking");
  const track = trackId
    ? await codiaTrack(trackId, { bundled: trackId.startsWith("q-") })
    : dalia ? await codiaTtsTrack(text) : null;
  if (token !== speakToken) return false;
  let playbackBlocked = false;
  let played = await codiaSay(text, {
    track,
    onPlaybackBlocked: () => { playbackBlocked = true; },
    rate: 1.12,
    onLevel: (v) => visual.setLevel(v),
    onState: (s) => visual.setState(s),
  });
  if (token !== speakToken) return false;
  if (!played && track && !playbackBlocked) {
    // Sin pista utilizable: síntesis dinámica de respaldo.
    played = await codiaSay(text, {
      rate: 1.12,
      onLevel: (v) => visual.setLevel(v),
      onState: (s) => visual.setState(s),
    });
    if (token !== speakToken) return false;
  }
  visual.setState("rest");
  visual.setLevel(0);
  speaking = false;
  syncDictation();
  return played;
}

/** Texto dinámico (eco, seguimiento) con la voz Dalia del servidor si está disponible. */
async function sayDalia(text) {
  return say(text, null, { dalia: true });
}

/** CoDIA pregunta y habilita la respuesta al terminar. */
async function askCurrent() {
  const q = WIZARD_QUESTIONS[state.qIndex];
  const turn = speakToken + 1;
  state.qError = "";
  state.followup = "";
  if (silent || state.voiceMode === "type") {
    state.phase = "answering";
    render();
    focusAnswer();
    if (!silent) replayQuestion(q);
    return;
  }
  state.phase = "asking";
  render();
  await say(questionSpeech(q), "q-" + q.id);
  if (turn !== speakToken || state.screen !== "q" || WIZARD_QUESTIONS[state.qIndex]?.id !== q.id) return;
  // Audio bloqueado o terminado: se habilita el turno de la persona.
  state.phase = "answering";
  render();
  focusAnswer(); // Nodo 6: en modo texto el campo llega enfocado
}

/** Pregunta de seguimiento (público deseado, ejemplos, canal). */
async function askFollowup(text) {
  const turn = speakToken + 1;
  state.followup = text;
  const spokenQuestion = questionSpeech({ title: text });
  if (!spokenQuestion || silent || state.voiceMode === "type") {
    state.phase = "answering";
    render();
    focusAnswer();
    if (!silent && spokenQuestion) await sayDalia(spokenQuestion);
    return;
  }
  state.phase = "asking";
  render();
  await sayDalia(spokenQuestion);
  if (turn !== speakToken || state.screen !== "q") return;
  state.phase = "answering";
  render();
  focusAnswer();
}

// ---------- Navegación del recorrido ----------

function advance() {
  state.qError = "";
  state.choiceOverrides.clear();
  state.pendingAnswer = null;
  saveProgress();
  if (state.qIndex === WIZARD_QUESTIONS.length - 1) { startBuilding(); return; }
  state.qIndex++;
  state.phase = "asking";
  state.draft = "";
  state.submode = null;
  state.examplePicks = [];
  saveProgress();
  askCurrent();
}

function confirmTranscription() {
  clearTimeout(silenceTimer);
  const q = WIZARD_QUESTIONS[state.qIndex];
  const text = String(state.draft || "").trim();
  state.qError = "";

  if (q.id === "what") {
    if (text.length < 2) { state.qError = MIN_CHARS_REPLY; render(); return; }
    if (prohibitedMatch(text)) { state.qError = PROHIBITED_REPLY; render(); return; }
    state.answers.what = text;
    saveProgress();
    advance();
    return;
  }
  if (q.id === "slogan") {
    if (text) {
      state.answers.sloganText = text;
      if (state.answers.sloganSource !== "codia") state.answers.sloganSource = "user";
      saveProgress();
    }
    advance(); // opcional: sin eslogan se sigue
    return;
  }
  if (q.id === "name") {
    state.answers.name = text;
    saveProgress();
    advance();
    return;
  }
  if (q.id === "zone") {
    confirmZone(text);
    return;
  }
  if (q.id === "customers") {
    confirmCustomers(text);
    return;
  }
  if (q.id === "payments") {
    const selection = selectedChoices(q);
    if (text && !parsePayments(text) && !selection.length) {
      state.qError = "No identifiqué la forma de pago. Puedes tocar una opción o dejar la respuesta en blanco.";
      render();
      return;
    }
    state.answers.payments = selection;
    saveProgress();
    advance(); // sin selección: sigue (dato opcional)
    return;
  }
  if (q.id === "goals") {
    // El objetivo se puede elegir con toque/teclado, escribir o dictar.
    const parsed = parseGoals(text);
    if (parsed.length) {
      state.answers.goals = [...new Set([...(state.answers.goals || []), ...parsed])];
      state.answers.goalsNote = "";
    } else if (text) {
      state.answers.goalsNote = text;
    }
    saveProgress();
    advance();
    return;
  }
  advance();
}

/** Prepara la respuesta para confirmarla con voz o con los botones. */
function showConfirm() {
  const q = WIZARD_QUESTIONS[state.qIndex];
  const text = String(state.draft || "").trim();
  state.qError = "";
  if (q.id === "what") {
    if (text.length < 2) return;
    if (prohibitedMatch(text)) { state.qError = PROHIBITED_REPLY; render(); return; }
  }
  if (q.id === "zone") return confirmZone(text);
  if (q.id === "customers") { confirmCustomers(text); return; }
  if (q.id === "payments") {
    const selection = selectedChoices(q);
    if (text && !parsePayments(text) && !selection.length) return;
    state.confirmText = selection.map((id) => q.options.find((o) => o.id === id)?.label || id).join(", ");
    state.phase = "confirm";
    render();
    return;
  }
  if (q.id === "goals") {
    const labels = (q.options || []).filter(({ id }) => state.answers.goals.includes(id)).map(({ label }) => label);
    const parts = [labels.join(", "), text || state.answers.goalsNote].filter(Boolean);
    if (!parts.length) return;
    state.confirmText = parts.join(" · ");
    state.phase = "confirm";
    render();
    return;
  }
  if (!text) return;
  state.confirmText = text;
  state.phase = "confirm";
  render();
}

/** Confirma el turno y avanza (botón Sí). CoDIA no repite nada: pasa a la pregunta siguiente. */
function confirmYes() {
  voiceConfirmation = false;
  state.voiceError = "";
  const q = WIZARD_QUESTIONS[state.qIndex];
  const text = String(state.confirmText || state.draft || "").trim();

  if (q.id === "what") {
    state.answers.what = text;
  } else if (q.id === "slogan") {
    state.answers.sloganText = text;
    if (state.answers.sloganSource !== "codia") state.answers.sloganSource = "user";
  } else if (q.id === "name") {
    state.answers.name = text;
  } else if (q.id === "payments") {
    state.answers.payments = selectedChoices(q);
  } else if (q.id === "goals") {
    confirmTranscription();
    return;
  } else if (state.pendingAnswer) {
    Object.assign(state.answers, state.pendingAnswer);
  }
  state.pendingAnswer = null;
  saveProgress();
  advance();
}

/** Vuelve a modo edición para corregir (botón Corregir): borra lo capturado
 *  para poder volver a hablar (o escribir) desde cero. Sin voz de la IA. */
function confirmCorrect() {
  voiceConfirmation = false;
  state.voiceError = "";
  if (speaking) {
    speakToken++;
    codiaStop();
    speaking = false;
  }
  state.choiceOverrides.clear();
  state.pendingAnswer = null;
  state.phase = "answering";
  state.qError = "";
  state.draft = "";
  state.confirmText = "";
  render();
  focusAnswer();
}

/** Zona: CP con cinco dígitos; si el catálogo no lo resuelve, corrección o alternativa. */
async function confirmZone(text) {
  const cp = parseCp(text);
  if (!cp) {
    state.qError = isValidCp(text) ? "Confirma el código postal." : "Dame el código postal con sus cinco dígitos.";
    render();
    return;
  }
  state.qError = "";
  state.phase = "validating";
  render();
  const validating = () => state.screen === "q" && state.phase === "validating" && WIZARD_QUESTIONS[state.qIndex]?.id === "zone";
  let hit = null;
  try {
    hit = await api("GET", `/v1/cp/${cp}`, undefined, null);
  } catch (e) {
    if (!validating()) return;
    state.phase = "answering";
    if (e?.status === 404) {
      state.qError = "Ese código postal no está en el catálogo oficial. Revísalo o elige tu estado y municipio.";
      render();
      return;
    }
    state.qError = "No pude consultar el catálogo ahora. Elige tu estado y municipio.";
    openAltZone();
    return;
  }
  if (!validating()) return;
  state.pendingAnswer = { zone: { cp, municipio: hit.municipio, estado: hit.estado } };
  state.confirmText = `${cp} — ${hit.municipio}, ${hit.estado}`;
  state.phase = "confirm";
  saveProgress();
  render();
}

/** «No sé mi código postal»: estado + municipio, sólo aquí. */
function openAltZone() {
  state.submode = "altzone";
  state.draft = "";
  state.zoneSelection = savedZoneSelection();
  askFollowup("Elige tu estado y tu municipio.");
}

function confirmAltZone() {
  const zone = zoneFromSelection(state.zoneSelection);
  if (!zone) return;
  state.pendingAnswer = { zone };
  state.confirmText = `${zone.municipio}, ${zone.estado}`;
  state.phase = "confirm";
  saveProgress();
  render();
}

/** Clientes: turno abierto, público deseado, «no sé» con ejemplos, canales aparte. */
function confirmCustomers(text) {
  if (state.submode === "examples") {
    const picked = state.examplePicks.map((s) => s);
    const custom = text && !needsHelp(text) ? text : "";
    const combined = [...picked, custom].filter(Boolean).join(", ");
    if (!combined) { state.qError = "Toca los ejemplos que te sirvan o escribe el tuyo."; render(); return; }
    state.pendingAnswer = { customersText: combined, customersDesired: false };
    state.confirmText = combined;
    state.phase = "confirm";
    state.submode = null;
    saveProgress();
    render();
    return;
  }
  if (state.submode === "desired") {
    if (!text) { state.qError = "Cuéntame a quién te gustaría llegar, o sáltalo."; render(); return; }
    state.pendingAnswer = { customersText: text, customersDesired: true };
    state.confirmText = text;
    state.phase = "confirm";
    state.submode = null;
    saveProgress();
    render();
    return;
  }
  if (state.choiceOverrides.size) {
    const relevant = selectedChoices(WIZARD_QUESTIONS[state.qIndex]);
    const labels = CUSTOMER_OPTIONS.filter(({ id }) => relevant.includes(id)).map(({ label }) => label.toLowerCase());
    if (text && !parseCustomers(text).length) labels.push(text);
    text = labels.join(", ");
  }
  if (!text) { advance(); return; }
  const channel = channelOnly(text);
  if (channel) {
    state.answers.customersText = text;
    saveProgress();
    state.submode = "channel";
    state.draft = "";
    state.choiceOverrides.clear();
    askFollowup(`¿Quién te compra por ${channel}? Por ejemplo: vecinos, negocios, familias.`);
    return;
  }
  if (notSelling(text)) {
    state.answers.customersText = text;
    state.answers.customersDesired = true;
    saveProgress();
    state.submode = "desired";
    state.draft = "";
    state.choiceOverrides.clear();
    askFollowup(`${DESIRED_QUESTION} Dilo como te gustaría que llegaran.`);
    return;
  }
  if (needsHelp(text)) {
    state.submode = "examples";
    state.examples = customerExamples(state.answers.what);
    state.examplePicks = [];
    state.draft = "";
    askFollowup("Toca las ideas que te sirvan o escribe otra.");
    return;
  }
  state.pendingAnswer = { customersText: text, customersDesired: false };
  state.confirmText = text;
  state.phase = "confirm";
  saveProgress();
  render();
}

function back() {
  codiaStop();
  speakToken++;
  speaking = false;
  dictation.pause();
  state.qError = "";
  state.choiceOverrides.clear();
  state.followup = "";
  if (state.screen === "created") {
    state.screen = "proposal";
    render();
    window.scrollTo(0, 0);
    return;
  }
  if (state.screen === "proposal" && state.created) {
    state.screen = "created";
    render();
    return;
  }
  if (state.screen === "proposal") {
    state.screen = "q";
    state.qIndex = WIZARD_QUESTIONS.length - 1;
    state.phase = "answering";
    render();
    return;
  }
  if (state.screen === "building") { state.screen = "proposal"; render(); return; }
  if (state.qIndex > 0) {
    state.qIndex--;
    state.phase = "answering";
    state.draft = draftFor(WIZARD_QUESTIONS[state.qIndex]);
    state.submode = null;
    state.examplePicks = [];
    render();
    return;
  }
  // Primera pregunta: no hay pantalla previa; el núcleo queda en reposo.
  state.phase = "answering";
  render();
}

function revisitQuestion(index) {
  if (state.screen !== "q" || index >= state.qIndex) return;
  speakToken++;
  codiaStop();
  speaking = false;
  dictation.pause();
  clearTimeout(silenceTimer);
  silenceAction = null;
  speechActive = false;
  speechEndedAt = null;
  voiceConfirmation = false;
  state.qIndex = index;
  state.submode = null;
  state.pendingAnswer = null;
  state.confirmText = "";
  state.draft = draftFor(WIZARD_QUESTIONS[index]);
  state.choiceOverrides.clear();
  state.examplePicks = [];
  state.voiceError = "";
  saveProgress();
  askCurrent();
}

function draftFor(q) {
  const a = state.answers;
  if (q.id === "what") return a.what || "";
  if (q.id === "slogan") return a.sloganText || "";
  if (q.id === "name") return a.name || "";
  if (q.id === "zone") return a.zone?.cp || "";
  if (q.id === "customers") return a.customersText || "";
  if (q.id === "goals") return a.goalsNote || "";
  return "";
}

// ---------- Resumen ----------

function startBuilding() {
  speakToken++;
  codiaStop();
  speaking = false;
  dictation.pause();
  state.screen = "building";
  render();
  buildProposalScreen();
}

function buildProposalScreen() {
  if (state.screen !== "building") return;
  state.proposal = buildProposal(state.answers, state.resolvedWhat);
  state.screen = "proposal";
  state.showChoices = false;
  state.editing = null;
  state.editError = "";
  render();
}

function pickSuggestion(s) {
  state.resolvedWhat = { categoryId: s.categoryId, subcategoryId: s.subcategoryId || null };
  state.showChoices = false;
  state.proposal = buildProposal(state.answers, state.resolvedWhat);
  saveProgress();
  render();
}

// ---------- Resumen: edición en el mismo lugar ----------
// Nada de «Cambiar algo»: cada dato editable abre su campo en la fila y listo.

function startEdit(field) {
  state.editing = field;
  state.editError = "";
  state.zoneAlt = false;
  if (field === "zone") state.zoneSelection = savedZoneSelection();
  const a = state.answers;
  state.editDraft = field === "name" ? a.name || "" : field === "what" ? a.what || "" : field === "slogan" ? a.sloganText || "" : a.zone?.cp || "";
  render();
  const input = document.querySelector(".dz-edit input, .dz-edit select");
  if (input) input.focus();
}

function cancelEdit() {
  state.editing = null;
  state.editError = "";
  state.zoneAlt = false;
  render();
}

function finishEdit() {
  state.editing = null;
  state.editError = "";
  state.zoneAlt = false;
  state.proposal = buildProposal(state.answers, state.resolvedWhat);
  saveProgress();
  render();
}

function applyEdit() {
  const field = state.editing;
  const text = String(state.editDraft || "").trim();
  if (field === "name") {
    if (text.length < 2) { state.editError = "Escribe el nombre de tu negocio."; render(); return; }
    state.answers.name = text;
    finishEdit();
    return;
  }
  if (field === "what") {
    if (text.length < 2) { state.editError = MIN_CHARS_REPLY; render(); return; }
    if (prohibitedMatch(text)) { state.editError = PROHIBITED_REPLY; render(); return; }
    state.answers.what = text;
    // El giro declarado cambió: la sugerencia anterior ya no aplica. Se vuelve a
    // consultar la cola del equipo y, si no hay coincidencia clara, quedará pendiente.
    state.resolvedWhat = null;
    finishEdit();
    return;
  }
  if (field === "slogan") {
    state.answers.sloganText = text;
    state.answers.sloganSource = text ? "user" : "";
    finishEdit();
    return;
  }
  if (field === "zone") {
    saveZoneEdit();
  }
}

async function saveZoneEdit() {
  if (state.zoneAlt) {
    const zone = zoneFromSelection(state.zoneSelection);
    if (!zone) { state.editError = "Elige estado y municipio."; render(); return; }
    state.answers.zone = zone;
    finishEdit();
    return;
  }
  const cp = parseCp(state.editDraft);
  if (!cp) { state.editError = "Dame el código postal con sus cinco dígitos."; render(); return; }
  state.editError = "";
  render();
  let hit = null;
  try {
    hit = await api("GET", `/v1/cp/${cp}`, undefined, null);
  } catch (e) {
    state.editError = e?.status === 404 ? "Ese código postal no está en el catálogo oficial de SEPOMEX. Revísalo." : "No pude consultar el catálogo ahora. Inténtalo de nuevo.";
    render();
    return;
  }
  state.answers.zone = { cp, municipio: hit.municipio, estado: hit.estado };
  finishEdit();
}

// ---------- Contacto del alta demo ----------

function needsNewAccount() {
  if (!state.config?.dev_signup) return false;
  if (readStudioAccount()) return false;
  const attempt = loadAttempt();
  return !attempt.account;
}

function needsDemoContact() {
  return state.config?.payments_mode === "fixture" && needsNewAccount();
}

function contactReady() {
  if (!needsDemoContact()) return true;
  return validEmail(state.contact.email) && validPhoneMx(state.contact.phone);
}

// ---------- Crear la página (mismo flujo que el Modo Fácil) ----------

function buildSpec(draft, style) {
  const spec = {
    name: String(draft.name).slice(0, 80),
    business_giro: draft.business_giro || "",
    tagline: (String(draft.tagline || "Pedidos en línea").trim() || "Pedidos en línea").slice(0, 140),
    about: String(draft.about || "").slice(0, 800),
    theme: style.id,
    ...(state.config?.style_cover_art ? { cover_art: draft.cover_art || STYLE_COVER_ART } : {}),
    accent: draft.accent || "#0f766e",
    palette: { bg: style.bg, surface: style.surface, text: style.text, accent: draft.accent || "#0f766e" },
    contact: {
      whatsapp: draft.contact?.whatsapp || "",
      email: draft.contact?.email || "",
      phone: draft.contact?.phone || "",
      address: String(draft.contact?.address || "").slice(0, 180),
    },
    faq: (draft.faq || []).filter((f) => f?.q && f?.a).slice(0, 6),
  };
  return spec;
}

function serverProducts(products) {
  const used = [];
  return (products || [])
    .filter((p) => p && p.active !== false && Number(p.price_cents) > 0)
    .map((p, idx) => {
      const sku = generateSku(p.name, idx, used);
      used.push(sku);
      const item = {
        sku,
        name: String(p.name || "Producto").slice(0, 80),
        price_cents: Number(p.price_cents),
        category: String(p.category || "General").slice(0, 40),
        description: String(p.description || "").slice(0, 240),
        shippable: p.shippable !== false,
      };
      if (Array.isArray(p.variants) && p.variants.length) item.variants = p.variants;
      return item;
    });
}

function readStudioAccount() {
  try {
    const raw = JSON.parse(localStorage.getItem(STUDIO_STORE_KEY) || "null");
    return raw?.account?.token && raw?.account?.providerId ? raw.account : null;
  } catch {
    return null;
  }
}

function loadAttempt() {
  try {
    const raw = JSON.parse(localStorage.getItem(ATTEMPT_KEY) || "null");
    if (raw?.v === 1 && typeof raw.id === "string") return raw;
  } catch {}
  const rnd = globalThis.crypto?.randomUUID ? crypto.randomUUID().replaceAll("-", "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return newCreateAttempt(`dz.${rnd}`);
}

function saveAttempt(attempt) {
  try { localStorage.setItem(ATTEMPT_KEY, JSON.stringify(attempt)); } catch {}
}

function clearAttempt() {
  try { localStorage.removeItem(ATTEMPT_KEY); } catch {}
}

/** «Empezar de nuevo»: otra tienda es otra intención, pero la cuenta ya creada se conserva. */
function restartAttempt() {
  const prev = loadAttempt();
  clearAttempt();
  if (prev.account) { const next = loadAttempt(); next.account = prev.account; saveAttempt(next); }
}

function persistHandoff(draft, siteId, slug, account) {
  try { localStorage.removeItem(PROGRESS_KEY); localStorage.removeItem("ism.descubre.progress.v1"); } catch {}
  clearAttempt();
  try {
    const prev = JSON.parse(localStorage.getItem(STUDIO_STORE_KEY) || "{}") || {};
    localStorage.setItem(STUDIO_STORE_KEY, JSON.stringify({
      ...prev,
      account: account ? { ...prev.account, ...account } : prev.account || null,
      activeSiteId: siteId || prev.activeSiteId || null,
    }));
    localStorage.setItem(FACIL_DRAFT_KEY, JSON.stringify({
      draft,
      siteId: siteId || null,
      slug: slug || null,
      published: false,
      publishedUrl: null,
      payoutSummary: null,
    }));
  } catch {}
}

function wizardUrl(siteId) {
  const url = new URL("./facil", import.meta.url);
  url.search = new URLSearchParams({ desde: "codia", guia: "0", paso: "2" });
  if (siteId) url.searchParams.set("site", siteId);
  return url.pathname + url.search;
}

/** Gestión de una tienda existente. */
function editUrl(siteId, section) {
  const url = new URL("./facil", import.meta.url);
  url.search = new URLSearchParams({ site: siteId, guia: "0", editar: "1", desde: "codia" });
  if (section) url.searchParams.set("seccion", section);
  return url.pathname + url.search;
}

function rememberCreated(siteId) {
  const url = new URL(location.href);
  url.searchParams.set("tienda", siteId);
  history.replaceState(null, "", url);
  try {
    sessionStorage.setItem(CREATED_KEY, JSON.stringify({ siteId, answers: state.answers, resolvedWhat: state.resolvedWhat }));
  } catch {}
}

async function restoreCreated() {
  const siteId = new URL(location.href).searchParams.get("tienda");
  if (!siteId) return false;
  try {
    const receipt = JSON.parse(sessionStorage.getItem(CREATED_KEY) || "null");
    const account = readStudioAccount();
    if (receipt?.siteId !== siteId || !account?.token) return false;
    const site = await api("GET", `/v1/sites/${encodeURIComponent(siteId)}`, undefined, account.token);
    if (site.id !== siteId) return false;
    state.answers = migrateAnswers(receipt.answers);
    state.resolvedWhat = receipt.resolvedWhat || null;
    state.proposal = buildProposal(state.answers, state.resolvedWhat);
    const saved = JSON.parse(localStorage.getItem(FACIL_DRAFT_KEY) || "null");
    const local = saved?.siteId === siteId ? saved.draft : state.proposal.draft;
    const draft = { ...local, ...site.spec, contact: { ...site.spec?.contact },
      products: Array.isArray(site.products) ? site.products : [] };
    const published = site.status === "PUBLISHED";
    state.created = { siteId, slug: site.slug, account, draft, published,
      publishedUrl: published ? new URL(`./s/${encodeURIComponent(site.slug)}/`, import.meta.url).href : null,
      error: "" };
    state.screen = "created";
    return true;
  } catch {
    return false;
  }
}

async function createMyPage() {
  if (state.creating) return;
  if (!contactReady()) {
    state.contactError = CONTACT_ERROR;
    render();
    return;
  }
  state.creating = true;
  state.createError = "";
  state.contactError = "";
  render();
  try {
    const draft = { ...state.proposal.draft, contact: { ...state.proposal.draft.contact } };
    draft.business_giro = String(state.answers.what || "").trim().slice(0, 120);
    if (state.contact.shareWhatsApp) draft.contact.whatsapp = "52" + phoneDigits(state.contact.phone);
    if (state.contact.shareEmail) draft.contact.email = state.contact.email.trim();
    if (state.contact.sharePhone) draft.contact.phone = phoneDigits(state.contact.phone);
    if (state.config?.style_cover_art && !draft.cover_art) draft.cover_art = STYLE_COVER_ART;
    const style = STYLE_OPTIONS.find((s) => s.id === draft.theme) || STYLE_OPTIONS[0];
    // Alta idempotente (B1): un reintento retoma el mismo intento, nunca crea otra tienda.
    const { siteId, slug, account } = await runCreateAttempt(loadAttempt(), {
      api,
      save: saveAttempt,
      existingAccount: readStudioAccount(),
      signup: !!state.config?.dev_signup,
      createUser: async () => {
        const suffix = Math.random().toString(36).slice(2, 7);
        const u = await api("POST", "/v1/users", { handle: `comerciante_${suffix}`, display_name: draft.name || "Mi Negocio" }, null);
        return { handle: u.user.handle, name: u.user.display_name, token: u.token };
      },
      provider: { display_name: draft.name || "Mi Negocio", kind: "HUMAN", capabilities: ["commerce"] },
      makeSlug: () => slugifyStoreName(draft.name, Math.random().toString(36).slice(2, 6)),
      spec: buildSpec(draft, style),
      products: serverProducts(draft.products),
      patch: async (siteId, token) => {
        const doc = await api("GET", `/v1/sites/${siteId}/document`, undefined, token);
        const btn = BUTTON_SIZE_OPTIONS[draft.buttonSize] || BUTTON_SIZE_OPTIONS.md;
        const ops = [
          {
            op: "tokens.set",
            tokens: { "btn-pad": btn.pad, "btn-font-size": btn.fontSize, "btn-radius": btn.radius, "btn-sm-pad": btn.smPad, "btn-sm-font-size": btn.smFontSize },
          },
        ];
        const banner = String(draft.promoBanner || "").trim();
        if (banner) ops.push({ op: "node.set_text", node_id: "hero_main", field: "eyebrow", value: banner.slice(0, 120) });
        await api("POST", `/v1/sites/${siteId}/document/patch`, { expected_revision: doc.revision, ops }, token);
      },
    });
    persistHandoff(draft, siteId, slug, account);
    state.creating = false;
    if (siteId) rememberCreated(siteId);
    codiaStop();
    window.location.replace(wizardUrl(siteId));
  } catch (err) {
    state.creating = false;
    state.createError = err?.status ? `${CREATE_ERROR} (${err.status})` : CREATE_ERROR;
    render();
  }
}

// ---------- Chrome (barra de arriba) ----------

function renderChrome() {
  const host = $("#dz-progress");
  if (!host) return;
  host.replaceChildren();
  if (state.screen === "building") return;

  const inQuestions = state.screen === "q";
  const dots = h("div", { class: "dz-dots", role: inQuestions ? "group" : null,
    "aria-label": inQuestions ? "Preguntas del asistente" : null, "aria-hidden": inQuestions ? null : "true" });
  WIZARD_QUESTIONS.forEach((q, i) => {
    const completed = !inQuestions || i < state.qIndex;
    const current = inQuestions && i === state.qIndex;
    const dot = h("span", { class: "dz-dot" + (completed ? " done" : current ? " now" : "") });
    if (!inQuestions) { dots.append(dot); return; }
    dots.append(h("button", { type: "button", class: "dz-step", disabled: !completed,
      "aria-current": current ? "step" : null, "aria-label": "Pregunta " + (i + 1) + ". " + q.title,
      onclick: () => revisitQuestion(i) }, dot));
  });
  host.append(dots);
  if (state.screen === "q") host.append(h("span", { class: "dz-count" }, `Pregunta ${state.qIndex + 1} de ${WIZARD_QUESTIONS.length}`));
  if (state.screen === "created") host.append(h("span", { class: "dz-count" }, "Tu tienda"));
  if (state.screen === "q") host.append(h("button", { class: "dz-again", type: "button", onclick: resetAll }, WIZARD_ENTRY.again));
}

// ---------- Piezas de UI ----------

function coreEl() {
  return visual.el;
}

function replayQuestion(q) {
  if (state.phase === "confirm" && voiceConfirmation) {
    sayDalia("Entendí: " + state.confirmText + ". ¿Es correcto?");
  } else if (state.phase === "asking") {
    if (state.followup) askFollowup(state.followup);
    else askCurrent();
  } else if (state.followup) {
    const spokenQuestion = questionSpeech({ title: state.followup });
    if (spokenQuestion) sayDalia(spokenQuestion);
  } else {
    say(questionSpeech(q), "q-" + q.id);
  }
}

function chooseVoiceMode(mode, focus = false) {
  if (mode === "type" && state.phase === "asking") return skipAudioWait();
  state.voiceMode = mode;
  state.voiceError = "";
  render();
  if (focus) $("[data-dz-dictation]")?.focus();
}

/** Nodo 6: en modo texto el campo real siempre visible y con el foco. */
function focusAnswer() {
  if (state.voiceMode === "type" && state.screen === "q" && state.phase === "answering") $("[data-dz-dictation]")?.focus();
}

/**
 * Nodo 9: corta la espera del audio de la pregunta y habilita el turno ya.
 * El token invalida el `say` en curso (askCurrent/askFollowup no tocan fases);
 * el dictado posterior y la confirmación sí/no quedan intactos.
 */
function skipAudioWait() {
  if (state.phase !== "asking") return;
  codiaStop();
  speakToken++;
  speaking = false;
  visual.setState("rest");
  visual.setLevel(0);
  state.phase = "answering";
  state.voiceError = "";
  if (state.voiceMode === "listen") state.voiceMode = "type"; // «Escribir»: teclado al instante
  render();
  focusAnswer();
}

/** Nodo 9: la respuesta se pinta desde que suena la pregunta, deshabilitada,
 * con salida para escribir sin esperar el audio. */
function waitingAnswer(q, a) {
  const box = renderAnswer(q, a);
  for (const control of box.querySelectorAll("button, input, select")) control.disabled = true;
  box.prepend(h("button", { class: "dz-write-now", type: "button", onclick: skipAudioWait }, "Escribir sin esperar"));
  return box;
}

function micControls() {
  if (silent || !voiceSupported()) return null;
  const armed = state.voiceMode === "listen";
  return h("div", { class: "dz-mic-controls" },
    h("button", { class: `btn ${armed ? "dz-stop" : "primary"}`, type: "button",
      disabled: !armed && state.phase === "asking",
      onclick: () => chooseVoiceMode(armed ? "type" : "listen", armed),
    }, armed ? "Detener" : "Hablar"));
}

function dictationField(input) {
  input.setAttribute("data-dz-dictation", "");
  if (state.voiceMode === "type") return input;
  input.hidden = true;
  return [input, h("output", { class: "dz-transcript", "data-dz-transcript": "", "aria-live": "polite", "aria-label": "Transcripción de tu respuesta" },
    state.draft || "Tu respuesta aparecerá aquí.")];
}

/** Bocina independiente por opción: la escucha no cambia la selección. */
function hearButton(text) {
  if (silent) return null;
  const label = String(text || "").trim();
  return h("button", {
    class: "dz-hear-opt",
    type: "button",
    "aria-label": `Escuchar ${label}`,
    title: `Escuchar ${label}`,
    onclick: (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (label) (label === "CoDi" ? say(label, "opt-codi") : sayDalia(label)).catch(() => {});
    },
  }, "🔊");
}

function multiChips(q, selection, onToggle) {
  return h(
    "div",
    { class: "dz-chips" },
    (q.options || []).map((o) =>
      h("div", { class: "dz-chip-wrap" },
        h("button", {
          class: `dz-chip${selection.includes(o.id) ? " on" : ""}`,
          type: "button",
          "data-dz-choice": o.id,
          "aria-pressed": selection.includes(o.id) ? "true" : "false",
          onclick: () => onToggle(o.id),
        }, o.label),
        hearButton(o.label),
      ),
    ),
  );
}

function selectionOptions(q) {
  return q.id === "customers" ? CUSTOMER_OPTIONS : q.options;
}

function selectedChoices(q) {
  const parsed = q.id === "customers" ? parseCustomers(state.draft) : parsePayments(state.draft);
  const base = parsed || state.answers.payments || [];
  const picked = selectionOptions(q).filter(({ id }) => state.choiceOverrides.get(id) ?? base.includes(id)).map(({ id }) => id);
  return picked.includes("ninguna") ? ["ninguna"] : picked;
}

function syncChoiceButtons(q) {
  const selection = selectedChoices(q);
  for (const button of document.querySelectorAll("[data-dz-choice]")) {
    const picked = selection.includes(button.dataset.dzChoice);
    button.setAttribute("aria-pressed", String(picked));
    button.classList.toggle("on", picked);
  }
}

function conversationalChoices(q) {
  const options = selectionOptions(q);
  return multiChips({ options }, selectedChoices(q), (id) => {
    const picked = selectedChoices(q).includes(id);
    if (q.id === "payments" && !picked) {
      if (id === "ninguna") {
        for (const option of options) state.choiceOverrides.set(option.id, false);
      } else {
        state.choiceOverrides.set("ninguna", false);
      }
    }
    state.choiceOverrides.set(id, !picked);
    syncChoiceButtons(q);
  });
}

function suggestionChips(items, onPick) {
  return h(
    "div",
    { class: "dz-sug-list", role: "list" },
    items.map((s) =>
      h("div", { class: "dz-sug-wrap" },
        h("button", {
          class: "dz-sug",
          type: "button",
          role: "listitem",
          onclick: () => onPick(s),
        },
          s.label,
          s.categoryLabel ? h("span", { class: "dz-sug-sub" }, s.categoryLabel) : null,
        ),
        hearButton(s.label),
      ),
    ),
  );
}

// ---------- Pantalla de pregunta ----------

function toggleNarration() {
  silent = !silent;
  try { sessionStorage.setItem(SILENT_KEY, silent ? "1" : "0"); } catch {}
  if (silent) {
    state.voiceError = "";
    codiaStop();
    speakToken++;
    speaking = false;
    visual.setState("rest");
    visual.setLevel(0);
    state.voiceMode = "type";
    if (state.phase === "confirm") {
      state.pendingAnswer = null;
      state.confirmText = "";
      voiceConfirmation = false;
      state.phase = "answering";
    } else if (state.phase === "asking") {
      state.phase = "answering";
    }
  } else {
    state.voiceMode = voiceSupported() ? "listen" : "type";
  }
  render();
  if (silent) focusAnswer();
  else replayQuestion(WIZARD_QUESTIONS[state.qIndex]);
}

function renderQuestion() {
  const q = WIZARD_QUESTIONS[state.qIndex];
  const a = state.answers;
  const wrap = h("div", { class: "dz-qwrap", "data-phase": state.phase });

  wrap.append(h("div", { class: "dz-voice-stage" },
    h("div", { class: "dz-stage-name" }, "CoDIA"),
    h("div", { class: "dz-core-row" }, coreEl()),
    h("span", { id: "dz-voice-status", class: "dz-voice-status", role: "status",
      "data-live": String(state.voiceStatus === "listening" && !speaking) }, voiceStatusLabel())));
  const panel = h("section", { class: "dz-conversation", "aria-labelledby": "dz-question" },
    h("div", { class: "dz-question-header" },
      h("h2", { id: "dz-question", class: "dz-qtitle" }, state.followup || q.title),
      h("button", { hidden: silent, class: "dz-hear", type: "button", "aria-label": "Volver a escuchar", title: "Volver a escuchar", onclick: () => replayQuestion(q) },
        h("span", { "aria-hidden": "true" }, "🔊"))));
  if (state.phase === "asking" && !state.followup) panel.append(h("p", { class: "dz-qhelp" }, q.help));
  if (state.phase === "confirm") panel.append(renderConfirm());
  else if (state.phase === "answering") panel.append(renderAnswer(q, a));
  else if (state.phase === "validating") panel.append(h("p", { role: "status" }, "Consultando el código postal…"));
  else panel.append(waitingAnswer(q, a)); // Nodo 9: campo anticipado mientras CoDIA pregunta
  if (state.voiceError) panel.append(h("p", { class: "dz-qerror", role: "status" }, state.voiceError));
  const controls = micControls();
  const voiceBar = controls || h("div", { class: "dz-mic-controls" });
  voiceBar.append(h("button", { type: "button", class: "dz-toggle-voice", onclick: toggleNarration }, silent ? "Activar voz" : "Prefiero escribir"));
  panel.append(voiceBar);
  wrap.append(panel);
  $("#dz-app").replaceChildren(wrap);
}

/** Confirmación del turno con botones para aceptar o corregir. */
function renderConfirm() {
  const box = h("div", { class: "dz-echo" });
  box.append(h("p", { class: "dz-echo-text" }, state.confirmText || state.draft || ""));
  box.append(h("p", { class: "dz-transcribe-note" }, "¿Es correcto?"));
  box.append(h("div", { class: "dz-echo-actions" },
    h("button", { class: "btn primary", type: "button", id: "dz-yes", onclick: confirmYes }, "Sí"),
    h("button", { class: "btn ghost", type: "button", onclick: confirmCorrect }, "Corregir"),
  ));
  return box;
}

function renderAnswer(q, a) {
  const box = h("div", { class: "dz-answer" });

  // «Confirmar» se habilita en vivo (dictado, teclado o toque) sin re-render: el foco
  // y el cursor no se mueven. Regla: oferta y CP exigen texto; el resto es opcional.
  const confirmDisabled = () => (q.id === "what" || q.id === "zone") && !String(state.draft || "").trim() && !(q.id === "zone" && state.answers.zone);
  const syncConfirm = () => {
    const b = document.getElementById("dz-confirm");
    if (b) b.disabled = confirmDisabled();
  };

  if (q.id === "zone" && state.submode === "altzone") {
    box.append(renderAltZone());
    box.append(h("p", { class: "dz-qhelp" }, "Fuente: Catálogo Nacional de Códigos Postales (SEPOMEX)."));
    return box;
  }

  if (q.kind === "what" || q.kind === "slogan" || q.kind === "name" || q.id === "customers" || (q.id === "zone" && state.submode !== "altzone")) {
    if (q.id === "customers" && state.submode !== "examples" && state.submode !== "desired") {
      box.append(conversationalChoices(q));
    }
    const input = h("input", {
      class: "dz-input",
      type: "text",
      value: state.draft,
      placeholder: q.id === "zone" ? "Cinco dígitos, por ejemplo 06000" : q.id === "customers" ? state.submode === "desired" ? "A quién te gustaría llegar…" : "Quiénes te compran…"
        : q.id === "slogan" ? "Escribe tu eslogan (opcional)"
        : q.id === "name" ? "Escribe el nombre de tu negocio" : "Tu respuesta",
      "aria-label": q.title,
      inputmode: q.id === "zone" ? "numeric" : undefined,
      maxlength: q.id === "zone" ? 5 : q.id === "name" ? 60 : 160,
      oninput: (e) => {
        state.draft = e.target.value;
        state.qError = "";
        syncConfirm();
        if (q.id === "customers" && state.submode !== "examples" && state.submode !== "desired") syncChoiceButtons(q);
      },
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); confirmTranscription(); } },
    });
    box.append(...[dictationField(input)].flat());
    if (q.id === "zone") box.append(h("p", { class: "dz-qhelp" }, "Fuente: Catálogo Nacional de Códigos Postales (SEPOMEX)."));

    if (q.id === "customers" && state.submode === "examples") {
      box.append(h("p", { class: "dz-sug-title" }, "Toca uno o varios, o escribe otro:"));
      box.append(h("div", { class: "dz-sug-list" },
        state.examples.map((ex) =>
          h("div", { class: "dz-sug-wrap" },
            h("button", {
              class: `dz-sug${state.examplePicks.includes(ex) ? " on" : ""}`,
              type: "button",
              "aria-pressed": state.examplePicks.includes(ex) ? "true" : "false",
              onclick: () => {
                const i = state.examplePicks.indexOf(ex);
                if (i >= 0) state.examplePicks.splice(i, 1);
                else state.examplePicks.push(ex);
                render();
              },
            }, ex),
            hearButton(ex),
          ),
        ),
      ));
    }
    if (q.id === "slogan") {
      box.append(h("div", { class: "dz-resume" },
        h("button", {
          class: "btn ghost",
          type: "button",
          onclick: () => {
            const sug = sloganProposal(state.answers.what);
            state.draft = sug;
            state.answers.sloganText = sug;
            state.answers.sloganSource = "codia";
            state.confirmText = sug;
            state.phase = "confirm";
            saveProgress();
            render();
          },
        }, "Sugiéreme uno"),
      ));
    }
    if (q.id === "name") {
      box.append(h("div", { class: "dz-resume" },
        h("button", {
          class: "btn ghost",
          type: "button",
          onclick: () => { state.namePicks = nameProposals(state.answers); render(); },
        }, q.magic || "Ponle nombre por mí"),
      ));
      if (state.namePicks.length) {
        box.append(h("div", { class: "dz-sug-list" },
          state.namePicks.map((n) =>
            h("div", { class: "dz-sug-wrap" },
              h("button", {
                class: "dz-sug",
                type: "button",
                onclick: () => { state.draft = n; state.namePicks = []; syncConfirm(); render(); },
              }, n, h("span", { class: "dz-sug-sub" }, "Toca para usarlo")),
              hearButton(n),
            ),
          ),
        ));
      }
    }
    // Nota tenue y legible: la persona verifica la transcripción.
    box.append(h("p", { class: "dz-transcribe-note" }, TRANSCRIBE_NOTE));
    if (q.id === "zone") {
      box.append(h("button", {
        class: "btn ghost dz-altzone",
        type: "button",
        onclick: openAltZone,
      }, "No sé mi código postal"));
    }
  } else if (q.kind === "payments") {
    box.append(conversationalChoices(q));
    const input = h("input", {
      class: "dz-input",
      type: "text",
      value: state.draft,
      placeholder: "O dime cómo te pagan…",
      "aria-label": q.title,
      oninput: (e) => { state.draft = e.target.value; state.qError = ""; syncChoiceButtons(q); },
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); confirmTranscription(); } },
    });
    box.append(...[dictationField(input)].flat());
    box.append(h("p", { class: "dz-transcribe-note" }, TRANSCRIBE_NOTE));
  } else if (q.kind === "multi") {
    box.append(multiChips(q, a[q.id] || [], (id) => {
      const list = a[q.id] || [];
      const i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1); else list.push(id);
      a[q.id] = list;
      saveProgress();
      render();
    }));
    // Además de tocar/teclear una opción, se puede escribir o dictar el objetivo.
    const input = h("input", {
      class: "dz-input",
      type: "text",
      value: state.draft,
      placeholder: q.id === "goals" ? "O escribe o dicta lo que quieres lograr…" : "O escribe tu respuesta…",
      "aria-label": q.title,
      oninput: (e) => { state.draft = e.target.value; state.qError = ""; },
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); confirmTranscription(); } },
    });
    box.append(...[dictationField(input)].flat());
    box.append(h("p", { class: "dz-transcribe-note" }, TRANSCRIBE_NOTE));
    box.append(h("p", { class: "dz-skip" }, "Si algo no aplica, sigue nomás."));
  }

  if (state.qError) box.append(h("p", { class: "dz-qerror" }, state.qError));

  box.append(h("nav", { class: "dz-nav" },
    state.qIndex > 0 || state.screen !== "q" ? h("button", { class: "btn ghost", type: "button", onclick: back }, "Atrás") : h("span", {}),
    h("button", {
      class: "btn primary",
      type: "button",
      id: "dz-confirm",
      onclick: confirmTranscription,
      disabled: confirmDisabled(),
    }, q.id === "what" || q.id === "slogan" || q.id === "customers" || q.id === "payments" ? "Confirmar" : "Continuar"),
  ));
  return box;
}

function renderAltZone() {
  const box = h("div", { class: "dz-altzone-box" });
  const next = h("button", { class: "btn primary", type: "button", onclick: confirmAltZone }, "Continuar");
  box.append(renderZoneSelects((valid) => { next.disabled = !valid; }));
  if (state.qError) box.append(h("p", { class: "dz-qerror" }, state.qError));
  box.append(h("nav", { class: "dz-nav" },
    h("button", { class: "btn ghost", type: "button", onclick: () => { state.submode = null; state.followup = ""; state.phase = "answering"; state.qError = ""; render(); } }, "Atrás"),
    next,
  ));
  return box;
}

// ---------- Armado y resumen ----------

function renderBuilding() {
  const box = h("section", { class: "dz-building", role: "status", "aria-label": "Armando tu página" },
    h("div", { class: "dz-spinner" }),
  );
  $("#dz-app").replaceChildren(box);
}

// El previsual de CoDIA reutiliza el del Modo Fácil sin tocar sus archivos: aquí
// se corrige sólo la indicación vieja de «Paso 3», que ya no existe en este recorrido.
function codiaPreviewHtml(draft) {
  const preview = !state.created && state.config?.style_cover_art && !draft.cover_art
    ? { ...draft, cover_art: STYLE_COVER_ART } : draft;
  return renderLocalPreviewHtml(preview, state.created?.published ? state.created.slug : null).replace(
    "Agrega tu primer producto en el Paso 3 y aparecerá aquí al instante.",
    "Agrega tu primer producto en «Producto/Servicio» y aparecerá aquí al instante.",
  );
}

function renderProposal() {
  const review = Boolean(state.created);
  const p = state.proposal;
  const frame = h("iframe", { title: "Vista previa de tu página", srcdoc: codiaPreviewHtml(p.draft) });

  const editButton = (field, label) => h("button", {
    class: "dz-mini-link",
    type: "button",
    onclick: () => startEdit(field),
  }, label);

  const rows = p.summary.map((row) => {
    const cell = h("div", { class: "dz-plan-row" });
    cell.append(h("span", { class: "dz-plan-k" }, row.k));
    // El valor principal siempre se ve; las líneas («Hoy usas…») van debajo.
    // Antes las líneas reemplazaban a «Cobra con CoDi vía Pey».
    if (row.v) cell.append(h("span", { class: "dz-plan-v" }, row.v));
    if (row.lines?.length) cell.append(h("div", { class: "dz-plan-lines" }, row.lines.map((l) => h("span", {}, l))));
    if (row.note) cell.append(h("span", { class: "dz-tag" }, row.note));
    if (!review && row.k === "Eslogan") {
      cell.append(state.editing === "slogan"
        ? renderEditBox("slogan", { maxlength: 140, "aria-label": "Editar eslogan" })
        : editButton("slogan", "Editar eslogan"));
    }
    if (!review && row.k === "Tu página se llama") {
      cell.append(state.editing === "name"
        ? renderEditBox("name", { maxlength: 60, "aria-label": "Editar nombre" })
        : editButton("name", "Editar nombre"));
    }
    if (!review && row.k === "Lo tuyo es") {
      cell.append(state.editing === "what"
        ? renderEditBox("what", { maxlength: 160, "aria-label": "Editar lo que ofreces" })
        : editButton("what", "Editar giro declarado"));
    }
    if (row.help) cell.append(h("span", { class: "dz-plan-help" }, row.help));
    if (row.entregaLocal) cell.append(h("span", { class: "dz-plan-extra" }, row.entregaLocal));
    if (row.payoutNote) cell.append(h("span", { class: "dz-plan-help" }, row.payoutNote));
    if (!review && row.k === "Ubicación") {
      cell.append(state.editing === "zone"
        ? renderEditBox("zone", { inputmode: "numeric", maxlength: 5, "aria-label": "Editar código postal" })
        : editButton("zone", "Editar ubicación"));
    }
    if (row.k === "Giro en ISyMarket") {
      if (!review) cell.append(h("button", { class: "dz-mini-link", type: "button", onclick: () => { state.showChoices = !state.showChoices; render(); } }, "Editar clasificación"));
    }
    return cell;
  });

  const plan = h("section", { class: "dz-plan" },
    rows,
    !review && state.showChoices
      ? h("div", { class: "dz-plan-choices" },
          h("p", { class: "dz-sug-title" }, SUGGEST_CHIPS_TITLE),
          suggestionChips(allCategoryChoices(), pickSuggestion),
        )
      : null,
    !review && p.ideas ? h("details", { class: "dz-plan-note" },
      h("summary", {}, "Ideas para tu tienda"),
      h("p", {}, "Plantilla sugerida: ", p.ideas.template),
      h("p", {}, "Ejemplos para tu catálogo: ", p.ideas.products.join(", "))) : null,
    !review ? h("p", { class: "dz-plan-note" }, PROPOSAL_NOTE) : null,
    !review ? renderContactBlock() : null,
    h("div", { class: "dz-plan-ctas" },
      review ? h("button", { class: "btn primary", type: "button", onclick: back }, "Volver a mi tienda") : h("button", {
        class: "btn primary big",
        id: "dz-create",
        type: "button",
        disabled: state.creating || !contactReady(),
        onclick: createMyPage,
      }, state.creating ? (needsNewAccount() ? "Creando tu cuenta…" : "Creando tu página…") : needsNewAccount() ? CREATE_ACCOUNT_CTA : CREATE_CTA),
    ),
    state.contactError ? h("p", { class: "dz-plan-error" }, state.contactError) : null,
    state.createError ? h("p", { class: "dz-plan-error" }, `${state.createError} `) : null,
    state.createError ? h("button", { class: "btn", type: "button", onclick: createMyPage }, RETRY_CTA) : null,
  );

  const box = h("section", { class: "dz-prop" },
    h("div", {},
      h("h2", {}, PROPOSAL_TITLE),
      plan,
    ),
    h("aside", { class: "dz-preview" },
      h("div", { class: "dz-phone" }, frame),
      h("p", { class: "mini" }, "Así se ve en el celular. El catálogo empieza vacío: lo llenas en el editor."),
    ),
  );
  $("#dz-app").replaceChildren(box);
}

function renderEditBox(field, attrs = {}) {
  const box = h("div", { class: "dz-edit" });
  if (field === "zone" && state.zoneAlt) {
    box.append(renderZoneSelects());
  } else {
    box.append(h("input", {
      class: "dz-input",
      type: "text",
      value: state.editDraft,
      ...attrs,
      oninput: (e) => { state.editDraft = e.target.value; state.editError = ""; },
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); applyEdit(); } },
    }));
  }
  if (field === "zone") {
    box.append(h("button", {
      class: "dz-mini-link",
      type: "button",
      onclick: () => { state.zoneAlt = !state.zoneAlt; state.editError = ""; render(); },
    }, state.zoneAlt ? "Usar código postal" : "No sé mi código postal"));
  }
  box.append(h("div", { class: "dz-edit-actions" },
    h("button", { class: "btn", type: "button", onclick: applyEdit }, "Listo"),
    h("button", { class: "btn ghost", type: "button", onclick: cancelEdit }, "Cancelar"),
  ));
  if (state.editError) box.append(h("p", { class: "dz-qerror" }, state.editError));
  return box;
}

function zoneFromSelection({ estado, municipio }) {
  const region = ZONAS_MX.find((entry) => String(entry.id) === estado);
  return region?.municipios.includes(municipio) ? { cp: "", municipio, estado: region.label } : null;
}

function savedZoneSelection() {
  const existing = state.answers.zone;
  const region = ZONAS_MX.find((entry) => entry.label === existing?.estado || String(entry.id) === existing?.estado);
  return {
    estado: region ? String(region.id) : "",
    municipio: region?.municipios.includes(existing?.municipio) ? existing.municipio : "",
  };
}

function renderZoneSelects(onValidity = () => {}) {
  const selection = state.zoneSelection;
  const stateKey = "estado", townKey = "municipio";
  const validate = () => onValidity(Boolean(zoneFromSelection(selection)));
  const normalize = text => text.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const states = [...ZONAS_MX].sort((a, b) => a.label.localeCompare(b.label, "es-MX"));
  const towns = () => states.find(e => e.id === selection[stateKey])?.municipios || [];

  function list(label, key, items, onChange) {
    const search = h("input", {
      type: "search", class: "dz-input", "aria-label": "Buscar " + label.toLowerCase(),
      placeholder: "Buscar…", autocomplete: "off",
    });
    const select = h("select", { class: "dz-input", size: 4, "aria-label": label });
    function fill() {
      const term = normalize(search.value);
      const matches = items().filter(item => normalize(item.label).includes(term));
      select.style.setProperty("--rows", String(Math.max(1, Math.min(4, matches.length))));
      select.replaceChildren(
        h("option", { value: "", hidden: true }, "Elige una opción"),
        ...matches.map(item => h("option", { value: item.id }, item.label)),
      );
      if (!matches.length) select.append(h("option", { disabled: true },
        search.disabled ? "Elige primero el estado" : "Sin coincidencias"));
      const prev = selection[key] || "";
      select.value = prev;
      if (prev && !select.value) {
        selection[key] = "";
        onChange?.();
      }
    }
    const update = () => {
      if (selection[key] === select.value) return;
      selection[key] = select.value;
      onChange?.();
    };
    select.addEventListener("change", update);
    search.addEventListener("input", fill);
    search.addEventListener("keydown", e => {
      if (e.key !== "Enter" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const first = select.querySelector("option:not([hidden]):not([disabled])");
      if (!first) return;
      select.value = first.value;
      update();
      select.focus();
    });
    return {
      el: h("div", { class: "dz-zone-field" }, h("strong", {}, label), search, select),
      reset(disabled = false) {
        search.disabled = select.disabled = disabled;
        search.value = "";
        fill();
      },
    };
  }
  const town = list("Municipio o alcaldía", townKey, () => towns().map(m => ({ id: m, label: m })), validate);
  const region = list("Estado", stateKey, () => states, () => {
    selection[townKey] = "";
    town.reset(!selection[stateKey]);
    validate();
  });
  region.reset();
  validate();
  town.reset(!selection[stateKey]);
  return h("div", { class: "dz-zones" }, region.el, town.el);
}

/** Error visible por campo. Vacío mientras no haya nada escrito. */
function contactFieldError(field) {
  const value = field === "email" ? state.contact.email : state.contact.phone;
  if (!String(value || "").trim()) return "";
  if (field === "email") return validEmail(value) ? "" : "Escribe un correo válido, por ejemplo ana@negocio.mx.";
  return validPhoneMx(value) ? "" : "El teléfono debe tener diez dígitos nacionales.";
}

function renderContactBlock() {
  if (!needsDemoContact()) return null;
  const emailError = contactFieldError("email");
  const phoneError = contactFieldError("phone");
  const emailInput = h("input", {
    id: "dz-email", list: "dz-mail-domains",
    class: "dz-input",
    type: "email",
    inputmode: "email",
    autocomplete: "email",
    maxlength: 120,
    value: state.contact.email,
    "aria-label": "Correo electrónico",
    "aria-invalid": emailError ? "true" : "false",
    "aria-describedby": "dz-email-error",
    oninput: (e) => {
      state.contact.email = e.target.value;
      const [name, prefix = ""] = e.target.value.trim().split("@");
      document.getElementById("dz-mail-domains").replaceChildren(...EMAIL_DOMAINS
        .filter(domain => name && domain.startsWith(prefix.toLowerCase()))
        .map(domain => h("option", { value: name + "@" + domain })));
      syncCreate();
    },
  });
  const phoneInput = h("input", {
    id: "dz-phone",
    class: "dz-input dz-phone-input",
    type: "tel",
    inputmode: "numeric",
    autocomplete: "tel-national",
    value: state.contact.phone,
    "aria-label": "Teléfono de diez dígitos nacionales",
    "aria-invalid": phoneError ? "true" : "false",
    "aria-describedby": "dz-phone-error",
    // Sin maxlength ni recorte: se conserva el valor normalizado completo para poder
    // rechazar 9 u 11 dígitos aun pegados. +52 inicial se descuenta al normalizar.
    oninput: (e) => { state.contact.phone = phoneDigits(e.target.value); syncCreate(); },
  });
  return h("div", { class: "dz-contact" },
    h("p", { class: "dz-sug-title" }, "Para crear tu cuenta"),
    h("datalist", { id: "dz-mail-domains" }),
    h("label", { class: "dz-field" }, h("span", {}, "Correo electrónico"), emailInput,
      h("span", { class: "dz-field-error", id: "dz-email-error", role: "alert", "aria-live": "polite" }, emailError)),
    h("label", { class: "dz-field" }, h("span", {}, "Teléfono"),
      h("div", { class: "dz-phone-row" }, h("span", { class: "dz-phone-prefix" }, "México +52"), phoneInput),
      h("span", { class: "dz-field-error", id: "dz-phone-error", role: "alert", "aria-live": "polite" }, phoneError)),
    h("p", { class: "dz-plan-help" }, "Los datos de tu cuenta son privados. Elige qué mostrar en tu tienda."),
    ...[["shareEmail", "Mostrar correo"], ["sharePhone", "Mostrar teléfono"], ["shareWhatsApp", "Usar este número para WhatsApp"]].map(([key, label]) =>
      h("label", {}, h("input", { type: "checkbox", checked: !!state.contact[key], onchange: e => { state.contact[key] = e.target.checked; } }), " " + label)),
    state.contactError ? h("p", { class: "dz-plan-error", id: "dz-contact-error" }, state.contactError) : null,
  );
}

function syncCreate() {
  const b = document.getElementById("dz-create");
  if (!b) return;
  const ready = contactReady();
  b.disabled = state.creating || !ready;
  // Errores junto al campo, sin re-render: se actualizan texto y aria en vivo.
  for (const field of ["email", "phone"]) {
    const input = document.getElementById(`dz-${field}`);
    const help = document.getElementById(`dz-${field}-error`);
    const message = contactFieldError(field);
    if (input) input.setAttribute("aria-invalid", message ? "true" : "false");
    if (help) help.textContent = message;
  }
  if (ready) {
    state.contactError = "";
    const err = document.getElementById("dz-contact-error");
    if (err) err.textContent = "";
  }
}

// ---------- Tienda creada: acceso de dueño por secciones (sin publicar desde aquí) ----------

function renderCreated() {
  const c = state.created;
  const vp = c.previewViewport === "desktop" ? "desktop" : "mobile";
  const frame = h("iframe", { title: "Vista previa de tu tienda", srcdoc: codiaPreviewHtml(c.draft) });
  // Vista previa adaptativa: cómo la verán en el celular o en una computadora.
  const vpBtn = (id, label) => h("button", {
    type: "button",
    "aria-pressed": String(vp === id),
    class: vp === id ? "on" : "",
    onclick: () => { state.created.previewViewport = id; renderCreated(); },
  }, label);
  const actions = h("div", { class: "dz-created-actions" },
    // «Tienda» entra al menú de Editar («Perfil» sigue en fotos por compatibilidad del editor).
    c.published ? h("a", { class: "btn primary big", href: editUrl(c.siteId) }, EDIT_CTA)
      : h("a", { class: "btn primary big", href: wizardUrl(c.siteId) }, "Continuar en Estilo y fotos"),
    h("a", { class: "btn ghost", href: editUrl(c.siteId, "fotos") }, EDIT_PROFILE_CTA),
    h("a", { class: "btn ghost", href: editUrl(c.siteId, "productos") }, EDIT_PRODUCTS_CTA),
    h("a", { class: "btn ghost", href: editUrl(c.siteId, "contacto") }, "Contacto público"),
    h("a", { class: "btn ghost", href: editUrl(c.siteId, "cobro") }, EDIT_CHARGES_CTA),
    !state.config?.browser_demo ? h("a", { class: "btn ghost", href: "/#pedidos/" + encodeURIComponent(c.siteId) }, "Caja y pedidos") : null,
    c.published ? h("a", { class: "btn ghost", href: "/tienda/" + encodeURIComponent(c.slug), target: "_blank", rel: "noopener" }, "Ver catálogo de compra") : null,
    c.publishedUrl
      ? h("a", { class: "btn ghost", href: c.publishedUrl, target: "_blank", rel: "noopener" }, "Ver mi tienda")
      : null,
  );
  const box = h("section", { class: "dz-created" },
    h("nav", { class: "dz-created-actions", "aria-label": "Navegación de tu tienda" },
      h("button", { class: "btn ghost", type: "button", onclick: back }, "← Atrás"),
      h("a", { class: "btn ghost", href: new URL("./", import.meta.url).pathname }, "Volver al menú")),
    h("h2", {}, CREATED_TEXT),
    actions,
    c.publishedUrl ? h("p", { class: "dz-created-url" }, h("a", { href: c.publishedUrl, target: "_blank", rel: "noopener" }, c.publishedUrl)) : null,
    h("p", { class: "dz-plan-note" }, c.published
      ? "Ya está publicada. Los cambios que hagas después se guardan como borrador antes de publicarse."
      : "Continúa con tu diseño, agrega lo que vendes y revisa tu tienda antes de publicar."),
    c.error ? h("p", { class: "dz-plan-error" }, c.error) : null,
    h("div", { class: "dz-created-preview" },
      h("div", { class: "dz-vp-seg", role: "group", "aria-label": "Vista previa en celular o computadora" },
        vpBtn("mobile", "Celular"),
        vpBtn("desktop", "Computadora")),
      h("div", { class: "dz-phone" + (vp === "desktop" ? " dz-phone-desktop" : "") }, frame)),
  );
  $("#dz-app").replaceChildren(box);
}

function render() {
  renderChrome();
  $("#dz-app").dataset.screen = state.screen;
  if (state.screen === "q") renderQuestion();
  else if (state.screen === "building") renderBuilding();
  else if (state.screen === "proposal") renderProposal();
  else if (state.screen === "created") renderCreated();
  syncDictation();
}

// ---------- Arranque ----------

window.addEventListener("pagehide", () => {
  clearTimeout(silenceTimer);
  dictation.pause();
  if (state.voiceMode === "listen") state.voiceMode = "type";
  speaking = false;
  codiaStop();
});
document.addEventListener("visibilitychange", syncDictation);
window.addEventListener("pageshow", (event) => { if (event.persisted) render(); });

async function boot() {
  try { state.config = await api("GET", "/v1/config", undefined, null); } catch {}
  if (await restoreCreated()) { render(); return; }
  const restored = loadProgress();
  if (!restored) {
    // Entrada directa: la primera pregunta de CoDIA, sin pantalla previa.
    state.screen = "q";
    state.qIndex = 0;
  }
  render();
  if (state.screen === "q") {
    const begin = () => { requestInitialMic(); askCurrent(); };
    if (hasConsent()) begin();
    else document.addEventListener("isymarket:consent-accepted", begin, { once: true });
  }
}

boot();
