// ISyMarket web client. Every string from the server is inserted as text (never innerHTML):
// task descriptions, bids, deliverables, product names and agent output are untrusted content.
// Icons are CSS masks (no <svg>/<img> markup in #view), so injected markup stays detectable.

// Hackatón §6 «Cobrar con CoDi»: encoder de QR (paulmillr/qr, ver licencia en qr.js).
// Los QR presenciales codifican URLs REALES de la tienda publicada; el QR CoDi con importe
// lo genera Pey por operación cuando el cliente paga. Ningún QR marca pagos por escaneo.
import { initialConfig } from "./config_inicio.js";
import { renderGallery } from "./galeria.js";
// Primera visita, términos y cookies: compartidos con las entradas directas de la demo (first_visit.js).
// El Aviso de privacidad es la página real /privacidad (PR #23); nunca el borrador local.
import { hasConsent, openLegal, readCookies, showConsent } from "./avisos.js";
import { DEMO_FOOTER_PAGES, DEMO_FOOTER_SERVER } from "./aviso_demo.js";
import { internalDestination } from "./destino.js";
// Cronómetro de «Mi negocio»: pedidos en línea pagados con tiempo aceptado (lógica pura, testeable).
import { cronoPending, cronoTone, cronoClock, cronoProgress } from "./crono_logic.js";
// Fotos del catálogo (#13, solo fotos): firma de formatos, encuadre y optimización local + /media.
import {
  PHOTO_ACCEPT, PRODUCT_PHOTO_SIZE, PHOTO_JPEG_QUALITY, MEDIA_URL_RE,
  planProductPhoto, bindPhotoGestures, clampPhotoFrame, defaultPhotoFrame, computeBakeDraw,
  validProductImageUrl, productPhotoPipeline, runProductPhotoPipeline,
} from "./product_photo.js";
// CoDIA (solo fotos): asistente local de encuadre y fondo. La única llamada de red
// (POST /v1/sites/:id/media/assist) la dispara el clic del comerciante, con Bearer;
// el canvas nunca llama a IA ni se registra nada en productPhotoPipeline.
import { assistProductPhoto, applyAssistMaskToCanvas, previewDataUrl } from "./product_photo_assist.js";
// Videos del catálogo: validación pura + compatibilidad de reproducción del navegador.
import { VIDEO_ACCEPT, planProductVideo, canPlayVideoType, videoPlayable, validProductVideoUrl } from "./product_video.js";

const $ = (s) => document.querySelector(s);
const view = $("#view");
const store = {
  get accounts() { return JSON.parse(localStorage.getItem("ism.accounts") || "{}"); },
  set accounts(v) { localStorage.setItem("ism.accounts", JSON.stringify(v)); },
  get current() { return localStorage.getItem("ism.current") || ""; },
  set current(v) { localStorage.setItem("ism.current", v); },
};
const token = () => store.accounts[store.current]?.token;

// ---------- cuentas de demostración: adopción de Studio/CoDIA y etiquetas de tienda ----------
// CoDIA, Modo Fácil y Studio guardan su acceso válido en «ism.studio.v1» (mismo origen);
// la portada usa «ism.accounts». Se adopta esa cuenta de forma aditiva — nunca se borra
// una cuenta ni se cambia la cuenta elegida — y el selector se etiqueta con el nombre de
// la tienda principal de cada cuenta, leído con SU propia sesión.
const META_KEY = "ism.accountMeta";
const META_TTL_MS = 10 * 60_000;
const accountMeta = () => { try { return JSON.parse(localStorage.getItem(META_KEY) || "{}") || {}; } catch { return {}; } };
const saveAccountMeta = (m) => { try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch {} };
const fetchAccountSites = (account) => fetch("/v1/sites", {
  headers: { authorization: "Bearer " + account.token },
  signal: AbortSignal.timeout(6000),
});

function adoptStudioAccounts() {
  let acc = null;
  try { acc = JSON.parse(localStorage.getItem("ism.studio.v1") || "null")?.account || null; } catch {}
  if (!acc?.token || !acc?.handle) return;
  const accounts = store.accounts;
  const meta = accountMeta();
  let changed = false;
  if (!accounts[acc.handle]) { accounts[acc.handle] = { token: acc.token, id: acc.providerId || "" }; changed = true; }
  if (acc.name && !(meta[acc.handle] || {}).providerName) { meta[acc.handle] = { ...(meta[acc.handle] || {}), providerName: acc.name }; changed = true; }
  if (changed) { store.accounts = accounts; saveAccountMeta(meta); }
}

/** Etiqueta del selector: tienda principal (o perfil de CoDIA); @usuario si no hay;
 *  si dos etiquetas empatan, el @ distingue. */
function accountLabels() {
  const meta = accountMeta();
  const handles = Object.keys(store.accounts);
  const labels = {};
  for (const hd of handles) {
    const m = meta[hd] || {};
    labels[hd] = m.siteName || m.providerName || "@" + hd;
  }
  const counts = {};
  for (const hd of handles) counts[labels[hd]] = (counts[labels[hd]] || 0) + 1;
  for (const hd of handles) {
    if (counts[labels[hd]] > 1 && !labels[hd].startsWith("@")) labels[hd] = `${labels[hd]} (@${hd})`;
  }
  // Origen demo: sólo la marca registrada al crear la cuenta (ismo.accountMeta.demo).
  // Nunca se infiere por el nombre — una cuenta se ve «demo» sólo si se creó como demo aquí.
  for (const hd of handles) {
    if (meta[hd]?.demo) labels[hd] = `${labels[hd]} · demo`;
  }
  return labels;
}

/** Refresca el nombre de la tienda principal de cada cuenta con SU sesión (aditivo,
 *  sin cambiar la cuenta activa). 401 marca sesión no válida; fallo de red reintenta después. */
async function refreshAccountMeta(force = false) {
  const accounts = store.accounts;
  const meta = accountMeta();
  const changes = await Promise.all(Object.entries(accounts).map(async ([handle, acc]) => {
    if (!acc?.token) return null;
    const m = meta[handle] || {};
    if (!force && m.checkedAt && Date.now() - new Date(m.checkedAt).getTime() < META_TTL_MS) return null;
    try {
      const res = await fetchAccountSites(acc);
      const checkedAt = new Date().toISOString();
      if (res.status === 401) return [handle, { expired: true, checkedAt }];
      if (!res.ok) return null;
      const sites = await res.json();
      const main = Array.isArray(sites) ? sites.find(site => site.status === "PUBLISHED") || sites[0] : null;
      return [handle, { siteId: main?.id ?? null, siteName: main?.name ?? null, expired: false, checkedAt }];
    } catch { return null; }
  }));
  const updates = changes.filter(Boolean);
  if (!updates.length) return;
  const latest = accountMeta();
  const currentAccounts = store.accounts;
  for (const [handle, values] of updates) {
    if (accounts[handle]?.token === currentAccounts[handle]?.token) latest[handle] = { ...latest[handle], ...values };
  }
  saveAccountMeta(latest);
  renderAccounts();
}

/** Cuentas de este navegador con tienda conocida (abierta con su sesión; nunca por nombre). */
function accountsWithStores() {
  const meta = accountMeta();
  return Object.keys(store.accounts)
    .map((handle) => ({ handle, m: meta[handle] || {} }))
    .filter((x) => x.m.siteId && x.m.siteName && !x.m.expired)
    .map((x) => ({ handle: x.handle, siteId: x.m.siteId, siteName: x.m.siteName, demo: !!x.m.demo }));
}

const keep = (k) => k != null && k !== false && k !== "";
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (keep(k)) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
// replaceChildren() turns null/false into the text "null"/"false"; fill() drops them like h() does.
const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter(keep).map((k) => (k instanceof Node ? k : String(k))));
const icon = (name, cls = "") => h("span", { class: `i i-${name} ${cls}`, "aria-hidden": "true" });
const fmtMoney = (c) => (c / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " MXN";
const money = (c) => h("span", { class: "money" }, fmtMoney(c));
const KIND = { HUMAN: "Persona", COMPUTE: "Cómputo", AGENT: "Agente" };
const kind = (k) => (k ? h("span", { class: "kind " + k, title: k }, KIND[k] || k) : h("span", { class: "kind" }, "Cualquiera"));
const STATE = {
  OPEN: "Abierto", AWARDED: "Asignado", CLOSED: "Cerrado", CANCELLED: "Cancelado", PROPOSED: "Propuesto", ACTIVE: "Activo", COMPLETED: "Completado",
  NOT_STARTED: "Sin empezar", DELIVERED: "Entregado", ACCEPTED: "Aceptado", REJECTED: "Rechazado", PENDING_REVIEW: "En revisión", PENDING: "Pendiente",
  HUMAN: "Revisión humana", HYBRID: "Híbrida", DETERMINISTIC: "Automática", DRAFT: "Borrador", PUBLISHED: "En línea", PAID: "Pagado", SUSPENDED: "Suspendido",
};
const TONE = { ACTIVE: "live", PUBLISHED: "live", PAID: "ok", ACCEPTED: "ok", COMPLETED: "ok", CONFIRMED: "ok", REJECTED: "danger", CANCELLED: "danger", FAILED: "danger", EXPIRED: "danger", PENDING_REVIEW: "warn", UNKNOWN: "warn" };
const state = (s) => h("span", { class: "chip " + (TONE[s] || ""), title: s }, STATE[s] || s);
const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
function rel(iso) {
  const time = iso == null || iso === "" ? NaN : new Date(iso).getTime();
  if (!Number.isFinite(time)) return "fecha no disponible";
  const s = (time - Date.now()) / 1000;
  const a = Math.abs(s);
  if (a < 45) return "hace un momento";
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
  return rtf.format(Math.round(s / 86400), "day");
}
const when = (iso) => {
  const time = iso == null || iso === "" ? NaN : new Date(iso).getTime();
  return Number.isFinite(time)
    ? h("time", { datetime: new Date(time).toISOString(), title: new Date(time).toLocaleString("es-MX") }, rel(iso))
    : h("span", { class: "meta" }, "Fecha no disponible");
};

let toastTimer = null;
function toast(msg, kind = "") {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "show " + kind;
  t.setAttribute("role", kind === "error" ? "alert" : "status");
  t.setAttribute("aria-live", kind === "error" ? "assertive" : "polite");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = kind; t.textContent = ""; }, kind === "error" ? 6000 : 3200);
}

/** Modal confirmation for outward-facing or destructive actions. Focus starts on Cancel. */
function confirmDialog({ title, body, confirm, danger = false }) {
  return new Promise((resolve) => {
    const cancel = h("button", { type: "button", class: "ghost" }, "Cancelar");
    const ok = h("button", { type: "button", class: danger ? "danger" : "primary" }, confirm);
    const d = h("dialog", { class: "confirm", "aria-labelledby": "dlg-t" }, h("h3", { id: "dlg-t" }, title), h("p", {}, body), h("div", { class: "actions" }, cancel, ok));
    const done = (v) => { d.close(); d.remove(); resolve(v); };
    cancel.addEventListener("click", () => done(false));
    ok.addEventListener("click", () => done(true));
    d.addEventListener("cancel", (e) => { e.preventDefault(); done(false); });
    document.body.append(d);
    d.showModal();
    cancel.focus();
  });
}

async function api(method, path, body, idempotencyKey) {
  const headers = { "content-type": "application/json" };
  if (token()) headers.authorization = "Bearer " + token();
  if (method === "POST") headers["idempotency-key"] = idempotencyKey ?? "web-" + crypto.randomUUID();
  const r = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error?.message || r.statusText); e.code = j.error?.code; e.status = r.status; throw e; }
  return j;
}
/** Wraps a handler: busy state on the pressed button, errors as a toast (never swallowed). */
const run = (fn) => async (e) => {
  e?.preventDefault?.();
  const btn = e?.currentTarget instanceof HTMLButtonElement ? e.currentTarget : e?.submitter ?? null;
  if (btn?.getAttribute("aria-busy") === "true") return;
  btn?.setAttribute("aria-busy", "true");
  try { await fn(e); } catch (err) { toast(err.message, "error"); } finally { btn?.removeAttribute("aria-busy"); }
};
const formData = (f) => Object.fromEntries(new FormData(f).entries());
const safeUrl = (url) => /^https:\/\//i.test(String(url || "")) ? String(url) : null;
// QR images only ever go into <img src>, where SVG cannot run scripts. SVG is still accepted only in
// test mode (the pey fixture draws an SVG placeholder); real pey QRs are PNG.
const QR_DATA_URI = /^data:image\/(?:png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/;
const QR_FIXTURE_SVG = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/;
const normalizeQrImage = (value) => QR_DATA_URI.test(String(value || "")) || (!CONFIG.payments_real && QR_FIXTURE_SVG.test(String(value || ""))) ? String(value) : /^[A-Za-z0-9+/=]+$/.test(String(value || "")) ? "data:image/png;base64," + value : null;
const openPreview = (url) => { const safe = linkUrl(url); if (safe) window.open(safe, "_blank", "noopener"); else toast("La vista previa no tiene un enlace válido", "error"); };
// A relative path served by this app (/s/slug/, /tienda/slug): same-origin, no scheme, no "//" host.
const appPath = (p) => { const v = String(p || ""); return /^\/[^/\\]/.test(v) && !v.includes("..") ? v : null; };
// Links the API hands back: absolute https (external hosting) or a path on this same origin.
const linkUrl = (u) => safeUrl(u) || appPath(u);
const openAppPath = (p, fallback) => { const safe = appPath(p); if (safe) window.open(safe, "_blank", "noopener"); else toast(fallback || "Ese enlace todavía no existe", "error"); };
const versionNumber = (v) => v?.n ?? v?.version ?? v?.published_version ?? "—";
const previewToast = (v) => toast(v.reused ? `Sin cambios desde la versión ${versionNumber(v)}: abrí su vista previa en otra pestaña` : `Versión ${versionNumber(v)} lista: se abrió la vista previa en otra pestaña`);

// ---------- Hackatón §4+§8: notificaciones persistentes y sonidos oficiales ----------
// Sonidos oficiales (assets del repo; los originales viven en FRONTED/…/AUDIOS del propietario).
const SOUNDS = { request: new URL("./ISyMarket_01_Vitrina.mp3", import.meta.url).href, sale: new URL("./ISyMarket_02_Alcancia.mp3", import.meta.url).href, notConcluded: new URL("./ISyMarket_05_Retro_original.mp3", import.meta.url).href };
// Intervalo de repetición configurable (s) — clamped 5..300; por omisión 20 s.
const REMIND_MS = (() => { const s = Number(localStorage.getItem("ism_remind_s")); return Number.isFinite(s) && s >= 5 && s <= 300 ? s * 1000 : 20000; })();
const notify = { siteId: null, timer: 0, lastRing: 0, playing: false, unlocked: false, seen: loadSeen(), bell: null, open: false, baseTitle: document.title };
function loadSeen() { try { return new Set(JSON.parse(localStorage.getItem("ism_sounds_seen") || "[]")); } catch { return new Set(); } }
function saveSeen() { try { localStorage.setItem("ism_sounds_seen", JSON.stringify([...notify.seen].slice(-500))); } catch {} }
// Autoplay: el navegador exige un gesto del usuario antes de dejar sonar audio. El primer toque
// de la sesión lo desbloquea; hasta entonces la notificación es visual (limitación documentada).
document.addEventListener("pointerdown", () => { notify.unlocked = true; }, { once: true, capture: true });
function playSound(key) {
  if (!notify.unlocked || notify.playing) return;          // sin solapamiento: un sonido a la vez
  try { const a = new Audio(SOUNDS[key]); notify.playing = true; a.onended = a.onerror = () => { notify.playing = false; }; a.play().catch(() => { notify.playing = false; }); } catch { notify.playing = false; }
}
function paintBell(res) {
  const n = res.pending_requests ?? 0;
  document.title = n ? `(${n}) ¡Te están tocando! — ${notify.baseTitle}` : notify.baseTitle;
  if (!notify.bell) return;
  // La lista de avisos vive cerrada: sólo se abre tocando la campana y sólo si hay avisos.
  notify.bell.dataset.open = String(notify.open && res.notifications.length > 0);
  fill(notify.bell,
    n ? h("button", { class: "bell ringing", "aria-label": `${n} solicitudes esperando respuesta`, "aria-expanded": String(notify.open), onclick: run(async () => {
        notify.open = !notify.open; // tocar la campana despliega (y cierra) la lista; al abrir marca lo leído como antes
        if (notify.open) {
          for (const x of res.notifications.filter((x) => !x.read_at)) await api("POST", `/v1/sites/${notify.siteId}/notifications/${x.id}/read`).catch(() => {});
          toast(n > 1 ? `${n} clientes esperando tu respuesta` : "Un cliente está esperando tu respuesta");
        }
        pollNow(); }) }, icon("bell"), h("b", {}, String(n)))
      : res.notifications.length
        ? h("button", { class: "bell quiet", "aria-label": "Ver avisos recientes", "aria-expanded": String(notify.open), onclick: () => { notify.open = !notify.open; pollNow(); } }, icon("bell"))
        // Sin avisos no se dibuja la campana: una gris sin acción no informa y sólo ocupa sitio.
        : null,
    h("ul", { class: "bell-list" }, res.notifications.slice(0, 8).map((x) =>
      h("li", { class: "bell-item " + (x.status === "PENDING" && x.kind === "ORDER_REQUEST" ? "hot" : "") },
        h("b", {}, x.title), h("span", { class: "meta" }, when(x.created_at)), x.read_at ? null : h("span", { class: "dot" })))));
}
async function pollNow() {
  if (!notify.siteId) return;
  let res; try { res = await api("GET", `/v1/sites/${notify.siteId}/notifications`); } catch { return; }
  const now = Date.now();
  for (const x of res.notifications) {
    if (x.kind === "SALE_CONFIRMED" && !notify.seen.has(x.id)) { notify.seen.add(x.id); saveSeen(); playSound("sale"); }      // 02: exactly-once por venta
    if (x.kind === "NOT_CONCLUDED" && !notify.seen.has(x.id)) { notify.seen.add(x.id); saveSeen(); if ((res.pending_requests ?? 0) === 0) playSound("notConcluded"); } // 05: sólo si ya no puede completarse
  }
  if ((res.pending_requests ?? 0) > 0 && now - notify.lastRing >= REMIND_MS) { notify.lastRing = now; playSound("request"); } // 01: repite mientras espere
  paintBell(res);
}
/** Activa la campana de un sitio. clear al salir de la vista (route cleanup). */
function startSiteNotifier(siteId, bellHost) {
  notify.siteId = siteId;
  notify.bell = bellHost ?? null;
  if (!notify.timer) { notify.timer = setInterval(pollNow, 10_000); pollNow(); }
}
function stopSiteNotifier() { notify.siteId = null; notify.bell = null; notify.open = false; document.title = notify.baseTitle; }

// ---------- accounts ----------
// ---------- Punto 46: header estilo mercado (ubicación, búsqueda, ingresar) ----------
const LOC_KEY = "ism.location.cp";
function randomCP() {
  // CP mexicano de 5 dígitos (rango realista); se genera una vez y se guarda.
  return String(10000 + Math.floor(Math.random() * 90000));
}
function getCP() {
  try {
    const v = (localStorage.getItem(LOC_KEY) || "").trim();
    if (/^\d{5}$/.test(v)) return v;
  } catch {}
  const cp = randomCP();
  try { localStorage.setItem(LOC_KEY, cp); } catch {}
  return cp;
}
function setCP(cp) {
  const v = String(cp || "").trim();
  if (/^\d{5}$/.test(v)) { try { localStorage.setItem(LOC_KEY, v); } catch {} }
  paintLocation();
}
function paintLocation() {
  const el = $("#location-cp");
  if (el) el.textContent = "CP " + getCP();
}
function wireLocation() {
  paintLocation();
  $("#location-btn")?.addEventListener("click", () => {
    if (!("geolocation" in navigator)) { toast("Tu navegador no permite compartir ubicación.", "error"); return; }
    navigator.geolocation.getCurrentPosition(
      () => { toast("Ubicación activada (CP de referencia: " + getCP() + ")"); paintLocation(); },
      () => { toast("No se pudo obtener tu ubicación. Puedes seguir con el CP de referencia.", "error"); },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  });
}

// ---------- Búsqueda (header) ----------
let searchIndex = { PRODUCT: [], SERVICE: [] }; // categorías reales publicadas
async function refreshSearchCategories() {
  try {
    const stores = await api("GET", "/v1/public/stores");
    const cats = { PRODUCT: new Set(), SERVICE: new Set() };
    for (const s of (Array.isArray(stores) ? stores : [])) {
      for (const c of storeKindCategories(s, "PRODUCT")) cats.PRODUCT.add(c);
      for (const c of storeKindCategories(s, "SERVICE")) cats.SERVICE.add(c);
    }
    searchIndex = { PRODUCT: [...cats.PRODUCT].sort((a,b)=>a.localeCompare(b,"es")), SERVICE: [...cats.SERVICE].sort((a,b)=>a.localeCompare(b,"es")) };
  } catch { /* silencio: el select queda con "Todas las categorías" */ }
  paintSearchCategories();
}
function paintSearchCategories() {
  const pg = $("#search-cat-products");
  const sg = $("#search-cat-services");
  if (pg) fill(pg, ...searchIndex.PRODUCT.map(c => h("option", { value: "PRODUCT::" + c }, c)));
  if (sg) fill(sg, ...searchIndex.SERVICE.map(c => h("option", { value: "SERVICE::" + c }, c)));
}
function wireSearchBar() {
  const form = $("#search-form");
  const q = $("#search-q");
  const cat = $("#search-cat");
  const mic = $("#search-dictate");
  if (!form) return;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const term = String(q?.value || "").trim();
    const val = String(cat?.value || "");
    const [kind, ...rest] = val ? val.split("::") : [null];
    const category = rest.join("::") || null;
    browseKind = (kind === "PRODUCT" || kind === "SERVICE") ? kind : null;
    browseCategory = category;
    browseQuery = term;
    saveBrowse();
    route("stores");
  });
  // Dictado (Web Speech API) — opcional, solo si el navegador lo soporta.
  mic?.addEventListener("click", () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast("Tu navegador no soporta dictado. Puedes escribir tu búsqueda.", "error"); return; }
    const rec = new SR();
    rec.lang = "es-MX";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    mic.classList.add("on");
    rec.onresult = (ev) => { const t = ev.results?.[0]?.[0]?.transcript || ""; if (q) { q.value = t; q.focus(); } };
    rec.onerror = () => { mic.classList.remove("on"); toast("No se pudo escuchar. Intenta de nuevo."); };
    rec.onend = () => mic.classList.remove("on");
    try { rec.start(); } catch { mic.classList.remove("on"); }
  });
  // Cargar categorías reales (no bloquea el arranque).
  refreshSearchCategories();
}

function hasActiveStore() {
  const meta = accountMeta()[store.current] || {};
  return Boolean(meta.siteId && meta.siteName && !meta.expired);
}
function shortUserLabel() {
  const handle = store.current || "";
  if (!handle) return "Ingresar";
  const base = handle.replace(/^@/, "");
  return base.length > 8 ? base.slice(0, 8) : base;
}

/** Refresca la entrada de cuenta y las opciones del menú según sesión/tienda. */
function renderAccounts() {
  const sel = $("#account");
  if (sel) { // compat: si existiera el selector viejo
    fill(sel);
    const accs = store.accounts;
    sel.append(h("option", { value: "", selected: !accs[store.current] }, "Sin cuenta"));
    const labels = accountLabels();
    for (const handle of Object.keys(accs)) sel.append(h("option", { value: handle, selected: handle === store.current }, labels[handle]));
  }
  const entry = $("#account-entry");
  const logged = !!token();
  if (entry) {
    entry.textContent = logged ? shortUserLabel() : "Ingresar";
    entry.classList.toggle("logged", logged);
    entry.setAttribute("aria-label", logged ? ("Cuenta " + (store.current || "")) : "Ingresar");
    entry.title = logged ? ("@" + store.current) : "Ingresar o crear tu cuenta";
  }
  const activeStore = logged && hasActiveStore();
  const businessLabel = activeStore ? "Mi tienda" : "Quiero vender";
  // Sin tienda activa, la entrada lleva al panel de alternativas («Quiero vender»);
  // con tienda activa, directo al panel de esa tienda («Mi tienda»).
  const nb = $("#nav-business"); if (nb) { nb.textContent = businessLabel; nb.dataset.view = activeStore ? "business" : "sell"; }
  const tb = $("#tabbar-business"); if (tb) {
    const span = tb.querySelector("span:last-child");
    if (span) span.textContent = activeStore ? "Mi tienda" : "Vender";
    tb.dataset.view = activeStore ? "business" : "sell";
  }
  // Estudio CoDIA IA visible sólo para usuarios con tienda activa (logueados).
  const showStudio = activeStore;
  const ns = $("#nav-studio"); if (ns) ns.toggleAttribute("hidden", !showStudio);
  const ws = $("#who-studio"); if (ws) ws.toggleAttribute("hidden", !showStudio);
}
const _legacyAccount = $("#account");
if (_legacyAccount) _legacyAccount.addEventListener("change", (e) => { store.current = e.target.value; route(); });
/** Punto 44: alta de un toque (nombre provisional). Se conserva para flujos internos. */
async function createDemoAccount() {
  let lastErr;
  for (let i = 0; i < 6; i++) {
    const handle = "comprador_" + Math.random().toString(36).slice(2, 6);
    try { return await api("POST", "/v1/users", { handle }); }
    catch (err) {
      lastErr = err;
      if (!(err.status === 409 || /already taken/i.test(err.message || ""))) throw err;
    }
  }
  throw lastErr;
}
function demoSignupDialog(opener, opts) {
  const stay = opts?.stay === true;
  return new Promise((resolve) => {
    $(".demo-signup")?.remove();
    let settledDialog = false;
    const done = (ok) => { if (settledDialog) return; settledDialog = true; close(); if (ok && !stay) route(); resolve(ok); };
    const cancel = h("button", { type: "button", class: "ghost" }, "Cancelar");
    const d = h("dialog", { class: "confirm demo-signup", "aria-labelledby": "demo-signup-t" },
      h("h3", { id: "demo-signup-t" }, "Crear tu cuenta"),
      h("p", {}, "Un toque y listo: creamos tu cuenta ahora mismo, sin formulario ni contraseña, con un nombre provisional como comprador_a41c."),
      h("div", { class: "actions" }, cancel, h("button", { type: "button", class: "primary", onclick: run(async () => {
        const r = await createDemoAccount();
        store.accounts = { ...store.accounts, [r.user.handle]: { token: r.token, id: r.user.id } };
        const meta = accountMeta();
        meta[r.user.handle] = { ...(meta[r.user.handle] || {}), demo: true };
        saveAccountMeta(meta);
        store.current = r.user.handle;
        renderAccounts();
        toast("Cuenta @" + r.user.handle + " lista");
        done(true);
      }) }, "Continuar")));
    const close = () => { d.close(); d.remove(); if (opener instanceof HTMLElement) opener.focus(); };
    cancel.addEventListener("click", () => done(false));
    d.addEventListener("cancel", (e) => { e.preventDefault(); done(false); });
    document.body.append(d);
    d.showModal();
    d.querySelector(".primary").focus();
  });
}

/** Punto 46: "Ingresar" — crear cuenta con nombre de usuario irrepetible y clave (dos veces).
 *  Demo: la clave se guarda solo en este navegador (no hay auth por contraseña en el backend).
 *  Si ya hay cuentas guardadas, permite entrar a una de ellas. */
function loginDialog(opener) {
  $(".demo-signup")?.remove();
  const handleIn = h("input", { name: "handle", required: true, minlength: "3", maxlength: "24", autocomplete: "username", placeholder: "ej. maria_2026" });
  const passIn = h("input", { name: "pass", type: "password", required: true, minlength: "4", autocomplete: "new-password", placeholder: "Escribe una clave" });
  const pass2In = h("input", { name: "pass2", type: "password", required: true, minlength: "4", autocomplete: "new-password", placeholder: "Repite la clave" });
  const msg = h("p", { class: "meta login-msg", style: "margin:0;color:#b44" });
  const saved = Object.keys(store.accounts || {});
  const pick = saved.length ? h("label", {}, "O entra a una cuenta guardada",
    h("select", { id: "login-pick" }, h("option", { value: "" }, "Elegir cuenta guardada…"), ...saved.map(hd => h("option", { value: hd }, "@" + hd)))) : null;
  const cancel = h("button", { type: "button", class: "ghost" }, "Cancelar");
  const form = h("form", { class: "stack", style: "gap:10px" },
    h("p", { class: "meta", style: "margin:0" }, "Crea tu usuario (irrepetible) y una clave. Escríbela dos veces para no olvidarla."),
    h("label", {}, "Nombre de usuario", handleIn),
    h("label", {}, "Clave", passIn),
    h("label", {}, "Repite la clave", pass2In),
    pick,
    msg,
    h("div", { class: "actions" }, cancel, h("button", { type: "submit", class: "primary" }, "Ingresar")));
  const d = h("dialog", { class: "confirm demo-signup", "aria-labelledby": "login-t" },
    h("h3", { id: "login-t" }, "Ingresar"), form);
  const close = () => { d.close(); d.remove(); if (opener instanceof HTMLElement) opener.focus(); };
  cancel.addEventListener("click", close);
  d.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  pick?.querySelector("select")?.addEventListener("change", (e) => {
    const hd = e.target.value;
    if (!hd) return;
    store.current = hd;
    renderAccounts();
    toast("Bienvenido @" + hd);
    close();
    route("stores");
  });
  form.addEventListener("submit", run(async (e) => {
    e.preventDefault();
    msg.textContent = "";
    const handle = String(handleIn.value || "").trim().toLowerCase();
    const pass = String(passIn.value || "");
    const pass2 = String(pass2In.value || "");
    if (!/^[a-z0-9_]{3,24}$/.test(handle)) { msg.textContent = "Usa 3-24 caracteres: letras, números o _"; return; }
    if (pass.length < 4) { msg.textContent = "La clave debe tener al menos 4 caracteres."; return; }
    if (pass !== pass2) { msg.textContent = "Las claves no coinciden."; return; }
    let r;
    try { r = await api("POST", "/v1/users", { handle }); }
    catch (err) {
      if (err.status === 409 || /already taken/i.test(err.message || "")) { msg.textContent = "Ese nombre de usuario ya existe. Elige otro."; return; }
      throw err;
    }
    store.accounts = { ...store.accounts, [r.user.handle]: { token: r.token, id: r.user.id } };
    const meta = accountMeta();
    meta[r.user.handle] = { ...(meta[r.user.handle] || {}), demo: true };
    saveAccountMeta(meta);
    store.current = r.user.handle;
    renderAccounts();
    toast("Cuenta @" + r.user.handle + " lista");
    close();
    route("stores");
  }));
  document.body.append(d);
  d.showModal();
  handleIn.focus();
}

// ---------- routing ----------
// Encabezado compacto: en móvil sólo logo y «Menú»; las rutas y la cuenta viven en el panel.
function setMenu(open) {
  const header = document.querySelector(".app-header");
  if (!header) return;
  header.dataset.menu = open ? "open" : "closed";
  $("#menu-toggle")?.setAttribute("aria-expanded", String(!!open));
  document.documentElement.classList.toggle("menu-open", !!open);
}
function wireMenu() {
  const toggle = $("#menu-toggle");
  const header = document.querySelector(".app-header");
  if (!toggle || !header) return;
  toggle.addEventListener("click", () => setMenu(header.dataset.menu !== "open"));
  $("#privacy-prefs")?.addEventListener("click", () => { setMenu(false); openLegal("cookies"); });
  document.querySelectorAll("#app-menu a").forEach((a) => a.addEventListener("click", () => setMenu(false)));
  // El logo siempre lleva al inicio (menú principal).
  $("#brand-home")?.addEventListener("click", (e) => { e.preventDefault(); setMenu(false); route("market"); });
  // §10: barra inferior móvil — mismas secciones del menú, en un toque (sólo se ve ≤760px).
  document.querySelectorAll("#tabbar button[data-view]").forEach((b) => b.addEventListener("click", () => route(b.dataset.view)));
  // Botón "Ingresar" / nombre de usuario.
  $("#account-entry")?.addEventListener("click", (e) => { setMenu(false); if (token()) route("account"); else loginDialog(e.currentTarget); });
  wireSearchBar();
  document.querySelectorAll('#app-menu a[href="#descargar"]').forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    setMenu(false);
    const go = () => document.getElementById("descargar")?.scrollIntoView({ behavior: REDUCED_MOTION() ? "auto" : "smooth" });
    if (current === "market") go();
    else route("market").then(() => setTimeout(go, 300));
  }));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && header.dataset.menu === "open") { setMenu(false); toggle.focus(); }
  });
  document.addEventListener("click", (e) => {
    if (header.dataset.menu === "open" && !header.contains(e.target)) setMenu(false);
  });
}
wireMenu();
wireLocation();

let current = "market";
let businessBack = "market";
let leaveGuard = null;       // set by editors with unsaved changes
const cleanup = [];          // timers, 3D scene: disposed on every route change
document.querySelectorAll("nav.main button").forEach((b) => b.addEventListener("click", () => route(b.dataset.view)));
// Una respuesta lenta de una pantalla anterior no debe reemplazar la vista actual.
let routeVersion = 0;
async function route(name = current, arg, opts) {
  if (leaveGuard && !(await leaveGuard())) return;
  const version = ++routeVersion;
  leaveGuard = null;
  setMenu(false);
  for (const f of cleanup.splice(0)) { try { f(); } catch {} }
  const isBrand = name === "brand" && (arg === "pey" || arg === "codi" || arg === "pey-codi");
  if (isBrand) {
    if (location.hash !== "#" + arg) history.replaceState(null, "", location.pathname + location.search + "#" + arg);
  } else if (location.hash === "#pey" || location.hash === "#codi" || location.hash === "#pey-codi") {
    history.replaceState(null, "", location.pathname + location.search);
  }
  if (name === "stores" && location.hash !== "#comprar") history.pushState(null, "", "#comprar");
  else if (name !== "stores" && location.hash.startsWith("#comprar")) history.replaceState(null, "", location.pathname + location.search);
  // Entrar a «Comprar» desde otra vista restaura la última lista filtrada de esta
  // pestaña; los pasos dados dentro (chips, Atrás) usan el estado en memoria.
  if (name === "stores" && current !== "stores") loadBrowse();
  if (name === "business" && current !== "business" && current !== "site") businessBack = current === "stores" ? "stores" : "market";
  current = name;
  const top = { task: "market", stores: "market", contracts: "account", contract: "account", site: "business", sell: "business" }[name] || name;
  document.querySelectorAll("nav.main button").forEach((b) => { const on = b.dataset.view === top; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  revealActiveNav();
  try {
    await ({ market, stores: browseStores, publish, contracts, provider, task, contract, business, site, brand, account: accountPanel, sell: sellPanel })[name](arg, opts);
    if (version !== routeVersion) return;
    if (name === "business") view.firstElementChild?.prepend(sectionNavigation(businessBack));
    const titles = { market: "Inicio", stores: "Comprar", publish: "Busco", contracts: "Mis contratos", provider: "Ser proveedor", task: "Encargo", contract: "Contrato", business: "Mi tienda", site: "Sitio", brand: arg === "codi" ? "CoDi" : arg === "pey-codi" ? "Pey + CoDi" : "Pey", account: "Mi cuenta", sell: "Quiero vender" };
    document.title = (titles[name] || "ISyMarket") + " — ISyMarket";
    if (!opts?.initial) view.focus({ preventScroll: true });
  } catch (err) {
    if (version !== routeVersion) return;
    fill(view, h("div", { class: "empty enter" }, icon("alert", "lg"), h("b", {}, "No pudimos cargar esta pantalla"), h("span", {}, err.message), h("button", { onclick: () => route(name, arg, opts ? { ...opts, initial: false } : undefined) }, "Reintentar")));
  }
}
const askLeave = () => confirmDialog({ title: "Tienes cambios sin guardar", body: "Si sales ahora, se pierden.", confirm: "Salir sin guardar", danger: true });
window.addEventListener("beforeunload", (e) => { if (leaveGuard) e.preventDefault(); });
const page = (...kids) => fill(view, h("div", { class: "enter" }, ...kids));
function sectionNavigation(backTo = "market") {
  // Cuando «Atrás» ya regresa al menú, no se duplica con otro enlace al mismo lugar.
  const toMenu = backTo === "market";
  return h("nav", { class: "section-navigation", "aria-label": "Navegación de sección" },
    h("button", { type: "button", class: "ghost", onclick: () => route(backTo), "aria-label": toMenu ? "Volver al menú" : "Atrás" }, "← " + (toMenu ? "Menú" : "Atrás")),
    toMenu ? null : h("a", { class: "ghost", href: new URL("./", import.meta.url).pathname }, "Volver al menú"));
}

/** Enlace directo al editor SIMPLE de esta tienda (misma ruta que descubre):
 *  perfil y fotos, sin guía. «seccion=fotos» = portada y logo. Con «desde=negocio»
 *  el editor vuelve con Atrás a quien lo llamó (facil usa history.back()),
 *  en lugar del flujo fijo de descubre. */
function profileEditUrl(siteId, section = "fotos", desde = "negocio") {
  const url = new URL("./facil", import.meta.url);
  url.search = new URLSearchParams({ site: siteId, guia: "0", editar: "1", desde });
  if (section) url.searchParams.set("seccion", section);
  return url.pathname + url.search;
}

async function loadStoreDirectory() {
  try {
    const stores = await api("GET", "/v1/public/stores");
    // Un servidor anterior a esta faceta manda el registro sin `types`: clasificar
    // recuperando el catálogo público del propio slug. `types` presente se respeta
    // tal cual — [] es real (publicó sin catálogo) y esa tienda no se ofrece en
    // ningún tipo. Si la recuperación falla, la tienda queda en ambos tipos como
    // antes: un fallo de red no esconda tiendas.
    const recovered = await Promise.all((Array.isArray(stores) ? stores : []).map(async (s) => {
      if (!s || typeof s !== "object" || Array.isArray(s.types)) return s;
      try {
        const catalog = await api("GET", `/v1/public/stores/${encodeURIComponent(s.slug)}`);
        return { ...s, ...publishedFacets(catalog.products) };
      } catch { return { ...s, types: ["PRODUCT", "SERVICE"], categories: { PRODUCT: [], SERVICE: [] } }; }
    }));
    return { stores: recovered, fromSavedAccounts: false };
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  // Compatibility with a local server started before the public directory endpoint was added.
  adoptStudioAccounts();
  const accounts = Object.values(store.accounts).filter(account => account?.token);
  const lists = await Promise.all(accounts.map(async account => {
    try {
      const response = await fetchAccountSites(account);
      return response.ok ? await response.json() : [];
    } catch { return []; }
  }));
  const slugs = new Set(lists.flat().filter(site => site.status === "PUBLISHED").map(site => site.slug));
  if (CONFIG.demo_store) slugs.add(CONFIG.demo_store);
  const stores = await Promise.all(Array.from(slugs, async slug => {
    const path = `/tienda/${encodeURIComponent(slug)}`;
    try {
      const catalog = await api("GET", `/v1/public/stores/${encodeURIComponent(slug)}`);
      return { name: catalog.name, tagline: catalog.tagline, logo_url: catalog.logo_url ?? null, cover_url: catalog.cover_url ?? null, order_url: path, ...publishedFacets(catalog.products) };
    } catch { return null; }
  }));
  return { stores: stores.filter(Boolean), fromSavedAccounts: true };
}

// ---------- Comprar: primero «¿qué buscas?», luego categorías reales de lo publicado ----------
// Dos pasos: 1) Productos o Servicios; 2) las categorías que de verdad existen en las
// tiendas PUBLISHED de ese tipo (nunca categorías inventadas ni por defecto). El paso
// elegido es estado interno de la pestaña; «Atrás» lo recorre hacia arriba.
let browseKind = null;      // "PRODUCT" | "SERVICE"; null = paso 1 (aún sin elegir)
let browseCategory = null;  // categoría del snapshot publicado; null = «Todo»
let browseQuery = "";       // filtro por nombre de tienda (paso 2); "" = sin filtro
const BROWSE_KINDS = {
  PRODUCT: { slug: "productos", label: "Productos", note: "Cosas que puedes pedir hoy en las tiendas." },
  SERVICE: { slug: "servicios", label: "Servicios", note: "Oficios y trabajos que las tiendas ofrecen." },
};
/** Facetas de una tienda (tipos y categorías por tipo) a partir de su catálogo publicado.
 *  Igual que ProductRow del snapshot: kind "SERVICE" explícito; lo demás es PRODUCT. */
function publishedFacets(products) {
  const types = [];
  const categories = { PRODUCT: [], SERVICE: [] };
  for (const p of Array.isArray(products) ? products : []) {
    if (!p || typeof p !== "object") continue;
    const kind = p.kind === "SERVICE" ? "SERVICE" : "PRODUCT";
    if (!types.includes(kind)) types.push(kind);
    const name = typeof p.category === "string" ? p.category.trim() : "";
    if (name && !categories[kind].includes(name)) categories[kind].push(name);
  }
  return { types, categories };
}
/** Categorías publicadas de una tienda para un tipo; sin datos no filtra ni inventa. */
const storeKindCategories = (s, kind) => (((s && s.categories && s.categories[kind]) || [])).filter((c) => typeof c === "string" && c.trim());
/** Tipos publicados de una tienda, tal cual los manda el directorio. `types: []` es
 *  real: publicó sin catálogo y no aparece en NINGUNA lista. Sólo al campo ausente
 *  (ya rellenado por loadStoreDirectory al recuperar el catálogo) se le da el trato
 *  previo de no excluir a nadie. */
const storeKinds = (s) => Array.isArray(s && s.types) ? s.types : ["PRODUCT", "SERVICE"];
/** Filtro por nombre de tienda (cliente, sin servidor): minúsculas y sin diacríticos
 *  en consulta y nombre — «tacos» encuentra «Tácos», «cafeteria» encuentra «Cafetería».
 *  Sólo mira el nombre; descripciones y categorías no entran al filtro. */
const normalizeStoreName = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const matchesBrowseQuery = (s, q) => normalizeStoreName(s && s.name).includes(q);
// El recorrido vive como estado interno POR PESTAÑA (sessionStorage), nunca en la URL:
// «Comprar» es siempre #comprar (la visita directa empieza en «Comprar», paso 1:
// producto o servicio) y la última lista filtrada de esta pestaña — con su filtro por
// nombre — se restaura al volver de una tienda.
const BROWSE_KEY = "ism.browse";
function saveBrowse() {
  try { sessionStorage.setItem(BROWSE_KEY, JSON.stringify({ kind: browseKind, category: browseCategory, q: browseQuery })); } catch {}
}
function loadBrowse() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(BROWSE_KEY) || "null") || {};
    browseKind = saved.kind === "SERVICE" || saved.kind === "PRODUCT" ? saved.kind : null;
    browseCategory = typeof saved.category === "string" && saved.category.trim() ? saved.category : null;
    browseQuery = typeof saved.q === "string" ? saved.q : "";
  } catch { browseKind = null; browseCategory = null; browseQuery = ""; }
}
/** Navegación interna de «Comprar»: «Atrás» sube un paso del recorrido (categoría →
 * lista del tipo → elegir tipo) y desde «elegir tipo» abre el inicio; «Menú» abre
 * siempre el inicio. */
function browseNavigation() {
  return h("nav", { class: "section-navigation", "aria-label": "Navegación de sección" },
    h("button", { type: "button", class: "ghost", onclick: () => { if (browseCategory) { browseCategory = null; route("stores"); } else if (browseKind) { browseKind = null; browseQuery = ""; route("stores"); } else route("market"); }, "aria-label": "Atrás" }, "← Atrás"),
    h("button", { type: "button", class: "ghost", onclick: () => route("market"), "aria-label": "Volver al menú" }, "Menú"));
}

async function browseStores() {
  const version = routeVersion;
  // Punto 46: sin cuenta se es visitante — «Comprar» se puede recorrer igual;
  // la cuenta sólo se pide al publicar, comprar o abrir el panel de cuenta.
  const { stores, fromSavedAccounts } = await loadStoreDirectory();
  if (version !== routeVersion) return;
  // Paso 1: elegir el tipo (Producto/Servicio). Sin tipo elegido todavía no se lista nada.
  // Excepción: si ya hay un texto de búsqueda (viene de la barra), mostrar resultados
  // en ambos tipos para no perder lo que la persona pidió.
  if (!browseKind || !BROWSE_KINDS[browseKind]) {
    if (browseQuery && browseQuery.trim()) {
      browseKind = null; browseCategory = null;
      saveBrowse();
      const q = normalizeStoreName(browseQuery);
      const matched = stores.filter((s) => matchesBrowseQuery(s, q));
      const filterInput = h("input", { type: "search", class: "store-filter-input", placeholder: "Ej.: tacos", "aria-label": "Filtrar tiendas por nombre", value: browseQuery, enterkeyhint: "search", autocomplete: "off" });
      const clearBtn = h("button", { type: "button", class: "ghost store-filter-clear", "aria-label": "Limpiar el filtro", hidden: !browseQuery,
        onclick: () => { filterInput.value = ""; browseQuery = ""; saveBrowse(); clearBtn.hidden = true; route("stores"); } }, icon("x"));
      const listHost = h("div", { class: "store-browse-list" });
      const cardListAll = (list) => h("ul", { class: "store-directory" }, list.flatMap(({ name, tagline, order_url, logo_url }) => {
        const href = internalDestination(order_url);
        if (!href) return [];
        const logo = previewableImage(logo_url || "")
          ? h("img", { class: "store-directory-photo", src: logo_url, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
          : h("span", { class: "store-directory-icon", "aria-hidden": "true" }, icon("store"));
        return [h("li", {},
          h("a", { class: "store-directory-link", href },
            logo,
            h("div", {}, h("h2", {}, name), tagline ? h("p", {}, tagline) : null),
            icon("arrow", "sm")))];
      }));
      const renderAll = () => {
        const qq = normalizeStoreName(browseQuery);
        const list = qq ? stores.filter((s) => matchesBrowseQuery(s, qq)) : stores;
        fill(listHost, list.length ? cardListAll(list) : h("div", { class: "empty" }, h("b", {}, "Ninguna tienda coincide con eso")));
      };
      filterInput.addEventListener("input", () => { browseQuery = filterInput.value; clearBtn.hidden = !browseQuery; saveBrowse(); renderAll(); });
      renderAll();
      return page(browseNavigation(),
        h("div", { class: "page-head" }, h("h1", {}, "Comprar"),
          h("p", {}, `Resultados para «${browseQuery.trim()}». Puedes afinar por tipo.`)),
        h("div", { class: "store-browse-toggle", role: "group", "aria-label": "Tipo de compra" },
          Object.entries(BROWSE_KINDS).map(([value, m]) =>
            h("button", { type: "button", class: "store-browse-toggle-btn", "aria-pressed": "false", onclick: () => { browseKind = value; browseCategory = null; route("stores"); } }, m.label))),
        h("div", { class: "store-browse-filter" }, filterInput, clearBtn),
        listHost);
    }
    browseKind = null; browseCategory = null; browseQuery = "";
    saveBrowse(); // llegar al paso 1 también actualiza lo que recuerda la pestaña
    return page(browseNavigation(),
      h("div", { class: "page-head" }, h("h1", {}, "Comprar"),
        h("p", {}, fromSavedAccounts ? "Tiendas disponibles en esta sesión." : "Elige qué buscas: producto o servicio.")),
      h("div", { class: "store-browse-kinds" }, Object.entries(BROWSE_KINDS).map(([value, meta]) =>
        h("button", { type: "button", class: "store-browse-kind", onclick: () => { browseKind = value; browseCategory = null; route("stores"); } },
          h("span", { class: "store-directory-icon", "aria-hidden": "true" }, icon(value === "PRODUCT" ? "box" : "pen")),
          h("span", { class: "store-browse-kind-copy" }, h("strong", {}, meta.label), h("span", {}, meta.note)),
          icon("arrow", "sm")))));
  }
  const meta = BROWSE_KINDS[browseKind];
  const kindStores = stores.filter((s) => storeKinds(s).includes(browseKind));
  // Paso 2: categorías reales de lo publicado para el tipo elegido (unión entre tiendas).
  const categories = [...new Set(kindStores.flatMap((s) => storeKindCategories(s, browseKind)))]
    .sort((a, b) => a.localeCompare(b, "es-MX", { sensitivity: "base" }));
  if (browseCategory && !categories.includes(browseCategory)) browseCategory = null; // desapareció al republicar: «Todo»
  saveBrowse(); // la lista en pantalla es lo que esta pestaña recordará; el hash es siempre #comprar
  const shown = browseCategory ? kindStores.filter((s) => storeKindCategories(s, browseKind).includes(browseCategory)) : kindStores;
  const cardList = (list) => h("ul", { class: "store-directory" }, list.flatMap(({ name, tagline, order_url, logo_url }) => {
    const href = internalDestination(order_url);
    if (!href) return [];
    // Avatar público (logo) cuando la tienda lo publicó; si no, el marcador de siempre.
    const logo = previewableImage(logo_url || "")
      ? h("img", { class: "store-directory-photo", src: logo_url, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
      : h("span", { class: "store-directory-icon", "aria-hidden": "true" }, icon("store"));
    return [h("li", {},
      h("a", { class: "store-directory-link", href },
        logo,
        h("div", {}, h("h2", {}, name), tagline ? h("p", {}, tagline) : null),
        icon("arrow", "sm")))];
  }));
  const emptyList = () => browseQuery
    // El filtro no dejó nada: una línea sobria, sin bloques extra.
    ? h("div", { class: "empty" }, h("b", {}, "Ninguna tienda coincide con eso"))
    : h("div", { class: "empty" },
      kindStores.length ? h("b", {}, "Nada en esta categoría todavía") : h("b", {}, `Aún no hay ${meta.label.toLowerCase()} publicados`),
      h("span", {}, kindStores.length ? "Prueba con otra categoría o cambia de tipo arriba."
        : fromSavedAccounts ? "En esta sesión ninguna tienda ha publicado de este tipo." : "Cuando una tienda publique de este tipo, aparecerá aquí."));
  // Filtro por nombre en vivo (paso 2): sobre el directorio ya cargado, sin tocar el
  // servidor. Compone con el tipo y la categoría — filtra DENTRO de `shown`, jamás lo
  // reemplaza — y sólo re-pinta la lista: el campo conserva el foco mientras se escribe.
  const filterInput = h("input", { type: "search", class: "store-filter-input", placeholder: "Ej.: tacos", "aria-label": "Filtrar tiendas por nombre", value: browseQuery, enterkeyhint: "search", autocomplete: "off" });
  const clearBtn = h("button", { type: "button", class: "ghost store-filter-clear", "aria-label": "Limpiar el filtro", hidden: !browseQuery,
    onclick: () => { filterInput.value = ""; browseQuery = ""; saveBrowse(); clearBtn.hidden = true; renderBrowseList(); filterInput.focus(); } }, icon("x"));
  const listHost = h("div", { class: "store-browse-list" });
  const renderBrowseList = () => {
    const q = normalizeStoreName(browseQuery);
    const list = q ? shown.filter((s) => matchesBrowseQuery(s, q)) : shown;
    fill(listHost, list.length ? cardList(list) : emptyList());
  };
  filterInput.addEventListener("input", () => {
    browseQuery = filterInput.value; // consulta = estado de la pestaña, como el tipo y la categoría
    clearBtn.hidden = !browseQuery;
    saveBrowse();
    renderBrowseList(); // en vivo, en cada tecla; vacío = sin filtro
  });
  renderBrowseList();
  page(browseNavigation(),
    h("div", { class: "page-head" }, h("h1", {}, "Comprar"),
      h("p", {}, browseCategory ? `${meta.label} en la categoría «${browseCategory}».` : "Elige una tienda para ver qué ofrece.")),
    // Cambiar de tipo sin pasar por el paso 1: dos toques y listo.
    h("div", { class: "store-browse-toggle", role: "group", "aria-label": "Tipo de compra" },
      Object.entries(BROWSE_KINDS).map(([value, m]) =>
        h("button", { type: "button", class: "store-browse-toggle-btn" + (browseKind === value ? " on" : ""), "aria-pressed": browseKind === value ? "true" : "false", onclick: () => { if (browseKind !== value) { browseKind = value; browseCategory = null; route("stores"); } } }, m.label))),
    categories.length ? h("div", { class: "store-browse-chips", role: "group", "aria-label": "Categorías" },
      [null, ...categories].map((c) =>
        h("button", { type: "button", class: "store-browse-chip" + (browseCategory === c ? " on" : ""), "aria-pressed": browseCategory === c ? "true" : "false", onclick: () => { browseCategory = c; route("stores"); } }, c ?? "Todo"))) : null,
    h("div", { class: "store-browse-filter" }, filterInput, clearBtn),
    listHost);
}
// A view that needs an account still shows its own heading and a way out of the dead end.
// Punto 44/45: el alta de un toque (sin formulario) vive en demoSignupDialog; el botón
// la abre directamente — ya no existe el botón #signup del header.
const needAccount = (title, lead) => page(
  h("div", { class: "page-head" }, h("h1", {}, title), lead ? h("p", {}, lead) : null),
  h("div", { class: "empty" }, icon("lock", "lg"), h("b", {}, "Crea o elige una cuenta"),
    h("span", {}, "La cuenta de demostración no pide datos personales ni correo."),
    h("button", { class: "primary", onclick: (e) => demoSignupDialog(e.currentTarget) }, "Crear tu cuenta")));
const goKey = (fn) => (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } };

// ---------- Punto 45/46: panel de cuenta ----------
function accountJoin() {
  // Sin cuenta: invitar a ingresar (crear usuario + clave, dos veces).
  return page(
    h("div", { class: "page-head" }, h("h1", {}, "Ingresar"),
      h("p", {}, "Crea tu usuario y una clave para guardar tu cuenta en este navegador.")),
    h("div", { class: "empty" }, icon("lock", "lg"), h("b", {}, "Aún no has ingresado"),
      h("span", {}, "Con tu cuenta publicas lo que buscas, guardas tus contratos y puedes crear tu tienda en línea."),
      h("button", { class: "primary", onclick: (e) => loginDialog(e.currentTarget) }, "Ingresar"),
      h("button", { class: "ghost", onclick: () => route("stores") }, "Ver tiendas")));
}
function sellPanel() {
  // Tres alternativas para vender (punto 46).
  const rowBody = (iconName, title, sub) => [
    h("span", { class: "account-row-icon", "aria-hidden": "true" }, icon(iconName)),
    h("span", { class: "account-row-copy" }, h("strong", {}, title), sub ? h("span", {}, sub) : null),
    icon("arrow", "sm")];
  return page(
    h("div", { class: "page-head" }, h("h1", {}, "Quiero vender"),
      h("p", {}, "Elige cómo crear tu tienda. Necesitas una cuenta para guardarla.")),
    h("div", { class: "account-rows" },
      h("a", { class: "account-row is-create", href: "/descubre" },
        ...rowBody("bot", "Crea tu tienda en línea", "Cuéntale a CoDIA qué vendes")),
      h("a", { class: "account-row", href: "/studio" },
        ...rowBody("store", "Estudio CoDIA IA", "Requiere una API key")),
      h("a", { class: "account-row", href: "/facil" },
        ...rowBody("pen", "Modo Fácil", "Arma tu tienda paso a paso, sin API key"))),
    Object.keys(store.accounts || {}).length ? h("button", {
      type: "button", class: "ghost", id: "seller-panel", onclick: () => route("business"),
    }, token() ? "Panel de vendedor" : "Retomar mi tienda") : null,
    !token() ? h("p", { class: "meta", style: "margin-top:16px" }, "¿Aún no tienes cuenta? ", h("button", { class: "ghost", style: "padding:0 4px;min-height:auto", onclick: (e) => loginDialog(e.currentTarget) }, "Ingresa aquí"), ".") : null);
}
function accountPanel() {
  if (!token()) return accountJoin();
  const handle = store.current;
  const label = accountLabels()[handle] || "@" + handle;
  const meta = accountMeta()[handle] || {};
  const hasStore = Boolean(meta.siteId && meta.siteName && !meta.expired);
  const rowBody = (iconName, title, sub) => [
    h("span", { class: "account-row-icon", "aria-hidden": "true" }, icon(iconName)),
    h("span", { class: "account-row-copy" }, h("strong", {}, title), sub ? h("span", {}, sub) : null),
    icon("arrow", "sm")];
  const row = (iconName, title, sub, onclick) =>
    h("button", { type: "button", class: "account-row", onclick }, ...rowBody(iconName, title, sub));
  // Cuentas guardadas (sin opción "Sin cuenta").
  const accounts = Object.keys(store.accounts || {});
  const switchSel = accounts.length > 1 ? (() => {
    const s = h("select", { id: "account-switch", "aria-label": "Cambiar de cuenta" });
    const labels = accountLabels();
    for (const hd of accounts) s.append(h("option", { value: hd, selected: hd === store.current }, labels[hd] || ("@" + hd)));
    s.addEventListener("change", (e) => { store.current = e.target.value; renderAccounts(); route(); });
    return s;
  })() : null;
  return page(
    h("div", { class: "page-head" }, h("h1", {}, "Hola, " + shortUserLabel()),
      h("p", {}, "Tu cuenta: ", h("b", {}, label), ". Aquí administras tus compras y tu tienda.")),
    h("h2", { class: "account-section" }, "Tus compras"),
    h("div", { class: "account-rows" },
      row("doc", "Mis contratos", "Los acuerdos que firmas como comprador o proveedor", () => route("contracts")),
      row("pen", "Publicar lo que busco", "Pide a la comunidad lo que necesitas", () => route("publish"))),
    h("h2", { class: "account-section" }, hasStore ? "Tu tienda" : "¿Quieres vender?"),
    h("div", { class: "account-rows" },
      hasStore
        ? row("store", "Mi tienda", meta.siteName, () => route("business"))
        : h("a", { class: "account-row is-create", href: "/descubre" },
          ...rowBody("bot", "Crea tu tienda en línea", "Cuéntale a CoDIA qué vendes")),
      !hasStore ? row("box", "Ver opciones para vender", "Modo Fácil y Estudio CoDIA IA", () => route("sell")) : null),
    h("div", { class: "account-foot" },
      switchSel ? h("label", { class: "account-foot-label", for: "account-switch" }, "Cuenta activa") : null,
      switchSel,
      h("button", { type: "button", class: "ghost", onclick: () => { store.current = ""; renderAccounts(); route("market"); } }, "Salir")));
}

// Un solo punto para el destino tras el aviso: URL parseada, mismo origen y ruta interna
// válida (destino.js). Vacío o rechazado -> null y la portada se queda en el inicio.
function pendingDestination() {
  const u = new URL(location.href);
  const next = internalDestination(u.searchParams.get("next") || "");
  if (next) return next;
  if (u.pathname !== "/" && u.pathname !== "/index.html") return u.pathname + u.search + u.hash;
  return null;
}
function resumeAfterConsent() {
  const dest = pendingDestination();
  if (canAutoVideo()) { openVideo(dest); return; }
  if (dest && dest !== location.pathname + location.search && dest !== location.pathname + location.search + location.hash) location.assign(dest);
  else window.scrollTo({ top: 0 });
}


// ---------- video del comercial: fuente propia o insertable, sin prometer vistas ----------
function videoSeen() { try { return localStorage.getItem("ism.videoSeen:" + (CONFIG.video_url || "")) === "1"; } catch { return false; } }
function markVideoSeen() { try { localStorage.setItem("ism.videoSeen:" + (CONFIG.video_url || ""), "1"); } catch {} }
function videoNeedsConsent() {
  try { return CONFIG.video_embed || new URL(CONFIG.video_url, location.href).origin !== location.origin; }
  catch { return true; }
}
function canAutoVideo() { return !!CONFIG.video_url && !videoSeen() && (!videoNeedsConsent() || readCookies().media); }
function openVideo(dest) {
  if (!CONFIG.video_url || $("#video-modal") || (videoNeedsConsent() && !readCookies().media)) return;
  let done = false;
  let onKey = null;
  const finish = () => {
    if (done) return;
    done = true;
    if (!CONFIG.video_embed) { try { video.pause(); } catch {} }
    document.removeEventListener("keydown", onKey);
    markVideoSeen();
    modal.remove();
    // Misma regla que tras el aviso: sólo se navega a un destino interno validado;
    // vacío o rechazado deja al usuario en el inicio de la app.
    const safeDest = internalDestination(dest);
    if (safeDest && safeDest !== location.pathname + location.search + location.hash) location.assign(safeDest);
  };
  const closeBtn = h("button", { type: "button", class: "video-close", "aria-label": "Cerrar video", onclick: () => finish() }, icon("x"));
  const sound = h("button", { type: "button", class: "primary video-sound", onclick: async () => { video.muted = false; try { await video.play(); sound.remove(); } catch { toast("El navegador sigue bloqueando el audio: usa los controles del video", "error"); } } }, "Reproducir con sonido");
  const video = CONFIG.video_embed
    ? h("iframe", { class: "video-media", title: "Video de ISyMarket", src: CONFIG.video_url, referrerpolicy: "strict-origin", allowfullscreen: true, style: "aspect-ratio:16/9;border:0" })
    : h("video", { class: "video-media", src: CONFIG.video_url, controls: true, playsinline: true, preload: "metadata" });
  const modal = h("div", { class: "video-modal", id: "video-modal", role: "dialog", "aria-modal": "true", "aria-label": "Video: cómo funciona ISyMarket" },
    h("div", { class: "video-box" }, closeBtn, h("div", { class: "video-frame" }, video),
      h("p", { class: "video-hint" }, "Cierra el video para continuar.")));
  document.body.append(modal);
  if (!CONFIG.video_embed) {
    video.addEventListener("ended", finish);
    video.addEventListener("error", () => { toast("El video no cargó; puedes continuar", "error"); finish(); });
    video.play().catch(() => { if (!modal.contains(sound)) modal.querySelector(".video-box").append(sound); });
  }
  closeBtn.focus();
  onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); finish(); } };
  document.addEventListener("keydown", onKey);
}

// ---------- espacios de marca: Pey, CoDi y Pey + CoDi, cada uno con su ficha ----------
const BRANDS = {
  pey: {
    name: "Pey", theme: "pey",
    lead: "La conexión de ISyMarket con los cobros CoDi.",
    what: "Pey es el servicio que genera los cobros CoDi y avisa cuando el banco confirma el pago.",
    does: "Dentro de ISyMarket crea el cobro y el QR de cada venta; tu tienda muestra el estado sin tocar el dinero.",
    charge: "El cliente paga desde la app de su banco. Pey confirma el resultado y el comercio lo ve en sus pedidos.",
    links: [["Conoce Pey", "https://pey.mx/"], ["Documentación CoDi de Pey (técnica)", "https://docs.pey.mx/docs/api/codi-api/"]],
  },
  codi: {
    name: "CoDi", theme: "codi",
    lead: "Paga desde la app de tu banco, sin comisiones.",
    what: "CoDi es la plataforma de Banco de México para cobrar y pagar desde el celular con transferencias, sin comisiones.",
    does: "En ISyMarket el comprador elige CoDi al pagar: escanea el QR de la venta o abre el cobro desde la app de su banco.",
    charge: "El dinero va directo del banco del cliente a la cuenta del comercio; ISyMarket muestra cuándo Pey confirma el cobro.",
    links: [["Conoce CoDi", "https://www.codi.org.mx/"], ["Cómo pagar con CoDi", "https://www.codi.org.mx/secundarias/pagar.html"]],
  },
  "pey-codi": {
    name: "Pey + CoDi", theme: "pey",
    lead: "Cómo trabaja Pey con CoDi dentro de ISyMarket.",
    steps: [
      ["Pey genera el cobro CoDi", "Al confirmar el pedido, Pey crea el cobro con su QR y su referencia."],
      ["El cliente autoriza desde su banco", "Escanea el QR o abre el cobro en la app de su banco y aprueba el pago."],
      ["Pey notifica la confirmación", "Pey avisa que el banco confirmó y ISyMarket actualiza el pedido como pagado."],
    ],
    links: [["Conoce Pey", "https://pey.mx/"], ["Conoce CoDi", "https://www.codi.org.mx/"]],
  },
};
// Logos oficiales, sin modificar: Pey (blanco), CoDi (codi.org.mx) y el combinado
// «Pey | CoDi (inverse)» de docs.pey.mx/brand-assets para fondo oscuro.
const BRAND_MARKS = {
  pey: () => h("span", { class: "brand-marks" },
    h("img", { src: "/pey-logo-blanco.svg", alt: "Pey", class: "brand-space-logo" }),
    h("img", { src: "/pey_codi_dark.svg", alt: "Pey + CoDi", class: "brand-space-logo combo" })),
  codi: () => h("img", { src: "/codi-logo-oficial.png", alt: "CoDi", class: "brand-space-logo codi" }),
  "pey-codi": () => h("img", { src: "/pey_codi_dark.svg", alt: "Pey + CoDi", class: "brand-space-logo combo" }),
};
function brandSpace(key) {
  const b = BRANDS[key] || BRANDS.pey;
  const steps = b.steps
    ? h("ol", { class: "brand-steps" }, b.steps.map(([t, d], i) => h("li", {},
        h("span", { class: "brand-step-num", "aria-hidden": "true" }, String(i + 1)),
        h("div", {}, h("b", {}, t), h("p", {}, d)))))
    : null;
  const sections = steps ? null : h("div", { class: "brand-space-grid" },
    h("section", {}, h("h2", {}, "Qué es"), h("p", {}, b.what)),
    h("section", {}, h("h2", {}, "Qué hace en ISyMarket"), h("p", {}, b.does)),
    h("section", {}, h("h2", {}, key === "codi" ? "Cómo se confirma el cobro" : "Cómo interviene en un cobro"), h("p", {}, b.charge)));
  return page(h("article", { class: `brand-space brand-space--${b.theme}` },
    h("div", { class: "brand-space-inner" },
      h("button", { type: "button", class: "ghost brand-back", onclick: () => { history.pushState(null, "", location.pathname + location.search); route("market"); } }, icon("back", "sm"), "Volver a la portada"),
      h("header", { class: "brand-space-head" }, BRAND_MARKS[key]?.() ?? "", h("h1", {}, b.name), h("p", { class: "brand-space-lead" }, b.lead)),
      steps,
      sections,
      h("div", { class: "brand-space-links" }, b.links.map(([label, url], i) => h("a", { class: i === 0 ? "brand-link is-primary" : "brand-link", href: url, target: "_blank", rel: "noopener" }, label, icon("ext", "sm")))),
      h("p", { class: "brand-space-note" }, "ISyMarket es independiente: no tiene afiliación oficial con Pey ni con Banco de México."))));
}

// ---------- instalación desde el navegador y descargas nativas ----------
let webInstallPrompt = null;
const installWebAppButton = h("button", {
  type: "button", class: "primary", hidden: true, onclick: async () => {
    const prompt = webInstallPrompt;
    if (!prompt) return;
    webInstallPrompt = null;
    installWebAppButton.hidden = true;
    $(".dl-install-help summary")?.focus();
    try {
      await prompt.prompt();
    } catch {
      toast("Sigue los pasos de tu navegador para instalar ISyMarket.", "error");
    }
  },
}, "Instalar versión web");
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  webInstallPrompt = event;
  installWebAppButton.hidden = false;
});
window.addEventListener("appinstalled", () => {
  webInstallPrompt = null;
  installWebAppButton.hidden = true;
});

function downloadsSection() {
  const d = CONFIG.downloads || {};
  const webHome = new URL("./", location.href).href;
  const row = (label, state, note, action) => h("li", { class: "dl-item" + (action ? "" : " off") },
    h("div", {}, h("b", {}, label), h("span", {}, note)), action || h("span", { class: "dl-off" }, state));
  const linkFor = (key) => { const u = appPath(d[key]) || safeUrl(d[key]); return u ? h("a", { class: "primary", href: u, ...(safeUrl(d[key]) ? { target: "_blank", rel: "noopener" } : {}) }, "Descargar") : null; };
  return h("section", { class: "im-downloads", id: "descargar", "aria-labelledby": "dl-title" },
    h("h2", { id: "dl-title" }, "Descargar la app"),
    h("p", { class: "im-downloads-lead" }, "Puedes instalar ISyMarket como app web desde tu navegador."),
    h("div", { class: "dl-web-install" },
      installWebAppButton,
      h("details", { class: "dl-install-help" },
        h("summary", {}, "Cómo instalar la versión web"),
        h("ul", {},
          h("li", {}, h("b", {}, "Android"), " · En Chrome, toca Más → Instalar y crear acceso directo → Instalar."),
          h("li", {}, h("b", {}, "iPhone"), " · En Safari, toca Compartir → Agregar a pantalla de inicio. Activa Abrir como app web y toca Agregar."),
          h("li", {}, h("b", {}, "PC"), " · En Chrome, abre Más → Transmitir, guardar y compartir → Instalar página como app.")))),
    h("ul", { class: "dl-list" },
      row("Android", "No disponible", "Descarga nativa.", linkFor("android")),
      row("iOS", "No disponible", "Descarga nativa.", linkFor("ios")),
      row("PC", "No disponible", "Instalador nativo.", linkFor("pc")),
      row("Versión web", "", "Funciona en este navegador.", h("a", { class: "ghost", href: webHome }, "Usar la versión web"))));
}

async function brand(key) { brandSpace(key); }

// ---------- market ----------
function svgEl(tag, attrs = {}, kids = []) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const k of kids) if (k) el.append(k);
  return el;
}

function buildHeroOrbitalTelemetry() {
  const svg = svgEl("svg", { class: "console-orbit-svg", viewBox: "0 0 360 156", "aria-hidden": "true" }, [
    svgEl("ellipse", { cx: "282", cy: "78", rx: "118", ry: "52", fill: "none", stroke: "#47e59a", "stroke-opacity": ".14", "stroke-width": "1", transform: "rotate(-12 282 78)" }),
    svgEl("ellipse", { cx: "282", cy: "78", rx: "84", ry: "36", fill: "none", stroke: "#47e59a", "stroke-opacity": ".24", "stroke-width": "1", transform: "rotate(-12 282 78)" }),
    svgEl("ellipse", { cx: "282", cy: "78", rx: "50", ry: "20", fill: "none", stroke: "#faeb9e", "stroke-opacity": ".28", "stroke-width": "1", transform: "rotate(-12 282 78)" }),
    svgEl("circle", { cx: "282", cy: "78", r: "14", fill: "#47e59a", "fill-opacity": ".92" }),
    svgEl("circle", { cx: "224", cy: "54", r: "4.5", fill: "#faeb9e" }),
    svgEl("circle", { cx: "338", cy: "102", r: "3.5", fill: "#e2dbff" }),
    svgEl("path", { d: "M12 126 L48 118 L78 122 L108 92 L138 104 L168 68 L196 82 L226 48", fill: "none", stroke: "#47e59a", "stroke-width": "2.2", "stroke-linecap": "round", "stroke-linejoin": "round" }),
    svgEl("path", { d: "M12 126 L48 118 L78 122 L108 92 L138 104 L168 68 L196 82 L226 48 L226 144 L12 144 Z", fill: "#47e59a", "fill-opacity": ".08" }),
  ]);

  return h("aside", { class: "console-card", "aria-label": "Flujo de cobro CoDi vía Pey sin custodia" },
    h("div", { class: "console-head" },
      h("span", { class: "console-live" }, h("span", { class: "pulse-dot" }), "COBRO CON PEY / CODI"),
    ),
    h("div", { class: "console-metric-row" },
      h("div", {},
        h("div", { class: "console-figure" }, "0% custodia"),
        h("div", { class: "console-sub" }, "El dinero viaja directo del cliente a tu CLABE"),
      ),
      h("div", { class: "console-pill-stack" },
        h("span", { class: "console-pill" }, "QR CoDi + Push"),
        h("span", { class: "console-pill subtle" }, "Pago confirmado por Pey"),
      ),
    ),
    h("div", { class: "console-viz" }, svg),
    h("div", { class: "console-steps" },
      h("div", {}, h("b", {}, "01"), h("span", {}, "Pedido firmado")),
      h("div", {}, h("b", {}, "02"), h("span", {}, "Cobro CoDi vía Pey")),
      h("div", {}, h("b", {}, "03"), h("span", {}, "Recibo y póliza")),
    ),
  );
}

// Cloudex × Nebius + Antigravity motion helpers (CSP-safe, native scroll, prefers-reduced-motion aware)
const REDUCED_MOTION = () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
let activeFieldCleanup = null;

function buildOdometer(text) {
  const wrap = h("strong", {}, h("span", { class: "sr" }, text));
  const visual = h("span", { "aria-hidden": "true" });
  wrap.append(visual);
  let digitIdx = 0;
  for (const ch of String(text)) {
    if (ch >= "0" && ch <= "9") {
      const strip = h("span", { class: "odo-strip" },
        ...Array.from({ length: 10 }, (_, d) => h("i", { "aria-hidden": "true" }, String(d))),
      );
      strip.style.setProperty("--odo-val", ch);
      strip.style.setProperty("--odo-delay", `${digitIdx * 65}ms`);
      visual.append(h("span", { class: "odo-digit" }, strip));
      digitIdx += 1;
    } else {
      visual.append(document.createTextNode(ch));
    }
  }
  return wrap;
}

function mountMagneticField() {
  if (activeFieldCleanup) { activeFieldCleanup(); activeFieldCleanup = null; }
  let canvas = document.getElementById("im-bg-field");
  if (!canvas) {
    canvas = h("canvas", { id: "im-bg-field", class: "im-bg-field", "aria-hidden": "true" });
    document.body.prepend(canvas);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const darkQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
  let isDark = darkQuery?.matches ?? false;
  const onColorScheme = (e) => { isDark = e.matches; };
  const darkPalette = ["#47e59a", "#3a8ef5", "#f5b841", "#a78bfa", "#fb7185"];
  const lightPalette = ["#0d5c50", "#1e9b74", "#a64b2a", "#3a6f7d"];
  let w = 0, hgt = 0, dpr = 1, pts = [], raf = 0;
  let targetX = 0.52, targetY = 0.38, curX = 0.52, curY = 0.38;
  let vx = 0, vy = 0, pointerActive = false;

  const buildGrid = () => {
    w = Math.max(1, window.innerWidth);
    hgt = Math.max(1, window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pts = [];
    const step = w < 640 ? 40 : 34;
    for (let y = step * 0.5; y < hgt + step; y += step) {
      for (let x = step * 0.5; x < w + step; x += step) {
        const jx = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
        const jy = (Math.sin(x * 39.346 + y * 11.135) * 24634.6345) % 1;
        pts.push({
          x: x + (jx - 0.5) * 18,
          y: y + (jy - 0.5) * 18,
          ci: Math.abs(Math.floor(x * 7 + y * 13)) % 5,
        });
      }
    }
  };

  const draw = (t) => {
    ctx.clearRect(0, 0, w, hgt);
    const time = t * 0.001;
    const dark = isDark;
    const palette = dark ? darkPalette : lightPalette;

    if (!pointerActive) {
      targetX = 0.70 + Math.cos(time * 0.30) * 0.14;
      targetY = 0.34 + Math.sin(time * 0.24) * 0.11;
    }
    // Smooth spring-damper physics following cursor across entire viewport
    const ax = (targetX - curX) * 0.12;
    const ay = (targetY - curY) * 0.12;
    vx = (vx + ax) * 0.76;
    vy = (vy + ay) * 0.76;
    curX += vx;
    curY += vy;

    const mx = curX * w;
    const my = curY * hgt;
    const maxR = Math.min(w, hgt) * 0.44;
    const ringR = maxR * 0.52;
    const ambientDot = dark ? "rgba(71, 229, 154, 0.07)" : "rgba(13, 92, 80, 0.06)";

    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i];
      const dx = p.x - mx;
      const dy = p.y - my;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR * 1.18) {
        ctx.fillStyle = ambientDot;
        ctx.fillRect(p.x - 0.75, p.y - 0.75, 1.5, 1.5);
        continue;
      }
      const ringBell = Math.exp(-Math.pow((dist - ringR) / (maxR * 0.34), 2));
      const coreFade = Math.min(1, dist / 52);
      const strength = ringBell * coreFade;
      if (strength < 0.03) continue;

      const angle = Math.atan2(dy, dx);
      const len = 2.6 + strength * 9.5;
      const thick = 1.4 + strength * 1.5;
      const push = strength * 10;

      ctx.save();
      ctx.translate(p.x + Math.cos(angle) * push, p.y + Math.sin(angle) * push);
      ctx.rotate(angle);
      ctx.globalAlpha = (dark ? 0.09 : 0.05) + strength * (dark ? 0.38 : 0.24);
      ctx.fillStyle = palette[p.ci % palette.length];
      ctx.beginPath();
      ctx.roundRect(-len * 0.5, -thick * 0.5, len, thick, thick * 0.5);
      ctx.fill();
      ctx.restore();
    }
  };

  const loop = (t) => {
    if (document.hidden) { raf = 0; return; }
    draw(t);
    raf = requestAnimationFrame(loop);
  };

  const onMove = (e) => {
    if (!w || !hgt) return;
    targetX = Math.max(0, Math.min(1, e.clientX / w));
    targetY = Math.max(0, Math.min(1, e.clientY / hgt));
    pointerActive = true;
  };
  const onLeave = () => { pointerActive = false; };
  const onResize = () => { buildGrid(); if (REDUCED_MOTION()) draw(0); };
  const onVis = () => { if (!document.hidden && !REDUCED_MOTION() && !raf) raf = requestAnimationFrame(loop); };

  buildGrid();
  window.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("pointerleave", onLeave, { passive: true });
  window.addEventListener("resize", onResize, { passive: true });
  document.addEventListener("visibilitychange", onVis);
  darkQuery?.addEventListener("change", onColorScheme);

  if (REDUCED_MOTION()) draw(0);
  else raf = requestAnimationFrame(loop);

  activeFieldCleanup = () => {
    if (raf) cancelAnimationFrame(raf);
    window.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerleave", onLeave);
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onVis);
    darkQuery?.removeEventListener("change", onColorScheme);
  };
}

function attachScrollReveals(root) {
  const targets = [...root.querySelectorAll(".im-reveal")];
  if (!targets.length) return;
  if (REDUCED_MOTION() || typeof IntersectionObserver === "undefined") {
    targets.forEach((el) => el.classList.add("is-in"));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-in");
        io.unobserve(entry.target);
      }
    }
  }, { threshold: 0.12, rootMargin: "0px 0px -24px 0px" });
  document.documentElement.classList.add("im-scroll-reveal");
  targets.forEach((el) => io.observe(el));
}

// Sticky header scroll elevation (native passive scroll)
const appHeader = document.querySelector(".app-header");
if (appHeader) {
  const syncHeader = () => appHeader.classList.toggle("scrolled", window.scrollY > 12);
  window.addEventListener("scroll", syncHeader, { passive: true });
  syncHeader();
}
// The nav strip scrolls on small screens; keep the current section visible without moving the page.
const navMain = document.querySelector("nav.main");
function revealActiveNav() {
  // §10: la barra inferior móvil marca la misma sección que el menú (tarea→Inicio,
  // tiendas→Comprar…). Contratos y demás pantallas secundarias no activan pestaña.
  const tab = { task: "market", stores: "stores", publish: "publish", business: "business", site: "business" }[current] ?? (current === "market" ? "market" : null);
  document.querySelectorAll("#tabbar button[data-view]").forEach((b) => {
    const active = b.dataset.view === tab;
    b.classList.toggle("on", active);
    if (active) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  const on = navMain?.querySelector("button.on");
  if (!navMain || !on) return;
  const left = on.offsetLeft, right = left + on.offsetWidth;
  const viewLeft = navMain.scrollLeft, viewRight = viewLeft + navMain.clientWidth;
  if (left < viewLeft) navMain.scrollLeft = Math.max(0, left - 12);
  else if (right > viewRight - 36) navMain.scrollLeft = Math.min(right - navMain.clientWidth + 36, navMain.scrollWidth - navMain.clientWidth);
}
revealActiveNav();

// §10: con el teclado abierto, la barra inferior móvil se aparta para no tapar el campo
// en uso; vuelve al cerrarlo. Foco en campo (válido también en pruebas) y, en teléfono
// real, viewport visual encogido por el teclado.
const syncTabbarKb = () => {
  const typing = !!document.activeElement?.closest('input:not([type]), input:is([type="text"], [type="search"], [type="email"], [type="tel"], [type="url"], [type="number"], [type="password"]), textarea, [contenteditable="true"]');
  const kb = !!window.visualViewport && window.visualViewport.height < innerHeight * 0.8;
  document.documentElement.classList.toggle("tabbar-kb", typing || kb);
};
document.addEventListener("focusin", syncTabbarKb);
document.addEventListener("focusout", () => setTimeout(syncTabbarKb, 220));
window.visualViewport?.addEventListener("resize", syncTabbarKb);

// Carátula: cada palabra que la gente no conoce se explica tocándola.
// <details> = pica y se despliega; el texto siempre va por textContent (h()).
function explainChip(label, text) {
  return h("details", { class: "im-chip" },
    h("summary", {}, label, h("span", { class: "chip-plus", "aria-hidden": "true" }, "¿?")),
    h("p", {}, text));
}

/** Punto 41: hasta `limit` productos de tiendas publicadas DIFERENTES para el bloque
 *  «Lo que busca la comunidad» cuando no hay encargos abiertos. Un producto por
 *  tienda (el primero que no sea servicio); la tienda sin catálogo se salta.
 *  Nada se inventa: con menos tiendas hay menos tarjetas, y sin directorio público
 *  la vitrina queda vacía y no se muestra. */
async function showcaseProducts(limit = 5) {
  let directory;
  try { directory = await api("GET", "/v1/public/stores"); } catch { return []; }
  if (!Array.isArray(directory)) return [];
  const picks = [];
  // Recorrido acotado (como mucho el doble del objetivo): pedestal corto, no rascar
  // TODO el directorio por una vitrina de portada.
  for (const store of directory.slice(0, limit * 2)) {
    if (picks.length >= limit) break;
    if (!store || typeof store !== "object" || typeof store.slug !== "string" || !store.slug) continue;
    try {
      const catalog = await api("GET", `/v1/public/stores/${encodeURIComponent(store.slug)}`);
      const product = (Array.isArray(catalog?.products) ? catalog.products : [])
        .find((p) => p && typeof p === "object" && typeof p.name === "string" && !!p.name.trim() && p.kind !== "SERVICE");
      if (product) picks.push({
        name: product.name.trim(),
        category: typeof product.category === "string" ? product.category : "",
        price_cents: Number(product.price_cents) || 0,
        store: (typeof catalog.name === "string" && catalog.name) || (typeof store.name === "string" && store.name) || store.slug,
        order_url: typeof store.order_url === "string" ? store.order_url : "",
      });
    } catch { /* catálogo no disponible ahora: esa tienda no aporta tarjeta esta vez */ }
  }
  return picks;
}

function market() {
  // Portada del hackatón (Entrega A, 10.12.2026): móvil primero, fondo petróleo mate, sin confeti.
  // Logos oficiales de Pey/CoDi (docs.pey.mx/brand-assets) con ayuda independiente por marca.
  document.body.classList.add("home-cover");
  cleanup.push(() => document.body.classList.remove("home-cover"));
  const demoStore = CONFIG.demo_store;
  const brandChip = (key, summary, help) => h("details", { class: "im-brand-chip im-brand-" + key },
    h("summary", {}, summary),
    h("div", { class: "im-brand-help" },
      h("p", {}, help),
      h("button", { type: "button", class: "im-brand-more", onclick: () => { location.hash = key; } }, "Más sobre " + BRANDS[key].name, icon("arrow", "sm"))));

  const cover = h("section", { class: "im-cover", "aria-labelledby": "cover-title" },
    h("div", { class: "im-cover-inner" },
      h("div", { class: "im-cover-brands", "aria-label": "Pagos con Pey y CoDi" },
        h("span", { class: "im-brands-label" }, "Pagos con"),
        brandChip("pey", h("img", { src: "/pey-logo-blanco.svg", alt: "Pey", class: "im-brand-logo", decoding: "async" }),
          "Pey genera los cobros CoDi de ISyMarket."),
        brandChip("codi", h("img", { src: "/codi-logo-oficial.png", alt: "CoDi", class: "im-brand-logo codi", decoding: "async" }),
          "CoDi permite pagar desde la app de un banco compatible, por ejemplo al escanear un QR."),
        brandChip("pey-codi", h("img", { src: "/pey_codi_dark.svg", alt: "Pey + CoDi", class: "im-brand-logo combo", decoding: "async" }),
          "Pey genera el cobro CoDi; tu banco lo autoriza y Pey avisa cuando quedó pagado.")),
      h("h1", { id: "cover-title", class: "im-cover-title" }, "Compra cerca. Crea tu tienda."),
      h("p", { class: "im-intro" }, "Vende en tu colonia, cobra con CoDi y lleva la cuenta de cada abono."),
      h("div", { class: "im-cover-actions" },
        h("button", { type: "button", class: "im-access", onclick: () => route("stores") },
          h("span", { class: "im-access-icon", "aria-hidden": "true" }, icon("box")),
          h("span", { class: "im-access-copy" },
            h("strong", {}, "Comprar"),
            h("span", {}, "Explora los comercios publicados")),
          icon("arrow", "sm")),
        h("button", { type: "button", class: "im-access", onclick: () => route(token() && hasActiveStore() ? "business" : "sell") },
          h("span", { class: "im-access-icon", "aria-hidden": "true" }, icon("store")),
          h("span", { class: "im-access-copy" },
            h("strong", {}, token() && hasActiveStore() ? "Mi Tienda" : "Quiero vender"),
            h("span", {}, token() && hasActiveStore() ? "Tu tienda activa" : "Elige cómo crear tu tienda")),
          icon("arrow", "sm")),
        h("a", { class: "im-access is-create", href: "/descubre" },
          h("span", { class: "im-access-icon", "aria-hidden": "true" }, icon("bot")),
          h("span", { class: "im-access-copy" },
            h("strong", {}, "Crea tu tienda en línea"),
            h("span", {}, "Cuéntale a CoDIA qué vendes")),
          icon("arrow", "sm")),
      ),
      h("div", { class: "im-cover-foot" },
        h("details", { class: "im-cover-chip" },
          h("summary", {}, "¿Qué es CoDIA?", h("span", { class: "chip-plus", "aria-hidden": "true" }, "¿?")),
          h("p", {}, "CoDIA es el asistente que arma tu tienda a partir de lo que vendes: le cuentas y la construye contigo.")),
        // Punto 1 del plan: sin video_url no se pinta la nota ni su hueco en móvil;
        // cuando exista el video, la ranura y el botón ya hechos se muestran igual.
        CONFIG.video_url
          ? h("button", { type: "button", class: "im-video-slot", onclick: () => { if (videoNeedsConsent() && !readCookies().media) { toast("Activa «Opcionales: video» en Preferencias de privacidad"); openLegal("cookies"); return; } openVideo(null); } }, icon("eye"), h("span", {}, "Ver cómo funciona"))
          : null),
    ),
  );

  const gallery = h("div", { class: "im-gallery", "aria-label": "Ejemplos de tiendas" });
  cover.querySelector(".im-cover-inner").append(gallery);
  cleanup.push(renderGallery(gallery, h, (products, accent) => vitrina(products, accent, false)));

  // The cover and consent controls do not depend on the marketplace feeds.
  const liveMarket = h("section", { class: "im-section", id: "mercado-vivo" },
    h("p", { role: "status" }, "Cargando encargos y servicios…"));
  if (!demoStore) {
    Promise.all([api("GET", "/v1/tasks"), api("GET", "/v1/services")]).then(async ([tasks, services]) => {
      // Punto 41: sin encargos abiertos, el bloque exhibe productos de tiendas distintas
      // en lugar del botón «Publicar lo que busco» que solía estar ahí.
      const showcase = tasks.length ? [] : await showcaseProducts();
      if (liveMarket.isConnected) liveMarket.replaceChildren(...marketListings(tasks, services, showcase));
    }).catch(() => {
      liveMarket.replaceChildren(h("p", { role: "status" }, "No se pudieron cargar los encargos y servicios."),
        h("button", { onclick: () => route("market") }, "Reintentar"));
    });
  }
  function marketListings(tasks, services, showcase = []) {
    return [
    h("div", { class: "im-market-head" },
      h("div", {},
        h("h2", {}, "Lo que busca la comunidad"),
      ),
    ),
    h("h3", { class: "im-sub-h" }, "Encargos abiertos"),
    tasks.length ? h("div", { class: "grid" }, tasks.map((t) => h("div", { class: "card click tcard", role: "link", tabindex: "0", onclick: () => route("task", t.id), onkeydown: goKey(() => route("task", t.id)) },
      h("div", { class: "row" },
        t.condition ? null : kind(t.provider_kind),        // Busco moderno: sin «Cualquiera»
        t.condition ? null : state(t.acceptance.mode),     // …ni «Revisión humana»: sólo condición y foto
        t.condition ? h("span", { class: "chip", title: "Condición que acepta quien busca" }, BUSCO_CONDITION_SHORT[t.condition] || t.condition) : null,
        t.has_photo ? h("span", { class: "chip", title: "Con foto de referencia" }, "Con foto") : null), h("h3", {}, t.title),
      h("div", { class: "foot" }, h("span", { class: "price" }, fmtMoney(t.budget_cents)), h("span", { class: "meta" }, "vence ", new Date(t.deadline).toLocaleDateString("es-MX", { day: "numeric", month: "short" }), " · @", t.buyer_handle)))))
      : h("div", { class: "empty" }, h("b", {}, "Aún no hay encargos abiertos"), h("span", {}, showcase.length ? "Mientras tanto, esto ofrecen las tiendas de la comunidad." : "Publica el primero para recibir ofertas.")),
    // Punto 41: en lugar del botón «Publicar lo que busco», hasta 5 productos de
    // tiendas distintas (uno por tienda); cada tarjeta lleva a la página de su tienda.
    !tasks.length && showcase.length ? h("div", { class: "grid" }, showcase.flatMap((p) => {
      const href = internalDestination(p.order_url);
      if (!href) return [];
      return [h("a", { class: "card click tcard", href },
        p.category ? h("div", { class: "row" }, h("span", { class: "chip" }, p.category)) : null,
        h("h3", {}, p.name),
        h("div", { class: "foot" }, h("span", { class: "price" }, p.price_cents ? fmtMoney(p.price_cents) : ""), h("span", { class: "meta" }, p.store)))];
    })) : null,
    services.length ? h("h3", { class: "im-sub-h" }, "Servicios") : null,
    services.length ? h("div", { class: "grid" }, services.map((s) => h("div", { class: "card tcard" },
      h("div", { class: "row" }, kind(s.provider_kind), h("span", { class: "meta" }, s.provider_name)), h("h3", {}, s.title),
      h("p", {}, s.description),
      h("div", { class: "foot" }, h("span", { class: "price" }, fmtMoney(s.price_cents)), h("span", { class: "meta" }, `${s.delivery_days} días · ${STATE[s.validation_mode] || s.validation_mode}`)))))
      : null,
    ];
  }

  page(
    cover,
    h("div", { class: "im-afterground" },
      !demoStore && liveMarket,
      downloadsSection(),
      h("footer", { class: "im-footer" },
        h("div", {}, h("strong", {}, "ISyMarket"), " · Plataforma abierta de comercio y mercado con cobro CoDi vía Pey."),
        h("div", { class: "im-footer-note" }, CONFIG.browser_demo ? DEMO_FOOTER_PAGES
          : ["fixture", "off"].includes(CONFIG.payments_mode) ? DEMO_FOOTER_SERVER
          : "ISyMarket es un proyecto independiente. No tiene afiliación oficial con Pey ni con Banxico y no custodia fondos."),
        h("div", { class: "im-footer-links" },
          h("button", { type: "button", onclick: () => openLegal("terms") }, "Términos"),
          h("a", { class: "im-footer-link", href: "/privacidad" }, "Aviso de privacidad"),
          h("button", { type: "button", onclick: () => openLegal("cookies") }, "Preferencias de privacidad")),
      ),
    ),
  );
  cleanup.push(() => { activeFieldCleanup?.(); activeFieldCleanup = null; document.getElementById("im-bg-field")?.remove(); });
}
/* ============ Busco: publicar lo que buscas ====================================
   Sustituye al antiguo «Publicar encargo». Foto de referencia opcional (cámara o
   galería, reducida aquí mismo), condición única y hasta dos formas de entrega.
   CoDIA dicta texto si el usuario lo pide, pero NUNCA envía: el clic es humano. */
const BUSCO_CONDITIONS = [
  ["NEW", "Nuevo (excelente)"],
  ["LIKE_NEW", "Seminuevo (bueno)"],
  ["USED", "Usado (medio)"],
  ["ANY", "No me importa (puede ser para reparar)"],
];
const BUSCO_CONDITION_SHORT = { NEW: "Nuevo", LIKE_NEW: "Seminuevo", USED: "Usado", ANY: "No me importa" };
const BUSCO_DELIVERY = [
  ["INCLUDE_TRANSPORT", "Inclúyeme el transporte", "El proveedor lo lleva hasta tu dirección"],
  ["PICKUP", "Yo voy por él", "Tú lo recoges donde esté"],
  ["MEET_HALF", "Punto medio", "Se encuentran a mitad de camino"],
];
const BUSCO_DELIVERY_SHORT = { INCLUDE_TRANSPORT: "Transporte incluido", PICKUP: "Yo voy por él", MEET_HALF: "Punto medio" };
const BUSCO_PHOTO_PX = 960;      // lado mayor del JPEG que viaja (canvas local, sin red)
const BUSCO_PHOTO_KIB = 250;     // límite real del servidor (MAX_TASK_PHOTO_BYTES)

/* Estilos propios de la sección, cargados bajo demanda (index.html no se toca más allá del nav). */
let buscoCssOn = false;
function buscoCss() {
  if (buscoCssOn) return;
  buscoCssOn = true;
  document.head.append(h("link", { rel: "stylesheet", href: "/busco.css" }));
}

/** Bytes reales codificados en un data URL (base64: 3 de cada 4 caracteres). */
const buscoPhotoBytes = (dataUrl) => Math.floor(((dataUrl.length - dataUrl.indexOf(",") - 1) * 3) / 4);

/** Reduce la foto a JPEG ≤960 px y ≤250 KiB en el propio navegador; sin red ni IA. */
function buscoPhotoShrink(source) {
  const sw = source.naturalWidth || source.width || BUSCO_PHOTO_PX;
  const sh = source.naturalHeight || source.height || BUSCO_PHOTO_PX;
  const fit = Math.min(1, BUSCO_PHOTO_PX / Math.max(sw, sh));
  let w = Math.max(1, Math.round(sw * fit));
  let hgt = Math.max(1, Math.round(sh * fit));
  for (let step = 0; step < 4; step++) {
    const canvas = h("canvas", { width: w, height: hgt });
    canvas.getContext("2d").drawImage(source, 0, 0, w, hgt);
    let q = 0.85;
    let data = canvas.toDataURL("image/jpeg", q);
    while (buscoPhotoBytes(data) > BUSCO_PHOTO_KIB * 1024 && q > 0.35) {
      q -= 0.1;
      data = canvas.toDataURL("image/jpeg", q);
    }
    if (buscoPhotoBytes(data) <= BUSCO_PHOTO_KIB * 1024) return data;
    w = Math.max(1, Math.round(w * 0.8));
    hgt = Math.max(1, Math.round(hgt * 0.8));
  }
  return "";
}

/** Abre la foto elegida (cámara o galería) y devuelve su JPEG de referencia o "".
 *  FileReader -> data: + canvas (como facil.js): la CSP del sitio excluye blob: de img-src,
 *  así que el PNG/JPG se decodifica vía data: URL, que sí está permitida. */
function buscoPhotoFromFile(file) {
  return new Promise((resolve) => {
    const fail = (msg) => { toast(msg, "error"); resolve(""); };
    if (!file) return resolve("");
    if (!/^image\//.test(file.type || "")) return fail("Ese archivo no es una foto; prueba con una imagen.");
    if (file.size > 20 * 1024 * 1024) return fail("La foto pesa más de 20 MB; elige una más ligera.");
    const reader = new FileReader();
    reader.onerror = () => fail("No pudimos abrir esa foto; prueba con JPG o PNG.");
    reader.onload = () => {
      const img = new Image();
      img.onload = () => { resolve(buscoPhotoShrink(img) || fail("No pudimos procesar esa foto; prueba con JPG o PNG.")); };
      img.onerror = () => fail("No pudimos abrir esa foto; prueba con JPG o PNG.");
      img.src = String(reader.result); // data:image/...; img-src data: lo permite
    };
    reader.readAsDataURL(file);
  });
}

/* CoDIA dicta texto, no decisiones: un micrófono por campo que se enciende y apaga a mano. */
const buscoMics = new Set();
function buscoMic(field) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = h("button", { type: "button", class: "mic-btn", title: "Dictar este campo", "aria-label": "Dictar este campo" }, icon("mic"));
  if (!SR) { btn.disabled = true; btn.title = "Tu navegador no tiene dictado; escribe con el teclado."; return btn; }
  let rec = null;
  const stop = () => { const r = rec; rec = null; btn.classList.remove("listening"); try { r?.abort(); } catch {} };
  buscoMics.add(stop);
  btn.addEventListener("click", () => {
    if (rec) return stop();
    rec = new SR();
    rec.lang = "es-MX";
    rec.continuous = true;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const said = e.results[e.results.length - 1][0].transcript.trim();
      if (!said) return;
      const end = field.value.replace(/\s+$/, "");
      field.value = (end ? end + " " : "") + said + (field.tagName === "INPUT" ? "" : " ");
    };
    rec.onerror = () => { stop(); toast("No se pudo escuchar el micrófono.", "error"); };
    rec.onend = () => { if (rec) { try { rec.start(); } catch { stop(); } } }; // el silencio no corta el dictado
    try { rec.start(); btn.classList.add("listening"); } catch { stop(); }
  });
  return btn;
}

/** Un campo de texto con su micrófono opcional de CoDIA al lado. */
const buscoField = (field) => h("div", { class: "input-with-mic" }, field, buscoMic(field));

/** Chips de opción única (radios) o múltiple con tope (checkboxes; entrega: máx. 2). */
function buscoChips({ name, options, type, max = 0 }) {
  const wrap = h("div", { class: "busco-chips", role: "group" });
  for (const [value, label, hint] of options) {
    const input = h("input", { type, name, value, ...(type === "radio" ? { required: true } : {}) });
    input.addEventListener("change", () => {
      if (max && input.checked && wrap.querySelectorAll("input:checked").length > max) {
        input.checked = false;
        toast(`Elige hasta ${max} formas de entrega.`, "error");
      }
    });
    wrap.append(h("label", { class: "busco-chip" }, input, h("span", { class: "busco-chip-pill", title: hint || label }, label)));
  }
  return wrap;
}

/** Fila de datos Busco en la vista del encargo (condición y entrega; defensiva si faltan). */
function buscoFacts(t) {
  const bits = [];
  if (t.condition) bits.push(h("span", { class: "chip", title: "Condición que acepta quien busca" }, "Acepta: " + (BUSCO_CONDITION_SHORT[t.condition] || t.condition)));
  const opts = Array.isArray(t.delivery_options) ? t.delivery_options : [];
  if (opts.length) bits.push(h("span", { class: "chip", title: "Formas de entrega acordables" }, LONG_DELIVERY_LABEL(opts)));
  return bits.length ? h("div", { class: "busco-facts" }, bits) : null;
}
const LONG_DELIVERY_LABEL = (opts) => "Entrega: " + opts.map((o) => BUSCO_DELIVERY_SHORT[o] || o).join(" o ");

/* ---- Borrador «Busco», por identidad y sólo en este navegador ------------------
   Se autosalva al escribir/cambiar la foto y al cambiar de pantalla o recargar
   (cleanup de la ruta + pagehide); se restablece al volver con la MISMA identidad.
   NUNCA se abre el borrador de otra identidad: la dueña se fija al abrir la
   pantalla y no se transfieren borradores entre cuentas ni del modo anónimo a
   ninguna. Cuentas: su id estable del servidor (nunca el @handle, que puede
   reaparecer; los prefijos distinguen id de handle). Sin cuenta: pestaña anónima,
   en sessionStorage (muere con la pestaña, no viaja a otras) y con prefijo propio
   que ningún id/handle puede colisionar. Guarda sólo texto del formulario y la
   foto ya reducida (data URL JPEG): nunca llaves de API ni datos de pago. Se limpia
   al publicar con éxito o al descartar a mano; se conserva si el envío falla y al
   abrir la pantalla (entrar nunca borra). Almacenamiento bloqueado o lleno: la
   app sigue igual, no se guarda nada y se avisa una vez por sesión. */
const buscoDraftStore = (owner) => (owner.session ? sessionStorage : localStorage);
let buscoDraftWarned = false;
function buscoDraftRead(owner) {
  try { const d = JSON.parse(buscoDraftStore(owner).getItem(owner.key) || "null"); return d && d.v === 1 ? d : null; } catch { return null; }
}
function buscoDraftWrite(owner, draft) {
  try { buscoDraftStore(owner).setItem(owner.key, JSON.stringify(draft)); } catch {
    if (!buscoDraftWarned) { buscoDraftWarned = true; toast("No pudimos guardar tu borrador: el almacenamiento está bloqueado.", "error"); }
  }
}
function buscoDraftDrop(owner) { try { buscoDraftStore(owner).removeItem(owner.key); } catch {} }

function publish() {
  buscoCss();
  cleanup.push(() => { for (const stop of buscoMics) stop(); buscoMics.clear(); });
  // Identidad dueña del borrador: se fija aquí y no cambia aunque cambie la cuenta
  // en el trayecto; nunca se abre el borrador de otra identidad. Cuentas: su id
  // estable del servidor (prefijo id:); si la entrada local no trae id, su handle
  // (prefijo handle:, espacio aparte). Sin cuenta: pestaña anónima en sessionStorage
  // con prefijo propio (isms.) que ningún id/handle puede colisionar.
  const me = store.accounts[store.current];
  const draftOwner = me?.id
    ? { key: "ism.busco.draft.id:" + me.id, session: false }
    : me
      ? { key: "ism.busco.draft.handle:" + store.current, session: false }
      : { key: "isms.busco.draft.tab", session: true };
  let settled = false;
  // Foto de referencia opcional: cámara o galería; se reduce aquí y se ve antes de enviar.
  let photoData = "";
  const photoInput = h("input", { type: "file", accept: "image/*", id: "busco-photo-file", class: "busco-vh", "aria-label": "Agregar foto de referencia" });
  photoInput.addEventListener("change", run(async () => {
    const file = photoInput.files?.[0] ?? null;
    photoInput.value = ""; // permitir reelegir el mismo archivo
    const data = await buscoPhotoFromFile(file);
    if (!data) return;
    photoData = data;
    paintPhoto();
    draftFlush();
    toast(`Foto lista: JPG de ${Math.max(1, Math.round(buscoPhotoBytes(data) / 1024))} KiB`);
  }));
  const photoPreview = h("div", { class: "busco-photo" });
  const paintPhoto = () => fill(photoPreview, !photoData
    ? h("label", { class: "busco-photo-add", for: "busco-photo-file", title: "Tomar foto o elegir de la galería" },
        icon("plus"), h("span", {}, h("b", {}, "Agregar foto"), h("span", { class: "meta" }, "Opcional · cámara o galería")))
    : h("div", { class: "busco-photo-frame" },
        h("img", { src: photoData, alt: "Foto de referencia elegida" }),
        h("div", { class: "busco-photo-bar" },
          h("span", { class: "meta" }, `JPG · ${Math.max(1, Math.round(buscoPhotoBytes(photoData) / 1024))} KiB`),
          h("label", { class: "busco-photo-btn", for: "busco-photo-file" }, "Cambiar"),
          h("button", { type: "button", class: "busco-photo-btn", onclick: () => { photoData = ""; paintPhoto(); draftFlush(); } }, "Quitar"))));
  paintPhoto();

  // Punto 44: sin cuenta, «Crear cuenta y publicar» abre el alta de un toque en la MISMA
  // pantalla ({stay: true}): el formulario y lo ya escrito nunca se re-pintan. Creada la
  // cuenta, el botón pasa a publicar y el envío sale ya con la cuenta nueva.
  const pubRow = h("div", {}, token()
    ? h("button", { class: "primary" }, "Publicar lo que busco")
    : h("button", { class: "primary", onclick: run(async (e) => {
        const ok = await demoSignupDialog(e.currentTarget, { stay: true });
        if (!ok || !f.isConnected) return;
        pubRow.replaceChildren(h("button", { class: "primary" }, "Publicar lo que busco"));
        f.requestSubmit();
      }) }, "Crear cuenta y publicar"));

  const f = h("form", { class: "stack", onsubmit: run(async (e) => {
    const d = formData(e.target);
    const delivery = [...f.querySelectorAll('input[name="delivery"]:checked')].map((i) => i.value);
    if (!delivery.length) throw new Error("Elige al menos una forma de entrega (hasta dos).");
    const t = await api("POST", "/v1/tasks", {
      title: d.title.trim(), description: d.description,
      budget_cents: Math.round(Number(d.budget) * 100), deadline: d.deadline,
      provider_kind: null,                    // Busco: cualquiera puede ofrecérmelo
      deliverables: [d.title.trim()],        // el encargo ES lo que busco (requisito del backend: ≥1)
      acceptance: { mode: "HUMAN", criteria: d.criteria.split("\n").map((s) => s.trim()).filter(Boolean), validators: [] },
      constraints: d.constraints,
      condition: d.condition,
      delivery_options: delivery,
      photo_data_url: photoData || undefined,
    });
    settled = true;                 // publicado con éxito: el borrador se retira y ya no se salva
    buscoDraftDrop(draftOwner);
    toast("Se publicó tu búsqueda"); route("task", t.id);
  }) },
    h("label", {}, "Busco", buscoField(h("input", { name: "title", required: true, maxlength: 120, placeholder: "Ej.: Bicicleta rodada 26 para la ciudad" }))),
    h("label", {}, "Descripción", buscoField(h("textarea", { name: "description", required: true, placeholder: "Ej.: urbana, marca y modelo, para trayectos cortos" }))),
    h("div", { class: "fields" },
      h("label", {}, "Presupuesto", h("div", { class: "input-affix" }, h("span", { class: "affix-mxn" }, "MXN"), h("input", { name: "budget", type: "number", min: "0.01", step: "0.01", required: true, inputmode: "decimal" }))),
      h("label", {}, "Fecha límite", h("input", { name: "deadline", type: "date", required: true }))),
    h("div", { class: "busco-group" }, h("span", { class: "busco-group-label" }, "Condición que aceptas"), buscoChips({ name: "condition", type: "radio", options: BUSCO_CONDITIONS })),
    h("div", { class: "busco-group" }, h("span", { class: "busco-group-label" }, h("span", {}, "Entrega ", h("span", { class: "hint" }, "(elige hasta dos)"))), buscoChips({ name: "delivery", type: "checkbox", max: 2, options: BUSCO_DELIVERY })),
    h("label", {}, "Criterios de aceptación", buscoField(h("textarea", { name: "criteria", required: true, placeholder: "Ej.: frenos y luces funcionando; un criterio por línea" }))),
    h("label", {}, "Restricciones", buscoField(h("input", { name: "constraints", placeholder: "Ej.: sólo CDMX, pago contra entrega" }))),
    pubRow);

  // Autosalvado del borrador: al escribir (retardo corto para no escribir en cada
  // tecla), al cambiar o quitar la foto, y al salir de la pantalla o recargar
  // (cleanup de la ruta + pagehide). El vaciado lee el formulario vivo, así que
  // también cubre lo dictado con el micrófono de CoDIA.
  const draftFlush = () => {
    if (settled) return;
    const value = (n) => (f.elements[n] || {}).value || "";
    const cond = f.querySelector('input[name="condition"]:checked');
    const draft = {
      v: 1,
      title: value("title").trim(),
      description: value("description").trim(),
      budget: value("budget").trim(),
      deadline: value("deadline"),
      condition: cond ? cond.value : "",
      delivery: [...f.querySelectorAll('input[name="delivery"]:checked')].map((i) => i.value),
      criteria: value("criteria").trim(),
      constraints: value("constraints").trim(),
      photo: photoData.startsWith("data:image/jpeg;base64,") && buscoPhotoBytes(photoData) <= BUSCO_PHOTO_KIB * 1024 ? photoData : "",
    };
    const empty = ["title", "description", "budget", "deadline", "condition", "criteria", "constraints", "photo"].every((k) => !draft[k]) && !draft.delivery.length;
    if (empty) buscoDraftDrop(draftOwner); else buscoDraftWrite(draftOwner, draft);
  };
  let draftTimer = 0;
  const draftSoon = () => { clearTimeout(draftTimer); draftTimer = setTimeout(draftFlush, 400); };
  f.addEventListener("input", draftSoon);
  f.addEventListener("change", draftSoon);   // radios/checks del navegador: change sí o sí
  window.addEventListener("pagehide", draftFlush);
  cleanup.push(() => { window.removeEventListener("pagehide", draftFlush); clearTimeout(draftTimer); draftFlush(); });

  // Restablecer al volver: SÓLO el borrador de esta identidad (dueña fijada arriba);
  // entrar a la pantalla jamás borra nada y nunca se mira otra identidad.
  const draft = buscoDraftRead(draftOwner);
  if (draft) {
    const txt = (v) => (typeof v === "string" ? v : "");
    for (const n of ["title", "description", "budget", "deadline", "criteria", "constraints"]) if (txt(draft[n])) f.elements[n].value = txt(draft[n]);
    const check = (n, vals) => { for (const i of f.querySelectorAll('input[name="' + n + '"]')) i.checked = vals.includes(i.value); };
    if (txt(draft.condition)) check("condition", [draft.condition]);
    if (Array.isArray(draft.delivery)) check("delivery", draft.delivery.map(String));
    const savedPhoto = txt(draft.photo);
    if (savedPhoto.startsWith("data:image/jpeg;base64,") && buscoPhotoBytes(savedPhoto) <= BUSCO_PHOTO_KIB * 1024) { photoData = savedPhoto; paintPhoto(); }
  }
  const draftNote = draft ? h("div", { class: "row busco-draft" },
    h("span", { class: "meta" }, "Borrador restablecido"),
    h("button", { type: "button", class: "ghost", onclick: () => { settled = true; buscoDraftDrop(draftOwner); route("publish"); } }, "Descartar")) : null;

  // CoDIA, compacto y al final: una línea que no empuja el formulario.
  const codia = h("details", { class: "busco-codia" },
    h("summary", {}, icon("bot"), "Consejos de CoDIA"),
    h("ul", {},
      h("li", {}, "Sé concreto: marca, modelo, talla o medida."),
      h("li", {}, "Dicta con el micrófono; nada se envía hasta que tú publiques.")));
  page(
    h("div", { class: "busco-toprow" },
      h("button", { type: "button", class: "ghost", onclick: () => route("market") }, "← Atrás")),
    h("div", { class: "page-head" }, h("h1", {}, "Busco")),
    h("div", { class: "field busco-photo-field" }, photoInput, photoPreview),
    f,
    draftNote,
    codia);
}

async function task(id) {
  const version = routeVersion;
  buscoCss();
  const t = await api("GET", "/v1/tasks/" + id);
  if (version !== routeVersion) return;
  const me = token() ? await api("GET", "/v1/me") : null;
  if (version !== routeVersion) return;
  const isBuyer = me && me.user.id === t.buyer_user_id;
  const bids = me ? await api("GET", `/v1/tasks/${id}/bids`) : [];
  if (version !== routeVersion) return;
  const box = h("div", {});
  // Encargos «Busco» (condición/entrega/foto) se pintan sin jerga técnica; los
  // antiguos, con proveedor y aceptación explícita, se muestran como siempre.
  const isBusco = t.condition != null || !!t.photo_data_url || (Array.isArray(t.delivery_options) && t.delivery_options.length > 0);
  box.append(h("button", { class: "back", onclick: () => route("market") }, icon("back"), "Mercado"),
    h("div", { class: "page-head" }, h("div", { class: "row" }, isBusco ? null : kind(t.provider_kind), state(t.status)), h("h1", {}, t.title),
      h("div", { class: "row" }, h("span", { class: "money", style: "font-size:1.375rem" }, fmtMoney(t.budget_cents)), h("span", { class: "meta" }, "publicado por @" + t.buyer_handle))),
    h("p", { class: "untrusted" }, t.description));
  if (t.photo_data_url) box.append(h("img", { class: "busco-task-photo", src: t.photo_data_url, alt: "Foto de referencia del encargo", decoding: "async" }));
  const facts = buscoFacts(t);
  if (facts) box.append(facts);
  box.append(
    h("div", { class: "stack", style: "gap:6px" },
      h("div", { class: "meta" }, "Vence ", new Date(t.deadline).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" })),
      t.constraints ? h("div", { class: "meta" }, "Restricciones: ", t.constraints) : null,
      isBusco ? h("div", { class: "meta" }, "Criterios de aceptación: ", t.acceptance.criteria.join(" · ")) : null,
      !isBusco ? h("div", { class: "meta" }, "Entregables: ", t.deliverables.join(" · ")) : null,
      !isBusco ? h("div", { class: "meta" }, "Aceptación ", STATE[t.acceptance.mode] || t.acceptance.mode, ": ", [...t.acceptance.criteria, ...t.acceptance.validators.map((v) => v.type + "=" + JSON.stringify(v.value))].join(" · ")) : null),
    h("h2", {}, "Ofertas"));
  if (!bids.length) box.append(h("div", { class: "empty" }, isBuyer ? "Sin ofertas todavía." : "No ves ofertas ajenas."));
  for (const b of bids) box.append(h("div", { class: "card row" }, kind(b.provider_kind), h("b", {}, b.provider_name), money(b.amount_cents), h("span", { class: "meta" }, b.eta_days + " días · " + b.message), state(b.status),
    isBuyer && t.status === "OPEN" && h("button", { class: "primary", onclick: run(async () => { const c = await api("POST", `/v1/tasks/${id}/award`, { bid_id: b.id }); toast("Contrato propuesto"); route("contract", c.id); }) }, "Elegir y proponer contrato")));
  if (me && !isBuyer && t.status === "OPEN" && me.providers.length) {
    box.append(h("h2", {}, "Ofertar"), h("form", { class: "stack", onsubmit: run(async (e) => {
      const d = formData(e.target);
      await api("POST", `/v1/tasks/${id}/bids`, { provider_id: d.provider_id, amount_cents: Math.round(Number(d.amount) * 100), eta_days: Number(d.eta), message: d.message });
      toast("Oferta enviada"); route("task", id);
    }) },
      h("label", {}, "Como", h("select", { name: "provider_id" }, me.providers.map((p) => h("option", { value: p.id }, `${p.display_name} (${KIND[p.kind] || p.kind})`)))),
      h("div", { class: "fields" },
        h("label", {}, "Monto", h("div", { class: "input-affix" }, h("span", { class: "affix-mxn" }, "MXN"), h("input", { name: "amount", type: "number", step: "0.01", min: "0.01", required: true, inputmode: "decimal" }))),
        h("label", {}, "Días", h("input", { name: "eta", type: "number", min: "1", required: true }))),
      h("label", {}, "Mensaje", h("input", { name: "message" })),
      h("div", {}, h("button", { class: "primary" }, "Enviar oferta"))));
  } else if (me && !isBuyer && !me.providers.length) box.append(h("p", { class: "notice" }, "Para ofertar, ", h("button", { class: "ghost", onclick: () => route("provider") }, "crea tu perfil de proveedor"), "."));
  page(box);
}

async function contracts() {
  const version = routeVersion;
  if (!token()) return needAccount("Mis contratos", "Aquí aparecen los contratos que firmas como comprador o proveedor.");
  const list = await api("GET", "/v1/contracts");
  if (version !== routeVersion) return;
  page(h("div", { class: "page-head" }, h("h1", {}, "Mis contratos")),
    list.length ? h("div", { class: "grid" }, list.map((c) => h("div", { class: "card click", role: "link", tabindex: "0", onclick: () => route("contract", c.id), onkeydown: goKey(() => route("contract", c.id)) },
      h("div", { class: "row" }, state(c.status), state(c.work_status)), h("div", { class: "meta" }, c.task_title || c.title || c.scope?.title || "Contrato de trabajo"), h("div", { class: "hash", style: "margin-top:8px" }, c.id), h("div", { class: "meta" }, "versión activa ", c.active_version ?? "ninguna", " · última ", c.latest_version))))
    : h("div", { class: "empty" }, h("b", {}, "Sin contratos"), h("span", {}, "Aparecen cuando eliges una oferta o te eligen a ti.")));
}

async function contract(id) {
  const version = routeVersion;
  const c = await api("GET", "/v1/contracts/" + id);
  if (version !== routeVersion) return;
  const latest = c.versions[c.versions.length - 1];
  const t = latest.terms;
  const signed = (v, role) => c.signatures.some((s) => s.version === v && s.role === role);
  const sig = (ok) => h("span", { class: "chip " + (ok ? "ok" : "") }, ok ? "firmó" : "pendiente");
  const box = h("div", {},
    h("button", { class: "back", onclick: () => route("contracts") }, icon("back"), "Mis contratos"),
    h("div", { class: "page-head" }, h("div", { class: "row" }, state(c.status), state(c.work_status), h("span", { class: "meta" }, "tu rol: " + ({ BUYER: "comprador", PROVIDER: "proveedor" }[c.your_role] || c.your_role))),
      h("h1", {}, t.scope.title), h("div", {}, h("span", { class: "money", style: "font-size:1.375rem" }, fmtMoney(t.amount.value_cents)))),
    h("p", { class: "meta" }, "Versión ", latest.version, " · hash de términos:"), h("div", { class: "hash" }, latest.terms_hash),
    h("p", { class: "row" }, "Firmas v", latest.version, ": comprador ", sig(signed(latest.version, "BUYER")), " proveedor ", sig(signed(latest.version, "PROVIDER"))),
    !signed(latest.version, c.your_role) && ["PROPOSED", "ACTIVE"].includes(c.status) && h("button", { class: "primary", onclick: run(async () => {
      await api("POST", `/v1/contracts/${id}/sign`, { version: latest.version, terms_hash: latest.terms_hash }); toast("Firmado"); route("contract", id); }) }, `Firmar versión ${latest.version} (acepto estos términos exactos)`),
    h("details", {}, h("summary", {}, "Términos completos (JSON canónico)"), h("pre", {}, JSON.stringify(t, null, 2))));
  if (c.your_role === "PROVIDER" && c.status === "ACTIVE" && ["NOT_STARTED", "REJECTED"].includes(c.work_status)) {
    box.append(h("h2", {}, "Entregar"), h("form", { class: "stack", onsubmit: run(async (e) => {
      const d = formData(e.target); await api("POST", `/v1/contracts/${id}/deliveries`, d); toast("Entregado"); route("contract", id); }) },
      h("label", {}, "Nombre de archivo", h("input", { name: "filename", value: "entregable.txt" })),
      h("label", {}, "Contenido", h("textarea", { name: "content", required: true })),
      h("label", {}, "Nota", h("input", { name: "note" })), h("div", {}, h("button", { class: "primary" }, "Entregar"))));
  }
  box.append(h("h2", {}, "Entregas"));
  if (!c.deliveries.length) box.append(h("div", { class: "empty" }, "Sin entregas."));
  for (const d of c.deliveries) {
    const card = h("div", { class: "card", style: "display:grid;gap:8px;margin-bottom:8px" }, h("div", { class: "row" }, state(d.status), h("b", {}, d.filename), h("span", { class: "meta" }, d.size_bytes + " B · v" + d.contract_version)), h("div", { class: "hash" }, "sha256 " + d.content_sha256));
    if (d.validation_report) card.append(h("div", { class: "meta" }, "Validadores: ", d.validation_report.passed ? "pasan" : "fallan", " — ", d.validation_report.results.map((r) => `${r.validator.type}:${r.passed ? "ok" : "no"}`).join(", ")));
    card.append(h("div", {}, h("button", { class: "ghost", onclick: run(async () => { const x = await api("GET", "/v1/deliveries/" + d.id); card.append(h("pre", { class: "untrusted" }, x.content)); }) }, icon("eye"), "Ver contenido (no confiable)")));
    if (c.your_role === "BUYER" && d.status === "PENDING_REVIEW") {
      card.append(h("div", { class: "row" },
        h("button", { class: "primary", onclick: run(async () => { await api("POST", `/v1/deliveries/${d.id}/decision`, { decision: "ACCEPT", terms_hash: d.terms_hash }); toast("Aceptado"); route("contract", id); }) }, "Aceptar entregable"),
        h("button", { onclick: run(async () => { const reason = prompt("Motivo del rechazo:"); if (!reason) return; await api("POST", `/v1/deliveries/${d.id}/decision`, { decision: "REJECT", reason, terms_hash: d.terms_hash }); route("contract", id); }) }, "Rechazar")));
    }
    box.append(card);
  }
  if (c.work_status === "ACCEPTED") box.append(await paymentPanel(c));
  if (version !== routeVersion) return;
  box.append(h("h2", {}, "Historial auditable"), h("ol", { class: "timeline" }, c.events.map((e) => h("li", {}, `${new Date(e.at).toLocaleString("es-MX")} · ${e.type} · ${e.actor}`))));
  page(box);
}

async function provider() {
  const version = routeVersion;
  if (!token()) return needAccount("Ser proveedor", "Un perfil es tu negocio o tu servicio; un agente o recurso de cómputo siempre queda a tu nombre.");
  const me = await api("GET", "/v1/me");
  if (version !== routeVersion) return;
  page(
    h("div", { class: "page-head" }, h("h1", {}, "Ser proveedor"), h("p", {}, "Un perfil es tu negocio o tu servicio. Un agente o recurso de cómputo siempre queda a tu nombre: tú eres la persona responsable.")),
    h("h2", {}, "Mis perfiles de proveedor"),
    me.providers.length ? h("div", { class: "grid" }, me.providers.map((p) => h("div", { class: "card" }, kind(p.kind), h("h3", {}, p.display_name), h("div", { class: "hash" }, p.id)))) : h("div", { class: "empty" }, h("b", {}, "Todavía no ofreces nada"), h("span", {}, "Crea tu primer perfil abajo.")),
    h("h2", {}, "Nuevo perfil"),
    h("form", { class: "stack", onsubmit: run(async (e) => { const d = formData(e.target);
      await api("POST", "/v1/providers", { kind: d.kind, display_name: d.display_name, bio: d.bio, capabilities: d.capabilities.split(",").map((s) => s.trim()).filter(Boolean) }); toast("Perfil creado"); route("provider"); }) },
      h("label", {}, "Tipo", h("select", { name: "kind" }, ["HUMAN", "COMPUTE", "AGENT"].map((k) => h("option", { value: k }, KIND[k])))),
      h("label", {}, "Nombre", h("input", { name: "display_name", required: true })),
      h("label", {}, "Descripción", h("textarea", { name: "bio" })),
      h("label", {}, h("span", {}, "Capacidades ", h("span", { class: "hint" }, "(separadas por coma)")), h("input", { name: "capabilities" })),
      h("div", {}, h("button", { class: "primary" }, "Crear perfil"))),
    me.providers.length ? h("div", {}, h("h2", {}, "Publicar servicio"), h("form", { class: "stack", onsubmit: run(async (e) => { const d = formData(e.target);
      await api("POST", "/v1/services", { provider_id: d.provider_id, title: d.title, description: d.description, price_cents: Math.round(Number(d.price) * 100), delivery_days: Number(d.days), validation_mode: d.mode }); toast("Servicio publicado"); route("market"); }) },
      h("label", {}, "Perfil", h("select", { name: "provider_id" }, me.providers.map((p) => h("option", { value: p.id }, p.display_name)))),
      h("label", {}, "Título", h("input", { name: "title", required: true })),
      h("label", {}, "Descripción", h("textarea", { name: "description", required: true })),
      h("div", { class: "fields" },
        h("label", {}, "Precio", h("div", { class: "input-affix" }, h("span", { class: "affix-mxn" }, "MXN"), h("input", { name: "price", type: "number", step: "0.01", min: "0.01", required: true, inputmode: "decimal" }))),
        h("label", {}, "Días de entrega", h("input", { name: "days", type: "number", min: "1", required: true }))),
      h("label", {}, "Validación", h("select", { name: "mode" }, ["HUMAN", "HYBRID", "DETERMINISTIC"].map((k) => h("option", { value: k }, STATE[k])))),
      h("div", {}, h("button", { class: "primary" }, "Publicar servicio")))) : null);
}

// ---------- business: sites + onboarding ----------
const THEMES = { conversion: "Conversión", "clean-commerce": "Comercio limpio", minimal: "Mínimo", dark: "Oscuro", "editorial-luxury": "Editorial", "industrial-retail": "Industrial", "technical-dark": "Técnico" };
const slugify = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

// ---------- Mi negocio: panel, retomar una tienda del navegador o crear con CoDIA ----------
/** Estado vacío: primero «Entrar a mi negocio» (selector sólo si hay tiendas con sesión
 *  válida en este navegador; si no, sólo conectar con llave) y crear con CoDIA después,
 *  sin duplicar acciones. El enlace «← Menú» lo antepone route() al entrar a business. */
function businessEmpty(opts = {}) {
  return page(h("div", { class: "business-empty" },
    icon("store", "lg"),
    h("h1", {}, "Mi tienda"),
    h("p", { class: "business-empty-lead" }, opts.otroEntorno
      ? "Esta cuenta no tiene tienda en este entorno de ISyMarket: si la abriste en otro servidor, sigue ahí. Aquí puedes empezar una nueva."
      : "Entra con tu cuenta o crea una para administrar tu tienda."),
    businessAccess(),
    h("div", { class: "business-empty-new" },
      h("p", { class: "business-empty-lead" }, "¿Aún no tienes tienda? Elige cómo crearla:"),
      h("div", { class: "account-rows", style: "max-width:520px;margin:0 auto" },
        h("a", { class: "account-row is-create", href: "/descubre" },
          h("span", { class: "account-row-icon", "aria-hidden": "true" }, icon("bot")),
          h("span", { class: "account-row-copy" }, h("strong", {}, "Crea tu tienda en línea"), h("span", {}, "Cuéntale a CoDIA qué vendes")),
          icon("arrow", "sm")),
        h("a", { class: "account-row", href: "/studio" },
          h("span", { class: "account-row-icon", "aria-hidden": "true" }, icon("store")),
          h("span", { class: "account-row-copy" }, h("strong", {}, "Estudio CoDIA IA"), h("span", {}, "Requiere una API key")),
          icon("arrow", "sm")),
        h("a", { class: "account-row", href: "/facil" },
          h("span", { class: "account-row-icon", "aria-hidden": "true" }, icon("pen")),
          h("span", { class: "account-row-copy" }, h("strong", {}, "Modo Fácil"), h("span", {}, "Arma tu tienda paso a paso, sin API key")),
          icon("arrow", "sm"))),
      !token() ? h("button", { type: "button", class: "ghost", style: "margin-top:12px", onclick: (e) => loginDialog(e.currentTarget) }, "Ingresar") : null),
    opts.avanzado ? h("details", { class: "business-empty-advanced" }, h("summary", {}, "Prefiero armarla paso a paso"), opts.avanzado) : null));
}

/** «Entrar a mi negocio» (plan §0): el selector ofrece sólo tiendas de cuentas guardadas
 *  en este navegador con sesión válida (siteId+siteName+!expired). Si no hay ninguna, no
 *  se pinta selector ni botón: queda la vía segura de conectar con la llave de acceso —
 *  la misma cuenta, sin duplicados. Nunca se accede por nombre ni se borra/cambia otra
 *  cuenta guardada: cambiar de cuenta pasa sólo por la elección explícita del usuario. */
function verifyStoreSession(handle) {
  const acc = store.accounts[handle];
  if (!acc?.token) return Promise.resolve("missing");
  return fetch("/v1/sites", { headers: { authorization: "Bearer " + acc.token }, signal: AbortSignal.timeout(8000) })
    .then((res) => (res.status === 401 ? "expired" : res.ok ? "ok" : "net"))
    .catch(() => "net");
}
/** Marca una sesión vencida (una sola escritura por comprobación) para sacarla de las
 *  tiendas elegibles; la cuenta guardada no se toca. */
function markExpiredOnce(handle) {
  const meta = accountMeta();
  meta[handle] = { ...(meta[handle] || {}), expired: true, checkedAt: new Date().toISOString() };
  saveAccountMeta(meta);
}
/** Conexión con llave de acceso — vía segura si la sesión caducó o la tienda se abrió en
 *  otro navegador. Fábrica: cada vista arma la suya; ninguna se comparte. */
function businessConnectDetails() {
  const key = h("input", { type: "password", name: "access-key", autocomplete: "current-password", required: true });
  const form = h("form", { class: "stack", onsubmit: run(async e => {
    const savedToken = key.value.trim();
    if (!savedToken) return;
    const response = await fetch("/v1/me", { headers: { authorization: "Bearer " + savedToken } });
    if (!response.ok) throw new Error("Revisa la llave de acceso de tu cuenta.");
    const { user, token_kind } = await response.json();
    if (!user?.handle || (token_kind && token_kind !== "human")) throw new Error("Usa la llave de tu cuenta de negocio.");
    store.accounts = { ...store.accounts, [user.handle]: { token: savedToken, id: user.id } };
    store.current = user.handle;
    key.value = "";
    renderAccounts();
    await route("business");
  }) }, h("label", {}, "Llave de acceso", key), h("button", { type: "submit" }, "Conectar cuenta"));
  return h("details", {}, h("summary", {}, "Conectar una cuenta existente"), form);
}
function businessAccess() {
  const labels = accountLabels();
  const stores = accountsWithStores();
  const connect = businessConnectDetails();
  if (!stores.length) {
    return h("section", { class: "business-access", "aria-label": "Entrar a mi negocio" },
      h("h2", {}, "Entrar a mi negocio"),
      h("p", { class: "meta" }, "Ninguna tienda con sesión válida en este navegador. Si la abriste aquí o en otro navegador, conecta su cuenta con la llave de acceso."),
      connect);
  }
  const picker = h("select", { "aria-label": "Tienda de este navegador" },
    h("option", { value: "" }, "Elige tu tienda"),
    stores.map((o) => h("option", { value: o.handle }, (o.siteName || labels[o.handle] || "@" + o.handle) + (o.demo && !(labels[o.handle] || "").includes("demo") ? " · demo" : ""))));
  const start = h("button", { type: "button", disabled: true, onclick: run(async () => {
    const handle = picker.value;
    const verdict = await verifyStoreSession(handle);
    if (verdict === "expired") {
      markExpiredOnce(handle);
      toast("La sesión de esa cuenta venció: conéctala de nuevo con su llave de acceso.", "error");
      route("business");
      return;
    }
    if (verdict !== "ok") { toast("No se pudo verificar esa sesión. Revisa tu conexión e inténtalo de nuevo.", "error"); return; }
    store.current = handle;
    renderAccounts();
    route("business");
  }) }, "Entrar");
  picker.addEventListener("change", () => { start.disabled = !picker.value; });
  return h("section", { class: "business-access", "aria-label": "Entrar a mi negocio" },
    h("h2", {}, "Entrar a mi negocio"),
    h("p", { class: "meta" }, "Tiendas guardadas en este navegador con sesión válida."),
    h("div", { class: "row" }, picker, start),
    connect);
}

/** Tiendas de este navegador con sesión válida: un toque abre su panel. La sesión se
 *  revalida con SU cuenta antes de elegir — vencida se marca (una sola escritura) y queda
 *  la vía de reconectar con llave; fallo de red no cambia nada. Nunca se accede por
 *  nombre: el nombre en pantalla sólo etiqueta la cuenta verificada. */
function businessRetake(others) {
  const connect = businessConnectDetails();
  const list = h("ul", { class: "business-retake-list" }, others.map((o) => h("li", {},
    h("button" , { type: "button", class: "business-retake-item", onclick: run(async () => {
      const verdict = await verifyStoreSession(o.handle);
      if (verdict === "expired") {
        markExpiredOnce(o.handle);
        toast("La sesión de @" + o.handle + " venció: conéctala de nuevo con su llave de acceso.", "error");
        route("business");
        return;
      }
      if (verdict !== "ok") { toast("No se pudo verificar la sesión de @" + o.handle + ". Revisa tu conexión e inténtalo de nuevo.", "error"); return; }
      store.current = o.handle;
      renderAccounts();
      toast("Cuenta @" + o.handle + " seleccionada");
      route("business");
    }) },
      h("span", { class: "business-retake-main" }, h("b", {}, o.siteName), h("span", {}, "Abrir su panel y pedidos"), icon("arrow", "sm")),
      h("span", { class: "meta" }, "@" + o.handle + (o.demo ? " · demo" : ""))))));
  return page(h("div", { class: "page-head" }, h("h1", {}, "Mi Tienda"),
      h("p", {}, store.current ? "La cuenta activa todavía no tiene tienda." : "Elige una tienda para abrir su panel.")),
    h("div", { class: "business-retake" },
      h("h2", {}, "Retomar mi tienda"),
      h("p", { class: "business-retake-lead" }, "Tiendas de este navegador con sesión válida:"),
      list,
      connect,
      h("div", { class: "business-retake-alt" },
        h("a", { class: "primary business-empty-cta", href: "/descubre" }, "Crea tu tienda en línea"),
        h("button", { type: "button", class: "ghost", onclick: (e) => loginDialog(e.currentTarget) }, "Ingresar"))));
}

/** La llave de la cuenta no es válida aquí: caducada o de otro entorno. Nunca se
 *  intenta abrir una tienda por el nombre. */
function businessSessionInvalid() {
  const meta = accountMeta()[store.current] || {};
  return page(h("div", { class: "page-head" }, h("h1", {}, "Mi Tienda")),
    h("div", { class: "business-empty" },
      icon("lock", "lg"),
      h("h1", {}, "No pudimos abrir tu sesión aquí"),
      h("p", { class: "business-empty-lead" }, meta.siteName
        ? `La llave de esta cuenta no es válida en este servidor: puede estar caducada o venir de otro entorno de ISyMarket (la tienda que le conocemos: ${meta.siteName}). Entra de nuevo o cambia de cuenta.`
        : "La llave de esta cuenta no es válida en este servidor: puede estar caducada o venir de otro entorno de ISyMarket. Entra de nuevo o cambia de cuenta."),
      businessAccess()));
}

async function business() {
  const version = routeVersion;
  adoptStudioAccounts();
  if (!token()) {
    await refreshAccountMeta(true);
    if (version !== routeVersion) return;
    const others = accountsWithStores();
    if (others.length) return businessRetake(others);
    return businessEmpty();
  }
  let me, list;
  try {
    [me, list] = await Promise.all([api("GET", "/v1/me"), api("GET", "/v1/sites")]);
    if (version !== routeVersion) return;
  } catch (err) {
    if (version !== routeVersion) return;
    if (err?.status === 401) {
      await refreshAccountMeta(true);
      if (version !== routeVersion) return;
      const others = accountsWithStores().filter(x => x.handle !== store.current);
      return others.length ? businessRetake(others) : businessSessionInvalid();
    }
    throw err;
  }
  if (list.length) {
    const sites = await Promise.all(list.map((x) => api("GET", `/v1/sites/${x.id}`).catch(() => ({ ...x, spec: { name: x.slug }, products: [] }))));
    if (version !== routeVersion) return;
    return dashboard(sites, me);
  }
  await refreshAccountMeta(true);
  if (version !== routeVersion) return;
  const others = accountsWithStores().filter((x) => x.handle !== store.current);
  if (others.length) return businessRetake(others);
  const meta = accountMeta()[store.current] || {};
  return businessEmpty({ otroEntorno: Boolean(meta.siteId), avanzado: me.providers.length ? createSite(me) : null });
}

// ---------- dashboard: the landing of Mi negocio once a store exists ----------
// Lead figure is the money that actually arrived; in fixture mode the simulated amount is
// shown instead, always labelled, and the real confirmed figure stays visible beside it.
let dashRange = "30d";
const DASH_RANGES = [["today", "Hoy"], ["7d", "7 días"], ["30d", "30 días"], ["all", "Todo"]];
const dashSiteKey = "ism.dashSite";

function dashBounds(key) {
  if (key === "all") return {};
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (key !== "today") start.setDate(start.getDate() - (key === "7d" ? 6 : 29));
  return { from: start.toISOString() };
}

function dashFigure(cents) {
  return h("p", { class: "dash-figure money" }, fmtMoney(cents));
}

/** The numbers block, rebuilt alone when the range changes. */
async function dashNumbers(siteId, host) {
  host.setAttribute("aria-busy", "true");
  try {
    const b = dashBounds(dashRange);
    const qs = new URLSearchParams();
    if (b.from) qs.set("from", b.from);
    const summary = await api("GET", `/v1/sites/${siteId}/accounting/summary${qs.toString() ? "?" + qs : ""}`).catch(() => null);
    fill(host, summary ? buildNumbers(summary) : h("p", { class: "notice" }, "No se pudieron leer los números de este periodo. Vuelve a intentarlo."));
  } catch (err) {
    fill(host, h("p", { class: "notice" }, err?.message || "No se pudieron leer los números de este periodo."));
  } finally {
    host.removeAttribute("aria-busy");
  }
}

function buildNumbers(summary) {
  const m = summary.metrics;
  const live = CONFIG.payments_mode === "live";
  const lead = live ? m.collected_confirmed_cents : m.collected_simulated_cents;
  const idle = !m.ordered_cents && !m.collected_confirmed_cents && !m.collected_simulated_cents;
  const side = idle ? [] : [
    live ? null : [m.collected_confirmed_cents, "Cobrado real confirmado"],
    // Con el fiado aparte, «Por cobrar» no se ofrece: no se borra el dato ni el cálculo.
    CLIENTELA_ACTIVA ? [m.receivable_cents, "Por cobrar"] : null,
    [m.ordered_cents, "Vendido en total"],
    [Math.max(0, m.refunds_cents + m.discounts_cents), "Devoluciones y descuentos"],
  ].filter(Boolean);
  return h("div", { class: "dash-lead-inner" },
    h("div", { class: "dash-lead-main" },
      h("p", { class: "dash-label" }, live ? "Cobrado" : "Cobrado en modo prueba"),
      dashFigure(lead),
      h("p", { class: "dash-caption" }, live
        ? "Pago confirmado por Pey. ISyMarket no retiene ese dinero."
        : idle ? "Dinero simulado, no real." : "Dinero simulado, no real. Lo que confirma Pey se cuenta aparte, aquí abajo.")),
    side.length
      ? h("div", { class: "dash-figures" }, side.map(([cents, label]) => h("div", {}, h("b", { class: "money" }, fmtMoney(cents)), h("span", {}, label))))
      : h("p", { class: "dash-idle" }, "Todavía no hay ventas en este periodo. Cuando entre el primer pedido, sus cifras aparecen aquí."),
    // Sin ventas no hay utilidad que avisar: el recordatorio de costos sólo
    // aparece cuando ya hay movimiento en el periodo.
    idle ? null : summary.gross_profit_cents == null
      ? h("p", { class: "notice dash-notice" }, icon("alert", "sm"), h("span", {}, "No calculamos tu utilidad todavía: faltan los costos de tus productos. Regístralos en «Libro y derechos» y el número aparece aquí."))
      : h("p", { class: "dash-profit" }, "Utilidad con costos completos: ", h("b", { class: "money" }, fmtMoney(summary.gross_profit_cents))),
  );
}

/** Fila compacta del cronómetro: la misma pieza en el panel de «Mi negocio» y en la
 *  Caja (punto 11). Devuelve la fila y su pintor por segundo; la lógica vive en
 *  crono_logic.js — el plazo SIEMPRE sale del servidor (paid_at + prep_minutes
 *  aceptados), así recargar ni cambiar de vista lo reinicia. */
function cronoBar(o) {
  const minutes = Number(o.prep_minutes) || 0;
  const deadline = Date.parse(o.paid_at) + minutes * 60_000;
  // Fila compacta y calma: a la izquierda el nombre del pedido con su referencia
  // corta y debajo «N min acordados»; a la derecha sólo el reloj — Inter con números
  // tabulares, nada de monoespaciada — y una etiqueta discreta: «Restantes» o
  // «Atraso». El punto pequeño junto a la etiqueta late sólo en el atraso.
  const clock = h("span", { class: "crono-clock", role: "timer", "aria-label": "Tiempo del plazo acordado" }, "…");
  const capText = h("span", {}, "Restantes");
  const trackFill = h("div", { class: "crono-fill" });
  const bar = h("div", { class: "crono-bar", role: "listitem", title: `Pedido ${o.id}` },
    h("div", { class: "crono-info" },
      h("div", { class: "crono-name" },
        h("span", { class: "crono-concept" }, o.concept || "Pedido en línea"),
        h("span", { class: "crono-ref" }, "#" + String(o.id).slice(-6).toUpperCase())),
      h("div", { class: "crono-agreed" }, h("b", {}, `${minutes} min`), " acordados")),
    h("div", { class: "crono-timer" },
      clock,
      h("span", { class: "crono-caption" }, h("span", { class: "crono-dot", "aria-hidden": "true" }), capText)),
    h("div", { class: "crono-track", "aria-hidden": "true" }, trackFill));
  const paint = (now = Date.now()) => {
    const remaining = deadline - now;
    const cw = cronoClock(remaining);
    clock.textContent = cw.time;
    capText.textContent = cw.late ? "Atraso" : "Restantes";
    clock.setAttribute("aria-label", `${cw.late ? "Atraso" : "Restantes"} ${cw.time} del plazo acordado`);
    bar.className = `crono-bar crono-${cronoTone(remaining)}`;
    trackFill.style.width = `${Math.round(cronoProgress(remaining, minutes) * 100)}%`;
  };
  paint();
  return { bar, paint };
}

function dashOrders(siteId, orders) {
  const rows = orders.slice(0, 6);
  return h("section", { class: "dash-card" },
    h("div", { class: "dash-card-head" },
      h("h2", {}, "Últimos pedidos"),
      h("button", { class: "ghost", onclick: () => route("site", siteId, { tab: "till" }) }, "Abrir caja", icon("arrow", "sm"))),
    rows.length
      ? h("ul", { class: "dash-orders" }, rows.map((o) => h("li", {},
          // Punto 5: cada fila abre su ticket directo en la Caja, sin buscarlo allá.
          h("button", { type: "button", class: "dash-order-row", "data-order": o.id,
            "aria-label": `Ver en la caja el pedido ${o.concept || "venta"} por ${fmtMoney(o.total_cents)}`,
            onclick: () => route("site", siteId, { tab: "till", order: o.id }) },
          h("span", { class: "dash-order-concept" }, o.concept || "Venta"),
          h("span", { class: "dash-order-meta meta" }, (o.channel === "POS" ? "Mostrador" : "En línea"), " · ", when(o.created_at)),
          h("span", { class: "dash-order-money money" }, fmtMoney(o.total_cents)),
          h("span", { class: "dash-order-state" }, state(o.status), icon("chev", "sm"))))))
      : h("div", { class: "empty" }, h("b", {}, "Todavía no hay pedidos"), h("span", {}, "Aparecen aquí en cuanto alguien compre en tu tienda o cobres en mostrador.")),
  );
}

function dashSide(siteId, site, customers = []) {
  const products = site.products || [];
  const noPhoto = products.filter((p) => !p.image_url).length;
  const noPrice = products.filter((p) => !p.price_cents).length;
  const isLive = Boolean(site.published_version || site.live_version) || site.status === "PUBLISHED";
  const next = !isLive
    ? { title: "Tu tienda aún no está en línea", body: "Genera una vista previa, revísala y publica tú.", action: "Preparar mi tienda", go: () => route("site", siteId) }
    : { title: "Tu tienda está en línea", body: "Comparte el enlace con tus clientes o imprime tu QR.", action: "Ver mi tienda", go: () => openAppPath(site.url, "Publica tu tienda para abrir el enlace") };
  return h("div", { class: "dash-side" },
    h("section", { class: "dash-card dash-next" },
      h("h2", {}, next.title),
      h("p", {}, next.body),
      h("button", { class: "primary", onclick: next.go }, next.action)),
    (() => {
      // «Mi clientela» respeta CLIENTELA_ACTIVA: sin la libreta no hay saldos ni avisos
      // de fiado en Mi negocio. Los clientes y sus saldos siguen intactos en el servidor.
      if (!CLIENTELA_ACTIVA) return null;
      const owing = customers.filter((c) => c.outstanding_cents > 0);
      const total = owing.reduce((t, c) => t + c.outstanding_cents, 0);
      return h("section", { class: "dash-card" },
        h("div", { class: "dash-card-head" },
          h("h2", {}, "Mi clientela"),
          h("button", { class: "ghost", onclick: () => route("site", siteId, { tab: "clientela" }) }, "Abrir", icon("arrow", "sm"))),
        h("p", { class: "dash-count" }, h("b", {}, String(owing.length)), owing.length === 1 ? " clienta te debe " : " clientas te deben ",
          h("b", { class: "money" }, fmtMoney(total))),
        customers.length === 0 && h("p", { class: "dash-hint" }, "La libreta del fiado: anota a quién le fiaste y cobra por CoDi cuando pague."));
    })(),
    h("section", { class: "dash-card" },
      h("div", { class: "dash-card-head" },
        h("h2", {}, "Catálogo"),
        h("button", { class: "ghost", onclick: () => route("site", siteId, { tab: "catalog" }) }, "Editar", icon("arrow", "sm"))),
      h("p", { class: "dash-count" }, h("b", {}, String(products.length)), products.length === 1 ? " producto" : " productos"),
      (noPhoto || noPrice) && h("p", { class: "dash-hint" },
        [noPhoto ? `${noPhoto} sin foto` : null, noPrice ? `${noPrice} sin precio` : null].filter(Boolean).join(" · "))),
  );
}

// La lista pertenece a este panel. Una sesión puede tener varias tiendas y
// dos cuentas pueden usar el mismo nombre comercial.
function dashboardSwitcher(sites, activeId) {
  const version = routeVersion;
  const currentHandle = store.current;
  const accounts = store.accounts;
  const select = h("select", { class: "dash-switch", "aria-label": "Cambiar tienda", hidden: true },
    h("option", { value: "", disabled: true, selected: true }, "Cambiar tienda"));
  const choices = new Map();
  function addStores(handle, rows) {
    for (const row of rows) {
      if (!row.id || row.id === activeId || choices.has(row.id)) continue;
      const name = row.spec?.name || row.name || row.slug;
      const slug = row.slug ? " · /" + row.slug : "";
      choices.set(row.id, handle);
      select.append(h("option", { value: row.id }, name + " · @" + handle + slug));
    }
    select.hidden = !choices.size;
  }
  addStores(currentHandle, sites);
  for (const [handle, account] of Object.entries(accounts)) {
    if (handle === currentHandle || !account.token) continue;
    fetchAccountSites(account).then(async (res) => {
      if (!res.ok) return;
      const rows = await res.json();
      if (version === routeVersion && store.accounts[handle]?.token === account.token && Array.isArray(rows)) {
        addStores(handle, rows);
      }
    }).catch(() => { /* Sin conexión no se ofrecen tiendas sin verificar. */ });
  }
  select.addEventListener("change", async () => {
    const id = select.value;
    const handle = choices.get(id);
    select.value = "";
    if (!handle || select.disabled) return;
    select.disabled = true;
    try {
      const res = await fetchAccountSites(accounts[handle]);
      const rows = res.ok ? await res.json() : [];
      if (version !== routeVersion || store.current !== currentHandle) return;
      if (store.accounts[handle]?.token !== accounts[handle].token || !Array.isArray(rows) || !rows.some(s => s.id === id)) {
        toast("No se pudo abrir esa tienda. Revisa la sesión y vuelve a intentarlo.", "error");
        return route("business");
      }
      localStorage.setItem(dashSiteKey, id);
      store.current = handle;
      renderAccounts();
      return route("business");
    } catch {
      if (version === routeVersion) toast("No se pudo verificar la tienda. Revisa tu conexión.", "error");
    } finally {
      select.disabled = false;
    }
  });
  return select;
}

function dashboard(sites) {
  const wanted = localStorage.getItem(dashSiteKey);
  const site = sites.find((s) => s.id === wanted) || sites[0];
  localStorage.setItem(dashSiteKey, site.id);
  const numbersHost = h("div", { class: "dash-lead" });
  const pending = { orders: api("GET", `/v1/sites/${site.id}/orders`).catch(() => []), customers: CLIENTELA_ACTIVA ? api("GET", `/v1/sites/${site.id}/customers`).then((r) => r.customers || []).catch(() => []) : Promise.resolve([]) };
  dashNumbers(site.id, numbersHost);
  // ---------- cronómetro: pedidos en línea pagados, tiempo aceptado, aún sin recoger ----------
  // El plazo sale del servidor (paid_at + prep_minutes aceptados): recargar no lo pierde.
  // El reloj pica cada segundo; cada 15 s se refrescan los estados reales (Listo/Entregado
  // sacan la barra). Al salir de «Mi negocio» el cleanup de la ruta apaga ambos temporizadores.
  const cronoHost = h("div", { class: "dash-crono", role: "list", "aria-label": "Cronómetro de pedidos en línea con pago confirmado" });
  let cronoPainters = [];
  const paintCrono = (orders) => {
    const built = (orders || []).filter(cronoPending).map(cronoBar);
    cronoPainters = built.map((b) => b.paint);
    fill(cronoHost, ...built.map((b) => b.bar));
  };
  const cronoTick = setInterval(() => { for (const paint of cronoPainters) paint(); }, 1000);
  const cronoPoll = setInterval(() => { api("GET", `/v1/sites/${site.id}/orders`).then(paintCrono).catch(() => {}); }, 15_000);
  cleanup.push(() => { clearInterval(cronoTick); clearInterval(cronoPoll); cronoPainters = []; });
  pending.orders.then(paintCrono);
  const rangeBar = h("div", { class: "dash-range", role: "group", "aria-label": "Periodo de los números" },
    DASH_RANGES.map(([key, label]) => h("button", {
      type: "button", "aria-pressed": String(dashRange === key), "data-range": key,
      onclick: (e) => {
        dashRange = key;
        for (const b of rangeBar.children) b.setAttribute("aria-pressed", String(b.dataset.range === key));
        dashNumbers(site.id, numbersHost);
      },
    }, label)));
  const switcher = dashboardSwitcher(sites, site.id);
  // Cabecera sobria: el título de la página dice dónde estás («Mi Tienda»); la tienda
  // concreta es la línea de abajo, no un titular gigante.
  const head = h("div", { class: "page-head dash-head" },
    h("div", {}, h("h1", {}, "Mi Tienda"),
      h("p", {}, h("b", { class: "dash-store" }, site.spec.name), " ", state(site.status), " ", h("span", { class: "dash-slug meta" }, "/" + site.slug))),
    h("div", { class: "dash-actions" },
      switcher,
      h("div", { class: "notify-bell", "aria-live": "polite" }),
      h("button", { class: "primary", onclick: () => route("site", site.id) }, icon("pen", "sm"), "Abrir editor")));
  const bellHost = head.querySelector(".notify-bell");
  startSiteNotifier(site.id, bellHost);
  cleanup.push(stopSiteNotifier);
  // Operaciones primero (390px): antes que cualquier cifra, accesos directos a
  // Caja, Perfil y Catálogo. El cronómetro sigue justo debajo del encabezado.
  // Perfil vive SOLO aquí (el encabezado conserva «Abrir editor»): sin duplicar.
  // El enlace Perfil lleva .btn para verse y tocarse exactamente como los botones:
  // los tres son botones visibles (Caja destaca en primario, los otros dos con borde).
  const ops = h("div", { class: "dash-ops", role: "group", "aria-label": "Acciones de tu tienda" },
    h("button", { class: "primary", onclick: () => route("site", site.id, { tab: "till" }) }, "Caja"),
    h("a", { class: "btn", href: profileEditUrl(site.id, "fotos") }, "Perfil"),
    h("button", { onclick: () => route("site", site.id, { tab: "catalog" }) }, "Catálogo"));
  // Informe de ventas agrupado y PLEGADO al inicio: <details> nativo (teclado y
  // lector de pantalla) envuelve el periodo y las cifras; la separación
  // simulado/real sigue rotulada dentro, en buildNumbers, sólo que fuera de la
  // primera pantalla.
  const ventas = h("details", { class: "dash-fold" },
    h("summary", {}, "Resumen de ventas"),
    h("div", { class: "dash-fold-body" },
      h("div", { class: "dash-range-row" }, h("span", { class: "eyebrow" }, "Periodo"), rangeBar),
      numbersHost));
  page(head, cronoHost, ops,
    h("div", { class: "dash-body" }, h("div", { class: "dash-col" }), h("div", { class: "dash-col" })),
    ventas);
  Promise.all([pending.orders, pending.customers]).then(([orders, customers]) => {
    // Una respuesta tardía de la tienda anterior nunca debe llenar el panel nuevo.
    if (!head.isConnected) return;
    const [left, right] = document.querySelectorAll(".dash-body .dash-col");
    if (!left || !right) return;
    left.append(dashOrders(site.id, orders));
    right.append(dashSide(site.id, site, customers));
  });
}

function createSite(me) {
  let proposedProducts = [];
  const form = h("form", { class: "stack", id: "site-form", onsubmit: run(async (e) => { const d = formData(e.target);
      if (d.accent && !/^#[0-9a-fA-F]{6}$/.test(d.accent)) throw new Error("El color debe tener la forma #rrggbb");
      const r = await api("POST", "/v1/sites", { provider_id: d.provider_id, slug: d.slug, name: d.name, tagline: d.tagline, about: d.about, theme: d.theme, accent: d.accent || null, contact: { whatsapp: d.whatsapp, email: d.email, address: d.address } });
      if (proposedProducts.length) await api("POST", `/v1/sites/${r.id}/products`, { products: proposedProducts });
      toast("Sitio creado como borrador. Siguiente: genera la vista previa."); route("site", r.id); }) },
    h("label", {}, "Negocio", h("select", { name: "provider_id" }, me.providers.map((p) => h("option", { value: p.id }, p.display_name)))),
    h("div", { class: "fields" },
      h("label", {}, "Nombre", h("input", { name: "name", required: true, minlength: 2, maxlength: 60 })),
      h("label", {}, h("span", {}, "Dirección web ", h("span", { class: "hint" }, "(/s/…)")), h("input", { name: "slug", required: true, pattern: "[a-z0-9][a-z0-9\\-]{1,38}[a-z0-9]", placeholder: "mi-negocio" }))),
    h("label", {}, "Frase", h("input", { name: "tagline", maxlength: 160 })),
    h("label", {}, "Sobre nosotros", h("textarea", { name: "about", maxlength: 800 })),
    h("div", { class: "fields" },
      h("label", {}, "Estilo", h("select", { name: "theme" }, Object.entries(THEMES).map(([v, l]) => h("option", { value: v }, l)))),
      h("label", {}, h("span", {}, "Color ", h("span", { class: "hint" }, "(#rrggbb, opcional)")), h("input", { name: "accent", pattern: "#[0-9a-fA-F]{6}", placeholder: "#0e5e55" }))),
    h("div", { class: "fields" }, h("label", {}, "WhatsApp", h("input", { name: "whatsapp", inputmode: "tel" })), h("label", {}, "Correo", h("input", { name: "email", type: "email" }))),
    h("label", {}, "Dirección", h("input", { name: "address" })),
    h("div", { id: "proposed-products" }),
    h("div", {}, h("button", { class: "primary" }, "Crear sitio (borrador)")));
  const applyProposal = (p) => {
    const set = (n, v) => { const el = form.elements.namedItem(n); if (el) el.value = v ?? ""; };
    set("name", p.name); set("tagline", p.tagline); set("about", p.about); set("theme", p.theme); set("accent", p.accent);
    set("whatsapp", p.contact?.whatsapp); set("email", p.contact?.email); set("address", p.contact?.address);
    if (!form.elements.namedItem("slug").value) set("slug", slugify(p.name));
    proposedProducts = p.products || [];
    fill(form.querySelector("#proposed-products"), proposedProducts.length ? h("div", { class: "card" }, h("b", {}, "Productos propuestos (se guardan al crear)"),
      h("ul", { class: "meta" }, proposedProducts.map((x) => h("li", {}, x.name, " · ", money(x.price_cents))))) : null);
  };
  form.elements.namedItem("name").addEventListener("input", (e) => { const s = form.elements.namedItem("slug"); if (!s.dataset.touched) s.value = slugify(e.target.value); });
  form.elements.namedItem("slug").addEventListener("input", (e) => (e.target.dataset.touched = "1"));
  const desc = h("textarea", { rows: "7", maxlength: "2000", "aria-label": "Describe tu negocio", placeholder: "Ej.: Tacos Doña Lupe. Pastor y suadero desde 1990.\nTaco al pastor - $25\nAgua de horchata - $35" });
  const notice = h("div");
  const assist = CONFIG.assistant
    ? h("div", { class: "assist card" }, h("div", { class: "eyebrow" }, "Paso 1 · opcional"), h("h3", { style: "margin:0" }, "Cuéntanos de tu negocio"),
        h("p", { class: "meta", style: "margin:0" }, "Un asistente propone nombre, textos, estilo y productos. Tú revisas; nada se guarda ni se publica sin tu clic."),
        desc, h("div", {}, h("button", { onclick: run(async () => {
          const r = await api("POST", "/v1/sites/propose", { description: desc.value });
          applyProposal(r.proposal);
          fill(notice, h("p", { class: r.fixture ? "fixture" : "notice" }, r.fixture ? "Propuesta del asistente de prueba (determinista, sin IA)." : `Propuesta generada por ${r.model}. Revísala: puede equivocarse.`));
          toast("Propuesta lista: revisa el formulario"); }) }, "Proponer mi sitio")), notice)
    : h("div", { class: "assist notice" }, icon("alert"), "El asistente de sitios no está configurado en este servidor: llena el formulario.");
  return h("div", { class: "create" }, assist, h("div", {}, h("div", { class: "eyebrow", style: "margin-bottom:12px" }, "Paso 2 · revisa y crea tu borrador"), form));
}

// ---------- site ----------
/** El fiado («Mi clientela») queda apartado de momento: la función y los datos se
 *  conservan intactos, pero no se ofrece la entrada desde el editor. Para reactivarla
 *  basta con ponerla en true. El módulo de Caja consulta esta misma constante; no
 *  define la suya. */
const CLIENTELA_ACTIVA = false;
let siteTab = "catalog";
async function site(id, opts = {}) {
  const version = routeVersion;
  const [s, versionResponse, orderResponse] = await Promise.all([api("GET", `/v1/sites/${id}`), api("GET", `/v1/sites/${id}/versions`), api("GET", `/v1/sites/${id}/orders`)]);
  const versions = Array.isArray(versionResponse) ? versionResponse : Array.isArray(versionResponse?.versions) ? versionResponse.versions : [];
  const orders = Array.isArray(orderResponse) ? orderResponse : Array.isArray(orderResponse?.orders) ? orderResponse.orders : [];
  if (version !== routeVersion) return;
  if (opts.tab) siteTab = opts.tab;
  // Puntos 19–20: el editor sólo tiene estas secciones. Las rutas viejas
  // (versions, agent, y clientela mientras CLIENTELA_ACTIVA sea false) caen en Catálogo.
  if (!new Set(["catalog", "texts", "till", "ledger", ...(CLIENTELA_ACTIVA ? ["clientela"] : [])]).has(siteTab)) siteTab = "catalog";
  const newest = versions[0]; // listVersions orders by n DESC
  const newestN = Number(versionNumber(newest));
  const pending = newest && !newest.live && !newest.deploys && Number.isFinite(newestN) && newestN > (s.published_version ?? 0) ? newest : null;
  const ctx = { id, s, versions, orders, pending, highlight: opts.highlight, focusOrder: opts.order || null };
  const accent = s.spec.accent || getComputedStyle(document.documentElement).getPropertyValue("--acc").trim() || "#0e5e55";

  const generate = run(async () => {
    const v = await api("POST", `/v1/sites/${id}/versions`);
    openPreview(v.preview_url);
    previewToast(v);
    route("site", id);
  });
  const stage = pending ? 1 : s.published_version ? 2 : 0;
  const flow = h("div", { class: "flow", role: "group", "aria-label": "Estado del sitio" },
    h("div", { class: stage === 0 ? "now" : "" }, h("span", { class: "k" }, "Borrador"), h("b", {}, "Editable"), h("span", {}, "cambiado ", rel(s.updated_at ?? s.created_at))),
    h("div", { class: stage === 1 ? "now" : "" }, h("span", { class: "k" }, "Vista previa"), h("b", {}, newest ? `Versión ${versionNumber(newest)}` : "Ninguna"), h("span", {}, pending ? "lista para revisar" : newest ? rel(newest.created_at) : "genera la primera")),
    h("div", { class: stage === 2 ? "now" : "" }, h("span", { class: "k" }, "En línea"), h("b", {}, s.published_version ? `Versión ${s.published_version}` : "Nada publicado"), h("span", {}, s.published_version ? "lo que ven tus clientes" : "tú decides cuándo")));
  const vit = vitrina(s.products, accent);
  const bellWrap = h("div", { class: "notify-bell", "aria-live": "polite" });
  startSiteNotifier(id, bellWrap);
  cleanup.push(stopSiteNotifier);
  const panel = h("div", { role: "tabpanel", id: "site-panel", tabindex: "-1" });
  // Punto 19: Versiones y Taller del agente se van de las pestañas. El historial de
  // copias pasa a un diálogo compacto y CoDIA se abre bajo demanda; «Mi clientela»
  // se aparta mientras CLIENTELA_ACTIVA sea false.
  const TABS = [
    ["catalog", "Catálogo", s.products.length],
    ["texts", "Textos y estilo"],
    ["till", "Caja y pedidos", orders.length || null],
    ...(CLIENTELA_ACTIVA ? [["clientela", "Mi clientela"]] : []),
    ["ledger", "Libro y derechos"],
  ];
  const tablist = h("div", { class: "tabs", role: "tablist", "aria-label": "Secciones del sitio" });
  const showTab = async (key, focus = false) => {
    if (key !== siteTab && leaveGuard && !(await leaveGuard())) return;
    leaveGuard = null;
    siteTab = key;
    for (const b of tablist.children) { const on = b.dataset.tab === key; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); }
    panel.setAttribute("aria-labelledby", "tab-" + key);
    vit.focus(-1);
    // Cargar las herramientas de edición solo al abrir el catálogo del vendedor.
    if (key === "catalog" && !ctx.catalogTools) {
      try {
        const [{ catalogImportBlock }, { suggestCatalogListing }] = await Promise.all([
          import("./catalog_import.js"), import("./catalog_suggestions.js"),
        ]);
        ctx.catalogTools = { catalogImportBlock, suggestCatalogListing };
      } catch {
        if (version === routeVersion && siteTab === key) {
          fill(panel, h("button", { class: "ghost", onclick: () => showTab(key) }, "Reintentar carga del catálogo"));
        }
        return;
      }
      if (version !== routeVersion || siteTab !== key) return;
    }
    const fn = { catalog: catalogTab, texts: textsTab, till: tillTab, clientela: clientelaTab, ledger: ledgerTab }[key];
    fill(panel, h("div", { class: "enter" }, await fn(ctx, vit)));
  };
  for (const [key, label, count] of TABS) tablist.append(h("button", { role: "tab", id: "tab-" + key, "data-tab": key, "aria-controls": "site-panel", onclick: () => showTab(key) }, label, count != null && h("span", { class: "count" }, count)));
  tablist.addEventListener("keydown", (e) => {
    const keys = TABS.map((t) => t[0]); const i = keys.indexOf(siteTab);
    if (e.key === "ArrowRight") showTab(keys[(i + 1) % keys.length], true);
    else if (e.key === "ArrowLeft") showTab(keys[(i - 1 + keys.length) % keys.length], true);
  });

  // Historial (punto 19): tus copias guardadas, en un diálogo compacto. Ver,
  // publicar o recuperar una copia pasa siempre por tu decisión.
  const openHistorial = () => {
    const dlg = h("dialog", { class: "site-dialog historial", "aria-labelledby": "hist-t" },
      h("h3", { id: "hist-t" }, "Historial"),
      h("p", { class: "meta" }, "Cada copia guarda tu tienda tal como estaba. La que dice «En línea» es la que ven tus clientes."),
      h("div", { class: "dlg-scroll" }, historialBody(ctx)),
      h("div", { class: "actions" }, h("button", { class: "ghost", onclick: () => dlg.close() }, icon("x", "sm"), "Cerrar")));
    document.body.append(dlg);
    cleanup.push(() => { if (dlg.open) dlg.close(); dlg.remove(); });
    dlg.addEventListener("close", () => dlg.remove(), { once: true });
    dlg.showModal();
  };

  // CoDIA (punto 20): ayuda en contexto desde cualquier pestaña. Al cerrar vuelves
  // al mismo punto; nada se publica ni se ejecuta solo.
  const openCodia = run(async () => {
    const frame = h("div", { class: "dlg-scroll" });
    const dlg = h("dialog", { class: "site-dialog codia", "aria-labelledby": "codia-t" },
      frame,
      h("div", { class: "actions" }, h("button", { class: "ghost", onclick: () => dlg.close() }, icon("x", "sm"), "Cerrar")));
    document.body.append(dlg);
    cleanup.push(() => { if (dlg.open) dlg.close(); dlg.remove(); });
    // Al cerrarse, el diálogo se retira del DOM: no se acumulan copias entre aperturas.
    dlg.addEventListener("close", () => dlg.remove(), { once: true });
    dlg.showModal();
    try {
      const { el, dispose } = await codiaPanel(ctx, {
        close: () => dlg.close(),
        goTab: (key) => { dlg.close(); showTab(key); },
        goAddProduct: () => { dlg.close(); showTab("catalog").then(() => { panel.querySelector(".section-head .primary")?.click(); }).catch(() => {}); },
        openProfile: () => { const u = linkUrl(profileEditUrl(id, "fotos")); if (u) window.open(u, "_blank", "noopener"); else toast("No se pudo abrir el editor de perfil", "error"); },
        openCopies: () => { dlg.close(); openHistorial(); },
      });
      if (dispose) dlg.addEventListener("close", dispose, { once: true });
      fill(frame, el);
    } catch (err) { fill(frame, h("div", { class: "empty" }, icon("alert", "lg"), h("b", {}, "CoDIA no pudo abrirse"), h("span", {}, err.message))); }
  });
  const codiaBtn = h("button", { class: "ghost codia-open", onclick: openCodia, "aria-haspopup": "dialog" }, icon("bot", "sm"), "Pídele a CoDIA");

  // Auditoría 390: CoDIA va junto al encabezado (siempre visible, fuera de las
  // pestañas); enlaces secundarios, Estado de la versión, Vitrina e Historial se
  // agrupan en «Más opciones» para que Perfil y el catálogo respiren en la primera
  // pantalla. Perfil y CoDIA nunca se esconden.
  const hero = h("section", { class: "site-hero" },
    h("div", { class: "id" },
      h("div", { class: "hero-top" },
        h("button", { class: "back", onclick: () => route("business") }, icon("back"), "Mi Tienda"),
        codiaBtn),
      h("div", { class: "row" }, state(s.status), h("span", { class: "meta" }, "/" + s.slug), bellWrap),
      h("h1", {}, "Editar tienda"),
      h("p", { class: "tagline" }, s.spec.name),
      s.spec.contact?.address && h("p", { class: "site-loc" }, h("span", { class: "meta" }, s.spec.contact.address)),
      h("div", { class: "actions" },
        h("a", { class: "btn primary btn-link", href: profileEditUrl(id, "fotos") }, icon("image", "sm"), "Perfil"),
        // Se puede revisar una edición posterior aunque ya exista una copia pendiente.
        h("button", { class: "needs-attention", onclick: generate }, icon("eye", "sm"), "Generar vista previa"),
        pending && h("button", { class: "needs-attention", onclick: () => publishVersion(ctx, pending) }, icon("publish", "sm"), `Publicar versión ${versionNumber(pending)}`)),
      h("details", { class: "site-fold more-options" },
        h("summary", {}, "Más opciones"),
        h("div", { class: "fold-body" },
          h("div", { class: "links" },
            s.published_version && linkUrl(s.url) ? h("a", { href: linkUrl(s.url), target: "_blank", rel: "noopener" }, icon("ext", "sm"), "Ver sitio en línea") : null,
            s.published_version && linkUrl(s.order_url) && h("a", { href: linkUrl(s.order_url), target: "_blank", rel: "noopener" }, icon("store", "sm"), "Página de pedidos"),
            h("button", { class: "link", onclick: openHistorial }, icon("layers", "sm"), "Historial")),
          h("div", { class: "fold-sub" }, h("p", { class: "eyebrow" }, "Estado de la versión"), flow),
          h("div", { class: "fold-sub" }, h("p", { class: "eyebrow" }, "Vitrina · así se ve tu catálogo"), vit.el)))));

  fill(view, h("div", { class: "enter" }, hero), tablist, panel);
  await showTab(siteTab);
}

/** 3D showcase of the catalog, with a flat CSS fallback that is always rendered first. */
function vitrina(products, accent, autoDispose = true) {
  const flatTags = (list) => (list.length ? list.slice(0, 3) : [{ name: "Tu primer producto", price_cents: 0, category: "" }]).map((p) =>
    h("div", { class: "tag" }, h("span", {}, (p.category || "Producto").toUpperCase()), h("b", {}, p.name), h("span", { class: "p" }, p.price_cents ? fmtMoney(p.price_cents) : "")));
  const flat = h("div", { class: "flat", "aria-hidden": "true" }, flatTags(products));
  const canvas = h("canvas", { "aria-hidden": "true" });
  const hint = h("span", {});
  // El rótulo «Vitrina · …» vive en el summary del fold; aquí sólo queda la ayuda del gesto.
  const cap = h("figcaption", { class: "cap" }, hint);
  const el = h("figure", { class: "vitrina", style: `--vacc:${accent}`, "data-mode": "flat", "aria-label": `Vitrina con ${products.length} productos del catálogo` }, flat, canvas, cap);
  let observer;
  let scene = null, pendingFocus = -1, latest = products, dead = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const why = navigator.connection?.saveData ? "ahorro de datos" : navigator.deviceMemory && navigator.deviceMemory < 4 ? "memoria baja" : null;
  const useFlat = reason => {
    el.dataset.mode = "flat:" + reason;
    hint.textContent = "Vista 2D";
  };
  if (why) useFlat(why);
  else {
    const io = new IntersectionObserver(async ([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      try {
        const mod = await import("/showcase.js");
        if (dead || !el.isConnected) return;
        if (!mod.webglAvailable()) { useFlat("sin WebGL"); return; }
        const dark = matchMedia("(prefers-color-scheme: dark)").matches;
        scene = mod.mountShowcase(canvas, { products: latest, accent, dark, reducedMotion: reduced });
        el.dataset.mode = reduced ? "3d:estático" : "3d";
        hint.textContent = reduced ? "" : "Arrastra para girar";
        requestAnimationFrame(() => el.classList.add("ready"));
        if (pendingFocus >= 0) scene.focus(pendingFocus);
      } catch (err) { useFlat("error"); console.warn("vitrina 3D no disponible:", err?.message); }
    });
    io.observe(el);
    observer = io;
  }
  const dispose = () => { dead = true; observer?.disconnect(); scene?.dispose(); scene = null; };
  if (autoDispose) cleanup.push(dispose);
  return {
    el, dispose,
    update(list) { latest = list; fill(flat, flatTags(list)); el.setAttribute("aria-label", `Vitrina con ${list.length} productos del catálogo`); scene?.update(list); },
    focus(i) { pendingFocus = i; scene?.focus(i); },
  };
}

// ---- fotos del catálogo (#13): subida con vista previa, encuadre y optimización local
// Un solo editor por producto (la ficha «más detalles» de cada fila). El canvas nunca
// llama a IA: sólo recorta/Escala determinista conel encuadre elegido (zoom y X/Y).
const catalogMediaSrc = path => globalThis.isymarketDemoMediaUrl?.(path) ?? path;
const previewableImage = (u) => /^https:\/\//.test(u) || MEDIA_URL_RE.test(u);

/** Sube la foto por la API existente de medios, con role product (la única que consume la ficha). */
async function uploadProductPhoto(siteId, blob, filename) {
  const fd = new FormData();
  fd.append("file", blob, filename || "foto.jpg");
  fd.append("role", "product");
  const headers = {};
  if (token()) headers.authorization = "Bearer " + token();
  const r = await fetch(`/v1/sites/${siteId}/media`, { method: "POST", headers, body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j?.url) throw new Error(j?.error?.message || "La foto no se pudo subir");
  return j.url;
}

/** fetch con el Bearer de la sesión (igual que api()): CoDIA lo usa para /media/assist. */
function assistFetch(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (token()) headers.authorization = "Bearer " + token();
  return fetch(path, { ...opts, headers });
}

/** Sube el clip por la misma API de medios, con role product_video (auth igual que la foto). */
async function uploadProductVideo(siteId, blob, filename) {
  const fd = new FormData();
  fd.append("file", blob, filename || "clip.mp4");
  fd.append("role", "product_video");
  const headers = {};
  if (token()) headers.authorization = "Bearer " + token();
  const r = await fetch(`/v1/sites/${siteId}/media`, { method: "POST", headers, body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j?.url) throw new Error(j?.error?.message || "El video no se pudo subir");
  return j.url;
}

/** Carga una imagen misma-origin (/media/… o blob:) lista para dibujar en canvas. */
function loadImageForCanvas(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No pudimos abrir la foto para ajustarla aquí"));
    img.src = src;
  });
}

/**
 * Genera la foto final de la ficha: cuadrado PRODUCT_PHOTO_SIZE, encuadre horneado
 * (zoom/posición aplicados a los píxeles) y optimización local (peso menor al original).
 * Aquí corre el punto de extensión (Quitar fondo / Encuadre de CoDIA, pasada posterior).
 * - Sin alfa: JPG con fondo blanco, como siempre.
 * - Con alfa (Quitar fondo de CoDIA): la transparencia se conserva y se exporta WebP
 *   («.webp»; el servidor lo acepta); sin codificador WebP en el navegador, PNG, que
 *   también conserva el alfa. Devuelve { blob, ext } para nombrar bien el archivo.
 */
async function bakeProductPhotoBlob(source, frame, meta = {}) {
  const sw = source.naturalWidth || source.width || 1;
  const sh = source.naturalHeight || source.height || 1;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PRODUCT_PHOTO_SIZE;
  const ctx = canvas.getContext("2d");
  if (!meta.alpha) {
    ctx.fillStyle = "#ffffff"; // JPG opaco: se rellena con fondo blanco.
    ctx.fillRect(0, 0, PRODUCT_PHOTO_SIZE, PRODUCT_PHOTO_SIZE);
  }
  const { scale, dx, dy } = computeBakeDraw(sw, sh, frame);
  ctx.drawImage(source, dx, dy, sw * scale, sh * scale);
  runProductPhotoPipeline({ canvas, ctx, frame: clampPhotoFrame(frame), meta });
  if (meta.alpha) {
    let blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", PHOTO_JPEG_QUALITY));
    if (blob && blob.type === "image/webp") return { blob, ext: "webp" };
    blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (blob) return { blob, ext: "png" };
    throw new Error("No pudimos preparar la foto sin fondo");
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", PHOTO_JPEG_QUALITY));
  if (!blob) throw new Error("No pudimos preparar la foto");
  return { blob, ext: "jpg" };
}

/**
 * Ficha «Video del producto» (UI): Subir, vista previa y Quitar. Sin campo libre de URL
 * porque el servidor sólo acepta clips subidos a este sitio (/media/med_*.mp4|webm).
 * Los errores se muestran junto al campo; si este navegador no puede reproducir el clip
 * se conserva el video anterior. Nunca hay autoplay: sólo controls + preload=metadata.
 */
function productVideoBlock(r, { siteId, onChange }) {
  const errEl = h("div", { class: "video-error", role: "alert", hidden: true });
  const showError = (msg) => { fill(errEl, msg); errEl.hidden = !msg; };
  showError(r.errors?.video_url || null);
  const preview = h("div", { class: "video-preview" });
  const paintPreview = () => {
    if (!r.video_url) { fill(preview); return; }
    fill(preview, h("video", { class: "video-player", src: catalogMediaSrc(r.video_url), controls: true, playsinline: true, preload: "metadata",
      poster: previewableImage(r.image_url) ? catalogMediaSrc(r.image_url) : null,
      onerror: () => showError("Tu navegador no puede reproducir este video (contenedor o códec no compatible).") }));
  };
  const removeBtn = h("button", { class: "ghost danger", hidden: !r.video_url, onclick: () => {
    r.video_url = null; showError(null); paintPreview(); removeBtn.hidden = true; onChange();
  } }, icon("trash"), "Quitar video");
  const uploadBtn = h("button", { class: "ghost", onclick: () => videoInput.click() }, icon("video"), "Subir video");
  const videoInput = h("input", { type: "file", accept: VIDEO_ACCEPT, class: "photo-file", "aria-hidden": "true", tabindex: "-1", onchange: run(async (e) => {
    const input = e.currentTarget;
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    showError(null);
    const bytes = new Uint8Array(await f.arrayBuffer());
    const plan = planProductVideo({ bytes, size: f.size, name: f.name, type: f.type });
    if (!plan.ok) { showError(plan.error); return; }
    if (!canPlayVideoType(plan.mime)) { showError(`Tu navegador no puede reproducir ${plan.sniffed === "webm" ? "WebM" : "MP4"}: grábalo en el otro formato.`); return; }
    uploadBtn.setAttribute("aria-busy", "true"); // spinner del sistema de botones (aria-busy)
    removeBtn.disabled = true;
    try {
      const url = await uploadProductVideo(siteId, f, f.name);
      if (!(await videoPlayable(catalogMediaSrc(url)))) { showError("Tu navegador no puede reproducir este video (códec no compatible): se conserva el video anterior."); return; }
      r.video_url = url;
      paintPreview();
      removeBtn.hidden = false;
      onChange(); // video_url cambió: entra en la barra de guardar y el leaveGuard
      toast("Video listo. Guarda el catálogo para publicarlo en tu sitio.");
    } catch (err) {
      showError(err.message || "El video no se pudo subir");
    } finally {
      uploadBtn.removeAttribute("aria-busy");
      removeBtn.disabled = false;
    }
  }) });
  paintPreview();
  return h("div", { class: "video-ed" },
    h("span", { class: "video-title" }, "Video del producto"),
    preview,
    h("div", { class: "row" }, uploadBtn, removeBtn),
    errEl,
    h("details", { class: "video-guide" }, h("summary", {}, "Guía para videos"),
      h("ul", {},
        h("li", {}, "Peso: máximo 7 MB por video, en MP4 (H.264) o WebM."),
        h("li", {}, "Qué grabar: 10 a 20 segundos del producto en uso o girándolo, con buena luz."),
        h("li", {}, "Horizontal o cuadrado. Tus clientes lo reproducen con el botón de play: nunca se reproduce solo."))),
    videoInput);
}

/** Cancelar conserva la imagen anterior: sólo se descarta el borrador de la ficha.
 * Prepara el borrador (Antes/Después), aplica y cancela viven en catalogTab: comparten render/syncBar. */
function catalogTab(ctx, vit) {
  const { catalogImportBlock, suggestCatalogListing } = ctx.catalogTools;
  const { id, s } = ctx;
  // Techo de fotos por artículo (contrato del servidor: MAX_PRODUCT_PHOTOS en
  // commerce/sites.ts). La portada SIEMPRE es image_urls[0]; image_url es su espejo.
  const MAX_PHOTOS = 10;
  // Galería ordenada de la ficha (portada primero). Las fichas viejas con una sola
  // image_url se ven como galería de 1; al guardar, image_url = image_urls[0].
  const galleryOf = (p) => {
    const urls = Array.isArray(p.image_urls) ? p.image_urls.filter((u) => typeof u === "string" && u.trim()) : [];
    return [...new Set((urls.length ? urls : p.image_url ? [p.image_url] : []).map((u) => u.trim()))].filter(Boolean).slice(0, MAX_PHOTOS);
  };
  const clone = (p) => {
    const image_urls = galleryOf(p);
    return { sku: p.sku, name: p.name, description: p.description || "", category: p.category || "", subcategory: p.subcategory || "", price: (p.price_cents / 100).toFixed(2), image_url: image_urls[0] || "", image_urls, delivery_options: Array.isArray(p.delivery_options) ? [...new Set(p.delivery_options.filter((x) => x === "HOME" || x === "MEET"))] : [], video_url: p.video_url || null };
  };
  // El guardado reemplaza el catálogo entero. Mantener las propiedades que
  // administra la ficha de cada producto, incluso al cambiar de nombre o SKU.
  const fresh = () => s.products.map((p) => ({
    ...clone(p), orig: clone(p), state: "same", skuTouched: true,
    attributes: { kind: p.kind, stock_qty: p.stock_qty, condition: p.condition,
      variants: p.variants, shippable: p.shippable },
  }));
  let rows = fresh();
  // Una sola ficha abierta a la vez: el lápiz de cada fila abre la edición de ESE
  // producto; hasta entonces la lista es compacta, sin formularios visibles.
  let editing = null;
  const headCount = h("span", { class: "ce-count meta" });
  const list = h("div", { class: "catalog ce-list" });
  const count = h("span", {});
  const savebar = h("div", { class: "savebar", hidden: true, role: "region", "aria-label": "Cambios sin guardar" }, count,
    h("div", { class: "row" }, h("button", { class: "ghost", onclick: () => { rows = fresh(); editing = null; render(); } }, "Descartar"),
      h("button", { class: "primary", onclick: run(save) }, icon("check"), "Guardar catálogo")));
  const live = () => rows.filter((r) => r.state !== "removed");
  const toCents = (v) => Math.round(Number(String(v).replace(/[^0-9.]/g, "")) * 100);
  const syncCover = (r) => { r.image_url = r.image_urls[0] || ""; };
  const changed = (r) => r.state === "added" || r.state === "removed" || ["sku", "name", "description", "category", "subcategory", "price", "image_url", "image_urls", "delivery_options", "video_url"].some((k) => String(r[k]) !== String(r.orig[k]));
  const syncBar = () => {
    const n = rows.filter(changed).length;
    savebar.hidden = n === 0;
    count.textContent = n === 1 ? "1 cambio sin guardar" : `${n} cambios sin guardar`;
    leaveGuard = n ? askLeave : null;
    vit.update(live().map((r) => ({ name: r.name || "Sin nombre", price_cents: toCents(r.price) || 0, category: r.category })));
  };
  const validate = () => {
    const seen = new Set(); let bad = 0;
    for (const r of rows) {
      r.errors = {};
      if (r.state === "removed") continue;
      if (!r.name.trim()) r.errors.name = "Ponle nombre";
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(r.sku.trim())) r.errors.sku = "Clave: letras, números, - o _ (máx. 32)";
      else if (seen.has(r.sku.trim().toUpperCase())) r.errors.sku = "Clave repetida";
      seen.add(r.sku.trim().toUpperCase());
      const c = toCents(r.price);
      if (!(c >= 100 && c <= 10_000_000)) r.errors.price = "Entre $1 y $100,000";
      if (!validProductImageUrl(r.image_url)) r.errors.image_url = "Copia un enlace https:// o sube la foto desde la ficha";
      if (r.subcategory.trim().length > 40) r.errors.subcategory = "Máx. 40 caracteres";
      if (r.image_urls.length > MAX_PHOTOS) r.errors.image_urls = "Máximo 10 fotos por artículo";
      const badPhoto = r.image_urls.find((u) => !validProductImageUrl(u));
      if (badPhoto) r.errors.image_urls = "Cada foto debe ser un enlace https:// o una subida de la ficha";
      if ((r.image_urls[0] || "") !== r.image_url) r.errors.image_urls = "La portada debe ser la primera foto de la galería";
      if (!validProductVideoUrl(r.video_url)) r.errors.video_url = "El video debe ser uno subido a este sitio (MP4/WebM)";
      bad += Object.keys(r.errors).length;
    }
    return bad;
  };
  async function save() {
    if (validate()) {
      // La lista compacta esconde los campos: abre la ficha del primer producto
      // con errores y lleva el foco al campo marcado.
      const bad = rows.find((r) => r.state !== "removed" && Object.keys(r.errors).length);
      if (bad) { editing = bad; render(); }
      toast("Revisa los campos marcados", "error");
      list.querySelector(".ce-edit .is-invalid")?.focus();
      return;
    }
    // video_url va siempre explícito: null quita el clip y una URL lo conserva,
    // de modo que guardar sólo texto jamás pierde un video ya puesto.
    // image_url es el espejo de image_urls[0] (portada primero), por eso el payload
    // siempre manda la galería y su portada juntas: el servidor exige que coincidan.
    const products = live().map((r) => ({ ...r.attributes, sku: r.sku.trim(), name: r.name.trim(), description: r.description.trim(), category: r.category.trim(), subcategory: r.subcategory.trim(), price_cents: toCents(r.price), image_url: r.image_urls[0] || "", image_urls: [...r.image_urls], delivery_options: [...r.delivery_options], video_url: r.video_url || null }));
    await api("POST", `/v1/sites/${id}/products`, { products });
    leaveGuard = null;
    toast("Catálogo guardado. Genera una vista previa para verlo en tu sitio.");
    route("site", id, { tab: "catalog" });
  }
  const categories = [...new Set(s.products.map((p) => p.category).filter(Boolean))];
  const dl = h("datalist", { id: "cats" }, categories.map((c) => h("option", { value: c })));
  const rowInDom = (r) => list.children[rows.indexOf(r)] ?? null;
  const openEditor = (r, opts = {}) => {
    if (!r || r.state === "removed") return null;
    if (editing !== r) { editing = r; render(); }
    const el = rowInDom(r);
    // stay: sólo abrir la ficha (el foco y el scroll los pone quien llama, p. ej.
    // «Foto con IA», que abre el estudio de foto sin un doble desplazamiento).
    if (!el || opts.stay) return el;
    // Sin bloque: la propia fila ES la ficha (lleva .ce-edit, que fija su
    // scroll-margin-top); .photo-ed/.video-ed traen el suyo: scroll directo.
    (opts.block ? el.querySelector(opts.block) : el).scrollIntoView({ block: "start" });
    el.querySelector(opts.focus || "input.name")?.focus({ preventScroll: true });
    return el;
  };
  const closeEditor = (r) => {
    const i = rows.indexOf(r);
    editing = null;
    render();
    list.children[i]?.querySelector(".ce-pen")?.focus(); // recuperación del foco: el lápiz de la misma fila
  };
  function rowEl(r) {
    const err = (k) => r.errors?.[k];
    const errorId = (k) => `product-${Math.max(0, rows.indexOf(r))}-${k}-error`;
    const label = r.name || "producto nuevo";
    let skuEl = null;
    const thumb = h("div", { class: "thumb", "aria-hidden": "true" });
    const paintThumb = () => fill(thumb, previewableImage(r.image_url) ? h("img", { src: catalogMediaSrc(r.image_url), alt: "", loading: "lazy", referrerpolicy: "no-referrer" }) : (r.name.trim()[0] || "·").toUpperCase());
    const inp = (k, attrs) => {
      const el = h("input", { ...attrs, value: r[k], class: (attrs.class || "") + (err(k) ? " is-invalid" : ""), "aria-invalid": err(k) ? "true" : null, "aria-describedby": err(k) ? errorId(k) : null });
      el.addEventListener("input", () => {
        r[k] = el.value;
        if (k === "image_url") {
          // El enlace edita la PORTADA (ranura 0) y el espejo siempre coincide:
          // la validación exige image_urls[0] === image_url (igual que el servidor).
          const urls = [...(r.image_urls ?? [])];
          const v = el.value.trim();
          if (v) { if (urls.length) urls[0] = v; else urls.unshift(v); }
          else if (urls.length) urls.shift(); // sin portada: la galería pierde su primera foto
          r.image_urls = urls;
          r.image_url = urls[0] || "";
        }
        if (k === "name" && !r.skuTouched && skuEl) { r.sku = slugify(el.value).toUpperCase().slice(0, 32); skuEl.value = r.sku; }
        if (k === "sku") r.skuTouched = true;
        if (k === "image_url" || k === "name") paintThumb();
        el.classList.remove("is-invalid");
        el.removeAttribute("aria-invalid");
        syncBar();
      });
      return el;
    };
    paintThumb();
    skuEl = inp("sku", { class: "sku", "aria-label": `Clave de ${label}`, placeholder: "CLAVE", maxlength: 32, spellcheck: "false", disabled: r.state === "removed" });
    // Galería de fotos (#galería): hasta 10 fotos por artículo, portada incluida.
    // El room trabaja sobre una COPIA (gal): Aplicar procesa secuencialmente y
    // actualiza r.image_urls de una sola vez; Cancelar descarta la copia completa
    // y el catálogo queda tal cual estaba. El borrador de cada foto (slot.stage)
    // nunca toca su URL guardada hasta ese clic. Vista previa y archivo final
    // comparten el mismo recorte, incluso al girar el teléfono.
    const shot = h("div", { class: "photo-shot", tabindex: "0", role: "group",
      "aria-label": "Encuadre de la foto. Mueve con las flechas o arrastra. Usa más o menos para el zoom." });
    const zoomEl = h("input", { type: "range", min: "1", max: "2.5", step: "0.01", "aria-label": "Zoom" });
    const zoomVal = h("output", { class: "photo-val" }, "1×");
    const frameLabel = h("span", { class: "pr-before", hidden: true }, "Original");
    // Copia de trabajo del room: slots { url, stage } con url = foto ya en el
    // servidor y stage = borrador local (recién subida, reemplazada o en retoque).
    let gal = null;
    let current = 0; // foto activa dentro del room; el índice 0 es la portada
    let replaceMode = false; // «Reemplazar» apunta el siguiente archivo a la foto actual
    const curStage = () => gal?.[current]?.stage ?? null;
    const paintShot = () => {
      const slot = gal?.[current];
      const st = slot?.stage ?? null;
      frameLabel.hidden = st?.view !== "before";
      if (!slot) {
        fill(shot, h("button", { class: "pr-empty", onclick: () => fileInput.click() }, icon("image"), "Elegir una foto"));
        return;
      }
      if (!st) {
        // Foto guardada sin borrador: sólo se mira; el lienzo se prepara al entrar a sus herramientas.
        const u = slot.url || "";
        fill(shot, previewableImage(u)
          ? h("img", { class: "fit", src: catalogMediaSrc(u), alt: "", referrerpolicy: "no-referrer" })
          : h("button", { class: "pr-empty", onclick: () => fileInput.click() }, icon("image"), "Elegir una foto"));
        return;
      }
      const before = st.view === "before";
      const g = computeBakeDraw(st.sw, st.sh, before ? defaultPhotoFrame() : st.frame);
      const src = before ? st.srcOrig || st.src : st.src;
      let img = shot.firstElementChild;
      if (img?.getAttribute("src") !== src || img.classList.contains("fit")) {
        img = h("img", { src, alt: "", draggable: "false" });
        fill(shot, img);
      }
      const pct = n => (100 * n / g.target) + "%";
      img.style.width = pct(st.sw * g.scale);
      img.style.height = pct(st.sh * g.scale);
      img.style.left = pct(g.dx);
      img.style.top = pct(g.dy);
      // El slider viaja con la foto activa: cada borrador trae su propio encuadre.
      zoomEl.value = String(st.frame.zoom);
      zoomVal.textContent = Number(st.frame.zoom.toFixed(2)) + "×";
    };
    // El borrador vive en el slot de la foto activa, no en la fila del catálogo.
    const setSlotStage = (slot, src, sw, sh, alpha = false) => {
      slot.stage = { src, sw, sh, frame: defaultPhotoFrame(), hasAlpha: alpha, originalAlpha: alpha };
      fill(codiaNote);
      applyFrame(defaultPhotoFrame());
      syncEdit();
    };
    zoomEl.addEventListener("input", () => {
      const st = curStage();
      if (st) applyFrame({ ...st.frame, zoom: Number(zoomEl.value) });
    });
    bindPhotoGestures(shot, () => !busy && curStage(), frame => applyFrame(frame));
    const applyFrame = (frame) => {
      const st = curStage();
      if (!st) return;
      st.view = "after";
      st.frame = clampPhotoFrame(frame);
      zoomEl.value = String(st.frame.zoom);
      zoomVal.textContent = Number(st.frame.zoom.toFixed(2)) + "×";
      syncCompareBtn();
      paintShot();
    };
    let busy = false, generation = 0;
    // Evitar guardar un resultado atrasado si se cerró o cambió la foto.
    const photoTask = work => async event => {
      if (busy) return;
      const token = ++generation;
      busy = true;
      const lock = [uploadBtn, suggestBtn, removeBgBtn, enhanceBtn, studioBtn, applyBtn, restoreBtn, zoomEl, compareBtn, coverBtn, delPhotoBtn, replaceBtn, moveL, moveR];
      for (const el of lock) el.disabled = true;
      fill(photoError);
      try { await work(event, () => token === generation); }
      catch (error) {
        if (token === generation) {
          fill(photoError, error.message || "No pudimos abrir la foto.");
          photoError.scrollIntoView({ block: "nearest" });
        }
      } finally {
        if (token === generation) {
          busy = false;
          for (const el of lock) el.disabled = false;
          syncEdit();
        }
      }
    };
    const codiaStatus = h("span", { class: "photo-codia-status", role: "status" });
    const codiaNote = h("p", { class: "meta" });
    let analyzing = false;
    const analyzePhoto = async () => {
      const st = curStage();
      if (!st) throw new Error("Sube una foto para que CoDIA pueda analizarla.");
      if (st.assist) return st.assist; // caché del stage actual
      if (analyzing) throw new Error("Ya estamos analizando esta foto: espera un momento.");
      analyzing = true;
      try {
        const img = await loadImageForCanvas(st.srcOrig || st.src); // el original: detecta el sujeto mejor
        const res = await assistProductPhoto(img, { siteId: id, authFetch: assistFetch });
        if (curStage() === st) st.assist = res; // se guarda en el borrador de esa foto si sigue activa
        return res;
      } finally { analyzing = false; }
    };
    const suggestBtn = h("button", { class: "ghost", onclick: photoTask(async () => {
      const st = curStage();
      if (!st) return;
      try {
        fill(codiaStatus, "Analizando foto…");
        const res = await analyzePhoto();
        if (curStage() !== st) return; // cambió de foto o se cerró el room: no se aplica
        if (res.detected) applyFrame(res.frame); // sólo mueve sliders/vista previa: no guarda nada
        fill(codiaNote, res.note || (res.detected ? "Encuadre sugerido aplicado: ajústalo a tu gusto." : "No detectamos un sujeto claro en la foto: te sugerimos el encuadre centrado."));
      } finally { fill(codiaStatus); } // un error lo tuesta run(): el stage queda intacto
    }) }, icon("pen"), "Sugerir encuadre");
    const removeBgBtn = h("button", { class: "ghost", onclick: photoTask(async () => {
      const st = curStage();
      if (!st) return;
      // Guardas honestas antes de gastar análisis: recorte ya hecho o fondo horneado.
      if (st.studio) { fill(codiaNote, "Esta foto ya tiene el fondo blanco horneado: para dejarla transparente, sube la foto de nuevo."); return; }
      if (st.bgRemoved && st.hasAlpha) { fill(codiaNote, "El fondo ya está quitado en esta foto."); return; }
      try {
        fill(codiaStatus, "Analizando foto…");
        const res = await analyzePhoto();
        if (curStage() !== st) return; // cambió de foto o se cerró el room: no se aplica
        if (!res.mask) {
          // Mensaje honesto: sin máscara no hay recorte; la foto queda como estaba.
          fill(codiaNote, res.detected
            ? "Esta foto no trajo una máscara válida para quitar el fondo; queda como está."
            : "No detectamos un sujeto claro en la foto: no podemos quitar el fondo.");
          return;
        }
        // Base a resolución completa: si «Mejorar foto» ya horneó un lienzo, se recorta
        // ése (st.src es sólo la vista previa de 480 px, recortarla perdería calidad).
        const img = st.canvas || await loadImageForCanvas(st.src);
        if (curStage() !== st) return; // cambió de foto o se cerró el room: no se aplica
        const masked = applyAssistMaskToCanvas(img, res.mask); // copia con alfa: el original no se toca
        if (!st.srcOrig) st.srcOrig = st.src;             // «antes» para el toggle Antes/Después: sólo el original verdadero
        st.canvas = masked;                               // lienzo a resolución completa: Aplicar hornea desde aquí
        st.hasAlpha = true;                               // banderas del stage: el alfa está presente
        st.bgRemoved = true;                              // …y el recorte ya está hecho (aún sin hornear)
        st.src = previewDataUrl(masked, { max: 480 });    // data:ligera para la vista previa (CSP)
        st.view = "after";
        syncCompareBtn();
        paintShot();
        fill(codiaNote, "Fondo quitado: compara con «Ver antes» y ajusta el encuadre antes de aplicar.");
      } finally { fill(codiaStatus); }
    }) }, icon("layers"), "Quitar fondo");
    // Encuadre centrado en el sujeto cuando el análisis de CoDIA está disponible.
    // Devuelve una frase honesta para la nota; si el servidor no responde, "" (se
    // dice claro: la mejora local se aplica igual, sin reencuadre).
    const tryFraming = async (st) => {
      try {
        const res = await analyzePhoto();
        if (curStage() !== st) return "";
        if (!res.detected) return " No detectamos un sujeto claro: no se reencuadró.";
        applyFrame(res.frame);
        return " " + (res.note || "Encuadre centrado en el sujeto.");
      } catch { return " No pudimos pedir el encuadre al servidor: se aplicó la mejora local, sin reencuadre."; }
    };
    // «Mejorar foto»: nitidez moderada real + corrección conservadora de luz y
    // contraste, calculadas EN TU NAVEGADOR sobre los píxeles de la propia foto
    // (sin IA, sin red; product_photo_enhance.js). No inventa contenido: amplifica
    // bordes que ya existen y re-mapea la luz existente. Cancelar la descarta.
    const enhanceBtn = h("button", { class: "ghost", onclick: photoTask(async () => {
      const st = curStage();
      if (!st) return;
      if (st.enhanced) { fill(codiaNote, "Esta foto ya está mejorada: cada pasada acumularía nitidez. Cancela y vuelve a subirla para empezar de cero."); return; }
      const { enhanceProductPhotoCanvas } = await import("./product_photo_enhance.js");
      try {
        fill(codiaStatus, "Mejorando foto…");
        const img = st.canvas || await loadImageForCanvas(st.src); // resolución completa, no la previa
        const out = enhanceProductPhotoCanvas(img);
        if (curStage() !== st) return; // cambió de foto o se cerró el room: no se aplica
        if (!st.srcOrig) st.srcOrig = st.src; // «Ver antes» enseña el original verdadero
        st.canvas = out.canvas;               // lienzo mejorado a resolución de trabajo
        st.enhanced = true;
        st.sw = out.canvas.width;             // la geometría del encuadre sigue al lienzo real
        st.sh = out.canvas.height;
        st.src = previewDataUrl(out.canvas, { max: 480 });
        st.view = "after";
        syncCompareBtn();
        fill(codiaStatus, "Ajustando encuadre…"); // el reencuadre puede pedir el análisis al servidor
        const frameNote = await tryFraming(st); // centrado en el sujeto, si el análisis está a mano
        if (curStage() !== st) return; // cambió de foto o se cerró el room: no se aplica
        paintShot();
        // Nota honesta: se dice exactamente qué se hizo y qué no. Nada de «IA generó…».
        fill(codiaNote, `Foto mejorada: ${out.levels ? "luz y contraste corregidos" : "tu foto ya tenía buen rango de luz"}, ${out.sharpened ? "nitidez realzada de forma moderada" : "nitidez intacta"}. Todo se calcula aquí con tu propia foto; no se inventa nada que no estuviera en ella.${frameNote}`);
      } finally { fill(codiaStatus); }
    }) }, icon("spark"), "Mejorar foto");
    // «Fondo blanco»: estudio con sombra suave realista proyectada desde la máscara
    // del sujeto (product_photo_enhance.js). Si aún no hay recorte, pide el análisis
    // y recorta primero; sin máscara no se finge sombra: nota honesta y foto intacta.
    const studioBtn = h("button", { class: "ghost", onclick: photoTask(async () => {
      const st = curStage();
      if (!st) return;
      if (st.studio) { fill(codiaNote, "Esta foto ya tiene el fondo blanco de estudio."); return; }
      const { composeStudioBackdrop } = await import("./product_photo_enhance.js");
      try {
        let subject = null;
        if (st.canvas && st.hasAlpha) {
          fill(codiaStatus, "Preparando fondo…"); // ya hay recorte a resolución completa
          subject = st.canvas;
        } else {
          fill(codiaStatus, "Analizando foto…"); // sin recorte: la máscara es requisito para la sombra
          const res = await analyzePhoto();
          if (curStage() !== st) return; // cambió de foto o se cerró el room: no se aplica
          if (!res.mask) {
            fill(codiaNote, res.detected
              ? "Esta foto no trajo una máscara válida: no podemos proyectar una sombra honesta; queda como está."
              : "No detectamos un sujeto claro en la foto: no podemos ponerle fondo de estudio.");
            return;
          }
          const img = st.canvas || await loadImageForCanvas(st.src); // mejora ya hecha: lienzo completo
          subject = applyAssistMaskToCanvas(img, res.mask);
          if (!st.bgRemoved) st.bgRemoved = true;
        }
        fill(codiaStatus, "Preparando fondo…");
        const out = composeStudioBackdrop(subject);
        if (curStage() !== st) return; // cambió de foto o se cerró el room: no se aplica
        if (!st.srcOrig) st.srcOrig = st.src; // «Ver antes»: la foto sin fondo de estudio
        st.canvas = out.canvas;               // fondo blanco horneado en el lienzo: opaco
        st.studio = true;
        st.hasAlpha = false;                  // al aplicar se hornea JPG blanco, sin transparencia
        st.sw = out.canvas.width;
        st.sh = out.canvas.height;
        st.src = previewDataUrl(out.canvas, { max: 480 });
        st.view = "after";
        syncCompareBtn();
        paintShot();
        fill(codiaNote, out.shadow
          ? "Fondo blanco de estudio con sombra suave proyectada desde el sujeto: se hornea al aplicar (JPG). Compara con «Ver antes»."
          : "No había transparencia que proyectar: la foto se colocó sobre blanco, sin sombra.");
      } finally { fill(codiaStatus); }
    }) }, icon("sun"), "Fondo blanco");
    const compareBtn = h("button", { class: "ghost", hidden: true, onclick: () => {
      const st = curStage();
      if (!st) return;
      st.view = st.view === "before" ? "after" : "before";
      syncCompareBtn();
      paintShot();
    } }, icon("eye"));
    const syncCompareBtn = () => {
      const st = curStage();
      compareBtn.hidden = !st || (!st.srcOrig && st.frame.zoom === 1 && st.frame.x === 50 && st.frame.y === 50); // visible con un «antes» guardado: quitar fondo, mejorar o fondo blanco
      fill(compareBtn, icon("eye"), st?.view === "before" ? "Ver después" : "Ver antes");
    };
    // Subida: una por una o por lote (multiple). Tope del servidor: 10 fotos por
    // artículo; la 11.ª se rechaza sin perder nada de lo ya cargado. «Reemplazar»
    // apunta el archivo a la foto actual; «Subir/Agregar» añade al final de la galería.
    const readInto = async (f, mode, active) => {
      // Carga visible desde el primer momento: la ficha lo dice y el estado también.
      fill(codiaStatus, "Cargando foto…");
      fill(shot, h("span", { class: "ph-loading" }, "Cargando…"));
      const land = ({ url = "", src, sw, sh, alpha = false }) => {
        let slot;
        if (mode.replace && gal[current]) {
          slot = gal[current]; // el hueco de la foto actual: su URL vieja se va con Aplicar
          slot.url = url;      // HEIC ya subió aquí: su nueva URL queda registrada
          setSlotStage(slot, src || url, sw, sh, alpha);
        } else {
          slot = { url, stage: null }; // foto nueva al final: Aplicar la subirá si hace falta
          gal.push(slot);
          setSlotStage(slot, src || url, sw, sh, alpha);
          current = gal.length - 1;   // la recién llegada queda activa para retocarla
        }
        syncEdit();
        paintShot();
        paintThumbs();
      };
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const plan = planProductPhoto({ bytes, size: f.size, name: f.name, type: f.type });
        if (!active()) return;
        if (!plan.ok) { throw new Error(plan.error); }
        if (plan.sniffed === "heic") {
          // HEIC no se decodifica en el navegador: se sube y el servidor la convierte a JPG
          // (helper existente en /media). La vista previa usa esa URL propia.
          const url = await uploadProductPhoto(id, f, f.name);
          const img = await loadImageForCanvas(url);
          if (!active()) return;
          land({ url, sw: img.naturalWidth || img.width, sh: img.naturalHeight || img.height });
          return;
        }
        // El resto se queda local: data URL (data: sí lo permite el CSP; blob: no) hasta Aplicar.
        const dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(new Error("No pudimos leer la foto")); fr.readAsDataURL(f); });
        const img = await loadImageForCanvas(dataUrl); // avif/bmp/gif decodifican aquí o fallan claros
        if (!active()) return;
        land({ url: "", src: dataUrl, sw: img.naturalWidth || img.width, sh: img.naturalHeight || img.height });
        // Si algo falla, la ficha vuelve a mostrar la foto anterior; run() tuesta el error.
      } catch (err) { if (active()) { paintShot(); paintThumbs(); } throw err; } finally { if (active()) fill(codiaStatus); }
    };
    const fileInput = h("input", { type: "file", accept: PHOTO_ACCEPT, class: "photo-file", multiple: true, "aria-hidden": "true", tabindex: "-1", onchange: photoTask(async (e, active) => {
      const input = e.currentTarget;
      const files = [...(input.files ?? [])];
      input.value = "";
      if (!files.length) return;
      if (replaceMode && gal.length) {
        // Reemplazo: un solo archivo entra al hueco de la foto actual; el resto del lote se ignora.
        replaceMode = false;
        await readInto(files[0], { replace: true }, active);
        fill(codiaNote, "Foto reemplazada. Aplica el cambio o cancela para volver a la anterior.");
        return;
      }
      replaceMode = false;
      const space = MAX_PHOTOS - gal.length;
      if (space <= 0) {
        // Tope alcanzado: el lote se rechaza completo, sin perder lo ya cargado.
        fill(codiaNote, `Ya tienes las ${MAX_PHOTOS} fotos permitidas por artículo: quita una si quieres agregar otra.`);
        return;
      }
      const take = files.slice(0, space);
      for (const f of take) await readInto(f, { replace: false }, active);
      fill(codiaNote, files.length > space
        ? `Sólo agregué ${space} de ${files.length}: el máximo es ${MAX_PHOTOS} fotos por artículo.`
        : (take.length === 1 ? "Foto agregada. Puedes retocarla antes de aplicar." : `${take.length} fotos agregadas. Puedes retocarlas y elegir la portada.`));
    }) });
    // ¿Esta foto necesita hornearse y subirse? Las guardadas sin retoques se
    // conservan tal cual: sólo sube lo nuevo (sin URL propia) o lo que se
    // encuadró, mejoró o recortó en este room.
    const slotNeedsUpload = (slot) => !!slot.stage && (!slot.url || slot.stage.canvas != null
      || slot.stage.frame.zoom !== 1 || slot.stage.frame.x !== 50 || slot.stage.frame.y !== 50);
    const applyBtn = h("button", { class: "primary", onclick: photoTask(async (_, active) => {
      if (!gal) return;
      // Aplicar procesa SECUENCIALMENTE (sube sólo lo nuevo o retocado, el resto se
      // conserva tal cual) y al final actualiza la colección de UNA sola vez: un
      // fallo a media subida deja la galería del artículo intacta y el room abierto.
      const urls = [];
      for (const [i, slot] of gal.entries()) {
        if (!slotNeedsUpload(slot)) { urls.push(slot.url); continue; }
        fill(codiaStatus, `Procesando foto ${i + 1} de ${gal.length}…`);
        const st = slot.stage;
        // Con «Quitar fondo» aplicado se hornea el lienzo con alfa (WebP/PNG, sin fondo
        // blanco); con «Fondo blanco» el lienzo ya es opaco (JPG, como una foto normal);
        // si no, la foto original → JPG blanco. Ni el encuadre sugerido, ni la máscara,
        // ni la mejora tocan la galería del artículo hasta este clic.
        const img = st.canvas || await loadImageForCanvas(st.src);
        const { blob, ext } = await bakeProductPhotoBlob(img, st.frame, { sku: r.sku, name: r.name, alpha: !!st.hasAlpha });
        if (!active()) return;
        urls.push(await uploadProductPhoto(id, blob, `producto-${(r.sku || "foto").trim().toLowerCase()}${gal.length > 1 ? "-" + (i + 1) : ""}.${ext}`));
        if (!active()) return;
      }
      fill(codiaStatus);
      const n = urls.length;
      r.image_urls = urls; // commit atómico: la colección cambia entera o no cambia
      syncCover(r);
      const linkField = more.querySelector('input[type="url"]');
      if (linkField) linkField.value = r.image_url;
      closeRoom();
      paintThumb();
      syncBar(); // la galería cambió: entra en la barra de guardar y el leaveGuard
      toast(n > 1 ? "Fotos aplicadas. Guarda el catálogo para conservarlas." : "Foto aplicada. Guarda el catálogo para conservarla.");
    }) }, icon("check"), "Aplicar");
    const cancelBtn = h("button", { class: "ghost", onclick: () => closeRoom() }, "Cancelar");
    const uploadBtn = h("button", { class: "pr-upload", onclick: () => fileInput.click() }, icon("image"), "Subir foto");
    const restoreBtn = h("button", { class: "pr-reset", onclick: () => {
      const st = curStage();
      const slot = gal?.[current];
      if (st && slot) setSlotStage(slot, st.srcOrig || st.src, st.sw, st.sh, st.originalAlpha);
    } }, icon("undo"), "Restablecer");
    // ---- Galería del room: miniaturas navegables, contador, portada y orden ----
    const thumbs = h("div", { class: "pr-thumbs", role: "list", "aria-label": "Fotos del artículo" });
    const photoCount = h("span", { class: "pr-count" });
    const paintThumbs = () => {
      fill(thumbs, (gal ?? []).map((slot, i) => {
        const b = h("button", { class: "pr-thumb" + (i === current ? " on" : ""), type: "button", "aria-label": `Foto ${i + 1} de ${(gal ?? []).length}${i === 0 ? " (portada)" : ""}`, "aria-current": i === current ? "true" : null, onclick: () => selectSlot(i) });
        const src = slot.stage?.src ?? (slot.url ? catalogMediaSrc(slot.url) : "");
        if (src) b.append(h("img", { src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }));
        b.append(h("span", { class: "pr-num" }, String(i + 1)));
        if (i === 0) b.append(h("span", { class: "pr-cover-badge" }, "Portada"));
        return b;
      }));
      photoCount.textContent = gal && gal.length ? `Foto ${current + 1} de ${gal.length} · ${gal.length}/${MAX_PHOTOS}` : "";
    };
    const selectSlot = (i) => {
      if (busy || !gal?.[i] || i === current) return;
      current = i;
      fill(photoError); fill(codiaStatus);
      fill(codiaNote);
      paintShot(); paintThumbs(); syncEdit();
      loadSavedIntoStage(gal[i]);
    };
    // Sólo las fotos propias pueden volver al lienzo sin depender de permisos
    // externos. Los enlaces https no se tocan: se avisa honestamente.
    const loadSavedIntoStage = (slot) => {
      if (!slot || slot.stage || !room?.open || !slot.url) return;
      if (MEDIA_URL_RE.test(slot.url)) {
        photoTask(async (_, active) => {
          const src = catalogMediaSrc(slot.url);
          const img = await loadImageForCanvas(src);
          if (active() && room.open && !slot.stage) setSlotStage(slot, src, img.naturalWidth || img.width, img.naturalHeight || img.height, /\.(webp|png)$/i.test(slot.url));
        })();
      } else if (slot.url) {
        fill(codiaNote, "Esta imagen viene de un enlace. Sube una copia para editarla.");
      }
    };
    fileInput.addEventListener("cancel", () => { replaceMode = false; });
    const coverBtn = h("button", { class: "ghost", onclick: () => {
      if (!gal || !current) return;
      const [slot] = gal.splice(current, 1);
      gal.unshift(slot);
      current = 0;
      fill(codiaNote, "Portada elegida: «Aplicar» la pone primera en la ficha.");
      paintShot(); paintThumbs(); syncEdit();
    } }, icon("image"), "Portada");
    const moveL = h("button", { class: "ghost", "aria-label": `Mover la foto actual de ${label} atrás`, onclick: () => {
      if (!gal || current <= 0) return;
      [gal[current - 1], gal[current]] = [gal[current], gal[current - 1]];
      current--;
      paintShot(); paintThumbs(); syncEdit();
    } }, icon("back"));
    const moveR = h("button", { class: "ghost", "aria-label": `Mover la foto actual de ${label} adelante`, onclick: () => {
      if (!gal || current >= gal.length - 1) return;
      [gal[current], gal[current + 1]] = [gal[current + 1], gal[current]];
      current++;
      paintShot(); paintThumbs(); syncEdit();
    } }, icon("arrow"));
    const delPhotoBtn = h("button", { class: "ghost", "aria-label": `Quitar la foto actual de ${label}`, onclick: () => {
      if (!gal || !gal.length) return;
      gal.splice(current, 1);
      if (current >= gal.length) current = Math.max(0, gal.length - 1);
      fill(codiaNote, "Foto quitada. Puedes cancelar para recuperarla.");
      paintShot(); paintThumbs(); syncEdit();
      loadSavedIntoStage(gal[current]);
    } }, icon("trash"), "Quitar");
    const replaceBtn = h("button", { class: "ghost", "aria-label": `Reemplazar la foto actual de ${label}`, onclick: () => { replaceMode = true; fileInput.click(); } }, icon("image"), "Reemplazar");
    // Barra de galería: contador + acciones de la foto activa + miniaturas navegables.
    const galBar = h("div", { class: "pr-gallery" },
      h("div", { class: "pr-gal-head" },
        photoCount,
        h("div", { class: "pr-gal-ops" }, moveL, coverBtn, moveR, replaceBtn, delPhotoBtn)),
      thumbs);
    const controls = h("div", { class: "pr-tools" },
      h("div", { class: "pr-zoom" }, "Zoom", zoomEl, zoomVal),
      h("div", { class: "pr-label" }, icon("spark"), "CoDIA"),
      h("div", { class: "pr-choices" }, suggestBtn, removeBgBtn, enhanceBtn, studioBtn));
    const photoError = h("p", { role: "alert", class: "pr-error" });
    const hint = h("p", { class: "pr-help" }, "Arrastra para mover. Junta o separa dos dedos para ajustar.");
    const status = h("div", { class: "pr-status" }, codiaStatus, photoError);
    const title = h("h2", {}, "Editar foto");
    const guide = h("details", { class: "photo-guide" }, h("summary", {}, "Guía para fotos"),
              h("ul", {},
                h("li", {}, "Peso: máximo 5 MB por foto."),
                h("li", {}, "Luz: uniforme y sin flash directo; evita sombras duras."),
                h("li", {}, "Fondo: liso y con contraste para que el producto sobresalga."),
                h("li", {}, "Resolución: usa la foto más grande que tengas; la ficha la cuadra a 1200 × 1200."),
                h("li", {}, "Formatos: JPG, PNG, WebP, HEIC/HEIF, AVIF, BMP y GIF; se detecta el real."),
                h("li", {}, "El asistente CoDIA sugiere el encuadre, quita el fondo (se guarda en WebP con transparencia), mejora la luz y la nitidez en tu navegador y puede poner un fondo blanco de estudio con sombra suave.")));
    const room = h("dialog", { class: "photo-room", "aria-label": "Editar foto de " + label },
      h("header", {}, h("div", {}, title, h("span", { class: "pr-sub" }, label)), uploadBtn),
      h("div", { class: "pr-body" },
        galBar,
        h("div", { class: "pr-visual" }, h("div", { class: "pr-frame" }, shot, frameLabel), hint),
        h("div", { class: "pr-panel" }, controls, status, codiaNote, guide)),
      h("footer", {}, cancelBtn, restoreBtn, applyBtn), fileInput);
    const syncEdit = () => {
      const st = curStage();
      const ready = !!gal?.length;
      for (const el of [controls, restoreBtn, hint, galBar]) el.hidden = !ready;
      applyBtn.hidden = !ready && !r.image_urls.length;
      // Herramientas de retoque: activas sólo con el borrador de la foto activa en mano.
      if (!busy) {
        for (const el of [suggestBtn, removeBgBtn, enhanceBtn, studioBtn, zoomEl, restoreBtn]) el.disabled = !st;
        coverBtn.disabled = current <= 0;      // la foto 0 ya ES la portada
        moveL.disabled = current <= 0;
        moveR.disabled = !gal || current >= gal.length - 1;
        delPhotoBtn.disabled = !ready;
        replaceBtn.disabled = !ready;
      }
      room.classList.toggle("pr-ready", ready);
      fill(uploadBtn, icon("image"), ready ? "Agregar fotos" : "Subir foto");
      title.textContent = ready ? "Editar fotos" : "Foto del producto";
      syncCompareBtn();
    };
    let trigger;
    const closeRoom = () => {
      generation++;
      busy = false;
      for (const el of room.querySelectorAll(":disabled")) el.disabled = false;
      // La copia de trabajo se descarta entera: la galería del artículo no cambió.
      gal = null; current = 0; replaceMode = false;
      room.close();
      room.remove();
      trigger?.focus({ preventScroll: true });
    };
    room.querySelector(".pr-frame").append(compareBtn);
    room.addEventListener("cancel", e => { e.preventDefault(); closeRoom(); });
    const openRoom = (button) => {
      if (room.open) return;
      trigger = button;
      const row = button.closest(".prow");
      row.append(room);
      room.querySelector(".pr-sub").textContent = r.name.trim() || label;
      room.setAttribute("aria-label", "Fotos de " + (r.name.trim() || label));
      fill(photoError); fill(codiaNote); fill(codiaStatus);
      guide.open = false;
      // Copia de trabajo: nada de esto toca r.image_urls hasta el «Aplicar» final.
      // Soporta la ficha antigua de una sola foto: la portada ya viene en ranura 0.
      gal = (r.image_urls ?? []).map((u) => ({ url: u, stage: null }));
      current = 0;
      replaceMode = false;
      syncEdit();
      paintShot();
      paintThumbs();
      room.showModal();
      room.querySelector(".pr-body").scrollTop = 0;
      loadSavedIntoStage(gal[0]);
    };
    paintShot();
    syncEdit();
    const removed = r.state === "removed";
    // La ficha de video de ESTE producto: el botón «Video» de la fila abre la
    // edición de esta ficha y enfoca directo («Subir video»), sin pasos intermedios.
    const videoBlock = productVideoBlock(r, { siteId: id, onChange: syncBar });
    // ---- Campos de listado de la ficha: entrega, subcategoría y CoDIA ----
    // Entrega (#entrega): cómo llega ESTE artículo al cliente. Cada casilla es
    // independiente; el servidor sólo admite HOME y MEET (commerce/sites.ts).
    const delChecks = [];
    const delCheck = (opt, txt) => {
      const cb = h("input", { type: "checkbox" });
      cb.checked = r.delivery_options.includes(opt);
      cb.addEventListener("change", () => {
        r.delivery_options = cb.checked ? [...r.delivery_options, opt] : r.delivery_options.filter((x) => x !== opt);
        syncBar();
        paintSuggList(); // lo marcado también alimenta la sugerencia de entrega
      });
      delChecks.push([opt, cb]);
      return h("label", { class: "ce-check" }, cb, txt);
    };
    const deliveryBlock = h("div", { class: "ce-delivery", role: "group", "aria-label": `Cómo se entrega ${label}` },
      h("span", { class: "ce-delivery-t" }, "Entrega"),
      delCheck("HOME", "A domicilio"),
      delCheck("MEET", "Punto medio"));
    // CoDIA de ficha: sugerencias de listado locales y deterministas
    // (catalog_suggestions.js) — sin IA generativa, sin red, sin inventar.
    // Cada sugerencia entra sola con «Usar»: nada se pisa sin clic explícito.
    const nameEl = inp("name", { class: "name", "aria-label": "Nombre del producto", placeholder: "Nombre del producto", maxlength: 80 });
    const catEl = inp("category", { "aria-label": `Categoría de ${label}`, placeholder: "Categoría", list: "cats", maxlength: 40 });
    const subEl = inp("subcategory", { "aria-label": `Subcategoría de ${label}`, placeholder: "Subcategoría (opcional)", maxlength: 40 });
    const suggList = h("div", { class: "ce-sugg-list" });
    const sameDelivery = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
    const paintSuggList = () => {
      const sg = suggestCatalogListing({
        name: r.name, description: r.description, category: r.category, subcategory: r.subcategory,
        kind: r.attributes?.kind, storeName: s.name, tagline: s.tagline,
        photoCount: (r.image_urls ?? []).length, shippable: r.attributes?.shippable,
      });
      const useBtn = (apply) => h("button", { class: "ghost ce-sugg-use", onclick: () => { apply(); syncBar(); paintSuggList(); } }, icon("check"), "Usar");
      const items = [];
      if (sg.title && sg.title !== r.name.trim()) items.push(h("div", { class: "ce-sugg" },
        h("div", { class: "ce-sugg-t" }, h("b", {}, "Título: "), h("span", {}, sg.title)),
        useBtn(() => {
          r.name = sg.title.slice(0, 80); nameEl.value = r.name;
          if (!r.skuTouched && skuEl) { r.sku = slugify(r.name).toUpperCase().slice(0, 32); skuEl.value = r.sku; }
          paintThumb();
        })));
      if (sg.category && sg.category !== r.category.trim()) items.push(h("div", { class: "ce-sugg" },
        h("div", { class: "ce-sugg-t" }, h("b", {}, "Categoría: "), h("span", {}, sg.category)),
        useBtn(() => { r.category = sg.category; catEl.value = sg.category; })));
      if (sg.subcategory && sg.subcategory !== r.subcategory.trim() && sg.subcategory !== r.category.trim()) items.push(h("div", { class: "ce-sugg" },
        h("div", { class: "ce-sugg-t" }, h("b", {}, "Subcategoría: "), h("span", {}, sg.subcategory)),
        useBtn(() => { r.subcategory = sg.subcategory; subEl.value = sg.subcategory; })));
      if (sg.delivery.length && !sameDelivery(sg.delivery, r.delivery_options)) items.push(h("div", { class: "ce-sugg" },
        h("div", { class: "ce-sugg-t" }, h("b", {}, "Entrega: "), h("span", {}, sg.delivery.map((d) => (d === "HOME" ? "a domicilio" : "punto medio")).join(" y "))),
        useBtn(() => { r.delivery_options = [...sg.delivery]; for (const [opt, cb] of delChecks) cb.checked = r.delivery_options.includes(opt); })));
      if (!sg.category && !r.category.trim()) items.push(h("p", { class: "ce-sugg-tip" }, "No clasificamos este artículo con certeza: elige su categoría a mano."));
      if (sg.tip) items.push(h("p", { class: "ce-sugg-tip" }, sg.tip));
      fill(suggList, items.length ? items : h("p", { class: "ce-sugg-tip" }, r.name.trim()
        ? "Todo lo que detectamos ya está en tu ficha: no hay sugerencias nuevas."
        : "Escribe al menos el nombre: de ahí salen las sugerencias."));
    };
    const codiaFicha = h("details", { class: "ce-codia" },
      h("summary", {}, icon("spark"), "Sugerencias para venderlo mejor"),
      h("p", { class: "ce-sugg-meta" }, "Sugerencias locales según lo que ya escribiste (sin IA generativa): úsalas, edítalas o ignóralas."),
      h("button", { class: "ghost ce-sugg-run", onclick: paintSuggList }, icon("pen"), "Sugerir"),
      suggList);
    // Ficha abierta: foto y video se montan siempre visibles dentro del editor
    // (el interior de .photo-ed/.video-ed es terreno de su CSS propio: aquí no se
    // toca ni el contenido ni la lógica de encuadre/subida).
    const more = h("div", { class: "more ce-more" },
      h("div", { class: "photo-ed" },
        h("button", { class: "pr-entry", onclick: e => openRoom(e.currentTarget) }, icon("image"), "Editar foto"),
        h("details", { class: "photo-adv" }, h("summary", {}, "Opciones avanzadas: enlace de la portada"),
          h("label", {}, h("span", {}, "Portada ", h("span", { class: "hint" }, "(enlace https: la primera foto de la galería)")), inp("image_url", { type: "url", placeholder: "https://…", inputmode: "url" }),
            err("image_url") && h("span", { id: errorId("image_url"), class: "field-error" }, err("image_url"))))),
      videoBlock);
    // PUNTO DE INTEGRACIÓN con el diálogo/gestos de foto (Codex): el atajo de la
    // fila es .photo-ia y su handler es esta función, openPhotoEd. Contrato: abre
    // la ficha de ESTE producto ({ stay } —sin robar foco—, .photo-ed queda dentro
    // de su .prow) y dispara la entrada de foto preexistente (.photo-ed .pr-entry
    // → openRoom). El diálogo y su interior no se conocen ni se tocan aquí: quién
    // lo reescriba puede recablear este handler, que es el único camino desde la
    // fila compacta. «Video» va igual: videoBtn + openVideoEd.
    const openPhotoEd = () => { (openEditor(r, { stay: true }) || rowInDom(r))?.querySelector(".photo-ed .pr-entry")?.click(); };
    const openVideoEd = () => openEditor(r, { block: ".video-ed", focus: ".video-ed .row button" });
    const photoIaBtn = h("button", { class: "ghost photo-ia", "aria-label": `Foto con IA de ${label}`, onclick: openPhotoEd }, icon("spark"), "Foto con IA");
    const videoBtn = h("button", { class: "ghost video-ia", "aria-label": `Video de ${label}`, onclick: openVideoEd }, icon("video"), "Video");
    const removeIt = () => {
      if (r.state === "added") rows.splice(rows.indexOf(r), 1); else r.state = "removed";
      if (editing === r) editing = null; // la ficha cerró: vuelve a la lista compacta
      render();
    };
    const removeBtn = h("button", { class: "ghost icon-only danger ce-del", "aria-label": `Quitar ${label}`, onclick: removeIt }, icon("trash"));
    const penBtn = h("button", { class: "ghost icon-only ce-pen", "aria-label": `Editar ${label}`, onclick: () => openEditor(r) }, icon("pen"));
    const bad = Object.keys(r.errors || {}).length;
    const stateCls = `${r.state === "added" ? " added" : ""}${removed ? " removed" : ""}`;
    // Ficha abierta (una sola a la vez): encabezado con volver + nombre, y todos los
    // campos de ESTE producto. Volver devuelve el foco al lápiz de esta fila.
    if (!removed && editing === r) return h("div", { class: `prow ce-row ce-edit ce-open${stateCls}`, onfocusin: () => vit.focus(live().indexOf(r)) },
      h("header", { class: "ce-head" },
        h("button", { class: "back ce-back", "aria-label": "Volver a la lista del catálogo", onclick: () => closeEditor(r) }, icon("back"), "Volver"),
        h("div", { class: "ce-title" }, r.name.trim() || label),
        removeBtn),
      h("div", { class: "ce-body" },
        thumb,
        h("div", { class: "ce-grid" },
          h("div", { class: "ce-f" }, nameEl,
            err("name") && h("span", { id: errorId("name"), class: "field-error" }, err("name"))),
          h("div", { class: "ce-f" }, h("div", { class: "input-affix" }, h("span", { class: "affix-mxn" }, "MXN"), inp("price", { "aria-label": `Precio de ${label} en pesos`, inputmode: "decimal", placeholder: "0.00" })),
            err("price") && h("span", { id: errorId("price"), class: "field-error" }, err("price"))),
          h("div", { class: "ce-f" }, skuEl,
            err("sku") && h("span", { id: errorId("sku"), class: "field-error" }, err("sku"))),
          h("div", { class: "ce-f" }, catEl),
          h("div", { class: "ce-f" }, subEl,
            err("subcategory") && h("span", { id: errorId("subcategory"), class: "field-error" }, err("subcategory")))),
        h("label", { class: "ce-desc" }, "Descripción", h("textarea", { rows: 2, maxlength: 600, oninput: (e) => { r.description = e.target.value; syncBar(); } }, r.description)),
        deliveryBlock,
        codiaFicha,
        more));
    // Producto quitado: fila compacta desvanecida con su aviso y el Deshacer a mano.
    if (removed) return h("div", { class: `prow ce-row${stateCls}`, onfocusin: () => vit.focus(live().indexOf(r)) },
      h("div", { class: "ce-sum" },
        thumb,
        h("div", { class: "ce-id" },
          h("strong", { class: "ce-name" }, r.name.trim() || "Sin nombre"),
          h("div", { class: "removed-note" }, "Se quitará de la tienda al guardar. Los pedidos anteriores la conservan.",
            h("button", { class: "ghost", onclick: () => { r.state = "same"; render(); list.children[rows.indexOf(r)]?.querySelector(".ce-pen")?.focus(); } }, icon("undo"), "Deshacer")))));
    // Lista compacta: miniatura, nombre, precio (MXN aparte) y el lápiz que abre la
    // ficha (único control con nombre accesible). Tocar la fila fuera de sus botones
    // también abre, como refuerzo táctil: nada que escribir aquí.
    return h("div", { class: `prow ce-row${stateCls}`, onfocusin: () => vit.focus(live().indexOf(r)) },
      h("div", { class: "ce-sum", onclick: (e) => { if (!e.target.closest("button")) openEditor(r); } },
        thumb,
        h("div", { class: "ce-id" },
          h("div", { class: "ce-line" },
            h("strong", { class: "ce-name" }, r.name.trim() || "Sin nombre"),
            h("span", { class: "ce-price" }, "$" + (r.price || "0.00"), h("span", { class: "ce-mxn" }, "MXN")),
            bad ? h("span", { class: "ce-flag" }, "Revisar") : null),
          h("div", { class: "media-cta" }, photoIaBtn, videoBtn)),
        h("div", { class: "ce-ops" }, penBtn, removeBtn)));
  }
  function render() {
    fill(list, rows.length ? rows.map(rowEl) : h("div", { class: "empty" }, icon("box", "lg"), h("b", {}, "Tu catálogo está vacío"), h("span", {}, "Agrega lo que vendes: aparece en tu sitio y en tu página de pedidos.")));
    const at = live().length;
    headCount.textContent = at === 1 ? "1 producto" : `${at} productos`; // cuenta lo que se venderá, sin los quitados
    syncBar();
  }
  // «Agregar» abre directo el editor de la ficha nueva: sin tocar el lápiz.
  const add = () => { const r = { sku: "", name: "", description: "", category: "", subcategory: "", price: "", image_url: "", image_urls: [], delivery_options: [], attributes: {}, video_url: null, orig: {}, state: "added", skuTouched: false }; rows.push(r); editing = r; render(); list.children[rows.length - 1]?.querySelector(".ce-edit input.name")?.focus(); };
  render();
  return h("section", {},
    h("div", { class: "section-head ce-top" },
      h("div", { class: "ce-heading" }, h("h2", {}, "Catálogo"), headCount),
      h("button", { class: "primary", onclick: add }, icon("plus"), "Agregar producto")),
    dl, list, savebar,
    // Carga por lote con fotos y opción de importar un CSV.
    catalogImportBlock({
      siteId: id,
      existingSkus: () => new Set(live().map((r) => r.sku.trim().toUpperCase())),
      dirtyCount: () => rows.filter(changed).length,
      reload: () => route("site", id, { tab: "catalog" }),
      api, h, fill, icon, toast, run, confirmDialog, fmtMoney,
      privateSku: CONFIG.seller_skus,
      uploadPhoto: CONFIG.catalog_batch ? (file) => uploadProductPhoto(id, file, file.name) : null,
      aiConfigured: () => Boolean(CONFIG.ai_editor?.configured),
    }),
  );
}

// ---- texts & style
function textsTab(ctx) {
  const { id, s } = ctx;
  const spec = structuredClone(s.spec);
  spec.contact ??= {};
  spec.faq ??= [];
  const bar = h("div", { class: "savebar", hidden: true }, h("span", {}, "Cambios sin guardar en textos y estilo"),
    h("div", { class: "row" }, h("button", { class: "ghost", onclick: () => { leaveGuard = null; route("site", id, { tab: "texts" }); } }, "Descartar"),
      h("button", { class: "primary", onclick: run(async () => {
        if (spec.accent && !/^#[0-9a-fA-F]{6}$/.test(spec.accent)) { toast("El color debe tener la forma #rrggbb", "error"); accentHex.focus(); return; }
        await api("POST", `/v1/sites/${id}/spec`, { ...spec, faq: spec.faq.filter((f) => f.q.trim() || f.a.trim()) });
        leaveGuard = null;
        toast("Textos guardados en el borrador. Genera una vista previa para verlos.");
        route("site", id, { tab: "texts" });
      }) }, icon("check"), "Guardar textos")));
  const mark = () => { bar.hidden = false; leaveGuard = askLeave; };
  const field = (label, key, attrs = {}, area = false) => {
    const ks = key.split(".");
    const get = () => ks.reduce((o, k) => o?.[k], spec) ?? "";
    const set = (v) => { let o = spec; for (const k of ks.slice(0, -1)) o = o[k] ??= {}; o[ks.at(-1)] = v; };
    const el = area ? h("textarea", { ...attrs, oninput: (e) => { set(e.target.value); mark(); } }, get()) : h("input", { ...attrs, value: get(), oninput: (e) => { set(e.target.value); mark(); } });
    return h("label", {}, label, el);
  };
  const faqList = h("div", { style: "display:grid;gap:8px" });
  const renderFaq = () => fill(faqList, spec.faq.map((f, i) => h("div", { class: "faq-row" },
    h("input", { "aria-label": `Pregunta ${i + 1}`, placeholder: "Pregunta", value: f.q, maxlength: 160, oninput: (e) => { f.q = e.target.value; mark(); } }),
    h("textarea", { "aria-label": `Respuesta ${i + 1}`, placeholder: "Respuesta", maxlength: 600, oninput: (e) => { f.a = e.target.value; mark(); } }, f.a),
    h("div", { class: "ops" }, h("button", { class: "ghost icon-only danger", "aria-label": `Quitar pregunta ${i + 1}`, onclick: () => { spec.faq.splice(i, 1); renderFaq(); mark(); } }, icon("trash"))))),
    spec.faq.length ? null : h("p", { class: "meta", style: "margin:0" }, "Sin preguntas frecuentes."));
  renderFaq();
  const accentHex = h("input", { value: spec.accent || "", placeholder: "El del estilo", pattern: "#[0-9a-fA-F]{6}", "aria-label": "Color en hexadecimal" });
  const accentPick = h("input", { type: "color", value: spec.accent || "#0e5e55", "aria-label": "Color de acento", oninput: (e) => { spec.accent = e.target.value; accentHex.value = e.target.value; mark(); } });
  accentHex.addEventListener("input", (e) => { const v = e.target.value.trim(); spec.accent = v || null; if (/^#[0-9a-fA-F]{6}$/.test(v)) accentPick.value = v; mark(); });
  return h("section", {},
    h("div", { class: "section-head" }, h("div", {}, h("h2", {}, "Textos y estilo"), h("p", {}, "Lo que tus clientes leen en tu sitio. Se guarda en el borrador; tu sitio en línea no cambia hasta que publiques."))),
    h("div", { class: "texts" },
      h("section", {},
        field("Nombre del negocio", "name", { maxlength: 60, required: true }),
        field("Frase", "tagline", { maxlength: 160, placeholder: "Lo que te hace especial, en una línea" }),
        field("Sobre nosotros", "about", { maxlength: 800, rows: 5 }, true),
        // WhatsApp, teléfono y correo viven en el Perfil del editor
        // (botón «Perfil» de Mi Tienda): pedido de Diego, 15-12-2026. Aquí
        // sólo queda la dirección de entrega.
        h("div", { class: "fields" }, field("Dirección", "contact.address", { maxlength: 160 }))),
      h("section", {},
        h("div", {}, h("div", { class: "eyebrow", style: "margin-bottom:8px" }, "Estilo del sitio"),
          h("div", { class: "swatches", role: "radiogroup", "aria-label": "Estilo del sitio" }, Object.entries(THEMES).map(([v, l]) => h("label", {}, h("input", { type: "radio", name: "theme-pick", value: v, checked: spec.theme === v, onchange: () => { spec.theme = v; mark(); } }), l)))),
        h("label", {}, "Color de acento", h("div", { class: "color-field" }, accentPick, accentHex)),
        h("div", { style: "display:grid;gap:8px" }, h("div", { class: "spread" }, h("div", { class: "eyebrow" }, "Preguntas frecuentes"),
          h("button", { class: "ghost", onclick: () => { if (spec.faq.length >= 12) return toast("Máximo 12 preguntas", "error"); spec.faq.push({ q: "", a: "" }); renderFaq(); mark(); faqList.querySelector(".faq-row:last-child input")?.focus(); } }, icon("plus"), "Agregar pregunta")), faqList))),
    bar);
}

// ---- versions
async function publishVersion(ctx, v) {
  const n = versionNumber(v);
  const ok = await confirmDialog({ title: `¿Publicar la versión ${n}?`, body: `Tu sitio en línea pasará a mostrar esta versión${ctx.s.published_version ? ` en lugar de la versión ${ctx.s.published_version}` : ""}. Podrás volver a la anterior cuando quieras.`, confirm: `Publicar versión ${n}` });
  if (!ok) return;
  try {
    await api("POST", `/v1/sites/${ctx.id}/publish`, { version_id: v.id });
    toast(`v${n} publicada`);
    route("site", ctx.id);
  } catch (err) { toast(err.message, "error"); }
}
/** Historial (punto 19): el cuerpo del diálogo «Historial». Español sencillo: copias,
 *  cuál ven tus clientes, ver, publicar o recuperar — siempre con decisión del usuario.
 *  Sin «inmutable», destino de hosting, milisegundos ni huellas internas. */
function historialBody(ctx) {
  const { id, versions } = ctx;
  const guardar = run(async () => {
    const v = await api("POST", `/v1/sites/${id}/versions`);
    openPreview(v.preview_url);
    previewToast(v);
    route("site", id);
  });
  const nueva = h("button", { class: "primary", onclick: guardar }, icon("eye", "sm"), "Guardar copia nueva");
  if (!versions.length) return h("div", { class: "empty" }, icon("layers", "lg"),
    h("b", {}, "Aún no hay copias"),
    h("span", {}, "Cuando generes una vista previa se guarda una copia que puedes revisar y publicar cuando quieras."),
    nueva);
  return h("div", {},
    h("div", { class: "actions", style: "justify-content:flex-start" }, nueva),
    h("ol", { class: "vlist" }, versions.map((v) => {
      const isPending = ctx.pending?.id === v.id;
      const tag = v.live ? h("span", { class: "chip live" }, "En línea")
        : isPending ? h("span", { class: "chip warn" }, "Lista para revisar")
        : v.deploys ? h("span", { class: "chip" }, "Estuvo en línea") : h("span", { class: "chip" }, "Sin publicar");
      const n = versionNumber(v);
      return h("li", { class: `vitem ${v.live ? "live" : ""} ${ctx.highlight === n ? "fresh" : ""}` },
        h("span", { class: "dot", "aria-hidden": "true" }),
        h("div", { style: "display:grid;gap:4px;min-width:0" },
          h("div", { class: "title" }, h("b", {}, `Copia ${n}`), tag),
          h("div", { class: "meta" }, "Guardada ", when(v.created_at))),
        h("div", { class: "ops" },
          h("button", { class: "ghost", onclick: run(async () => { const pl = await api("POST", `/v1/sites/${id}/versions/${v.id}/preview`); openPreview(pl.preview_url); }) }, icon("ext"), "Ver"),
          !v.live && !v.deploys && h("button", { class: isPending ? "primary" : "ghost", onclick: () => publishVersion(ctx, v) }, icon("publish"), "Publicar"),
          !v.live && v.deploys > 0 && h("button", { class: "ghost", onclick: async () => {
            const ok = await confirmDialog({ title: `¿Recuperar la copia ${n}?`, body: `Tu tienda en línea dejará de mostrar la copia ${ctx.s.published_version} y volverá a la ${n}, tal como estuvo publicada.`, confirm: `Recuperar la copia ${n}` });
            if (!ok) return;
            try { await api("POST", `/v1/sites/${id}/rollback`, { version_id: v.id }); toast(`De vuelta a la copia ${n}`); route("site", id); } catch (err) { toast(err.message, "error"); }
          } }, icon("rollback"), "Recuperar")));
    })));
}

// ---- inventory proposals: an agent proposes, the merchant approves the exact parameters.
// The approval sends back the params_hash the merchant saw; the server refuses anything else.
const INV_STATUS = { PENDING: ["Por aprobar", "warn"], APPROVED: ["Aprobado", "ok"], REJECTED: ["Rechazado", ""], EXPIRED: ["Venció", ""] };
const INV_REASON = { RESTOCK: "Resurtido", ADJUSTMENT: "Ajuste" };
const signed = (n) => (n > 0 ? "+" : "") + n;
function inventoryApprovals(id) {
  const box = h("section", { class: "inv-approvals", "aria-labelledby": "inv-ap-t" });
  async function load() {
    let list = [];
    try { list = (await api("GET", `/v1/sites/${id}/inventory/proposals?limit=20`)).proposals; } catch (err) { box.hidden = true; return; }
    // Sin propuestas no se muestra nada: la sección calla cuando está vacía.
    if (!list.length) { box.hidden = true; return; }
    box.hidden = false;
    const pending = list.filter((p) => p.status === "PENDING");
    const decided = list.filter((p) => p.status !== "PENDING").slice(0, 5);
    fill(box,
      h("div", { class: "section-head" }, h("div", {}, h("h3", { id: "inv-ap-t" }, "Inventario por aprobar"),
        h("p", { class: "meta" }, "Los agentes proponen; nada cambia en tu existencia hasta que apruebes. Si el stock se movió desde la propuesta, la aprobación se rechaza sola.")),
        h("button", { class: "ghost", onclick: run(load) }, icon("undo", "sm"), "Actualizar")),
      pending.length ? h("ul", { class: "inv-list" }, pending.map(item)) : h("p", { class: "meta" }, "No hay ajustes pendientes."),
      decided.length ? h("details", {}, h("summary", {}, `Decididos recientemente (${decided.length})`), h("ul", { class: "inv-list" }, decided.map(item))) : null);
  }
  function item(p) {
    const [label, tone] = INV_STATUS[p.status] || [p.status, ""];
    const out = h("div", { class: "inv-out" });
    const decide = (decision) => run(async () => {
      if (decision === "APPROVE") {
        const yes = await confirmDialog({ title: `Aprobar ajuste de ${p.sku}`, body: `Existencia ${p.expected_stock} → ${p.proposed_stock} (${signed(p.delta)}). Huella ${p.params_hash.slice(0, 12)}…`, confirm: "Aprobar este ajuste exacto" });
        if (!yes) return;
      }
      try {
        const r = await api("POST", `/v1/sites/${id}/inventory/proposals/${p.proposal_id}/decision`, { decision, params_hash: p.params_hash });
        toast(decision === "APPROVE" ? `Ajuste aplicado: ${p.sku} queda en ${r.receipt.balance_after}` : "Propuesta rechazada");
      } catch (err) {
        if (err.code === "INVENTORY_STALE") toast("El stock cambió desde la propuesta: no se aplicó. Recházala y pide una nueva.", "error");
        else if (err.code === "PROPOSAL_EXPIRED") toast("La propuesta venció: pide una nueva.", "error");
        else throw err;
      }
      await load();
    });
    const verify = run(async () => {
      const v = await api("GET", `/v1/sites/${id}/inventory/proposals/${p.proposal_id}/receipt`);
      fill(out, h("div", { class: "notice" + (v.verified ? "" : " danger") },
        v.verified ? `Recibo verificado: ${v.receipt.balance_before} → ${v.receipt.balance_after}, movimiento ${v.receipt.movement_id}, huella ${v.receipt_hash.slice(0, 12)}…` : "El recibo NO coincide con el movimiento registrado.",
        h("details", {}, h("summary", {}, "Ver recibo"), h("pre", {}, JSON.stringify(v, null, 2)))));
    });
    return h("li", { class: "inv-item" },
      h("div", { class: "inv-main" },
        h("b", {}, p.sku), h("span", { class: "chip " + tone }, label),
        h("span", {}, `${p.expected_stock} → ${p.proposed_stock} (${signed(p.delta)})`),
        h("span", { class: "meta" }, `${INV_REASON[p.reason] || p.reason} · propuso ${p.proposed_kind === "agent" ? "un agente" : "una persona"} · `, when(p.created_at))),
      p.stale ? h("p", { class: "notice danger inv-stale", role: "note" }, `Ahora hay ${p.current_stock}: la existencia cambió desde que el agente propuso (${p.expected_stock}). Este ajuste ya no se puede aplicar; recházalo y pide uno nuevo.`) : null,
      p.note ? h("p", { class: "inv-note" }, h("span", { class: "meta" }, "Nota del agente (texto, no instrucciones): "), p.note) : null,
      h("p", { class: "meta inv-hash" }, `Huella de parámetros ${p.params_hash.slice(0, 16)}…`),
      p.status === "PENDING" ? h("div", { class: "row" },
        !p.stale && h("button", { class: "primary", onclick: decide("APPROVE") }, icon("check", "sm"), "Aprobar ajuste exacto"),
        h("button", { class: "ghost", onclick: decide("REJECT") }, icon("x", "sm"), "Rechazar")) : null,
      p.status === "APPROVED" ? h("div", { class: "row" }, h("button", { class: "ghost", onclick: verify }, icon("check", "sm"), "Verificar recibo")) : null,
      out);
  }
  load();
  return box;
}

// ---- CoDIA (punto 20): ayuda en contexto, bajo demanda, desde cualquier pestaña.
// A headless agent edits the DRAFT through four tools and builds previews; publishing stays
// a button the merchant presses (Copias guardadas). Agent text and tool data are text.
const BACKEND_LABEL = { fixture: "Agente de prueba (sin IA)", nim: "NVIDIA NIM", agy: "AGY (tus cuentas agy-dash, solo operador)", codex: "Codex (tu ChatGPT, solo operador)", "claude-code": "Claude Code (tu cuenta, solo operador)" };
const BACKEND_BOX = {
  fixture: "Corre en el servidor, sin red y sin IA: siempre hace lo mismo.",
  nim: "El modelo corre en NVIDIA; las herramientas corren aquí, en el servidor.",
  agy: "Antigravity CLI aislado por cuenta agy-dash con las herramientas MCP de ISyMarket únicamente.",
  codex: "CLI oficial con tu sesión, sandbox de solo lectura y sin shell. Sólo ve estas cuatro herramientas.",
  "claude-code": "CLI oficial con tu sesión, sin herramientas propias. Sólo ve estas cuatro herramientas.",
};
const SESSION = { RUNNING: ["Trabajando", "warn"], DONE: ["Terminó", "ok"], FAILED: ["Falló", "danger"], CANCELLED: ["Detenido", ""] };
const FIELD = { name: "nombre", tagline: "frase", about: "sobre nosotros", faq: "preguntas frecuentes", contact: "contacto", theme: "estilo", accent: "color" };
const parseMaybe = (v) => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } };
const PROGRESSIVE = { Leyó: "Leyendo", Editó: "Editando", Actualizó: "Actualizando", Generó: "Generando" };
/** Ejemplos breves según la pestaña desde donde se abrió CoDIA. */
const CODIA_EJEMPLO = {
  catalog: "Ej.: «agrega un producto llamado Café de olla en $45 y prepara la vista previa».",
  texts: "Ej.: «escribe una frase más cálida y agrega una pregunta frecuente sobre horarios».",
  till: "Ej.: «actualiza los precios del catálogo y prepara la vista previa».",
  clientela: "Ej.: «revisa mi tienda y mejora los textos del catálogo».",
  ledger: "Ej.: «revisa mi tienda y mejora los textos».",
};

async function codiaPanel(ctx, hooks) {
  const { id } = ctx;
  let backends = [];
  try { backends = (await api("GET", "/v1/agent/backends")).backends; } catch {}
  const sessions = await api("GET", `/v1/sites/${id}/agent-sessions`).catch(() => []);
  const head = h("div", { class: "section-head" }, h("div", {}, h("h2", { id: "codia-t" }, "CoDIA"), h("p", {}, backends.length
    ? "Pídele cambios con tus palabras: CoDIA edita tu borrador y prepara una vista previa. Publicar sigue siendo tu decisión."
    : "¿Qué hacemos? Puedo abrir la caja, ayudarte a agregar un producto o llevarte a tu perfil.")));
  // Sin agente configurado no se promete edición: sólo se escucha un pedido
  // sencillo (texto o dictado), se guía a un toque y no se guarda nada sin
  // confirmación. Sin selector de motor ni textos de operadores.
  if (!backends.length) {
    const log = h("div", { class: "chat codia-chat", role: "log", "aria-live": "polite", "aria-label": "Respuestas de CoDIA" });
    const say = (msg) => { log.append(h("div", { class: "msg-agent" }, msg)); log.scrollTop = log.scrollHeight; };
    const input = h("input", { type: "text", maxlength: "140", "aria-label": "Pídele algo sencillo a CoDIA", placeholder: "Ej.: agregar un producto", enterkeyhint: "go" });
    const pedir = run(async () => {
      const t = input.value.trim().toLowerCase();
      if (!t) { say("Escribe o dicta tu pedido. Puedo llevarte a: agregar un producto, editar tu perfil, abrir la caja, cambiar tus textos o ver tus copias."); input.focus(); return; }
      input.value = "";
      const PEDIDOS = [
        [/(agreg|a[ñn]ad|alta|nuev|subir).{0,15}(producto|art[ií]culo)|^Producto$/, () => { say("Vamos a tu Catálogo; te dejo la fila nueva lista para escribir."); hooks.goAddProduct(); }],
        [/(perfil|foto|logo|portada|avatar|imagen)/, () => { say("Abro tu Perfil en otra pestaña: ahí cambias fotos, nombre y datos."); hooks.openProfile(); }],
        [/(caja|cobrar|cobro|codi|vender|venta|ticket)/, () => { say("Abro tu Caja: cobrar, anotar una venta o pedir el pago por CoDi."); hooks.goTab("till"); }],
        [/(texto|frase|historia|estilo|color|pregunta)/, () => { say("Abro tus Textos y estilo: frase, historia, preguntas y colores."); hooks.goTab("texts"); }],
        [/(copia|versi[oó]n|historial|publica|vista previa|previsualiza)/, () => { say("Abro tu Historial de copias: ver, publicar o recuperar una siempre pasa por ti."); hooks.openCopies(); }],
      ];
      const hit = PEDIDOS.find(([re]) => re.test(t));
      if (hit) hit[1]();
      else say("Eso todavía no lo entiendo. Dime algo sencillo como «agregar un producto», «editar perfil» o «abrir caja», o usa los botones de abajo.");
    });
    // preventDefault: sin él, cerrar el diálogo durante el keydown devuelve el
    // foco al botón «Pídele a CoDIA» y la acción por defecto del Enter lo
    // vuelve a activar, abriendo un segundo diálogo encima.
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); pedir(); } });
    const send = h("button", { class: "primary", onclick: pedir }, icon("arrow"), "Ir");
    // Dictado, sólo si el navegador lo permite: llena el mismo pedido con tu voz.
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    let rec = null;
    const mic = SR ? h("button", { class: "ghost", "aria-label": "Dictar el pedido", onclick: () => {
      if (rec) { rec.stop(); return; }
      try {
        rec = new SR();
        rec.lang = "es-MX"; rec.interimResults = false; rec.maxAlternatives = 1;
        rec.onresult = (e) => { const txt = e.results[0][0].transcript; if (txt) { input.value = txt; pedir(); } };
        rec.onend = () => { rec = null; mic.classList.remove("listening"); };
        rec.onerror = rec.onend;
        mic.classList.add("listening");
        rec.start();
      } catch (err) { rec = null; mic.classList.remove("listening"); toast("No pude usar el micrófono: " + err.message, "error"); }
    } }, icon("mic")) : null;
    const accesos = [
      [icon("box", "sm"), "Agregar un producto", () => { say("Vamos a tu Catálogo; te dejo la fila nueva lista."); hooks.goAddProduct(); }],
      [icon("image", "sm"), "Perfil y fotos", () => { say("Abro tu Perfil en otra pestaña."); hooks.openProfile(); }],
      [icon("qr", "sm"), "Caja", () => { say("Abro tu Caja."); hooks.goTab("till"); }],
      [icon("layers", "sm"), "Copias", () => { say("Abro tu Historial de copias."); hooks.openCopies(); }],
    ];
    return { el: h("section", { class: "workbench codia-local" }, head,
      h("div", { class: "codia-local-box" },
        log,
        h("div", { class: "composer" }, input, h("div", { class: "bar" }, mic, send)),
        h("div", { class: "actions codia-quick" }, accesos.map(([ic, label, fn]) => h("button", { class: "ghost", onclick: fn }, ic, label)))),
      inventoryApprovals(id)), dispose: () => {} };
  }

  const chat = h("div", { class: "chat", role: "log", "aria-live": "polite", "aria-label": "Conversación con el agente" });
  const sel = h("select", { "aria-label": "Motor del agente" }, backends.map((b) => h("option", { value: b.id }, `${BACKEND_LABEL[b.id] || b.id} · ${b.model}`)));
  const placeholderText = CODIA_EJEMPLO[siteTab] || CODIA_EJEMPLO.catalog;
  const task = h("textarea", { rows: "3", maxlength: "2000", "aria-label": "Instrucción para CoDIA", placeholder: placeholderText });
  const send = h("button", { class: "primary", onclick: run(async () => {
    if (task.value.trim().length < 5) { toast("Escribe una instrucción un poco más larga", "error"); task.focus(); return; }
    const s = await api("POST", `/v1/sites/${id}/agent-sessions`, { backend: sel.value, task: task.value });
    task.value = "";
    sessions.unshift(s);
    await follow(s.id);
  }) }, icon("arrow"), "Poner a trabajar al agente");
  task.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send.click(); });
  const statusLine = h("div", { class: "status-line" });
  const boxNote = h("p", { class: "meta", style: "margin:0" });
  const syncBox = () => (boxNote.textContent = BACKEND_BOX[sel.value] || "");
  sel.addEventListener("change", syncBox); syncBox();
  const hist = h("div", { class: "hist" });
  const side = h("aside", { class: "side" },
    h("section", {}, h("div", { class: "eyebrow" }, "Lo que puede hacer"),
      h("ul", {}, ["Leer tu sitio", "Editar textos y preguntas", "Editar el catálogo", "Generar una vista previa"].map((t) => h("li", {}, icon("check", "sm"), t)),
        h("li", { class: "no" }, icon("x", "sm"), "Publicar ni cobrar"))),
    h("section", {}, h("div", { class: "eyebrow" }, "Dónde corre"), boxNote),
    h("section", {}, h("div", { class: "eyebrow" }, "Sesiones"), hist));

  // --- rendering of one session's events
  let after = 0, following = null, acts = null, pendingActs = [];
  const versionButtons = (r) => h("div", { class: "result-actions" },
    h("button", { onclick: run(async () => { const pl = await api("POST", `/v1/sites/${id}/versions/${r.version_id}/preview`); openPreview(pl.preview_url); }) }, icon("ext", "sm"), `Ver versión ${r.version}`),
    h("button", { class: "ghost", onclick: hooks.openCopies }, "Ir a Historial"));
  const describe = (name, args, res) => {
    const err = res && typeof res === "object" && res.error;
    if (err) return { ok: false, title: name === "site_publish" ? "Intentó publicar: rechazado" : `Intentó «${name}»: rechazado`, detail: name === "site_publish" ? "El agente no puede publicar. Eso sólo lo haces tú." : String(err.message || err.code || err) };
    switch (name) {
      case "site_get": return { ok: true, title: "Leyó tu sitio" };
      case "site_update_spec": { const ks = Object.keys(args?.patch || {}); return { ok: true, title: "Editó textos" + (ks.length ? ": " + ks.map((k) => FIELD[k] || k).join(", ") : "") }; }
      case "site_set_products": return { ok: true, title: "Actualizó el catálogo" + (res?.active_products ? ` (${res.active_products} productos)` : "") };
      case "site_build_preview": return { ok: true, title: res?.version ? `Generó la versión ${res.version}` : "Generó una vista previa", extra: res?.version_id ? versionButtons(res) : null };
      case "inventory.propose_adjustment": case "inventory_propose_adjustment": return { ok: true, title: res?.sku ? `Propuso ajustar ${res.sku}: ${res.expected_stock} → ${res.proposed_stock}` : "Propuso un ajuste de inventario", detail: "Espera tu aprobación en «Inventario por aprobar»." };
      default: return { ok: true, title: `Usó «${name}»` };
    }
  };
  const ensureActs = () => { if (!acts) { acts = h("div", { class: "acts" }); chat.append(acts); } return acts; };
  function addEvent(e) {
    if (e.kind === "text") { acts = null; chat.append(h("div", { class: "msg-agent" }, e.data.text)); }
    else if (e.kind === "tool_call") {
      const title = describe(e.data.name, e.data.arguments, null).title.replace(/^(Leyó|Editó|Actualizó|Generó)/, (m) => PROGRESSIVE[m]);
      const item = h("div", { class: "act" }, h("span", { class: "ico" }, icon("clock")), h("div", { class: "what" }, h("b", {}, title)));
      ensureActs().append(item);
      pendingActs.push({ item, name: e.data.name, args: e.data.arguments });
    } else if (e.kind === "tool_result") {
      const p = pendingActs.shift();
      const res = parseMaybe(e.data.result);
      const d = describe(e.data.name || p?.name || "", p?.args, res);
      const item = h("div", { class: "act " + (d.ok ? "done" : "err") }, h("span", { class: "ico" }, icon(d.ok ? "check" : "x")),
        h("div", { class: "what" }, h("b", {}, d.title), d.detail && h("span", { class: "meta" }, d.detail), d.extra,
          h("details", {}, h("summary", {}, "Ver datos"), h("pre", {}, JSON.stringify({ argumentos: p?.args ?? {}, resultado: res }, null, 2)))));
      if (p) p.item.replaceWith(item); else ensureActs().append(item);
    } else if (e.kind === "error") { acts = null; chat.append(h("div", { class: "act err" }, h("span", { class: "ico" }, icon("alert")), h("div", { class: "what" }, h("b", {}, "Error"), h("span", { class: "meta" }, e.data.message)))); }
  }
  let timer = null;
  cleanup.push(() => clearTimeout(timer));
  async function follow(sid) {
    clearTimeout(timer);
    if (sid !== following) { following = sid; after = 0; acts = null; pendingActs = []; }
    const s = await api("GET", `/v1/agent-sessions/${sid}?after=${after}`);
    if (after === 0) fill(chat, h("div", { class: "msg-user" }, s.task));
    for (const e of s.events) { after = e.seq; addEvent(e); }
    const i = sessions.findIndex((x) => x.id === sid); if (i >= 0) sessions[i] = { ...sessions[i], status: s.status };
    renderHist();
    const [label, tone] = SESSION[s.status] || [s.status, ""];
    const running = s.status === "RUNNING";
    fill(statusLine, h("span", { class: "chip " + tone }, label), running && h("span", { class: "typing", role: "img", "aria-label": "trabajando" }, h("i"), h("i"), h("i")),
      h("span", {}, `${BACKEND_LABEL[s.backend] || s.backend} · ${s.tool_calls} ${s.tool_calls === 1 ? "acción" : "acciones"}`),
      running && h("button", { class: "ghost", onclick: run(async () => { await api("POST", `/v1/agent-sessions/${sid}/cancel`); await follow(sid); }) }, icon("stop", "sm"), "Detener"),
      s.status === "DONE" && h("button", { class: "ghost", onclick: hooks.openCopies }, "Ir a Historial"));
    send.disabled = running;
    chat.scrollTop = chat.scrollHeight;
    if (running) timer = setTimeout(() => { if (chat.isConnected && following === sid) follow(sid).catch(() => {}); }, 1000);
  }
  function renderHist() {
    fill(hist, sessions.length ? sessions.slice(0, 6).map((x) => h("button", { class: "ghost", "aria-current": String(x.id === following), onclick: () => follow(x.id) }, h("span", {}, x.task), h("span", { class: "chip " + (SESSION[x.status]?.[1] || "") }, SESSION[x.status]?.[0] || x.status)))
      : h("span", { class: "meta" }, "Aún no hay sesiones."));
  }
  renderHist();
  if (sessions[0]) await follow(sessions[0].id);
  else chat.append(h("div", { class: "empty" }, icon("bot", "lg"), h("b", {}, "Pídele algo a CoDIA"), h("span", {}, placeholderText)));
  return { el: h("section", { class: "workbench" }, head, inventoryApprovals(id),
    h("div", { class: "workshop" },
      h("div", {}, chat, statusLine, h("div", { class: "composer" }, task, h("div", { class: "bar" }, sel, send))),
      side)), dispose: () => clearTimeout(timer) };
}

// ---- counter (caja) & orders
function tillTab(ctx) {
  const { id, s, orders } = ctx;
  const ticket = new Map();
  const off = CONFIG.payments_mode === "off";
  const amount = h("input", { type: "number", step: "0.01", min: "1", placeholder: "0.00", inputmode: "decimal", "aria-label": "Monto libre en pesos" });
  const concept = h("input", { placeholder: "Concepto (opcional)", "aria-label": "Concepto", maxlength: 30 });
  const phone = h("input", { placeholder: "Celular a 10 dígitos", inputmode: "numeric", maxlength: 10, "aria-label": "Celular del cliente" });
  // Libreta: la venta puede ir a una clienta (historial y, si no se cobra, fiado con fecha).
  // Con CLIENTELA_ACTIVA apagada no se muestra selector ni «Anotar en su cuenta» y el
  // pedido va sin clienta: la libreta y sus saldos no se tocan, sólo dejan de ofrecerse.
  const clientSel = h("select", { "aria-label": "¿A quién le anotas la venta?" });
  const dueDate = h("input", { type: "date", "aria-label": "Fecha prometida para pagar (opcional)" });
  const fiadoRow = h("div", { class: "till-fiado", hidden: "" },
    h("label", {}, "Fecha prometida", dueDate),
    h("button", { class: "cajanota", onclick: run(async () => {
      if (!clientSel.value) { toast("Elige a la clienta de la lista", "error"); return; }
      const body = ticket.size ? { items: [...ticket].map(([sku, qty]) => ({ sku, qty })), concept: concept.value, customer_id: clientSel.value, ...(dueDate.value ? { due_at: dueDate.value } : {}) }
        : { amount_cents: Math.round(Number(amount.value) * 100), concept: concept.value, customer_id: clientSel.value, ...(dueDate.value ? { due_at: dueDate.value } : {}) };
      if (!ticket.size && !(body.amount_cents >= 100)) { toast("Agrega productos o escribe un monto de al menos $1", "error"); return; }
      const o = await api("POST", `/v1/sites/${id}/pos-orders`, body);
      toast(`Anotado en la libreta de ${clientSel.selectedOptions[0].textContent}. Nada se cobró.`);
      clearTicket();
      showNote(o.order);
    }) }, icon("pen", "sm"), "Anotar en su cuenta"));
  const chargeNow = (o) => run(async () => showSale(await api("POST", `/v1/orders/${o.id}/pay`, { method: "QR" })))();
  const showNote = (o) => fill(sale, h("div", { class: "ticket" },
    h("div", { class: "spread" }, state(o.status), money(o.balance_cents)),
    h("p", { class: "meta" }, "Ya está en su libreta. Nada se cobró."),
    h("div", { class: "row" },
      CLIENTELA_ACTIVA ? h("button", { onclick: () => route("site", id, { tab: "clientela" }) }, "Ver su libreta") : null,
      h("button", { class: "ghost", onclick: () => chargeNow(o) }, icon("qr", "sm"), "Cobrar ahora"))));
  const clearTicket = () => { ticket.clear(); amount.value = ""; paint(); };
  clientSel.append(h("option", { value: "" }, "Sin clienta — venta de mostrador"));
  if (CLIENTELA_ACTIVA) api("GET", `/v1/sites/${id}/customers`).then((r) => r.customers || []).then((cs) => {
    for (const c of cs) clientSel.append(h("option", { value: c.id }, c.display_name));
    clientSel.append(h("option", { value: "__new" }, "+ Nueva clienta…"));
  }).catch(() => {});
  clientSel.addEventListener("change", () => {
    if (clientSel.value === "__new") { route("site", id, { tab: "clientela" }); return; }
    fiadoRow.hidden = !clientSel.value;
    paint();
  });
  const lines = h("div", { class: "lines" });
  const total = h("div", { class: "total" }, fmtMoney(0));
  const sale = h("div");
  const chargeButtons = [];
  const sum = () => [...ticket].reduce((t, [sku, q]) => t + q * (s.products.find((p) => p.sku === sku)?.price_cents || 0), 0);
  const paint = () => {
    fill(lines, [...ticket].map(([sku, q]) => { const p = s.products.find((x) => x.sku === sku); return h("div", {}, h("span", {}, `${q} × ${p.name}`), h("span", { class: "row" }, money(q * p.price_cents), h("button", { class: "ghost icon-only", "aria-label": `Quitar un ${p.name}`, onclick: () => { q > 1 ? ticket.set(sku, q - 1) : ticket.delete(sku); paint(); } }, icon("x", "sm")))); }),
      ticket.size ? null : h("span", { class: "meta" }, "Toca productos o escribe un monto libre."));
    total.textContent = fmtMoney(ticket.size ? sum() : Math.round(Number(amount.value || 0) * 100));
    amount.disabled = ticket.size > 0;
  };
  amount.addEventListener("input", paint);
  const charge = (method) => run(async () => {
    if (method === "PN" && !/^\d{10}$/.test(phone.value.replace(/\D/g, ""))) { toast("Escribe un celular de 10 dígitos", "error"); return; }
    chargeButtons.forEach((button) => { button.disabled = true; });
    try {
      const fiado = CLIENTELA_ACTIVA && clientSel.value ? { customer_id: clientSel.value, ...(dueDate.value ? { due_at: dueDate.value } : {}) } : {};
      const body = ticket.size ? { items: [...ticket].map(([sku, qty]) => ({ sku, qty })), concept: concept.value, ...fiado } : { amount_cents: Math.round(Number(amount.value) * 100), concept: concept.value, ...fiado };
      if (!ticket.size && !(body.amount_cents >= 100)) { toast("Agrega productos o escribe un monto de al menos $1", "error"); return; }
      const o = await api("POST", `/v1/sites/${id}/pos-orders`, body);
      clearTicket();
      const payment = method === "PN" ? { method, phone_number: phone.value.replace(/\D/g, "") } : { method };
      const requestPayment = async () => showSale(await api("POST", `/v1/orders/${o.order.id}/pay`, payment));
      try {
        await requestPayment();
      } catch (err) {
        const offerQr = method === "LINK" && ["LINK_LIMITED", "LINK_PAUSED"].includes(err.code);
        fill(sale, h("div", { class: "ticket" }, money(o.order.total_cents),
          offerQr
            ? h("button", { onclick: () => chargeNow(o.order) }, "Cobrar este pedido con QR CoDi")
            : h("button", { onclick: run(requestPayment) }, "Reintentar cobro del pedido")));
        throw err;
      }
    } finally { chargeButtons.forEach((button) => { button.disabled = false; }); }
  });
  const showSale = (o) => {
    const p = o.payment || {};
    const qr = normalizeQrImage(p.qr_image);
    const open = o.status === "OPEN";
    fill(sale, h("div", { class: "ticket", style: "margin-top:16px" },
      // Paso 3, sólo en su momento: mientras el pedido esté abierto se espera a Pey;
      // al confirmarse, el estado y la línea del check lo dicen sin repetir título.
      open ? h("span", { class: "eyebrow" }, p.live ? "3 · Espera la confirmación de Pey" : "3 · Simula el pago sin mover dinero") : null,
      h("div", { class: "spread" }, state(o.status), money(o.total_cents)),
      qr && open ? h("img", { class: "qr", src: qr, alt: "QR CoDi" }) : null,
      qr && open && p.live ? h("p", { class: "meta", style: "margin:0" }, "Tu cliente escanea el código y autoriza en la app de su banco. Nada está pagado hasta que Pey lo confirme.") : null,
      p.method === "PN" && open && p.live ? h("p", { class: "meta", style: "margin:0" }, "Se envió la solicitud CoDi al celular del cliente. Sigue pendiente hasta que Pey lo confirme.") : null,
      p.method === "LINK" && open ? h("p", { class: "meta", style: "margin:0" }, "Link de pago con tarjeta: ", p.link_url) : null,
      o.status === "PAID" ? h("p", { class: "row", style: "margin:0;font-weight:600" }, icon("check"), p.live ? "Pago confirmado por Pey" : "Pago simulado · modo prueba") : h("div", { class: "row" },
        h("button", { onclick: run(async () => showSale(await api("POST", `/v1/orders/${o.id}/refresh`))) }, p.live ? "Consultar a Pey" : "Actualizar estado"),
        !CONFIG.payments_real && h("button", { class: "ghost", onclick: run(async () => showSale((await api("POST", `/v1/dev/fixture/orders/${o.id}/pay`, {})).order)) }, "Simular pago (modo prueba)"))));
  };
  paint();
  const ORDER = { OPEN: "Pendiente", PAID: "Pagado", CANCELLED: "Cancelado" };
  const NEG = { PROPOSED: "Esperando respuesta", ACCEPTED: "Tiempo aceptado", REJECTED: "Rechazado", EXPIRED: "Propuesta vencida" };
  const FUL = { PREPARING: "En preparación", READY: "Listo para recoger", DELIVERED: "Entregado" };
  // Punto 5: al actuar sobre el pedido enfocado (preparar/listo/entregado) el ticket
  // se queda a la vista tras la recarga de la ruta; mismas llamadas, sin operaciones nuevas.
  const act = (fn) => run(async (e) => { await fn(e); route("site", id, { tab: "till", ...(ctx.focusOrder ? { order: ctx.focusOrder } : {}) }); });
  const PREP_QUICK = [10, 20, 30, 40, 50, 60];
  const proposeTime = (orderId) => act(async (e) => {
    const quick = Number(e.currentTarget.dataset.minutes ?? "");
    const minutes = quick || Math.round(Number(e.currentTarget.closest(".order-actions")?.querySelector("input.min")?.value || 0));
    if (!(Number.isInteger(minutes) && minutes >= 10 && minutes <= 240)) { toast("Escribe minutos entre 10 y 240 (por ejemplo 120)", "error"); return; }
    const r = await api("POST", `/v1/orders/${orderId}/propose-time`, { prep_minutes: minutes });
    toast(`Propusiste ${r.prep_minutes} minutos. El cliente tiene 15 para responder.`);
  });
  const moveFulfillment = (orderId, status) => act(async () => {
    await api("POST", `/v1/orders/${orderId}/fulfillment`, { status });
    toast(status === "PREPARING" ? "Pedido en preparación" : status === "READY" ? "¡Listo para recoger!" : "Pedido entregado");
  });
  const orderCell = (o) => {
    if (o.status === "PAID") {
      const f = o.fulfillment_status;
      if (!f) return h("div", { class: "order-actions" }, h("button", { class: "quick-min", onclick: moveFulfillment(o.id, "PREPARING") }, "Empezar a preparar"));
      if (f === "PREPARING") return h("div", { class: "order-actions" }, h("span", { class: "chip" }, FUL.PREPARING), h("button", { class: "quick-min", onclick: moveFulfillment(o.id, "READY") }, "Marcar listo"));
      if (f === "READY") return h("div", { class: "order-actions" }, h("span", { class: "chip" }, FUL.READY), h("button", { class: "quick-min", onclick: moveFulfillment(o.id, "DELIVERED") }, "Marcar entregado"));
      return h("span", { class: "chip ok" }, FUL.DELIVERED);
    }
    if (o.status === "OPEN" && o.channel === "ONLINE" && (o.negotiation_status === null || o.negotiation_status === "EXPIRED")) {
      if (!o.stock_approval_required && !o.approval_required && s.negotiation_required !== 1) return h("span", { class: "meta" }, "Esperando tu cobro");
      return h("div", {},
        h("div", { class: "order-actions" }, PREP_QUICK.map((m) => h("button", { class: "quick-min", "data-minutes": String(m), onclick: proposeTime(o.id) }, `${m} min`)),
          h("span", { class: "order-actions", style: "display:inline-flex" }, h("input", { class: "min", type: "number", min: "10", max: "240", step: "1", inputmode: "numeric", placeholder: "120", "aria-label": "Minutos personalizados" }), h("button", { class: "quick-min", onclick: proposeTime(o.id) }, "Enviar"))),
        h("span", { class: "meta" }, o.negotiation_status === "EXPIRED" ? "La propuesta venció. Propón otro tiempo" : o.stock_approval_required ? "Al proponer el tiempo apartas las existencias" : "Nueva solicitud. Propón el tiempo"));
    }
    if (o.status === "OPEN" && o.channel === "ONLINE" && o.negotiation_status) {
      const label = `${NEG[o.negotiation_status] ?? o.negotiation_status}${o.prep_minutes ? ` · ${o.prep_minutes} min` : ""}`;
      return h("span", { class: "chip " + (o.negotiation_status === "ACCEPTED" ? "ok" : o.negotiation_status === "PROPOSED" ? "" : "warn") }, label);
    }
    return h("span", { class: "meta" }, o.channel === "POS" ? "Mostrador" : "");
  };
  const negToggle = h("input", { type: "checkbox", checked: s.negotiation_required === 1, onchange: run(async (e) => {
    await api("POST", `/v1/sites/${id}/negotiation`, { negotiation_required: e.target.checked });
    toast(e.target.checked ? "Acordar tiempo activado: los pedidos en línea se cobran sólo cuando el cliente acepta el tiempo" : "Los pedidos sin control de existencias se pueden cobrar directamente");
    route("site", id, { tab: "till" });
  }) });
  // §9 «De vecinito»: el comerciante declara su disponibilidad de proximidad.
  const vOn = h("input", { type: "checkbox", checked: s.vecinito_enabled === 1 });
  const vRadius = h("input", { type: "number", min: "100", max: "10000", step: "10", value: s.vecinito_radius_m ?? 500, "aria-label": "Radio de cobertura en metros" });
  const vCap = h("input", { type: "number", min: "1", max: "100", step: "1", value: s.vecinito_capacity ?? 3, "aria-label": "Capacidad de pedidos simultáneos" });
  const vPrep = h("input", { type: "number", min: "10", max: "240", step: "5", value: s.vecinito_prep_minutes ?? 30, "aria-label": "Minutos prometidos" });
  const vHours = h("input", { type: "text", maxlength: "120", value: s.vecinito_hours ?? "", placeholder: "Lunes a sábado, 9:00 a 20:00", "aria-label": "Horario de De vecinito" });
  const vecinitoCard = () => {
    const err = h("p", { class: "field-error", hidden: true });
    const save = run(async () => {
      const on = vOn.checked;
      const radius = Math.round(Number(vRadius.value || 0)), cap = Math.round(Number(vCap.value || 0)), prep = Math.round(Number(vPrep.value || 0));
      if (on && (!(radius >= 100 && radius <= 10000) || !(cap >= 1 && cap <= 100) || !(prep >= 10 && prep <= 240))) {
        err.hidden = false; err.textContent = "Para activar: radio 100–10,000 m, capacidad 1–100, minutos 10–240."; return;
      }
      err.hidden = true;
      await api("POST", `/v1/sites/${id}/vecinito`, { vecinito_enabled: on, vecinito_radius_m: on ? radius : null, vecinito_capacity: on ? cap : null, vecinito_prep_minutes: on ? prep : null, vecinito_hours: vHours.value.trim() || null });
      toast(on ? "De vecinito activado: tus vecinos ya ven tu cobertura" : "De vecinito apagado");
      route("site", id, { tab: "till" });
    });
    return h("details", { class: "vecinito-config" },
      h("summary", {}, "De vecinito ", vOn.checked ? "· activo" : "", " — comercio de proximidad (opcional, sin cargo)"),
      h("div", { class: "fields", style: "grid-template-columns:repeat(auto-fit,minmax(140px,1fr));margin:10px 0" },
        h("label", {}, "Radio (metros)", vRadius),
        h("label", {}, "Capacidad (pedidos a la vez)", vCap),
        h("label", {}, "Tiempo prometido (minutos)", vPrep),
        h("label", {}, "Horario", vHours)),
      h("label", { style: "display:flex;gap:8px;align-items:center;margin:0 0 10px" }, vOn, h("span", {}, "Activar «De vecinito» en mi tienda")),
      err,
      h("button", { class: "primary", onclick: save }, "Guardar De vecinito"));
  };
  // Hackatón §6: pinta el QR en <canvas> desde la matriz cruda (nunca innerHTML, cero markup inyectado).
  const qrCanvas = (url, encodeQR) => {
    const bits = encodeQR(url, "raw", { ecc: "medium", border: 4 });
    const px = 8;
    const c = document.createElement("canvas");
    c.width = c.height = bits.length * px;
    c.className = "qr-canvas";
    c.setAttribute("role", "img");
    c.setAttribute("aria-label", "Código QR del enlace " + url);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#000";
    bits.forEach((row, y) => row.forEach((on, x) => { if (on) g.fillRect(x * px, y * px, px, px); }));
    return c;
  };
  const codiCard = () => {
    const storeUrl = `${location.origin}/tienda/${s.slug}`;
    const box = h("div", { class: "qr-box" });
    let selectedUrl;
    const show = async (url, label) => {
      selectedUrl = url;
      box.replaceChildren(h("p", { class: "meta" }, label), h("a", { class: "meta", href: url, target: "_blank", rel: "noopener" }, url));
      try {
        const { encodeQR } = await import("./qr.js");
        if (url === selectedUrl) box.prepend(qrCanvas(url, encodeQR));
      } catch {
        if (url === selectedUrl) box.append(h("p", {}, "No se pudo generar el QR. Puedes compartir el enlace."));
      }
    };
    const summary = h("summary", {}, "Cobrar con CoDi — QR presencial para imprimir o mostrar");
    if (s.status !== "PUBLISHED")
      return h("details", { class: "codi-qr" }, summary, h("p", { class: "meta" }, "Publica tu tienda para activar los QR: llevan a tu catálogo en línea."));
    show(storeUrl, "QR del establecimiento (B): abre tu tienda completa; el cliente arma su pedido y paga con CoDi.");
    const chips = [h("button", { class: "ghost", onclick: () => show(storeUrl, "QR del establecimiento (B): abre tu tienda completa; el cliente arma su pedido y paga con CoDi.") }, "Tienda completa")];
    for (const p of s.products) {
      const url = `${storeUrl}?sku=${encodeURIComponent(p.sku)}`;
      chips.push(h("button", { class: "ghost", onclick: () => show(url, `QR de «${p.name}» (A): lo agrega directo al carrito; el cliente paga con CoDi.`) }, p.name));
    }
    return h("details", { class: "codi-qr" }, summary,
      h("p", { class: "meta" }, "Escanea y paga: el QR abre tu tienda real; al pagar, Pey genera el QR CoDi con el importe exacto por operación. Escanear no cobra ni marca nada."),
      h("div", { class: "quick" }, chips),
      box);
  };
  // ---------- Punto 5: el ticket del pedido elegido en «Últimos pedidos» ----------
  // Al tocar una fila de «Últimos pedidos» (Mi negocio) ese pedido queda a la vista aquí
  // en la Caja. El panel sólo lee y ofrece las operaciones que ya existían (orderCell):
  // un pedido ya pagado nunca ofrece cobrarse otra vez.
  const focused = (ctx.focusOrder && orders.find((o) => o.id === ctx.focusOrder)) || null;
  const focusPanel = focused ? h("div", { class: "ticket till-focus", "aria-label": "Ticket del pedido " + focused.id },
    h("span", { class: "eyebrow" }, "Pedido #" + String(focused.id).slice(-6).toUpperCase()),
    h("div", { class: "spread" }, h("span", { class: "chip " + (TONE[focused.status] || "") }, ORDER[focused.status] || focused.status), money(focused.total_cents)),
    h("p", { class: "meta" }, focused.concept || (focused.channel === "POS" ? "Venta de mostrador" : "Pedido en línea"), " · ", when(focused.created_at)),
    h("div", { class: "row" }, orderCell(focused))) : null;
  // ---------- Punto 11: el cronómetro, la misma fila del panel, aquí sobre el ticket ----------
  // El plazo sigue viniendo del servidor (paid_at + prep_minutes aceptados): recargar ni
  // cambiar de pestaña lo reinicia. Al salir de la Caja la fila sale del DOM y el reloj se
  // apaga solo; el cleanup de la ruta lo apaga de inmediato.
  const cronoHost = h("div", { class: "till-crono", role: "list", "aria-label": "Cronómetro de pedidos en línea con pago confirmado" });
  const cronoPainters = [];
  const paintTillCrono = (list) => {
    const built = (list || []).filter(cronoPending).map(cronoBar);
    cronoPainters.splice(0, cronoPainters.length, ...built.map((b) => b.paint));
    fill(cronoHost, ...built.map((b) => b.bar));
  };
  paintTillCrono(orders);
  const cronoTick = setInterval(() => { if (!cronoHost.isConnected) { clearInterval(cronoTick); clearInterval(cronoPoll); return; } for (const paint of cronoPainters) paint(); }, 1000);
  const cronoPoll = setInterval(() => { if (!cronoHost.isConnected) { clearInterval(cronoTick); clearInterval(cronoPoll); return; } api("GET", `/v1/sites/${id}/orders`).then(paintTillCrono).catch(() => {}); }, 15_000);
  cleanup.push(() => { clearInterval(cronoTick); clearInterval(cronoPoll); cronoPainters.length = 0; });
  const ordersView = orders.length
    ? h("div", { class: "table-wrap", role: "region", "aria-label": "Pedidos de la tienda", tabindex: "0" }, h("table", { class: "orders" },
        h("thead", {}, h("tr", {}, h("th", {}, "Cuándo"), h("th", {}, "Canal"), h("th", {}, "Concepto"), h("th", {}, "Estado"), h("th", {}, "Tiempo / preparación"), h("th", { style: "text-align:right" }, "Total"))),
        h("tbody", {}, orders.map((o) => h("tr", {}, h("td", {}, when(o.created_at)), h("td", {}, o.channel === "POS" ? "Mostrador" : "En línea"), h("td", {}, o.concept), h("td", {}, h("span", { class: "chip " + (TONE[o.status] || "") }, ORDER[o.status] || o.status)), h("td", {}, orderCell(o)), h("td", { class: "num" }, money(o.total_cents)))))))
    : h("div", { class: "empty" }, h("b", {}, "Sin pedidos todavía"), h("span", {}, "Aquí aparecen los cobros de mostrador y los pedidos de tu página."));
  return h("section", {},
    h("div", { class: "section-head" }, h("div", {}, h("h2", {}, "Caja"),
      h("p", {}, "Tres pasos cortos: elige o escribe el monto, muestra el QR a tu cliente y espera la confirmación de Pey."))),
    off ? h("p", { class: "notice" }, icon("lock"), "Aquí los cobros están apagados: puedes armar el ticket, pero no cobrar.") : !CONFIG.payments_real ? h("p", { class: "fixture" }, "Modo prueba: los cobros son simulados y no se mueve dinero.") : null,
    focusPanel,
    h("div", { class: "till" },
      h("div", { style: "display:grid;gap:16px;align-content:start" },
        h("span", { class: "eyebrow" }, "1 · Elige o escribe el monto"),
        s.products.length ? h("div", { class: "quick" }, s.products.map((p) => h("button", { "aria-label": `Agregar ${p.name} al ticket`, onclick: () => { ticket.set(p.sku, (ticket.get(p.sku) || 0) + 1); paint(); } }, h("b", {}, p.name), money(p.price_cents)))) : h("p", { class: "meta" }, "Agrega productos en «Catálogo» para cobrarlos con un toque."),
        h("div", { class: "fields" }, h("label", {}, "Monto libre", h("div", { class: "input-affix" }, h("span", { class: "affix-mxn" }, "MXN"), amount)), h("label", {}, "Concepto", concept))),
      h("div", {},
        h("span", { class: "eyebrow" }, CONFIG.payments_mode === "fixture" ? "2 · Genera un QR de prueba" : "2 · Muestra el QR a tu cliente"),
        cronoHost,
        h("div", { class: "ticket" }, lines, total,
        CLIENTELA_ACTIVA ? h("label", { class: "till-cl" }, "¿A quién le anotas la venta?", clientSel) : null,
        CLIENTELA_ACTIVA ? fiadoRow : null,
      h("div", { class: "pay-methods" },
          (() => { const qrButton = h("button", { class: "primary", disabled: off, onclick: charge("QR") }, icon("qr"), "Cobrar con QR CoDi"); const pn = h("button", { disabled: off, onclick: charge("PN"), style: "white-space:nowrap" }, icon("phone"), "Enviar al celular"); const link = h("button", { class: "ghost", disabled: off, onclick: charge("LINK") }, icon("card"), "Link de pago con tarjeta"); chargeButtons.push(qrButton, pn, link); return [qrButton, h("div", { class: "row", style: "flex-wrap:nowrap" }, phone, pn), CONFIG.new_links_paused ? h("small", {}, "Pago por enlace en pausa.") : link]; })()), sale))),
    h("h2", {}, "Pedidos"),
    h("label", { class: "neg-toggle", style: "display:flex;gap:8px;align-items:center;margin:0 0 8px" }, negToggle,
      h("span", {}, "Acordar tiempo de preparación antes de cobrar (pedidos en línea)")),
    // Hackatón §9 «De vecinito»: disponibilidad, radio, horario y capacidad. Sin cargo obligatorio.
    vecinitoCard(),
    // Hackatón §6 «Cobrar con CoDi»: QR presencial A (por producto) y B (establecimiento).
    codiCard(),
    ordersView);
}


// ---- Mi clientela: la libreta del fiado (compose mi-clientela-fiado-fidelizacion-v01, P0+FASE 4)
// El saldo siempre llega del servidor (deriva de pedidos OPEN); aquí no se calcula ni se escribe nada.
// Las copys de pantalla son las pactadas en docs/CLIENTELA.md.
async function clientelaTab(ctx) {
  const { id } = ctx;
  const off = CONFIG.payments_mode === "off";
  const customerResponse = await api("GET", `/v1/sites/${id}/customers`).catch(() => null);
  const list = Array.isArray(customerResponse) ? customerResponse : Array.isArray(customerResponse?.customers) ? customerResponse.customers : [];
  const host = h("div");

  // ---------- alta de clienta (details plegado: dar de alta es lo menos frecuente) ----------
  const nameIn = h("input", { placeholder: "Ej. Chonita", maxlength: 80, "aria-label": "Nombre o apodo de la clienta" });
  const contactIn = h("input", { placeholder: "Celular o howl, opcional", maxlength: 60, "aria-label": "Contacto de la clienta" });
  const noteIn = h("input", { placeholder: "Nota, opcional (ej. vecina de la 5)", maxlength: 200, "aria-label": "Nota sobre la clienta" });
  const addForm = h("form", { class: "stack", onsubmit: run(async (e) => {
    if (!nameIn.value.trim()) { toast("Escribe el nombre o apodo", "error"); return; }
    await api("POST", `/v1/sites/${id}/customers`, { display_name: nameIn.value.trim(), contact: contactIn.value.trim(), note: noteIn.value.trim() });
    toast("Clienta anotada en tu libreta");
    route("site", id, { tab: "clientela" });
  }) },
    h("div", { class: "fields" },
      h("label", {}, "Nombre o apodo", nameIn),
      h("label", {}, "Contacto", contactIn),
      h("label", {}, "Nota", noteIn)),
    h("div", {}, h("button", { class: "primary" }, "Guardar clienta")));

  // ---------- el panel de un cobro: pedido → QR → confirmación (mismos estados que la caja) ----------
  const chargePanel = (order, onDone) => {
    const box = h("div", { class: "cl-charge" });
    const paint = (o) => {
      const p = o.payment;
      const qr = p && normalizeQrImage(p.qr_image);
      const done = o.status === "PAID" || p?.status === "CONFIRMED";
      const expired = p && p.status === "EXPIRED";
      fill(box,
        h("div", { class: "spread" }, done ? state(o.status === "PAID" ? "PAID" : "CONFIRMED") : expired ? h("span", { class: "chip warn" }, "Código vencido") : p ? state(p.status === "REQUESTED" ? "PENDING" : p.status) : null,
          h("b", { class: "money" }, fmtMoney(o.balance_cents))),
        h("p", { class: "meta" }, done ? (o.status === "PAID" ? (p?.live ? "Pago confirmado por Pey." : "Pago simulado. Saldo cubierto.") : `Abono de ${fmtMoney(p.amount_cents)} confirmado. Saldo pendiente: ${fmtMoney(o.balance_cents)}.`) : expired
          ? "Venció el código, no la deuda: puedes generar otro por lo que aún debe."
          : CONFIG.payments_mode === "fixture" ? "Simula el abono para descontarlo del saldo de prueba." : "El saldo baja cuando Pey confirma el pago."),
        qr && !done && !expired ? h("img", { class: "qr", src: qr, alt: "QR CoDi para el cobro" }) : null,
        h("div", { class: "row" },
          done ? null : expired
            ? h("button", { class: "primary", onclick: run(async () => paint(await api("POST", `/v1/orders/${o.id}/pay`, { method: "QR", amount_cents: p.amount_cents }))) }, "Generar código nuevo")
            : h("button", { onclick: run(async () => paint(await api("POST", `/v1/orders/${o.id}/refresh`))), disabled: off }, "Consultar a pey"),
          CONFIG.payments_mode === "fixture" && !done && !expired ? h("button", { class: "ghost", onclick: run(async () => paint((await api("POST", `/v1/dev/fixture/orders/${o.id}/pay`, {})).order)) }, "Simular pago (modo prueba)") : null,
          done ? h("button", { class: "ghost", onclick: onDone }, "Volver a la libreta") : null));
    };
    paint(order);
    return box;
  };

  // ---------- pedir un cobro (o abono) sobre UNA anotación abierta ----------
  const askAbono = (order, onPaid, onBack) => {
    const amount = h("input", { type: "number", step: "0.01", min: "0.01", inputmode: "decimal", value: (order.balance_cents / 100).toFixed(2), "aria-label": "Cuánto le vas a cobrar a la clienta" });
    return h("div", { class: "cl-ask" },
      h("label", { class: "cl-amount" }, "Cobrar a esta anotación", h("div", { class: "input-affix" }, h("span", {}, "$"), amount),
        h("span", { class: "hint" }, `Debe ${fmtMoney(order.balance_cents)} de este fiado; cámbialo si te abona menos.`)),
      h("div", { class: "row" },
        h("button", { class: "primary", disabled: off, onclick: run(async () => {
          const cents = Math.round(Number(amount.value || 0) * 100);
          if (!Number.isSafeInteger(cents) || cents < 1 || cents > order.balance_cents) { toast("Escribe un importe entre un centavo y el saldo pendiente", "error"); return; }
          const r = await api("POST", `/v1/orders/${order.id}/pay`, { method: "QR", amount_cents: cents });
          swap(chargePanel(r, onPaid));
        }) }, icon("qr", "sm"), order.balance_cents === order.total_cents ? "Cobrar" : "Pedir abono"),
        h("button", { class: "ghost", onclick: onBack }, "Volver")));
  };

  const swap = (node) => { fill(host, node); };

  // ---------- la libreta: lista con los tercios pactados ----------
  const today = new Date().toISOString().slice(0, 10);
  const dueToday = (c) => typeof c.next_due_at === "string" && /^\d{4}-\d{2}-\d{2}/.test(c.next_due_at) && Number.isFinite(new Date(c.next_due_at).getTime()) && c.next_due_at.slice(0, 10) <= today;
  const renderList = (filter = "all") => {
    const inGroup = (c) => filter === "all" || (filter === "owe" && c.outstanding_cents > 0) || (filter === "today" && dueToday(c)) || (filter === "ok" && c.outstanding_cents === 0);
    const rows = list.filter(inGroup);
    const counts = { all: list.length, owe: list.filter((c) => c.outstanding_cents > 0).length, today: list.filter(dueToday).length, ok: list.filter((c) => c.outstanding_cents === 0).length };
    const seg = h("div", { class: "cl-seg", role: "group", "aria-label": "Filtrar la libreta" },
      [["all", "Todas"], ["owe", "Me deben"], ["today", "Por cobrar hoy"], ["ok", "Al corriente"]].map(([k, label]) =>
        h("button", { type: "button", "aria-pressed": String(filter === k), onclick: () => renderList(k) }, label, h("span", { class: "count" }, counts[k]))));
    fill(host, seg,
      rows.length ? h("div", { class: "cl-list" }, rows.map((c) => h("button", { type: "button", class: "cl-row", onclick: () => renderCustomer(c.id) },
          h("span", { class: "cl-and" }, h("b", {}, c.display_name), h("span", { class: "meta" }, c.open_orders === 0 ? (c.outstanding_cents === 0 ? null : "Al corriente") : `${c.open_orders} ${c.open_orders === 1 ? "anotación" : "anotaciones"}`)),
          dueToday(c) ? h("span", { class: "chip warn" }, "Por cobrar hoy") : c.outstanding_cents === 0 ? h("span", { class: "chip ok" }, "Al corriente") : null,
          h("span", { class: "cl-balance money" + (c.outstanding_cents ? "" : " cl-zero") }, c.outstanding_cents ? fmtMoney(c.outstanding_cents) : "—"),
          icon("chev", "sm"))))
        : h("div", { class: "empty" }, icon("store", "lg"), h("b", {}, filter === "all" ? "Tu libreta está vacía" : "Nadie en este grupo"),
          h("span", {}, filter === "all" ? "Anota la primera venta a fiado desde «Caja y pedidos»: elige a la clienta y usa «Anotar en su cuenta»." : "Cambia el filtro para ver al resto."),
          filter === "all" ? h("button", { onclick: () => route("site", id, { tab: "till" }) }, "Ir a la caja") : null));
  };

  // ---------- ficha de una clienta ----------
  const renderCustomer = (customerId) => {
    api("GET", `/v1/sites/${id}/customers/${customerId}`).then((c) => {
      const summary = list.find((item) => item.id === customerId);
      if (summary) Object.assign(summary, { outstanding_cents: c.outstanding_cents, open_orders: c.open_orders, next_due_at: c.next_due_at });
      const customerOrders = Array.isArray(c.orders) ? c.orders : [];
      const open = customerOrders.filter((o) => o.status === "OPEN");
      const balanceOf = (o) => (o.status === "OPEN" ? o.total_cents - (o.paid_cents || 0) : 0);
      const swapAsk = (o) => { const b = { ...o, balance_cents: balanceOf(o) }; fill(host, askAbono(b, () => renderCustomer(customerId), () => renderCustomer(customerId))); };
      const openRow = (o) => h("div", { class: "cl-fiado" },
        h("div", { class: "cl-fiado-main" },
          h("b", {}, o.concept || "Fiado"),
          h("span", { class: "meta" }, (o.paid_cents ? `Le faltan ${fmtMoney(balanceOf(o))} de ` : "Se lo anotaste ") + `${fmtMoney(o.total_cents)} · `, when(o.created_at))),
        h("span", { class: "cl-balance money" }, fmtMoney(balanceOf(o))),
        h("button", { class: "primary", disabled: off, onclick: () => swapAsk(o) }, balanceOf(o) < o.total_cents ? "Pedir abono" : "Cobrar"));
      fill(host,
        h("button", { class: "back", onclick: () => renderList("all") }, icon("back", "sm"), "Mi clientela"),
        h("div", { class: "cl-customer" },
          h("h2", {}, c.display_name),
          h("p", { class: "meta" }, [c.contact, c.note].filter(Boolean).join(" · ") || "Sin contacto ni nota"),
          h("div", { class: "cl-totals" },
            h("div", {}, h("span", { class: "eyebrow" }, c.outstanding_cents > 0 ? "Le faltan" : "Estado"), h("p", { class: "cl-total money" }, c.outstanding_cents > 0 ? fmtMoney(c.outstanding_cents) : "Al corriente")),
            h("div", {}, h("span", { class: "eyebrow" }, "Anotaciones abiertas"), h("p", { class: "cl-total" }, String(c.open_orders))),
            c.next_due_at && Number.isFinite(new Date(c.next_due_at).getTime()) ? h("div", {}, h("span", { class: "eyebrow" }, "Fecha de pago"), h("p", { class: "cl-total" }, new Date(c.next_due_at).toLocaleDateString("es-MX", { day: "numeric", month: "long" }))) : null),
          h("h3", {}, "Por cobrar"),
          open.length ? h("div", { class: "cl-list" }, open.map(openRow)) : h("p", { class: "meta" }, "Nada pendiente: está al corriente."),
          customerOrders.length > open.length ? h("details", { class: "cl-history" }, h("summary", {}, "Historial completo"), h("div", { class: "cl-list" }, customerOrders.filter((o) => o.status !== "OPEN").map((o) =>
            h("div", { class: "cl-fiado cl-fiado-done" },
              h("div", { class: "cl-fiado-main" }, h("b", {}, o.concept || "Fiado"), h("span", { class: "meta" }, `Pagó ${fmtMoney(o.paid_cents || o.total_cents)} · `, when(o.created_at))),
              state(o.status), h("span", { class: "cl-balance money" }, fmtMoney(o.total_cents)))))) : null));
    }).catch(() => renderList("all"));
  };

  renderList("all");
  return h("section", {},
    h("div", { class: "section-head" }, h("div", {}, h("h2", {}, "Mi clientela"),
      h("p", {}, "La libreta del fiado: lo que te deben, anotado a cada clienta. Fiado no es cobrado — el saldo baja cuando Pey confirma el pago."))),
    h("details", { class: "cl-add" }, h("summary", {}, icon("plus"), "Nueva clienta"), h("div", { class: "cl-add-body" }, addForm)),
    host);
}

// ---- operational ledger & licensed assets (M1-M4)
async function ledgerTab(ctx) {
  const { id } = ctx;
  const [summary, reconcile, entriesRes] = await Promise.all([
    api("GET", `/v1/sites/${id}/accounting/summary`),
    api("GET", `/v1/sites/${id}/accounting/reconcile`),
    api("GET", `/v1/sites/${id}/accounting/entries?limit=25`),
  ]);
  const m = summary.metrics;
  const kpi = (label, value, note, tone = "") =>
    h("div", { class: "card", style: "display:grid;gap:4px" },
      h("span", { class: "eyebrow" }, label),
      h("div", { style: "font-family:var(--font-display);font-size:1.35rem;font-weight:600" }, value),
      note && h("span", { class: "meta" }, note),
      tone && h("span", { class: "chip " + tone, style: "justify-self:start;margin-top:4px" }, tone === "ok" ? "Confirmado" : tone === "warn" ? "Simulado" : "Operativo"));

  const exportCsv = run(async () => {
    const res = await fetch(`/v1/sites/${id}/accounting/export.csv`, { headers: { authorization: "Bearer " + token() } });
    if (!res.ok) throw new Error("No se pudo exportar CSV");
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `libro-${ctx.s.slug}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("CSV del libro operativo descargado");
  });

  // Licensed asset resolver panel (ProductMatcher + RightsGate)
  const qName = h("input", { placeholder: "Ej.: Pepsi Original 600 ml o Taco al pastor", "aria-label": "Nombre del producto a buscar" });
  const qGtin = h("input", { placeholder: "GTIN opcional (ej. 7501031311309)", "aria-label": "GTIN opcional" });
  const assetResults = h("div", { style: "display:grid;gap:8px;margin-top:12px" });
  const runSearch = run(async () => {
    const res = await api("POST", `/v1/sites/${id}/assets/search`, { name: qName.value, gtin: qGtin.value || null, region: "MX" });
    fill(assetResults,
      h("p", { class: "meta", style: "margin:0" }, `${res.metrics.total_candidates} candidatos (${res.metrics.exact_allowed} exactos permitidos · ${res.metrics.review_count} en revisión · ${res.metrics.blocked_count} bloqueados · ${res.metrics.latency_ms} ms)`),
      res.candidates.length ? res.candidates.map((c) => h("div", { class: "card", style: "display:grid;gap:6px" },
        h("div", { class: "row" },
          h("span", { class: "chip " + (c.rights.decision === "ALLOWED" ? "ok" : c.rights.decision === "REVIEW" ? "warn" : "danger") }, `Derechos: ${c.rights.decision}`),
          h("span", { class: "chip " + (c.match.status === "EXACT" ? "live" : "") }, `Coincidencia: ${c.match.status}`),
          h("span", { class: "meta" }, `${c.source_kind} · ${c.license_code}`)),
        h("b", {}, c.title),
        c.attribution_text && h("span", { class: "meta" }, "Crédito: ", c.attribution_text),
        h("span", { class: "meta" }, (c.rights.reasons || []).join(" · "))))
        : h("div", { class: "empty" }, "Sin candidatos para esta búsqueda."));
  });

  return h("section", {},
    h("div", { class: "section-head" },
      h("div", {}, h("h2", {}, "Libro operativo"), h("p", {}, summary.disclaimer)),
      h("div", { class: "row" },
        h("span", { class: "chip " + (reconcile.ok ? "ok" : "danger") }, reconcile.ok ? "Conciliación OK" : "Revisar conciliación"),
        h("button", { onclick: exportCsv }, "Exportar CSV"))),
    h("div", { class: "grid" },
      kpi("Vendido (pedidos)", fmtMoney(m.ordered_cents), "Importe de órdenes registradas"),
      kpi("Cobrado confirmado", fmtMoney(m.collected_confirmed_cents), "Liquidado por pey real", "ok"),
      kpi("Cobrado simulado", fmtMoney(m.collected_simulated_cents), "Pagos de prueba", "warn"),
      // Con el fiado aparte, «Por cobrar» no se ofrece en el libro: el dato y su cálculo
      // siguen en el servidor y vuelven al reactivar CLIENTELA_ACTIVA.
      CLIENTELA_ACTIVA ? kpi("Por cobrar", fmtMoney(m.receivable_cents), "Pedidos abiertos pendientes") : null,
      kpi("Costo de ventas conocido", fmtMoney(m.known_cogs_cents), `Cobertura de costos: ${summary.cost_coverage}`),
      kpi("Utilidad bruta", m.gross_profit_cents === null ? "No estimada" : fmtMoney(m.gross_profit_cents), m.gross_profit_cents === null ? "Faltan costos en uno o más productos" : "Sólo con cobertura completa de costos")),
    h("h2", {}, "Asientos recientes"),
    entriesRes.entries.length
      ? h("div", { class: "table-wrap", role: "region", "aria-label": "Pedidos de la tienda", tabindex: "0" }, h("table", { class: "orders" },
          h("thead", {}, h("tr", {}, h("th", {}, "Fecha"), h("th", {}, "Tipo"), h("th", {}, "Origen"), h("th", {}, "Detalle"), h("th", { style: "text-align:right" }, "Monto"))),
          h("tbody", {}, entriesRes.entries.map((e) => h("tr", {},
            h("td", {}, when(e.occurred_at)),
            h("td", {}, h("span", { class: "chip " + (e.simulated ? "warn" : "ok") }, e.kind)),
            h("td", {}, e.simulated ? "Simulado" : "Operativo"),
            h("td", {}, e.memo || e.ref_id),
            h("td", { class: "num" }, money(e.amount_cents)))))))
      : h("div", { class: "empty" }, h("b", {}, "Sin asientos todavía"), h("span", {}, "Los pedidos y cobros generan asientos balanceados automáticamente.")),
    h("h2", {}, "Imágenes con derechos (ProductMatcher + RightsGate)"),
    h("p", { class: "meta" }, "Identidad del producto, licencia comercial y aprobación humana son tres compuertas separadas. Los candidatos REVIEW o BLOCKED nunca se publican."),
    h("div", { class: "fields" }, qName, qGtin),
    h("div", { style: "margin-top:8px" }, h("button", { class: "primary", onclick: runSearch }, "Buscar candidatos con derechos")),
    assetResults);
}

// ---------- payments (contracts) ----------
let CONFIG = { payments_mode: "off", payments_real: false };
const PAY_LABEL = { CREATING: "creando cobro…", REQUESTED: "esperando que pagues", AWAITING_BANK: "esperando confirmación del banco", UNKNOWN: "resultado incierto: no generes otro cobro, espera", FAILED: "pey rechazó el cobro", EXPIRED: "expiró sin pago", CONFIRMED: "pago confirmado por pey" };

async function paymentPanel(c) {
  const box = h("div", { class: "card", style: "display:grid;gap:12px;margin-top:24px" }, h("h2", { style: "margin:0" }, "Cobro CoDi"));
  if (CONFIG.payments_mode === "off") return box.append(h("p", { class: "notice" }, "Los cobros no están configurados en este servidor. Aceptado no es lo mismo que pagado.")), box;
  const pays = await api("GET", `/v1/contracts/${c.id}/payments`);
  const open = [...pays].reverse().find((p) => !["FAILED", "EXPIRED"].includes(p.status));
  if (!CONFIG.payments_real) box.append(h("p", { class: "fixture" }, "MODO PRUEBA · cobros sintéticos · no se mueve dinero"));
  if (!open) {
    if (c.your_role !== "BUYER") return box.append(h("p", { class: "meta" }, "Esperando a que el comprador genere el cobro.")), box;
    box.append(h("p", { class: "meta", style: "margin:0" }, "El trabajo fue aceptado. Paga directo a la cuenta del proveedor desde tu app bancaria: ISyMarket no recibe ni guarda el dinero."),
      h("div", { class: "row" },
        h("button", { class: "primary", onclick: run(async () => { await api("POST", `/v1/contracts/${c.id}/payments`, { method: "QR" }); route("contract", c.id); }) }, icon("qr"), "Pagar con QR CoDi"),
        h("input", { id: "pn-phone", placeholder: "Celular (10 dígitos)", inputmode: "numeric", maxlength: "10", style: "width:200px" }),
        h("button", { onclick: run(async () => { await api("POST", `/v1/contracts/${c.id}/payments`, { method: "PN", phone_number: $("#pn-phone").value.trim() }); route("contract", c.id); }) }, icon("phone"), "Enviar cobro a mi celular")));
    return box;
  }
  const paymentState = h("div", {});
  box.append(paymentState);
  let lastStatus = "";
  const terminal = (status) => ["CONFIRMED", "FAILED", "EXPIRED"].includes(status);
  const renderPayment = async (p) => {
    fill(paymentState, h("div", { class: "row" }, state(p.status), money(p.amount_cents), h("span", { class: "meta" }, PAY_LABEL[p.status] || p.status)));
    const qr = normalizeQrImage(p.qr_image);
    if (qr && ["REQUESTED", "AWAITING_BANK"].includes(p.status) && c.your_role === "BUYER") paymentState.append(h("img", { class: "qr", src: qr, alt: "QR CoDi para pagar" }), h("p", { class: "meta", style: "margin:0" }, "Escanéalo con la app de tu banco (sección CoDi). Vence ", new Date(p.expires_at).toLocaleTimeString("es-MX")));
    if (p.method === "PN" && p.status === "REQUESTED") paymentState.append(h("p", { class: "meta" }, "Revisa la notificación CoDi en la app de tu banco y apruébala."));
    if (!terminal(p.status)) paymentState.append(h("div", { class: "row" }, h("button", { onclick: run(async () => { await api("POST", `/v1/payments/${p.id}/refresh`); renderPayment(await api("GET", `/v1/payments/${p.id}`)); }) }, "Consultar a pey"), !CONFIG.payments_real && c.your_role === "BUYER" && ["REQUESTED", "AWAITING_BANK"].includes(p.status) && h("button", { class: "ghost", onclick: run(async () => { await api("POST", `/v1/dev/fixture/payments/${p.id}/pay`); toast("Modo prueba: webhook firmado entregado"); renderPayment(await api("GET", `/v1/payments/${p.id}`)); }) }, "Simular pago del banco (modo prueba)")));
    if (p.status === "CONFIRMED") { const r = await api("GET", `/v1/payments/${p.id}/receipt`); paymentState.append(h("p", { class: "row", style: "margin:0;font-weight:600" }, icon("check"), "Pago confirmado por pey (webhook verificado + consulta de la transacción)."), h("div", { class: "hash" }, "transacción pey ", r.receipt.pey.transaction_id), h("div", { class: "hash" }, "recibo sha256 ", r.receipt_sha256), h("details", {}, h("summary", {}, "Recibo (JSON canónico)"), h("pre", {}, JSON.stringify(r.receipt, null, 2)))); }
    if (p.anomalies?.length) paymentState.append(h("div", { class: "untrusted" }, h("b", {}, "Anomalías registradas"), h("ul", {}, p.anomalies.map((a) => h("li", {}, `${a.kind}: ${a.detail}`)))));
  };
  const poll = async (delay = 5000) => {
    if (current !== "contract" || document.hidden) return;
    const next = await api("GET", `/v1/payments/${open.id}`).catch(() => null);
    if (!next) return;
    if (next.status !== lastStatus) { lastStatus = next.status; await renderPayment(next); }
    if (!terminal(next.status)) { const timer = setTimeout(() => poll(Math.min(delay * 1.7, 30000)), delay); cleanup.push(() => clearTimeout(timer)); }
  };
  const p = await api("GET", "/v1/payments/" + open.id);
  lastStatus = p.status;
  await renderPayment(p);
  if (!terminal(p.status)) {
    poll();
    const resume = () => { if (!document.hidden && current === "contract") poll(); };
    document.addEventListener("visibilitychange", resume);
    cleanup.push(() => document.removeEventListener("visibilitychange", resume));
  }
  return box;
}

async function boot() {
  CONFIG = (await initialConfig) ?? CONFIG;
  const b = $("#mode-banner");
  b.className = "banner " + CONFIG.payments_mode;
  b.textContent = { off: "Contratos, entregas y aceptación funcionan; aceptado no es lo mismo que pagado.",
    fixture: "Modo prueba: cobros CoDi via Pey sintéticos, no mueven dinero. Solo para ensayar.",
    live: "Cobros reales CoDi vía pey. El dinero va del banco del comprador a la cuenta del proveedor; ISyMarket no lo custodia." }[CONFIG.payments_mode];
  adoptStudioAccounts();
  // El enlace solo selecciona el sitio. La sesión y la API determinan el acceso.
  const ordersId = /^#pedidos\/(sit_[a-z0-9]{26})$/i.exec(location.hash)?.[1];
  let openTill = false;
  if (ordersId) {
    try {
      const studio = JSON.parse(localStorage.getItem("ism.studio.v1") || "null")?.account;
      const active = token() || studio?.token;
      if (active) {
        const response = await fetch("/v1/sites", { headers: { authorization: "Bearer " + active }, cache: "no-store" });
        const sites = response.ok ? await response.json() : [];
        if (sites.some(s => s.id === ordersId)) {
          if (!token() && studio?.handle && store.accounts[studio.handle]?.token === active) store.current = studio.handle;
          openTill = token() === active;
        }
      }
    } catch { /* Sin acceso se conserva la cuenta activa. */ }
    history.replaceState(null, "", location.pathname + location.search);
  }
  renderAccounts();
  const hashBrand = { "#pey": "pey", "#codi": "codi", "#pey-codi": "pey-codi" }[location.hash] || null;
  if (hashBrand) current = "brand";
  else if (/^#comprar(\/|$)/.test(location.hash)) {
    // Visita directa: siempre la entrada de «Comprar» (#comprar, elegir tipo), aunque
    // el enlace traiga una dirección a medias heredada. El recorrido vive por pestaña.
    if (location.hash !== "#comprar") history.replaceState(null, "", location.pathname + location.search + "#comprar");
    current = "stores"; loadBrowse();
  }
  if (openTill) await route("site", ordersId, { initial: true, tab: "till" });
  else await route(current, hashBrand, { initial: true });
  if (ordersId && !openTill) toast("Entra con la cuenta de esta tienda para ver sus pedidos.");
  if (!hasConsent()) showConsent(resumeAfterConsent, CONFIG.payments_mode);
  else if (!ordersId && canAutoVideo()) openVideo(pendingDestination());
  refreshAccountMeta(); // etiquetas de tienda en segundo plano; no cambia la cuenta activa
}
window.addEventListener("hashchange", () => {
  const k = { "#pey": "pey", "#codi": "codi", "#pey-codi": "pey-codi" }[location.hash] || null;
  if (k) route("brand", k);
  else if (/^#comprar(\/|$)/.test(location.hash)) {
    if (location.hash !== "#comprar") history.replaceState(null, "", location.pathname + location.search + "#comprar");
    route("stores");
  }
  else if (current === "brand" || current === "stores") route("market");
});
boot();
