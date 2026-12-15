// ISyMarket Studio — conversational desktop-app shell (ChatGPT / Claude / Orca Harness style).
// Everything from the server or agent is inserted as text (no innerHTML).

import { renderMarkdown } from "/studio_md.js";
import { installModelPicker } from "./model_picker.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
// Pages injects this marker from its static demo shim before the Studio module loads.
const isPagesDemo = typeof window.isymarketDemoStoreUrl === "function";
const entryParams = new URLSearchParams(location.search);
const editSiteId = entryParams.get("desde") === "facil" ? entryParams.get("site") : null;
const directEditor = !!editSiteId && entryParams.get("panel") === "editor";

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const k of kids.flat()) {
    if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}

const mxn = (c) => (Number(c || 0) / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " MXN";
let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3600);
}

const TOOL_LABELS = {
  studio_capabilities: "Comprobando qué está activo en este servidor",
  site_get: "Leyendo tienda actual",
  site_update_spec: "Actualizando identidad y textos",
  site_set_products: "Actualizando catálogo de productos",
  site_list_media: "Revisando fotos subidas",
  site_recommend_templates: "Buscando las mejores plantillas para tu tienda",
  site_list_templates: "Consultando catálogo de plantillas",
  site_get_template: "Leyendo detalles de plantilla",
  site_preview_template: "Generando vista previa de plantilla",
  site_apply_template: "Aplicando plantilla al borrador",
  isymarket_design: "Diseñando cómo se ve tu tienda",
  studio_orchestrate: "Coordinando diseño y revisión",
  "document.get": "Leyendo el borrador de tu página",
  "document.patch": "Editando el borrador de tu página",
  "document.undo": "Deshaciendo un cambio",
  "document.redo": "Rehaciendo un cambio",
  "framework.list_profiles": "Revisando estilos de tienda disponibles",
  "framework.list_components": "Revisando bloques disponibles",
  site_build_preview: "Generando la vista previa",
  site_build_version: "Generando la vista previa",
  "catalog.list": "Revisando catálogo",
  "catalog.get": "Consultando producto",
  "catalog.search": "Buscando en catálogo",
  "catalog.propose_import": "Leyendo tu lista de productos",
  "catalog.propose_change": "Proponiendo cambio de catálogo",
  "assets.search_candidates": "Buscando imágenes con licencia",
  "assets.generate_image": "Creando una imagen para tu producto",
  codex_image: "Generando ilustración con GPT",
  site_search_web_templates: "Buscando plantillas de referencia",
  "assets.suggest_external_prompt": "Preparando la imagen para tu cuenta de Gemini",
  "assets.get_rights": "Verificando derechos de imagen",
  "assets.propose_assign": "Proponiendo imagen para producto",
  "accounting.summary": "Consultando resumen contable",
  "accounting.list_entries": "Revisando libro contable",
  "accounting.reconcile_preview": "Conciliando pagos",
};

const SESSION_STATUS_LABELS = {
  RUNNING: "En curso",
  DONE: "Terminada",
  FAILED: "Falló",
  CANCELLED: "Cancelada",
  BLOCKED: "Detenida",
  UNKNOWN: "Sin estado",
};

const ORDER_STATUS_LABELS = {
  PENDING: "Pendiente",
  PAID: "Pagado",
  AUTHORIZED: "Autorizado",
  FAILED: "Falló",
  CANCELLED: "Cancelado",
  REFUNDED: "Devuelto",
  DELIVERED: "Entregado",
  ACCEPTED: "Aceptado",
};

const NODE_TYPE_LABELS = {
  page: "Página completa",
  header: "Encabezado",
  hero: "Portada principal",
  product_grid: "Tus productos",
  product_feature: "Producto destacado",
  text: "Historia / Texto",
  faq: "Preguntas frecuentes",
  contact: "Contacto",
  cta: "Botón de acción",
  image: "Imagen",
  footer: "Pie de página",
  component: "Bloque especial",
};

const PROFILE_LABELS = {
  editorial: "Editorial clásico",
  storefront: "Tienda moderna",
  spa: "Catálogo con buscador",
  showcase_3d: "Vitrina 3D",
};

const TEXT_FIELD_LABELS = {
  title: "Título",
  heading: "Encabezado",
  tagline: "Frase corta",
  subheading: "Subtítulo",
  body: "Texto",
  brand: "Marca",
  cta_label: "Texto del botón",
  label: "Etiqueta",
  line: "Línea",
  note: "Nota",
  eyebrow: "Antetítulo",
  caption: "Pie de foto",
};

const BACKEND_LABELS = {
  codia: "CoDiA · Workspace Agents",
  "personal-codex": "ChatGPT · Codex",
  "personal-claude": "Claude Code",
  "personal-grok": "Grok",
  "personal-agy": "Google · Antigravity",
  agy: "AGY (Antigravity)",
  nim: "NVIDIA NIM",
  "claude-code": "Claude Code",
  codex: "Codex",
  fixture: "Agente Demo",
};

const AGY_MODEL_SHORT = {
  "gemini-4-neon-medium": "Neon Medium",
  "gemini-4-neon-low": "Neon Low",
  "gemini-4-neon-high": "Neon High",
  "gemini-4-hydrogen-medium": "Hydrogen Medium",
  "gemini-4-hydrogen-low": "Hydrogen Low",
};

const EDIT_STARTERS = [
  { title: "Renovar la portada", desc: "Foto, título y botón de pedido",
    prompt: "Renueva la portada con mis fotos y un título breve. Haz que el botón de pedido se vea bien en celular. Muéstrame el borrador sin publicar." },
  { title: "Ordenar el catálogo", desc: "Productos y precios fáciles de comparar",
    prompt: "Mejora la presentación de mi catálogo para comparar los productos desde el celular. Conserva mis precios y existencias. Muéstrame el borrador sin publicar." },
  { title: "Probar otro estilo", desc: "Colores y tipografía para tu marca",
    prompt: "Revisa el estilo de mi tienda y sugiéreme dos combinaciones de colores y tipografías que vayan con mi negocio. Espera a que elija antes de hacer cambios." },
];

const STARTERS = [
  {
    title: "Cafetería de especialidad",
    desc: "4 bebidas artesanales, diseño cálido y preguntas de envío",
    prompt: "Créame una tienda para una cafetería de especialidad llamada Café Bruma en CDMX, con 4 productos (espresso, flat white, cold brew y bolsa de grano 250g con precios en MXN), una sección de nosotros y 3 preguntas frecuentes. Compila la vista previa al terminar.",
  },
  {
    title: "Streetwear independiente",
    desc: "Diseño oscuro minimalista con 4 prendas y guía de tallas",
    prompt: "Hazme una tienda de ropa streetwear llamada Taller Nube con tema oscuro técnico, 4 prendas con precios entre $450 y $1,290 MXN, descripción de la marca y preguntas frecuentes sobre tallas y envíos. Compila la vista previa.",
  },
  {
    title: "Panadería artesanal",
    desc: "Pedidos locales con cobro directo y menú de pan de masa madre",
    prompt: "Quiero una tienda para mi panadería artesanal Horno Sur con pan de masa madre, roles de canela, focaccia y caja degustación, con precios en MXN, textos claros y preguntas sobre horarios de entrega. Compila la vista previa.",
  },
];

const STORE_KEY = "ism.studio.v1";

const state = {
  config: { payments_mode: "off", dev_signup: false },
  capabilities: null,
  account: null, // { handle, name, token, providerId }
  backends: [],
  selectedBackend: "",
  reasoningEffort: "",
  sites: [],
  activeSiteId: null,
  activeSite: null,
  activeVersions: [],
  activeOrders: [],
  pendingFiles: [], // [{ file, previewUrl }]
  templatesCatalog: null,
  templatePreviewId: null,
  editorDoc: null, // { revision, can_undo, can_redo, document }
  editorNonce: null,
  editorSequence: 0,
  editorSiteId: null,
  editorSelectedId: null,
  editorSelectedRect: null,
  editorPendingDeleteId: null,
  frameworkProfiles: [],
  frameworkComponents: [],
  activeMedia: [],
  previewUrl: null,
  artifactTab: "preview", // preview | shop | details
  viewport: "desktop",
  threads: {}, // siteId -> [{ role, text, backend, status, steps: [], error }]
  runningSessionId: null,
  isSubmitting: false,
};

function loadSaved() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (raw && typeof raw === "object") {
      state.account = raw.account || null;
      state.activeSiteId = raw.activeSiteId || null;
      state.threads = raw.threads || {};
      state.selectedBackend = raw.selectedBackend || "";
      state.reasoningEffort = raw.reasoningEffort || "";
    }
  } catch {}
}

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      account: state.account,
      activeSiteId: state.activeSiteId,
      threads: state.threads,
      selectedBackend: state.selectedBackend,
      reasoningEffort: state.reasoningEffort,
    }));
  } catch {}
}

async function api(method, path, body, tokenOverride) {
  if (isPagesDemo && state.activeSite) {
    const match = /^\/v1\/sites\/([^/]+)\/document(?:\/(preview|patch|undo|redo))?$/.exec(path);
    if (match && match[1] === state.activeSite.id) {
      const site = state.activeSite;
      const editor = await import("./pages_editor.js");
      return editor.editorRequest(site, match[2] || "", body);
    }
  }
  const headers = { "content-type": "application/json" };
  const tok = tokenOverride !== undefined ? tokenOverride : state.account?.token;
  if (tok) headers.authorization = `Bearer ${tok}`;
  const r = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j?.error?.message || r.statusText || `HTTP ${r.status}`);
    err.code = j?.error?.code;
    err.status = r.status;
    throw err;
  }
  return j;
}

function slugFromPrompt(text) {
  const cleaned = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 2 && !["una", "para", "con", "los", "las", "del", "que", "por", "como", "tienda", "creame", "hazme", "quiero", "mi"].includes(w))
    .slice(0, 2)
    .join("-");
  const suffix = Math.random().toString(36).slice(2, 6);
  const base = (cleaned || "mi-tienda").slice(0, 28).replace(/^-+|-+$/g, "");
  return `${base || "tienda"}-${suffix}`;
}

function nameFromPrompt(text) {
  const m = /llamad[ao]\s+["“]?([A-Za-zÁÉÍÓÚÑáéíóúñ0-9\s]{2,36})["”]?/i.exec(text);
  if (m) return m[1].trim().split(/[,.]/)[0].slice(0, 48);
  return "Mi nueva tienda";
}

async function ensureClientAccount() {
  if (state.account?.token && state.account?.providerId) return state.account;
  let u;
  const suffix = Math.random().toString(36).slice(2, 7);
  try {
    u = await api("POST", "/v1/users", { handle: `comerciante_${suffix}`, display_name: "Comerciante Nuevo" }, null);
  } catch (err) {
    if (err.code === "SIGNUP_DISABLED") {
      throw new Error("Este servidor no permite crear cuentas nuevas en este momento. Pide a quien lo administra que las habilite.");
    }
    throw err;
  }
  const prov = await api("POST", "/v1/providers", { display_name: "Mi Negocio", kind: "HUMAN" }, u.token);
  state.account = { handle: u.user.handle, name: u.user.display_name, token: u.token, providerId: prov.id };
  save();
  await refreshBackends();
  renderRail();
  return state.account;
}

function backendOptions() {
  const opts = [];
  for (const b of state.backends) {
    if (b.id === "personal-codex" || b.id === "personal-agy") {
      const models = b.catalog || [];
      const recommended = models.find(m => m.isDefault);
      const pretty = m => b.id === "personal-codex" ? m.label.replace(/-(Astra|Sol|Luna|Terra)$/i, " $1") : m.label;
      const fallbackDetail = b.id === "personal-agy" ? "De Antigravity" : "De Codex";
      opts.push({ value: b.id, label: "Automático", detail: recommended ? pretty(recommended) : fallbackDetail,
        short: recommended ? "Auto · " + pretty(recommended) : BACKEND_LABELS[b.id],
        explicit: recommended && b.id + "::" + recommended.id, efforts: recommended?.efforts, defaultEffort: recommended?.defaultEffort });
      for (const m of models) opts.push({ value: b.id + "::" + m.id, label: pretty(m),
        efforts: m.efforts, defaultEffort: m.defaultEffort });
    } else if (b.id === "personal-claude") {
      for (const model of b.models || ["default"]) {
        opts.push(model === "default" ? { value: b.id, label: "Claude Code" }
          : { value: b.id + "::" + model, label: "Claude · " + model[0].toUpperCase() + model.slice(1) });
      }
    } else if (b.id === "agy" && Array.isArray(b.models) && b.models.length) {
      for (const spec of b.models) {
        const [slot, model] = spec.includes(":") ? spec.split(":", 2) : ["primary", spec];
        const pretty = AGY_MODEL_SHORT[model] || model;
        opts.push({ value: `agy::${spec}`, label: `AGY · ${slot} (${pretty})` });
      }
    } else if (b.id === "nim" && Array.isArray(b.models) && b.models.length) {
      for (const m of b.models) {
        opts.push({ value: `nim::${m}`, label: m });
      }
    } else {
      opts.push({ value: b.id, label: BACKEND_LABELS[b.id] || b.id });
    }
  }
  return opts;
}

async function refreshBackends() {
  if (!state.account?.token) {
    state.backends = [];
    renderBackends();
    return;
  }
  try {
    const r = await api("GET", "/v1/agent/backends");
    state.backends = r.backends || [];
    state.codiaAvailable = r.codia_available === true;
    const opts = backendOptions();
    if (!opts.some((o) => o.value === state.selectedBackend)) {
      const agyDef = state.backends.find((b) => b.id === "agy");
      const nimDef = state.backends.find((b) => b.id === "nim");
      const pref = opts.find(o => o.value.startsWith("personal-"))?.value
        || opts.find(o => o.value === "codia")?.value
        || (agyDef?.models?.length ? `agy::${agyDef.model || agyDef.models[0]}` : null)
        || (nimDef?.models?.length ? `nim::${nimDef.model || nimDef.models[0]}` : null)
        || opts.find((o) => o.value === "claude-code")?.value
        || opts.find((o) => o.value === "codex")?.value
        || opts[0]?.value
        || "";
      state.selectedBackend = pref;
      state.reasoningEffort = "";
      save();
    }
  } catch {
    state.backends = [];
  }
  renderBackends();
  renderMessages();
}

// A signed-in operator may have access to additional backends.
function studioUnavailable() {
  return isPagesDemo || (state.account?.token ? !state.backends.length : state.config.studio_available === false);
}

function renderBackends() {
  const sel = $("#backend-select");

  sel.replaceChildren();
  if (!state.account) {
    sel.append(h("option", { value: "" }, "Agente automático"));
    picker.render();
    renderExploreMenu();
    return;
  }
  const opts = backendOptions();
  if (!opts.length) {
    sel.append(h("option", { value: "" }, "Sin agente configurado"));
    picker.render();
    renderExploreMenu();
    return;
  }
  for (const o of opts) {
    sel.append(h("option", { value: o.value, selected: o.value === state.selectedBackend }, o.label));
  }
  sel.value = state.selectedBackend;
  picker.render();
  renderExploreMenu();
}

function setExploreOpen(open) {
  const btn = $("#explore-btn");
  const menu = $("#explore-menu");
  if (!btn || !menu) return;
  if (open) renderExploreMenu();
  menu.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  if (open) menu.querySelector("input, textarea")?.focus();
}

function renderExploreMenu() {
  const menu = $("#explore-menu");
  if (!menu) return;
  const hasCodex = state.backends.some((b) => b.id === "personal-codex");
  const busy = Boolean(state.runningSessionId || state.isSubmitting);

  const photoInput = h("input", {
    type: "text",
    class: "explore-input",
    id: "explore-photo-input",
    maxlength: "90",
    placeholder: "Ej. concha pan dulce, dona de chocolate",
    "aria-label": "Describe la foto que quieres buscar",
  });
  const submitPhoto = () => {
    const q = photoInput.value.trim();
    if (q.length < 2) return toast("Escribe al menos 2 caracteres para buscar fotos.");
    setExploreOpen(false);
    sendPrompt(`Busca fotos de internet con licencia para: ${q}. Muéstrame opciones para elegir.`);
  };
  photoInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      submitPhoto();
    }
  });

  const searchSection = h("div", { class: "explore-section" },
    h("div", { class: "explore-section-head" },
      h("strong", {}, "Buscar fotos"),
      h("small", {}, "Openverse y Wikimedia"),
    ),
    h("div", { class: "explore-row" },
      photoInput,
      h("button", {
        type: "button",
        class: "primary-btn",
        disabled: busy,
        onclick: submitPhoto,
      }, "Buscar"),
    ),
  );

  let gptSection;
  if (hasCodex) {
    const gptInput = h("textarea", {
      class: "explore-textarea",
      id: "explore-gpt-input",
      rows: "2",
      maxlength: "400",
      placeholder: "Ej. Ilustración cálida de un bigote de pan dulce sobre mesa de madera",
      "aria-label": "Describe la ilustración que quieres generar con GPT",
    });
    const submitGpt = () => {
      const desc = gptInput.value.trim();
      if (desc.length < 2) return toast("Describe la ilustración en al menos 2 caracteres.");
      const codexSel = state.selectedBackend.startsWith("personal-codex::")
        ? state.selectedBackend
        : "personal-codex";
      setExploreOpen(false);
      sendPrompt(desc, {
        mode: "image",
        backendOverride: codexSel,
        displayText: `Generar ilustración: ${desc}`,
      });
    };
    gptInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submitGpt();
      }
    });
    gptSection = h("div", { class: "explore-section", id: "explore-gpt-section" },
      h("div", { class: "explore-section-head" },
        h("strong", {}, "Generar con GPT"),
        h("small", {}, "Ilustración con tu cuenta"),
      ),
      gptInput,
      h("div", { class: "explore-actions" },
        h("button", {
          type: "button",
          class: "primary-btn",
          id: "explore-gpt-submit",
          disabled: busy,
          onclick: submitGpt,
        }, "Generar"),
      ),
    );
  } else {
    gptSection = h("div", { class: "explore-section", id: "explore-gpt-section" },
      h("div", { class: "explore-section-head" },
        h("strong", {}, "Generar con GPT"),
        h("small", {}, "Requiere Codex"),
      ),
      h("p", { class: "explore-note" }, "Conecta tu cuenta de ChatGPT · Codex para crear ilustraciones originales desde aquí."),
    );
  }

  menu.replaceChildren(searchSection, gptSection);
}

async function refreshSites() {
  if (!state.account?.token) {
    state.sites = [];
    renderRail();
    return;
  }
  try {
    state.sites = await api("GET", "/v1/sites");
  } catch {
    state.sites = [];
  }
  renderRail();
}

let activeSiteEpoch = 0;
async function loadActiveSite(siteId, openArtifact = false) {
  const epoch = ++activeSiteEpoch;
  if (state.activeSiteId !== siteId || state.editorSiteId !== siteId) {
    state.editorDoc = null; state.editorNonce = null; state.editorSelectedId = null; state.editorSelectedRect = null;
    editorLoadEpoch++;
    // Clear the previous store only. An empty navigation at startup can race
    // the first real document in a sandboxed iframe on reload.
    const frame = $("#editor-frame"); if (frame?.srcdoc) frame.srcdoc = "";
    const bar = $("#editor-floating-bar"); if (bar) bar.hidden = true;
  }
  state.activeSiteId = siteId;
  save();
  if (!siteId || !state.account?.token) {
    state.activeSite = null;
    state.activeVersions = [];
    state.activeOrders = [];
    state.previewUrl = null;
    setArtifactOpen(false);
    renderAll();
    return;
  }
  try {
    const [site, versions, orders, mediaRes, sessions] = await Promise.all([
      api("GET", `/v1/sites/${siteId}`),
      api("GET", `/v1/sites/${siteId}/versions`).catch(() => []),
      api("GET", `/v1/sites/${siteId}/orders`).catch(() => []),
      api("GET", `/v1/sites/${siteId}/media`).catch(() => ({ media: [] })),
      api("GET", `/v1/sites/${siteId}/agent-sessions`).catch(() => []),
    ]);
    let previewUrl = null;
    const activeVersions = Array.isArray(versions) ? versions : [];
    if (site.status === "PUBLISHED" && !(editSiteId === siteId && activeVersions[0] && activeVersions[0].id !== site.published_version_id && !isPagesDemo)) {
      previewUrl = `/s/${site.slug}/?v=${encodeURIComponent(site.published_version_id || Date.now())}`;
    } else if (activeVersions.length) {
      const link = await api("POST", `/v1/sites/${siteId}/versions/${activeVersions[0].id}/preview`, {}).catch(() => null);
      previewUrl = link?.preview_url || null;
    }
    if (epoch !== activeSiteEpoch || state.activeSiteId !== siteId) return;
    state.activeSite = site;
    state.activeVersions = activeVersions;
    state.activeOrders = Array.isArray(orders) ? orders : [];
    state.activeMedia = Array.isArray(mediaRes?.media) ? mediaRes.media : [];
    state.previewUrl = previewUrl;
    if ((!state.threads[siteId] || !state.threads[siteId].length) && Array.isArray(sessions) && sessions.length) {
      const restored = [];
      for (const s of [...sessions].reverse()) {
        restored.push({ role: "user", text: s.task || "" });
        restored.push({
          role: "assistant",
          text: s.result || (s.status === "DONE" ? "Cambios aplicados en el borrador." : `Conversación: ${SESSION_STATUS_LABELS[String(s.status || "UNKNOWN").toUpperCase()] || "Sin estado"}`),
          backend: s.model && s.model !== "default" && s.backend.startsWith("personal-") ? s.backend + "::" + s.model : s.backend,
          status: String(s.status || "UNKNOWN").toUpperCase(),
          steps: [],
        });
      }
      state.threads[siteId] = restored;
      save();
    } else if (Array.isArray(state.threads[siteId]) && !state.runningSessionId) {
      const hasBackendRunning = Array.isArray(sessions) && sessions.some((s) => s.status === "RUNNING");
      if (!hasBackendRunning) {
        let repaired = false;
        for (const turn of state.threads[siteId]) {
          if (turn.role !== "user" && turn.status === "RUNNING") {
            turn.status = "FAILED";
            turn.error = true;
            if (!turn.text) turn.text = "La sesión no se pudo iniciar o se interrumpió.";
            repaired = true;
          }
        }
        if (repaired) save();
      }
    }
    if (openArtifact && (isPagesDemo || state.previewUrl || site.status === "PUBLISHED" || editSiteId === siteId)) {
      setArtifactOpen(true);
    }
  } catch (err) {
    if (epoch !== activeSiteEpoch) return;
    toast("No se pudo cargar la tienda: " + err.message);
  }
  renderAll();
}

function isMobileOverlay() { return window.matchMedia?.("(max-width: 1080px)")?.matches ?? false; }
let railRestoreFocus = null;
let artifactRestoreFocus = null;
function syncInert() {
  const sh = $("#shell");
  const railClosed = sh.dataset.rail === "closed";
  const artifactClosed = sh.dataset.artifact !== "open";
  const rail = $("#rail");
  const artifact = $("#artifact-pane");
  rail.inert = railClosed;
  if (railClosed) rail.setAttribute("aria-hidden", "true");
  else rail.removeAttribute("aria-hidden");
  artifact.inert = artifactClosed;
  if (artifactClosed) artifact.setAttribute("aria-hidden", "true");
  else artifact.removeAttribute("aria-hidden");
  $(".chat-pane").inert = isMobileOverlay() && !artifactClosed;
  $("#rail-backdrop").hidden = !(isMobileOverlay() && !railClosed);
}
function setRail(open, restore = true) {
  const sh = $("#shell");
  if (open) railRestoreFocus = document.activeElement;
  sh.dataset.rail = open ? "open" : "closed";
  syncInert();
  if (!open && restore && railRestoreFocus?.focus) railRestoreFocus.focus();
}
function confirmAction(message) {
  const dialog = $("#confirm-dialog");
  $("#confirm-message").textContent = message;
  if (!dialog?.showModal) return Promise.resolve(window.confirm(message));
  return new Promise((resolve) => {
    const accept = $("#confirm-accept");
    const done = (ok) => { dialog.removeEventListener("close", onClose); resolve(ok); };
    const onClose = () => done(dialog.returnValue === "confirm");
    dialog.addEventListener("close", onClose, { once: true });
    dialog.showModal();
    accept.focus();
  });
}
function setArtifactOpen(open) {
  const shell = $("#shell");
  shell.dataset.artifact = open ? "open" : "closed";
  const btn = $("#toggle-artifact");
  const lbl = $("#toggle-artifact-label");
  btn.hidden = !state.activeSite;
  lbl.textContent = open ? "Ocultar vista previa" : "Vista previa";
  if (open) artifactRestoreFocus = document.activeElement;
  syncInert();
  if (!open && artifactRestoreFocus?.focus) artifactRestoreFocus.focus();
}

function renderRail() {
  const accountButton = $("#codia-account");
  if (accountButton) accountButton.textContent = state.backends.some(b => b.id === "codia" || b.id.startsWith("personal-")) ? "Gestionar CoDiA" : "Configurar CoDiA";
  const easyLink = document.querySelector('.rail a[href*="facil"]');
  if (easyLink) {
    const base = isPagesDemo ? "./facil.html" : "/facil";
    easyLink.href = state.activeSite?.id
      ? `${base}?site=${encodeURIComponent(state.activeSite.id)}&editar=1&guia=0`
      : base;
  }
  const list = $("#store-list");
  list.replaceChildren();
  if (!state.sites.length) {
    list.append(h("div", { class: "store-empty" }, "Aún no tienes tiendas. Escribe en el chat para crear la primera."));
  } else {
    for (const s of state.sites) {
      const active = s.id === state.activeSiteId;
      const specName = s.name || (typeof s.spec === "string" ? JSON.parse(s.spec)?.name : s.spec?.name) || s.slug;
      list.append(h("button", {
        class: "store-item" + (active ? " on" : ""),
        title: `/${s.slug}`,
        onclick: () => loadActiveSite(s.id, true),
      },
        h("span", { class: "store-item-name" }, specName),
        h("span", { class: "dot " + (s.status === "PUBLISHED" ? "ok" : "warn"), title: s.status === "PUBLISHED" ? "Publicada" : "Borrador" }),
      ));
    }
  }

  const mode = state.config.payments_mode || "off";
  const dot = $("#pey-dot");
  const lbl = $("#pey-label");
  dot.className = "dot " + (mode === "live" ? "ok" : mode === "fixture" ? "warn" : "");
  lbl.textContent = mode === "live" ? "Pey en vivo (cobros reales)" : mode === "fixture" ? "Pey en modo prueba" : "Cobros desactivados";

  if (state.account) {
    $("#account-handle").textContent = "@" + state.account.handle;
    $("#account-sub").textContent = "Sesión de cliente activa";
  } else {
    $("#account-handle").textContent = "Cliente nuevo";
    $("#account-sub").textContent = "Se crea al primer mensaje";
  }
}

function renderTopbar() {
  const title = $("#thread-title");
  const badge = $("#thread-badge");
  const toggleBtn = $("#toggle-artifact");
  if (!state.activeSite) {
    title.textContent = "Nueva tienda";
    badge.hidden = true;
    toggleBtn.hidden = true;
    return;
  }
  title.textContent = state.activeSite.spec?.name || state.activeSite.slug;
  badge.hidden = false;
  if (state.activeSite.status === "PUBLISHED") {
    badge.textContent = "Publicada";
    badge.className = "pill live";
  } else {
    badge.textContent = "Borrador";
    badge.className = "pill";
  }
  toggleBtn.hidden = false;
}

let pendingMessagesRender = false;
function renderMessages(forceScroll = false) {
  const box = $("#messages");
  const active = document.activeElement;
  if (!forceScroll && active && box.contains(active) && ["SELECT", "INPUT", "TEXTAREA"].includes(active.tagName)) {
    pendingMessagesRender = true;
    active.addEventListener("blur", () => {
      if (pendingMessagesRender) {
        pendingMessagesRender = false;
        renderMessages();
      }
    }, { once: true });
    return;
  }
  pendingMessagesRender = false;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const thread = state.activeSiteId ? (state.threads[state.activeSiteId] || []) : [];
  const agentUnavailable = studioUnavailable();
  const composerWrap = $(".composer-wrap");
  if (composerWrap) composerWrap.hidden = agentUnavailable;
  box.replaceChildren();
  // The composer is the primary action on a first run; only then does it get the emphasis border.
  const composer = $("#composer");
  if (composer) composer.dataset.firstRun = thread.length ? "false" : "true";

  const editing = Boolean(state.activeSite && (editSiteId === state.activeSite.id || isPagesDemo || state.selectedBackend === "codia" || state.selectedBackend.startsWith("personal-")));
  if (!thread.length || (editing && agentUnavailable)) {
    const facilBase = isPagesDemo ? "./facil.html" : "/facil";
    const facilHref = state.activeSiteId
      ? `${facilBase}?site=${encodeURIComponent(state.activeSiteId)}${editing ? "&editar=1&guia=0" : ""}`
      : facilBase;
    const shopName = state.activeSite?.spec?.name || state.activeSite?.slug;
    const editIntro = agentUnavailable
      ? `Abriste «${shopName}» en Studio. El agente de diseño aún no está conectado. Configura tu acceso para pedir cambios con tus palabras.`
      : `¿Qué quieres cambiar en «${shopName}»? Escribe tu idea o elige una sugerencia y ajústala antes de enviarla.`;
    box.append(h("div", { class: "welcome" },
      h("h1", {}, editing ? "CoDiA Diseñador" : "¿Qué tienda vamos a construir hoy?"),
      h("p", { class: "welcome-sub" }, editing ? editIntro : agentUnavailable
        ? state.config.codia_local ? "Elige tu cuenta de ChatGPT, Claude Code, Grok o Antigravity para crear o editar tu tienda con CoDiA." : "En esta versión no hay un agente de Studio activo. Puedes crear y publicar tu tienda con el asistente Modo Fácil."
        : "Escríbeme abajo qué vendes, con tus palabras. Yo armo el borrador —textos, fotos y catálogo— y tú decides cuándo se publica. Si prefieres ver de dónde partir, empieza con un ejemplo."),
      agentUnavailable || !state.backends.some(b => b.id === "codia" || b.id.startsWith("personal-"))
        ? h("button", { type: "button", class: "primary-btn", id: "connect-codia", onclick: () => codia.open() }, "Conectar CoDiA")
        : null,
      ...(!agentUnavailable ? [h("div", { class: "examples", role: "group", "aria-label": editing ? "Ideas para editar tu tienda" : "Ejemplos de tienda para empezar" },
        ...(editing ? EDIT_STARTERS : STARTERS).map((st) =>
          h("button", {
            type: "button",
            class: "starter",
            onclick: () => {
              $("#prompt").value = st.prompt;
              autoSizePrompt();
              if (editing) $("#prompt").focus();
              else sendPrompt(st.prompt);
            },
          },
            h("span", { class: "starter-copy" },
              h("strong", {}, st.title),
              h("span", {}, st.desc),
            ),
            h("span", { class: "starter-go" }, editing ? "Usar idea" : "Empezar"),
          ),
        ),
      )] : []),
      editing ? h("p", { class: "welcome-alt" }, h("a", { href: facilHref }, "Volver a Modo Fácil")) :
      h("p", { class: "welcome-alt" },
        agentUnavailable ? "Continúa en " : "¿Prefieres no conversar? El ",
        h("a", { href: facilHref }, "Modo Fácil"),
        agentUnavailable ? " para completar tu tienda." : " arma la tienda en 4 pasos con fotos, productos, WhatsApp y un código QR para imprimir.",
      ),
    ));
    if (!thread.length) return;
  }

  for (const [index, turn] of thread.entries()) {
    if (turn.role === "user") {
      const kids = [];
      if (turn.photos?.length) {
        kids.push(h("div", { class: "msg-photos" }, ...turn.photos.map((ph) =>
          h("img", { src: ph.url, alt: ph.filename || "Foto subida", loading: "lazy" }),
        )));
      }
      kids.push(h("div", { class: "bubble-user" }, turn.text));
      box.append(h("div", { class: "turn user" }, ...kids));
      continue;
    }

    const parts = [
      h("div", { class: "agent-head" },
        h("span", { class: "agent-avatar" }, "Co", h("span", {}, "DiA")),
        h("span", {}, turn.backend?.startsWith("nim::") ? turn.backend.slice(5) : (BACKEND_LABELS[turn.backend] || backendOptions().find(o => o.value === turn.backend)?.label || turn.backend || "Agente ISyMarket")),
      ),
    ];

    const running = turn.status === "RUNNING";
    const completed = !turn.error && ["DONE", "SUCCEEDED"].includes(turn.status);
    if (turn.steps?.length || running) {
      const label = running ? "CoDiA está trabajando…"
        : completed ? "Completado" : turn.status === "CANCELLED" ? "Detenido" : "Tarea interrumpida";
      const det = h("details", { class: "trace", open: turn.showActivity,
        ontoggle: () => { if (det.isConnected) turn.showActivity = det.open; } },
        h("summary", {},
          h("span", { class: "trace-left" },
            running ? h("span", { class: "spinner" }) : h("span", { class: completed ? "dot ok" : "dot warn" }),
            h("span", {}, label),
          ),
          h("span", {}, "Actividad"),
        ),
        h("div", { class: "trace-steps" }, ...(turn.steps || []).map((st) =>
          h("div", { class: "trace-step" },
            h("span", {}, TOOL_LABELS[st.tool] || st.tool, " ", h("code", {}, st.tool)),
            h("span", { class: st.ok === false ? "bad" : "ok" }, st.ok === false ? "error" : st.done ? "listo" : "…"),
          ),
        )),
      );
      parts.push(det);
    }

    const oldLimit = turn.text?.startsWith("TOO_MANY_STEPS:");
    if (turn.text) {
      const message = oldLimit ? "El turno anterior se interrumpió. Puedes retomar el encargo desde el borrador actual." : turn.text;
      parts.push(h("div", { class: "agent-body" + (turn.error && !oldLimit ? " err" : "") }, renderMarkdown(message, document)));
    }
    const previous = thread[index - 1];
    if (!agentUnavailable && oldLimit && previous?.role === "user" && previous.text) {
      parts.push(h("button", { type: "button", class: "pill-btn", onclick: () => {
        const prompt = $("#prompt");
        if (prompt.value.trim()) return toast("Guarda o envía primero el mensaje que estás escribiendo.");
        prompt.value = "Retoma el encargo original. Revisa el borrador y completa solo lo pendiente. Conserva las fotos elegidas y evita duplicar productos. No publiques.\n\n" + previous.text;
        autoSizePrompt();
        prompt.focus();
      } }, "Retomar encargo"));
    }

    if (turn.templateCards?.length) {
      parts.push(renderChatTemplatePicker(turn));
    }

    if (turn.photoPickers?.length) {
      for (const picker of turn.photoPickers) {
        if (picker?.candidates) parts.push(renderChatPhotoPicker(picker));
      }
    } else if (turn.photoPicker?.candidates?.length) {
      parts.push(renderChatPhotoPicker(turn.photoPicker));
    }

    if (turn.geminiCards?.length || turn.geminiCard?.prompt) {
      parts.push(renderChatGeminiGrid(turn));
    }

    if (turn.builtVersion) {
      parts.push(h("div", { class: "inline-card" },
        h("div", {},
          h("strong", {}, `Vista previa lista (versión ${turn.builtVersion})`),
          h("span", {}, "Ábrela en el panel derecho o publícala cuando estés listo."),
        ),
        h("button", { class: "pill-btn", type: "button", onclick: () => { state.artifactTab = "preview"; setArtifactOpen(true); renderArtifact(); } }, "Abrir vista previa"),
      ));
    }

    box.append(h("div", { class: "turn agent" }, ...parts));
  }

  if (forceScroll || nearBottom) {
    box.scrollTop = box.scrollHeight;
  }
}

function renderArtifact() {
  const site = state.activeSite;
  const stage = $("#frame-stage");
  const frame = $("#preview-frame");
  const empty = $("#frame-empty");
  const shop = $("#shop-view");
  const details = $("#details-view");
  const tplView = $("#templates-view");
  const edView = $("#editor-view");
  const status = $("#artifact-status");
  const pubBtn = $("#publish-btn");
  const rebBtn = $("#rebuild-btn");
  const ext = $("#open-external");
  const vpToggle = $("#viewport-toggle");

  for (const b of $$("[data-art-tab]")) {
    const selected = b.dataset.artTab === state.artifactTab;
    b.classList.toggle("on", selected);
    b.setAttribute("aria-selected", selected ? "true" : "false");
    b.setAttribute("tabindex", selected ? "0" : "-1");
  }
  for (const b of $$("[data-vp]")) b.classList.toggle("on", b.dataset.vp === state.viewport);
  stage.dataset.vp = state.viewport;
  const edStage = $("#editor-stage");
  if (edStage) edStage.dataset.vp = state.viewport;

  if (tplView) tplView.hidden = true;
  if (edView) edView.hidden = true;
  if (shop) shop.hidden = true;

  if (!site) {
    stage.hidden = false;
    details.hidden = true;
    frame.hidden = true;
    empty.hidden = false;
    empty.textContent = "Aquí aparecerá tu tienda en vivo en cuanto el agente genere la primera versión.";
    status.textContent = "Sin tienda activa";
    pubBtn.disabled = true;
    rebBtn.hidden = true;
    ext.hidden = true;
    return;
  }

  const latest = state.activeVersions[0] || null;
  const isPublished = site.status === "PUBLISHED";
  const liveLatest = latest && latest.id === site.published_version_id;

  rebBtn.hidden = false;
  pubBtn.disabled = false;
  pubBtn.textContent = isPublished && liveLatest ? "Publicada" : isPublished ? "Publicar cambios" : "Publicar tienda";
  pubBtn.disabled = Boolean(isPublished && liveLatest);

  status.textContent = isPublished
    ? `Publicada · versión ${site.published_version || latest?.n || 1}`
    : latest
      ? `Borrador v${latest.n} · sin publicar`
      : "Borrador sin generar";

  if (state.artifactTab === "templates") {
    details.hidden = true;
    if (state.templatePreviewId) {
      stage.hidden = false;
      vpToggle.hidden = false;
      const previewUrl = `/v1/templates/${encodeURIComponent(state.templatePreviewId)}/preview`;
      empty.hidden = true;
      frame.hidden = false;
      ext.hidden = false;
      ext.href = previewUrl;
      if (frame.dataset.src !== previewUrl) {
        frame.removeAttribute("srcdoc");
        frame.dataset.src = previewUrl;
        frame.src = previewUrl;
      }
      tplView.hidden = false;
      tplView.classList.add("previewing");
      tplView.replaceChildren(
        h("div", { class: "ed-row" },
          h("button", { class: "subtle-btn ico-btn", onclick: () => { state.templatePreviewId = null; renderArtifact(); } }, h("span", { class: "ico ico-undo", "aria-hidden": "true" }), "Volver a plantillas"),
          h("button", { class: "primary-btn", onclick: () => applyTemplateFromUI(state.templatePreviewId) }, "Aplicar esta plantilla al borrador"),
        ),
      );
      return;
    }
    stage.hidden = true;
    vpToggle.hidden = true;
    ext.hidden = true;
    tplView.classList.remove("previewing");
    tplView.hidden = false;
    renderTemplatesBrowser();
    return;
  }

  if (state.artifactTab === "editor") {
    stage.hidden = true;
    details.hidden = true;
    vpToggle.hidden = false;
    ext.hidden = true;
    edView.hidden = false;
    loadAndRenderEditor(site.id);
    return;
  }

  if (state.artifactTab === "shop") {
    stage.hidden = true;
    details.hidden = true;
    vpToggle.hidden = true;
    ext.hidden = true;
    shop.hidden = false;
    renderShop(site, isPublished);
    return;
  }

  if (state.artifactTab === "details") {
    stage.hidden = true;
    vpToggle.hidden = true;
    details.hidden = false;
    ext.hidden = !isPublished;
    if (isPublished) ext.href = `/s/${site.slug}/`;
    renderDetails(site);
    return;
  }

  details.hidden = true;
  stage.hidden = false;
  vpToggle.hidden = false;

  const targetUrl = state.previewUrl;

  if (isPagesDemo) {
    // The sandboxed checkout has an opaque origin and cannot read the Pages
    // catalog in localStorage. Render the selected draft in the parent instead.
    const draft = { ...site.spec, products: site.products };
    try {
      const saved = JSON.parse(localStorage.getItem("ism.facil.draft.v1") || "null");
      if (saved?.siteId === site.id && saved.draft) {
        for (const key of ["buttonSize", "promoBanner", "framing"]) draft[key] = saved.draft[key];
      }
    } catch {}
    empty.hidden = true;
    frame.hidden = false;
    frame.removeAttribute("src");
    delete frame.dataset.src;
    const show = (html) => {
      if (site === state.activeSite && state.artifactTab === "preview" && frame.srcdoc !== html) frame.srcdoc = html;
    };
    const showLocal = () => import("./facil_logic.js")
      .then(({ renderLocalPreviewHtml }) => show(renderLocalPreviewHtml(draft)))
      .catch(() => toast("No se pudo cargar la vista previa local."));
    if (localStorage.getItem("ism.pages.editor.v1." + site.id)) {
      import("./pages_editor.js").then(({ previewDraft }) => show(previewDraft(site))).catch(() => {
        showLocal();
        toast("No se pudo cargar el diseño del borrador.");
      });
    } else showLocal();
    ext.hidden = !isPublished;
    if (isPublished) ext.href = window.isymarketDemoStoreUrl(site.slug);
    status.textContent = "Vista previa del borrador";
    return;
  }

  if (!targetUrl) {
    frame.hidden = true;
    empty.hidden = false;
    empty.textContent = "Todavía no hay una vista previa generada. Pídele al agente que la genere o usa «Actualizar vista previa».";
    ext.hidden = true;
    return;
  }

  empty.hidden = true;
  frame.hidden = false;
  ext.hidden = false;
  ext.href = targetUrl;
  if (frame.dataset.src !== targetUrl) {
    frame.dataset.src = targetUrl;
    frame.src = targetUrl;
  }
}

function renderShop(site, isPublished) {
  const box = $("#shop-view");
  if (!box) return;
  const storeUrl = `/tienda/${encodeURIComponent(String(site.slug || ""))}`;
  const paymentMode = state.config?.payments_mode === "live" ? "Pagos en vivo" : "Modo demo de cobro";
  const action = isPublished
    ? h("a", {
        class: "shop-open-link",
        href: storeUrl,
        target: "_blank",
        rel: "noopener noreferrer",
      }, "Abrir tienda y cobro")
    : h("span", { class: "shop-disabled-link" }, "Publica la tienda para habilitar el cobro público.");
  const copy = isPublished
    ? h("button", {
        type: "button",
        class: "ghost-btn",
        onclick: async (e) => {
          try {
            await navigator.clipboard.writeText(new URL(storeUrl, location.origin).href);
            e.currentTarget.textContent = "Enlace copiado";
            setTimeout(() => { e.currentTarget.textContent = "Copiar enlace"; }, 1600);
          } catch {
            toast("No se pudo copiar el enlace. Puedes seleccionarlo en la barra del navegador.");
          }
        },
      }, "Copiar enlace")
    : null;
  box.replaceChildren(
    h("div", { class: "shop-card" },
      h("div", { class: "shop-card-content" },
        h("h2", {}, "Tienda y cobro"),
        h("p", {}, isPublished
          ? "Se abre en una pestaña nueva: por seguridad, el carrito y el cobro con Pey solo funcionan ahí, fuera de la vista previa."
          : "La tienda y el cobro se activan cuando publicas una versión del borrador."),
        h("div", { class: "shop-meta" },
          h("span", { class: "pill" }, paymentMode),
          h("code", {}, storeUrl),
        ),
        h("div", { class: "shop-actions" }, action, copy),
      ),
    ),
  );
  if (!isPagesDemo && state.config?.linq_mode) mountLinq(box, site, isPublished);
}

function renderDetails(site) {
  const box = $("#details-view");
  const prods = site.products || [];
  const apiBase = location.origin;

  const prodRows = prods.length
    ? prods.map((p) => h("div", { class: "detail-row" },
      h("div", {}, h("strong", {}, p.name), h("div", { class: "detail-muted" }, `${p.sku} · ${p.category || "General"}`)),
      h("strong", { class: "money" }, mxn(p.price_cents)),
    ))
    : [h("div", { class: "detail-muted" }, "Sin productos todavía.")];

  const verRows = state.activeVersions.length
    ? state.activeVersions.slice(0, 6).map((v) => h("div", { class: "detail-row" },
      h("div", {},
        h("strong", {}, `Versión ${v.n}`),
        h("div", { class: "detail-muted" }, v.live ? "Activa ahora" : new Date(v.created_at).toLocaleString("es-MX")),
      ),
      v.live
        ? h("span", { class: "pill live" }, "En vivo")
        : h("button", { class: "subtle-btn", onclick: () => publishVersion(v.id) }, "Activar"),
    ))
    : [h("div", { class: "detail-muted" }, "Todavía no hay ninguna versión generada.")];

  const ordRows = state.activeOrders.length
    ? state.activeOrders.slice(0, 8).map((o) => h("div", { class: "detail-row" },
      h("div", {},
        h("strong", {}, `Pedido ${o.id.slice(-8)}`),
        h("div", { class: "detail-muted" }, `${ORDER_STATUS_LABELS[String(o.status || "").toUpperCase()] || "En proceso"} · ${new Date(o.created_at).toLocaleTimeString("es-MX")}`),
      ),
      h("strong", { class: "money" }, mxn(o.total_cents)),
    ))
    : [h("div", { class: "detail-muted" }, "Sin pedidos todavía.")];

  const snippet = `<script src="${apiBase}/peyhost.js"></script>\n<script>\n  PeyHost.checkout({\n    api: "${apiBase}",\n    slug: "${site.slug}",\n    items: [{ sku: "${prods[0]?.sku || "SKU-1"}", qty: 1 }],\n    method: "LINK",\n    redirect: true\n  });\n</script>`;

  const caps = state.capabilities;
  const avail = (v) => (v === "available" ? "Disponible" : v === "demo" ? "Modo de prueba" : v === "live" ? "En vivo" : "Todavía no");
  const paymentText = caps
    ? (caps.payments?.status === "live"
        ? "Cobros reales activos"
        : caps.payments?.status === "demo"
          ? "Modo de prueba, sin dinero real"
          : "Cobros desactivados")
    : "";
  // The server reports style slots as indices; name them from the styles the editor really offers.
  const reportedProfiles = Array.isArray(caps?.framework?.profiles) ? caps.framework.profiles : [];
  const knownProfiles = reportedProfiles.filter((id) => PROFILE_LABELS[id]);
  const profileNames = (knownProfiles.length ? knownProfiles : Object.keys(PROFILE_LABELS)).map((id) => PROFILE_LABELS[id]);
  const capRows = caps
    ? [
        ["Cobros", paymentText],
        ["Carrito y cotizador en pesos", caps.framework?.public_quote_endpoint ? "Disponible" : "Se activa al publicar"],
        ["Tallas y variantes", avail(caps.storefront?.product_variants_selector)],
        ["Envíos y recolección", avail(caps.storefront?.shipping_and_delivery)],
        ["Fotos en el chat", avail(caps.catalog_and_assets?.chat_file_attachments)],
        ["Estilos de tienda", profileNames.join(" · ")],
        ["Bloques extra", `${caps.framework?.registered_components ?? state.frameworkComponents.length} disponibles`],
        ["Conexión con otros programas", caps.framework?.commerce_mcp_endpoint ? "Disponible" : "Todavía no"],
        ["Dominios propios", avail(caps.hosting?.custom_domains)],
      ].map(([k, v]) => h("div", { class: "detail-row" }, h("span", { class: "detail-muted" }, k), h("strong", {}, v)))
    : [];

  box.replaceChildren(
    h("div", { class: "detail-box" }, h("h3", {}, `Catálogo (${prods.length})`), h("div", { class: "detail-list" }, ...prodRows)),
    h("div", { class: "detail-box" }, h("h3", {}, "Versiones"), h("div", { class: "detail-list" }, ...verRows)),
    h("div", { class: "detail-box" }, h("h3", {}, `Pedidos recientes (${state.activeOrders.length})`), h("div", { class: "detail-list" }, ...ordRows)),
    ...(capRows.length ? [h("div", { class: "detail-box" }, h("h3", {}, "Qué puede hacer tu tienda en este servidor"), h("div", { class: "detail-list" }, ...capRows))] : []),
    h("div", { class: "detail-box" },
      h("h3", {}, "Cobrar desde un sitio propio (avanzado)"),
      h("div", { class: "detail-lead" }, "Si además de la tienda tienes una página hecha aparte en Netlify, pega este bloque en ella: cobra con tu PeyHost sin exponer tus llaves. Está pensado para quien edita la página, no para el día a día de la tienda."),
      h("div", { class: "code-block" }, snippet),
    ),
  );
}

function renderAll() {
  renderRail();
  renderTopbar();
  renderMessages();
  renderArtifact();
}

function setRunningUI(running) {
  picker.setBusy(running || state.isSubmitting);
  const exploreBtn = $("#explore-btn");
  if (exploreBtn) exploreBtn.disabled = running || state.isSubmitting;
  if (running || state.isSubmitting) setExploreOpen(false);
  $("#send-btn").disabled = running || state.isSubmitting;
  $("#stop-btn").hidden = !running;
  $("#stop-btn").textContent = state.selectedBackend === "codia" ? "Dejar de seguir" : "Detener";
  $("#stop-btn").disabled = false;
}

function renderAttachStrip() {
  const strip = $("#attach-strip");
  if (!strip) return;
  if (!state.pendingFiles.length) {
    strip.hidden = true;
    strip.replaceChildren();
    return;
  }
  strip.hidden = false;
  strip.replaceChildren(
    ...state.pendingFiles.map((item, idx) =>
      h("div", { class: "attach-chip" },
        h("img", { src: item.previewUrl, alt: item.file.name }),
        h("span", {}, item.file.name),
        h("button", {
          type: "button",
          "aria-label": "Quitar " + item.file.name,
          onclick: () => {
            URL.revokeObjectURL(item.previewUrl);
            state.pendingFiles.splice(idx, 1);
            renderAttachStrip();
          },
        }, "×"),
      ),
    ),
  );
}

function addPendingFiles(fileList) {
  const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
  for (const file of [...fileList]) {
    if (state.pendingFiles.length >= 6) {
      toast("Máximo 6 fotos por mensaje.");
      break;
    }
    if (!allowed.has(file.type)) {
      toast("Solo se permiten fotos PNG, JPG o WebP.");
      continue;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast(`${file.name} supera el límite de 5 MB.`);
      continue;
    }
    state.pendingFiles.push({ file, previewUrl: URL.createObjectURL(file) });
  }
  renderAttachStrip();
}

async function uploadPhoto(siteId, file, role) {
  const fd = new FormData();
  fd.append("file", file, file.name);
  if (role) fd.append("role", role);
  const headers = {};
  if (state.account?.token) headers.authorization = `Bearer ${state.account.token}`;
  const res = await fetch(`/v1/sites/${siteId}/media`, { method: "POST", headers, body: fd });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error?.message || `Error al subir ${file.name}`);
  return { id: j.id, url: j.url, filename: j.filename };
}

async function uploadPendingFiles(siteId) {
  const uploaded = [];
  const files = state.pendingFiles.splice(0);
  renderAttachStrip();
  for (const item of files) {
    URL.revokeObjectURL(item.previewUrl);
    uploaded.push(await uploadPhoto(siteId, item.file));
  }
  return uploaded;
}

async function sendPrompt(rawText, opts = {}) {
  const isImageMode = opts.mode === "image";
  const hasPhotos = !isImageMode && state.pendingFiles.length > 0;
  const text = rawText.trim() || (hasPhotos ? "Subí estas fotos para usarlas en mi tienda." : "");
  if (!text || state.runningSessionId || state.isSubmitting) return;
  if (text.length > 24_000) return toast("Divide el mensaje en partes de hasta 24 000 caracteres.");
  state.isSubmitting = true;

  if (!opts.displayText) {
    $("#prompt").value = "";
    autoSizePrompt();
  }
  setRunningUI(true);
  let agentTurn = null;

  try {
    const acct = await ensureClientAccount();
    if (!state.backends.length) await refreshBackends();
    const selection = opts.backendOverride || state.selectedBackend;
    if (!selection) {
      throw new Error("No hay ningún agente activo en este servidor.");
    }

    const choice = backendOptions().find(o => o.value === selection);
    const reasoningEffort = !isImageMode && choice?.efforts?.includes(state.reasoningEffort) ? state.reasoningEffort : "";
    // First message with no active store: create a fresh draft store automatically
    let siteId = state.activeSiteId;
    if (!siteId) {
      const slug = slugFromPrompt(text);
      const name = nameFromPrompt(text);
      const created = await api("POST", "/v1/sites", {
        provider_id: acct.providerId,
        slug,
        name,
        tagline: "Creada con ISyMarket Studio",
      });
      siteId = created.id;
      state.activeSiteId = siteId;
      state.activeSite = created;
      await refreshSites();
    }

    const uploadedPhotos = hasPhotos ? await uploadPendingFiles(siteId) : [];
    const agentTask = uploadedPhotos.length
      ? `${text}\n\n[Fotos subidas por el comerciante (puedes usarlas en productos o logo):\n${uploadedPhotos.map((p) => `- ${p.filename}: ${p.url}`).join("\n")}\n]`
      : text;

    const thread = (state.threads[siteId] ||= []);
    thread.push({ role: "user", text: opts.displayText || text, ...(uploadedPhotos.length ? { photos: uploadedPhotos } : {}) });
    agentTurn = {
      role: "agent",
      backend: selection,
      status: "RUNNING",
      steps: [],
      text: "",
      error: false,
      builtVersion: null,
    };
    thread.push(agentTurn);
    save();
    renderAll();
    renderMessages(true);

    const [backend, model] = selection.split("::");
    const sess = await api("POST", `/v1/sites/${siteId}/agent-sessions`, {
      backend, ...(model ? { model } : {}),
      ...(model && reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      ...(isImageMode ? { mode: "image" } : {}),
      use_memory: isImageMode ? false : $("#codia-memory").checked,
      task: agentTask,
    });
    state.runningSessionId = sess.id;
    let after = 0;

    const poll = async () => {
      if (state.runningSessionId !== sess.id) return;
      try {
        const s = await api("GET", `/v1/agent-sessions/${sess.id}?after=${after}`);
        if (state.runningSessionId !== sess.id) return;
        const hadEvents = (s.events?.length || 0) > 0;
        for (const ev of s.events || []) {
          if (ev.seq <= after) continue;
          after = ev.seq;
          if (ev.kind === "tool_call") {
            agentTurn.steps.push({ tool: ev.data?.name || "herramienta", done: false, ok: true });
          } else if (ev.kind === "tool_result") {
            const last = [...agentTurn.steps].reverse().find((x) => !x.done);
            if (last) {
              last.done = true;
              last.ok = ev.data?.ok !== false;
            }
            const rawName = String(ev.data?.name || last?.tool || "").replace(/^mcp__[^_]+__/, "");
            let parsedResult = ev.data?.result;
            if (Array.isArray(parsedResult) && parsedResult[0]?.text) {
              try { parsedResult = JSON.parse(parsedResult.map((x) => x.text || "").join("")); } catch {}
            } else if (typeof parsedResult === "string" && parsedResult.trim().startsWith("{")) {
              try { parsedResult = JSON.parse(parsedResult); } catch {}
            }
            if ((rawName === "site_build_preview" || rawName === "site_build_version" || rawName === "isymarket_design" || rawName === "studio_orchestrate") && ev.data?.ok !== false) {
              agentTurn.builtVersion = parsedResult?.n || "nueva";
              const f = $("#preview-frame");
              if (f) f.dataset.src = "";
            }
            if ((rawName === "site_recommend_templates" || rawName === "site_list_templates") && ev.data?.ok !== false) {
              const list = (parsedResult?.templates || []).filter((t) => t.status === "PUBLISHED").slice(0, 6);
              if (list.length) agentTurn.templateCards = list;
            }
            if ((rawName === "assets.suggest_external_prompt" || rawName === "assets_suggest_external_prompt" || rawName === "studio_orchestrate") && ev.data?.ok !== false && (parsedResult?.items?.length || parsedResult?.prompt)) {
              const incoming = Array.isArray(parsedResult.items) && parsedResult.items.length
                ? parsedResult.items
                : [parsedResult];
              agentTurn.geminiCards ||= [];
              for (const item of incoming) {
                if (!item?.prompt) continue;
                const key = `${item.target_sku || item.target_role || ""}::${item.title || ""}`;
                const existing = agentTurn.geminiCards.find((c) => `${c.targetSku || c.targetRole || ""}::${c.title || ""}` === key);
                if (existing) {
                  existing.prompt = item.prompt;
                } else {
                  agentTurn.geminiCards.push({
                    id: `gem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    prompt: item.prompt,
                    title: item.title || "Imagen con tu cuenta de Gemini",
                    url: item.url || parsedResult.url || "https://gemini.google.com/app",
                    targetSku: item.target_sku || null,
                    targetRole: item.target_role || "product",
                    selectedTarget: null,
                    pendingDataUrl: null,
                    pendingFilename: null,
                    appliedUrl: null,
                    appliedTarget: null,
                  });
                }
              }
            }
            if ((rawName === "assets.search_candidates" || rawName === "assets_search_candidates" || rawName === "assets.generate_image" || rawName === "assets_generate_image" || rawName === "codex_image") && ev.data?.ok !== false) {
              const cands = (parsedResult?.candidates || []).slice(0, 8);
              if (Array.isArray(parsedResult?.candidates)) {
                const query = parsedResult?.query || parsedResult?.target?.name || "";
                const targetSku = parsedResult?.target_sku || null;
                const targetRole = parsedResult?.target_role || null;
                agentTurn.photoPickers ||= [];
                const groupKey = targetSku || targetRole || query || "general";
                const existing = agentTurn.photoPickers.find((p) => (p.targetSku || p.targetRole || p.query || "general") === groupKey);
                if (existing) {
                  if (cands.length) existing.candidates = (rawName.includes("generate_image") || rawName === "codex_image") ? [...cands, ...existing.candidates].slice(0, 8) : cands;
                  existing.query = query || existing.query;
                } else {
                  agentTurn.photoPickers.push({
                    query,
                    targetSku,
                    targetRole,
                    candidates: cands,
                    assigned: {},
                  });
                }
                agentTurn.photoPicker = agentTurn.photoPickers[agentTurn.photoPickers.length - 1];
              }
            }
          } else if ((ev.kind === "assistant" || (ev.kind === "text" && agentTurn.backend === "codia")) && ev.data?.text) {
            agentTurn.text = ev.data.text;
          }
        }

        // Fetch the next page only after advancing the cursor. Concurrent polls
        // previously replayed tool calls whenever a response took over 700 ms.
        if (s.events?.length === 500) {
          setTimeout(poll, 0);
          return;
        }
        if (s.status !== "RUNNING") {
          state.runningSessionId = null;
          state.isSubmitting = false;
          agentTurn.status = String(s.status || "UNKNOWN").toUpperCase();
          if (s.status === "DONE" || s.status === "SUCCEEDED") {
            if (agentTurn.backend === "codia") agentTurn.text = s.result || "Revisa la conversación en ChatGPT.";
            else if (!agentTurn.text) agentTurn.text = s.result || "Listo, actualicé tu tienda.";
          } else if (s.status === "CANCELLED") {
            agentTurn.text = agentTurn.backend === "codia"
              ? "Seguimiento detenido. La tarea puede continuar en ChatGPT." : agentTurn.text || "Sesión detenida.";
          } else {
            agentTurn.error = true;
            agentTurn.text = s.result || s.error || "El agente terminó con un error.";
          }
          setRunningUI(false);
          save();
          await refreshSites();
          await loadActiveSite(siteId, true);
          return;
        }
        if (hadEvents) renderMessages();
        setTimeout(poll, 700);
      } catch (err) {
        state.runningSessionId = null;
        state.isSubmitting = false;
        agentTurn.status = "FAILED";
        agentTurn.error = true;
        agentTurn.text = err.message;
        setRunningUI(false);
        save();
        renderMessages();
      }
    };

    await poll();
  } catch (err) {
    if (agentTurn && agentTurn.status === "RUNNING") {
      agentTurn.status = "FAILED";
      agentTurn.error = true;
      agentTurn.text = err?.message || "No se pudo iniciar la sesión del agente.";
      save();
      renderMessages();
    }
    state.isSubmitting = false;
    setRunningUI(false);
    toast(err.message);
  }
}

async function publishVersion(versionId) {
  if (!state.activeSiteId) return;
  if (!await confirmAction("Publicar esta versión hará visible la tienda. ¿Quieres continuar?")) return;
  try {
    const body = versionId ? { version_id: versionId } : {};
    await api("POST", `/v1/sites/${state.activeSiteId}/publish`, body);
    toast("Tienda publicada");
    await refreshSites();
    await loadActiveSite(state.activeSiteId, true);
  } catch (err) {
    toast("No se pudo publicar: " + err.message);
  }
}

async function rebuildVersion() {
  if (!state.activeSiteId) return;
  try {
    await api("POST", `/v1/sites/${state.activeSiteId}/versions`, {});
    toast("Vista previa compilada");
    await loadActiveSite(state.activeSiteId, true);
  } catch (err) {
    toast("Error al compilar: " + err.message);
  }
}

function autoSizePrompt() {
  const ta = $("#prompt");
  ta.style.height = "auto";
  ta.style.height = Math.min(180, Math.max(26, ta.scrollHeight)) + "px";
}

function wireEvents() {
  const ta = $("#prompt");
  ta.addEventListener("input", autoSizePrompt);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendPrompt(ta.value);
    }
  });
  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    sendPrompt(ta.value);
  });
  $("#attach-btn")?.addEventListener("click", () => $("#photo-input")?.click());
  $("#explore-btn")?.addEventListener("click", () => {
    const menu = $("#explore-menu");
    setExploreOpen(Boolean(menu?.hidden));
  });
  document.addEventListener("pointerdown", (e) => {
    const wrap = $("#explore-wrap");
    const menu = $("#explore-menu");
    if (menu && !menu.hidden && wrap && !wrap.contains(e.target)) setExploreOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    const menu = $("#explore-menu");
    if (e.key === "Escape" && menu && !menu.hidden) {
      setExploreOpen(false);
      $("#explore-btn")?.focus();
    }
  });
  $("#photo-input")?.addEventListener("change", (e) => {
    if (e.target.files?.length) addPendingFiles(e.target.files);
    e.target.value = "";
  });
  ta.addEventListener("paste", (e) => {
    const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (imgs.length) addPendingFiles(imgs);
  });
  $("#stop-btn").addEventListener("click", async () => {
    if (!state.runningSessionId) return;
    const btn = $("#stop-btn");
    btn.disabled = true;
    btn.textContent = "Deteniendo…";
    await api("POST", `/v1/agent-sessions/${state.runningSessionId}/cancel`, {}).catch(() => {});
  });
  $("#backend-select").addEventListener("change", (e) => {
    state.selectedBackend = e.target.value;
    picker.render();
    save();
    renderMessages();
  });
  $("#new-store-btn").addEventListener("click", () => {
    state.activeSiteId = null;
    state.activeSite = null;
    state.activeVersions = [];
    state.activeOrders = [];
    state.previewUrl = null;
    save();
    setArtifactOpen(false);
    renderAll();
    $("#prompt").focus();
  });
  $("#reset-client-btn").addEventListener("click", async () => {
    if (state.runningSessionId) return toast("Detén la sesión actual antes de reiniciar.");
    if (!await confirmAction("Se borrará lo guardado en este navegador y empezarás como cliente nuevo. ¿Continuar?")) return;
    for (const b of state.backends.filter(b => b.id.startsWith("personal-"))) {
      try { await api("POST", "/v1/codia/local/unlink", { provider: b.id.slice(9) }); }
      catch { return toast("Desconecta tus cuentas de CoDiA antes de reiniciar."); }
    }
    $("#codia-memory").checked = false;
    localStorage.removeItem("ism.shareDesignHistory");
    if (state.backends.some(b => b.id === "codia")) {
      try { await api("POST", "/v1/codia/disconnect", {}); }
      catch { return toast("No se pudo desconectar CoDiA. Intenta de nuevo antes de reiniciar."); }
    }
    state.backends = [];
    state.selectedBackend = "";
    state.reasoningEffort = "";
    state.codiaAvailable = false;
    localStorage.removeItem(STORE_KEY);
    state.account = null;
    state.sites = [];
    state.activeSiteId = null;
    state.activeSite = null;
    state.activeVersions = [];
    state.activeOrders = [];
    state.previewUrl = null;
    state.threads = {};
    setArtifactOpen(false);
    renderBackends();
    renderAll();
    toast("Listo: ahora simulas un cliente nuevo desde cero.");
    $("#prompt").focus();
  });
  $("#close-rail").addEventListener("click", () => setRail(false));
  $("#rail-backdrop").addEventListener("click", () => setRail(false));
  $("#open-rail").addEventListener("click", () => {
    const sh = $("#shell");
    setRail(sh.dataset.rail === "closed");
  });
  $("#toggle-artifact").addEventListener("click", () => {
    const open = $("#shell").dataset.artifact !== "open";
    setArtifactOpen(open);
    if (open) renderArtifact();
  });
  $("#close-artifact").addEventListener("click", () => setArtifactOpen(false));
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (isMobileOverlay() && $("#shell").dataset.artifact === "open") setArtifactOpen(false); else if (isMobileOverlay() && $("#shell").dataset.rail === "open") setRail(false); } });
  window.matchMedia?.("(max-width: 1080px)")?.addEventListener("change", syncInert);
  for (const b of $$("[data-art-tab]")) {
    b.addEventListener("click", () => {
      state.artifactTab = b.dataset.artTab;
      renderArtifact();
    });
    b.addEventListener("keydown", (e) => {
      const tabs = $$("[data-art-tab]");
      const index = tabs.indexOf(b);
      const next = e.key === "ArrowRight" || e.key === "ArrowDown"
        ? (index + 1) % tabs.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (index - 1 + tabs.length) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : -1;
      if (next < 0) return;
      e.preventDefault();
      tabs[next].focus();
      state.artifactTab = tabs[next].dataset.artTab;
      renderArtifact();
    });
  }
  for (const b of $$("[data-vp]")) {
    b.addEventListener("click", () => {
      state.viewport = b.dataset.vp;
      renderArtifact();
      if (state.artifactTab === "editor" && state.editorDoc) {
        renderEditorInspector();
        renderEditorFloatingBar();
      }
    });
  }
  $("#publish-btn").addEventListener("click", () => publishVersion(null));
  $("#rebuild-btn").addEventListener("click", () => rebuildVersion());

  // Validated postMessage tactile bridge from sandboxed editor iframe (no allow-same-origin)
  window.addEventListener("message", (e) => {
    const edFrame = $("#editor-frame");
    if (!edFrame || e.source !== edFrame.contentWindow || e.origin !== "null" || state.editorSiteId !== state.activeSiteId) return;
    const d = e.data;
    if (!d || typeof d !== "object" || !state.editorNonce || d.nonce !== state.editorNonce) return;
    if (!Number.isSafeInteger(d.sequence) || d.sequence <= state.editorSequence) return;
    state.editorSequence = d.sequence;
    const validRect = (r) => r && [r.x, r.y, r.w, r.h].every(v => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e7) && r.w >= 0 && r.h >= 0;
    if (d.rect && !validRect(d.rect)) return;
    if (d.type === "isymarket.editor.history" && ["undo", "redo"].includes(d.direction)) {
      undoRedoEditor(d.direction); return;
    }
    if (!state.editorDoc || !findNodeInTree(state.editorDoc.document.root, d.nodeId)) return;
    if (d.type === "isymarket.editor.select" && typeof d.nodeId === "string") {
      state.editorSelectedId = d.nodeId;
      state.editorSelectedRect = d.rect || null;
      renderEditorInspector();
      renderEditorFloatingBar();
    } else if (d.type === "isymarket.editor.rect" && typeof d.nodeId === "string" && d.nodeId === state.editorSelectedId) {
      state.editorSelectedRect = d.rect || null;
      positionEditorFloatingBar();
    } else if (d.type === "isymarket.editor.drop_move" && typeof d.nodeId === "string" && typeof d.targetId === "string") {
      const root = state.editorDoc?.document?.root;
      const src = root ? findNodeInTree(root, d.nodeId) : null;
      const dst = root ? findNodeInTree(root, d.targetId) : null;
      if (src?.parent && dst?.parent && src.parent.id === dst.parent.id) {
        let toIndex = d.position === "before" ? dst.index : dst.index + 1;
        if (src.index < toIndex) toIndex--;
        if (toIndex !== src.index) {
          applyEditorOp([{ op: "node.move", node_id: d.nodeId, target_parent_id: dst.parent.id, index: Math.max(0, toIndex) }]);
        }
      }
    } else if (d.type === "isymarket.editor.inline_text" && typeof d.nodeId === "string" && typeof d.field === "string" && typeof d.value === "string") {
      applyEditorOp([{ op: "node.set_text", node_id: d.nodeId, field: d.field, value: d.value }]);
    }
  });

  // Keyboard Undo/Redo inside Visual Editor tab
  window.addEventListener("keydown", (e) => {
    if (state.artifactTab !== "editor" || !state.activeSiteId || e.target.closest?.("input,textarea,select,[contenteditable]")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
      e.preventDefault();
      undoRedoEditor("undo");
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
      e.preventDefault();
      undoRedoEditor("redo");
    }
  });
}

async function renderTemplatesBrowser() {
  const box = $("#templates-view");
  if (!box) return;
  if (!state.templatesCatalog) {
    box.replaceChildren(h("div", { class: "detail-muted" }, "Cargando catálogo de plantillas…"));
    try {
      state.templatesCatalog = await api("GET", "/v1/templates?limit=50", undefined, null);
    } catch (err) {
      box.replaceChildren(h("div", { class: "detail-muted" }, "No se pudieron cargar las plantillas: " + err.message));
      return;
    }
  }
  const cat = state.templatesCatalog;
  const ready = (cat.templates || []).filter((t) => t.status === "PUBLISHED");
  const fixtures = (cat.templates || []).filter((t) => t.status === "TECHNICAL_FIXTURE");
  const reserved = (cat.templates || []).filter((t) => t.status === "RESERVED");

  const cardFor = (t) => h("div", { class: "tpl-card" + (t.status === "RESERVED" ? " reserved" : "") },
    ...(t.status !== "RESERVED" ? [h("button", { class: "tpl-preview-thumb", "aria-label": "Previsualizar " + t.title, onclick: () => { state.templatePreviewId = t.id; renderArtifact(); } },
      h("img", { src: `/v1/templates/${encodeURIComponent(t.id)}/thumbnail/desktop`, alt: "Vista previa de " + t.title, loading: "lazy" }))] : []),
    h("div", { class: "ed-row" },
      h("span", { class: "tpl-tag" }, t.sector),
      h("span", { class: "tpl-tag" }, t.status === "TECHNICAL_FIXTURE" ? "De prueba" : t.status === "PUBLISHED" ? "Disponible" : "Reservada"),
    ),
    h("h4", {}, t.title),
    h("p", {}, t.description),
    h("div", { class: "tpl-tags" }, ...(t.aesthetic_tags || []).slice(0, 4).map((tg) => h("span", { class: "tpl-tag" }, tg))),
    t.status !== "RESERVED"
      ? h("div", { class: "tpl-actions" },
          h("button", { class: "subtle-btn", onclick: () => { state.templatePreviewId = t.id; renderArtifact(); } }, "Previsualizar"),
          h("button", { class: "primary-btn", onclick: () => applyTemplateFromUI(t.id) }, "Aplicar"),
        )
      : h("div", { class: "detail-muted" }, "Espacio reservado para un diseño que aún no existe."),
  );

  const results = h("div", { class: "tpl-grid" }, ...ready.map(cardFor));
  const search = h("input", { type: "search", placeholder: "Buscar por giro o nombre", "aria-label": "Buscar plantillas" });
  const counter = h("span", { class: "detail-muted", role: "status" });
  const simplify = (text) => text.toLocaleLowerCase("es-MX").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  search.addEventListener("input", () => {
    const term = simplify(search.value.trim());
    const list = ready.filter(t => simplify([t.title, t.sector, t.description].join(" ")).includes(term));
    counter.textContent = term ? (list.length ? list.length + " de " + ready.length : "Sin coincidencias. Intenta otro giro.") : "";
    results.replaceChildren(...list.map(cardFor));
  });

  box.replaceChildren(
    h("div", { class: "detail-box" },
      h("h3", {}, `Disponibles para aplicar (${ready.length})`),
      h("div", { class: "detail-muted" }, "Aplicar una plantilla actualiza solo el borrador visual sin modificar productos, precios, variantes ni envíos."),
      h("div", { class: "tpl-find" }, search, counter), results,
    ),
    ...(reserved.length ? [h("div", { class: "detail-box" },
      h("h3", {}, `Espacios reservados (${reserved.length})`),
      h("div", { class: "tpl-grid" }, ...reserved.map(cardFor)),
    )] : []),
    ...(fixtures.length ? [h("details", { class: "detail-box" },
      h("summary", {}, `Ejemplos de prueba (${fixtures.length})`),
      h("div", { class: "tpl-grid" }, ...fixtures.map(cardFor)),
    )] : []),
  );
}

async function applyTemplateFromUI(templateId, openTab = "editor") {
  if (!state.activeSiteId || !templateId) return false;
  try {
    const doc = await api("GET", `/v1/sites/${state.activeSiteId}/document`);
    await api("POST", `/v1/sites/${state.activeSiteId}/templates/apply`, {
      template_id: templateId,
      expected_revision: doc.revision,
    });
    await api("POST", `/v1/sites/${state.activeSiteId}/versions`, {});
    state.templatePreviewId = null;
    state.editorDoc = null;
    const f = $("#preview-frame");
    if (f) f.dataset.src = "";
    toast("Plantilla aplicada al borrador (productos y precios intactos)");
    await loadActiveSite(state.activeSiteId, true);
    state.artifactTab = openTab;
    setArtifactOpen(true);
    renderArtifact();
    return true;
  } catch (err) {
    toast("No se pudo aplicar: " + err.message);
    return false;
  }
}

function renderChatTemplatePicker(turn) {
  if (turn.appliedTemplateId && !turn.templatesExpanded) {
    const chosenTpl = turn.templateCards.find((t) => t.id === turn.appliedTemplateId);
    return h("div", { class: "inline-card" },
      h("div", {},
        h("strong", {}, `Plantilla aplicada: ${chosenTpl?.title || turn.appliedTemplateId}`),
        h("span", {}, "Vista previa actualizada con tus productos y precios intactos."),
      ),
      h("div", { class: "ed-row" },
        h("button", {
          type: "button",
          class: "subtle-btn",
          onclick: () => { turn.templatesExpanded = true; renderMessages(); },
        }, "Cambiar"),
        h("button", {
          type: "button",
          class: "pill-btn",
          onclick: () => { state.artifactTab = "preview"; setArtifactOpen(true); renderArtifact(); },
        }, "Ver vista previa"),
      ),
    );
  }
  return h("div", { class: "chat-picker" },
    h("div", { class: "chat-picker-head" },
      h("div", {},
        h("strong", {}, "Plantillas recomendadas para tu tienda"),
        h("span", {}, "Ábrela para verla antes de decidir; aplicarla no toca tus productos ni tus precios."),
      ),
      h("button", {
        type: "button",
        class: "subtle-btn",
        onclick: () => {
          state.templatePreviewId = null;
          state.artifactTab = "templates";
          setArtifactOpen(true);
          renderArtifact();
        },
      }, "Ver todas"),
    ),
    h("div", { class: "chat-tpl-grid" }, ...turn.templateCards.map((t) => {
      const chosen = turn.appliedTemplateId === t.id;
      return h("div", { class: "chat-tpl-card" + (chosen ? " chosen" : "") },
        h("button", {
          type: "button",
          class: "tpl-preview-thumb",
          "aria-label": "Previsualizar " + t.title,
          onclick: () => {
            state.templatePreviewId = t.id;
            state.artifactTab = "templates";
            setArtifactOpen(true);
            renderArtifact();
          },
        }, h("img", { src: t.thumbnail_url || `/v1/templates/${encodeURIComponent(t.id)}/thumbnail/desktop`, alt: "Vista previa de " + t.title, loading: "lazy" })),
        h("div", { class: "chat-tpl-meta" },
          h("span", { class: "tpl-tag" }, t.sector),
          h("strong", {}, t.title),
          h("p", {}, t.description || ""),
        ),
        h("div", { class: "tpl-actions" },
          h("button", {
            type: "button",
            class: "subtle-btn",
            onclick: () => {
              state.templatePreviewId = t.id;
              state.artifactTab = "templates";
              setArtifactOpen(true);
              renderArtifact();
            },
          }, "Previsualizar"),
          h("button", {
            type: "button",
            class: chosen ? "subtle-btn" : "primary-btn",
            onclick: async () => {
              const ok = await applyTemplateFromUI(t.id, "preview");
              if (ok) {
                turn.appliedTemplateId = t.id;
                turn.templatesExpanded = false;
                save();
                renderMessages();
              }
            },
          }, chosen ? "Elegida" : "Elegir"),
        ),
      );
    })),
  );
}

async function applyLicensedPhotoFromUI(candidate, targetValue, picker) {
  if (!state.activeSiteId || !candidate?.publishable) return false;
  const siteId = state.activeSiteId;
  try {
    const isLocalMedia = Boolean(candidate.local_media) || String(candidate.source_url || "").startsWith("/media/");
    let finalUrl = candidate.source_url;
    let regId = null;

    if (!isLocalMedia) {
      const reg = await api("POST", `/v1/sites/${siteId}/assets`, {
        source_kind: candidate.source_kind,
        source_url: candidate.source_url,
        license_code: candidate.license_code,
        license_url: candidate.license_url || "",
        author: candidate.author || "",
        attribution_text: candidate.attribution_text || "",
        commercial_use: candidate.commercial_use !== false,
        modifications_allowed: candidate.modifications_allowed !== false,
        cache_allowed: candidate.cache_allowed !== false,
        third_party_brand_risk: Boolean(candidate.third_party_brand_risk),
        match_kind: candidate.match_kind || "ILLUSTRATIVE",
        alt_text: candidate.alt_text || candidate.title || "",
        evidence: candidate.evidence || {},
      });
      await api("POST", `/v1/sites/${siteId}/assets/${encodeURIComponent(reg.id)}/approve`, {});
      finalUrl = reg.source_url;
      regId = reg.id;
    }

    if (targetValue === "__logo__") {
      await api("PATCH", `/v1/sites/${siteId}`, { logo_url: finalUrl });
    } else if (targetValue === "__hero__") {
      const doc = await api("GET", `/v1/sites/${siteId}/document`);
      const findHero = (n) => (n?.type === "hero" ? n.id : (n?.children || []).map(findHero).find(Boolean));
      const heroId = findHero(doc?.document?.root);
      if (!heroId) throw new Error("No se encontró el bloque de portada en este borrador");
      await api("POST", `/v1/sites/${siteId}/document/patch`, {
        expected_revision: doc.revision,
        ops: [{ op: "node.set_asset", node_id: heroId, role: "hero", url: finalUrl, alt: candidate.alt_text || candidate.title || "Portada" }],
      });
    } else if (targetValue) {
      let assignedViaOffer = false;
      if (regId) {
        try {
          await api("POST", `/v1/sites/${siteId}/assets/assign`, { sku: targetValue, asset_id: regId });
          assignedViaOffer = true;
        } catch {
          assignedViaOffer = false;
        }
      }
      if (!assignedViaOffer) {
        const fresh = await api("GET", `/v1/sites/${siteId}`);
        if (!fresh.products?.some(p => p.sku === targetValue)) throw new Error("Ese producto ya no está en el catálogo.");
        const prods = (fresh.products || []).map((p) => (p.sku === targetValue ? { ...p, image_url: finalUrl } : p));
        await api("POST", `/v1/sites/${siteId}/products`, { products: prods });
      }
    }

    await api("POST", `/v1/sites/${siteId}/versions`, {});
    if (picker) {
      picker.assigned = Object.fromEntries(Object.entries(picker.assigned || {}).filter(([, target]) => target !== targetValue));
      picker.assigned[candidate.candidate_id] = targetValue;
      picker.selection = { target: targetValue, url: finalUrl, title: candidate.title, credit: candidate.attribution_text };
      picker.destination = targetValue;
      picker.expanded = false;
    }
    if (state.activeSiteId !== siteId) { save(); return true; }
    const f = $("#preview-frame");
    if (f) f.dataset.src = "";
    save();
    toast(targetValue === "__logo__" ? "Foto asignada como logo y vista previa actualizada" : targetValue === "__hero__" ? "Foto asignada a la portada y vista previa actualizada" : `Foto asignada a ${targetValue} y vista previa actualizada`);
    await loadActiveSite(siteId, true);
    if (state.activeSiteId !== siteId) return true;
    state.artifactTab = "preview";
    setArtifactOpen(true);
    renderArtifact();
    renderMessages();
    return true;
  } catch (err) {
    toast("No se pudo asignar la foto: " + err.message);
    return false;
  }
}

function renderChatGeminiGrid(turn) {
  // Back-compat with older single-card threads saved in localStorage
  if (!turn.geminiCards?.length && turn.geminiCard?.prompt) {
    turn.geminiCards = [{ ...turn.geminiCard, id: "gem_legacy", selectedTarget: null, pendingDataUrl: null, pendingFilename: null }];
  }
  const cards = turn.geminiCards || [];
  const products = state.activeSite?.products || [];
  const savedCount = cards.filter((c) => c.appliedUrl).length;
  const rawGeminiUrl = cards[0]?.url;
  let geminiUrl = "https://gemini.google.com/";
  try { const u = new URL(rawGeminiUrl || geminiUrl); if (u.protocol === "https:" && u.origin === "https://gemini.google.com") geminiUrl = u.href; } catch {}

  const stageFileForCard = (card, file) => {
    if (!file || !state.activeSiteId) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      toast("Usa una imagen PNG, JPG o WebP");
      return;
    }
    const fr = new FileReader();
    fr.onload = () => {
      card.pendingDataUrl = String(fr.result || "");
      card.pendingFilename = file.name || `gemini-${Date.now()}.png`;
      renderMessages();
    };
    fr.onerror = () => toast("No se pudo leer la imagen");
    fr.readAsDataURL(file);
  };

  const commitCardImage = async (card, targetValue, btn) => {
    if (!card.pendingDataUrl || !state.activeSiteId) return;
    const siteId = state.activeSiteId;
    const role = targetValue === "__logo__" ? "logo" : targetValue === "__hero__" ? "hero" : "product";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Guardando…";
    }
    try {
      const b64 = card.pendingDataUrl.includes(",") ? card.pendingDataUrl.split(",")[1] : card.pendingDataUrl;
      const up = await api("POST", `/v1/sites/${siteId}/media`, {
        data_base64: b64,
        filename: card.pendingFilename || `gemini-${Date.now()}.png`,
        role,
      });
      const fakeCand = {
        candidate_id: `gem_${up.id}`,
        source_url: up.url,
        local_media: true,
        publishable: true,
        title: card.title,
        alt_text: card.title,
      };
      const ok = await applyLicensedPhotoFromUI(fakeCand, targetValue);
      if (ok) {
        card.appliedUrl = up.url;
        card.appliedTarget = targetValue;
        card.pendingDataUrl = null;
        card.pendingFilename = null;
        save();
        renderMessages();
      } else if (btn) {
        btn.disabled = false;
        btn.textContent = "Registrar foto";
      }
    } catch (err) {
      toast("No se pudo subir la imagen: " + err.message);
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Registrar foto";
      }
    }
  };

  const renderSlotCard = (card) => {
    const defaultTarget =
      card.selectedTarget ||
      card.appliedTarget ||
      card.targetSku ||
      (card.targetRole === "logo" ? "__logo__" : card.targetRole === "hero" ? "__hero__" : products[0]?.sku || "__hero__");
    card.selectedTarget = defaultTarget;

    const sel = h("select", {
      class: "chat-photo-select",
      "aria-label": `Destino para ${card.title}`,
      onchange: (e) => { card.selectedTarget = e.target.value; },
    },
      ...products.map((p) => h("option", { value: p.sku, selected: p.sku === defaultTarget }, `${p.name} (${p.sku})`)),
      h("option", { value: "__hero__", selected: defaultTarget === "__hero__" }, "Portada principal"),
      h("option", { value: "__logo__", selected: defaultTarget === "__logo__" }, "Logo de la tienda"),
    );

    const fileInput = h("input", {
      type: "file",
      accept: "image/png,image/jpeg,image/webp",
      hidden: true,
      onchange: (e) => {
        const f = e.target.files?.[0];
        if (f) stageFileForCard(card, f);
        e.target.value = "";
      },
    });

    const copyBtn = h("button", {
      type: "button",
      class: "pill-btn",
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(card.prompt);
          copyBtn.textContent = "Copiado";
          toast(`Descripción copiada: ${card.title}`);
          setTimeout(() => { copyBtn.textContent = "Copiar la descripción"; }, 1500);
        } catch {
          toast("No se pudo copiar automáticamente; selecciona el texto");
        }
      },
    }, "Copiar la descripción");

    const previewSrc = card.pendingDataUrl || card.appliedUrl;
    const dropZone = h("div", {
      class: "gemini-placeholder" + (card.pendingDataUrl ? " staged" : card.appliedUrl ? " saved" : ""),
      tabindex: "0",
      role: "button",
      "aria-label": `Arrastra, pega o sube foto para ${card.title}`,
      onclick: () => fileInput.click(),
      onkeydown: (e) => { if ((e.key === "Enter" || e.key === " ") && !e.isComposing) { e.preventDefault(); fileInput.click(); } },
      onpaste: (e) => {
        const img = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith("image/"));
        if (img) {
          e.preventDefault();
          e.stopPropagation();
          stageFileForCard(card, img);
        }
      },
      ondragover: (e) => { e.preventDefault(); dropZone.classList.add("over"); },
      ondragleave: () => dropZone.classList.remove("over"),
      ondrop: (e) => {
        e.preventDefault();
        dropZone.classList.remove("over");
        const img = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith("image/"));
        if (img) stageFileForCard(card, img);
      },
    },
      previewSrc
        ? h("img", { src: previewSrc, alt: card.title })
        : h("div", { class: "gemini-placeholder-empty" },
            h("span", {}, "Arrastra tu foto aquí"),
            h("small", {}, "o clic / Ctrl+V para pegar"),
          ),
    );

    const statusBadge = card.pendingDataUrl
      ? h("span", { class: "tpl-tag warn" }, "Elegida · falta registrarla")
      : card.appliedUrl
        ? h("span", { class: "tpl-tag ok" }, "Guardada")
        : h("span", { class: "tpl-tag" }, "Pendiente");

    const okBtn = card.pendingDataUrl
      ? h("button", {
          type: "button",
          class: "primary-btn",
          onclick: () => commitCardImage(card, sel.value, okBtn),
        }, "Registrar foto")
      : null;

    const clearPendingBtn = card.pendingDataUrl
      ? h("button", {
          type: "button",
          class: "pill-btn",
          onclick: () => { card.pendingDataUrl = null; card.pendingFilename = null; renderMessages(); },
        }, "Cambiar")
      : null;

    return h("div", { class: "chat-photo-card gemini-slot-card" },
      h("div", { class: "gemini-slot-top" },
        h("strong", {}, card.title),
        statusBadge,
      ),
      dropZone,
      h("div", { class: "gemini-prompt-box gemini-prompt-compact", title: card.prompt }, card.prompt),
      h("div", { class: "chat-photo-actions" },
        sel,
        h("div", { class: "gemini-slot-btns" },
          copyBtn,
          okBtn,
          clearPendingBtn,
        ),
      ),
      fileInput,
    );
  };

  const sendAllBtn = h("button", {
    type: "button",
    class: "primary-btn",
    disabled: savedCount === 0 || Boolean(state.runningSessionId),
    onclick: async () => {
      const doneList = cards
        .filter((c) => c.appliedUrl)
        .map((c) => `${c.title} (${c.appliedTarget === "__hero__" ? "Portada" : c.appliedTarget === "__logo__" ? "Logo" : c.appliedTarget})`);
      if (!doneList.length) return;
      await sendPrompt(`Ya guardé las imágenes de: ${doneList.join(", ")}. Verifica la tienda y compila la vista previa final.`);
    },
  }, savedCount === cards.length && cards.length > 0 ? "Enviar todas y actualizar tienda" : `Enviar (${savedCount}/${cards.length}) y actualizar`);

  const headerCards = cards.filter((c) => !c.targetSku && (c.targetRole === "hero" || c.targetRole === "logo"));
  const productCards = cards.filter((c) => !headerCards.includes(c));
  const sections = [];
  if (headerCards.length) {
    sections.push(
      h("div", { class: "gemini-section" },
        h("div", { class: "gemini-section-title" }, "Encabezado y marca"),
        h("div", { class: "chat-photo-grid" }, ...headerCards.map(renderSlotCard)),
      ),
    );
  }
  if (productCards.length) {
    sections.push(
      h("div", { class: "gemini-section" },
        h("div", { class: "gemini-section-title" }, `Productos (${productCards.length})`),
        h("div", { class: "chat-photo-grid" }, ...productCards.map(renderSlotCard)),
      ),
    );
  }

  return h("div", { class: "chat-picker gemini-card" },
    h("div", { class: "chat-picker-head" },
      h("div", {},
        h("strong", {}, `Imágenes con tu cuenta de Gemini (${savedCount} de ${cards.length} guardadas)`),
        h("span", {}, "Abre Gemini, copia cada descripción, arrastra o pega la foto que te dé en su recuadro y pulsa «Registrar foto»."),
      ),
      h("button", {
        type: "button",
        class: "pill-btn gemini-open-btn",
        "aria-label": "Abrir Gemini en una pestaña nueva",
        onclick: () => window.open(geminiUrl, "_blank", "noopener"),
      }, "Abrir Gemini"),
    ),
    ...sections,
    h("div", { class: "gemini-grid-foot" },
      h("span", { class: "detail-muted" },
        savedCount === 0
          ? "Arrastra o pega al menos una foto y pulsa «Registrar foto»."
          : `${savedCount} de ${cards.length} imágenes guardadas en tu tienda.`,
      ),
      sendAllBtn,
    ),
  );
}

const photoBusy = new WeakSet();

function renderChatPhotoPicker(picker) {
  const siteId = state.activeSiteId;
  const products = state.activeSite?.products || [];
  const destinations = new Map([["__hero__", "Portada principal"], ["__logo__", "Logo de la tienda"],
    ...products.map(p => [p.sku, `${p.name} (${p.sku})`])]);
  // Older chats only saved the map from candidate IDs to destinations.
  const lastId = Object.keys(picker.assigned || {}).at(-1);
  const last = lastId && picker.candidates.find(c => c.candidate_id === lastId);
  const selected = picker.selection || (last && { target: picker.assigned[lastId], url: last.source_url,
    title: last.title, credit: last.attribution_text });
  const target = picker.destination || selected?.target || picker.targetSku ||
    (picker.targetRole === "logo" ? "__logo__" : picker.targetRole === "hero" ? "__hero__" : products[0]?.sku || "__hero__");
  const expanded = !selected || picker.expanded;
  const busy = photoBusy.has(picker);
  const sel = h("select", { class: "chat-photo-select", "aria-label": "Destino de la foto", disabled: busy,
    onchange: () => { picker.destination = sel.value; } },
    !destinations.has(target) && h("option", { value: "", selected: true, disabled: true }, "Elige el destino"),
    ...Array.from(destinations, ([value, label]) => h("option", { value, selected: target === value }, label)),
  );
  const apply = async (candidate, file) => {
    if (photoBusy.has(picker) || state.activeSiteId !== siteId) return;
    const dest = expanded ? sel.value : selected.target;
    if (!destinations.has(dest)) return toast("Elige un destino disponible.");
    if (file && (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)) {
      return toast("Elige un archivo JPG, PNG o WebP de hasta 5 MB.");
    }
    photoBusy.add(picker);
    renderMessages();
    try {
      if (file) {
        const role = dest === "__hero__" ? "hero" : dest === "__logo__" ? "logo" : "product";
        const media = await uploadPhoto(siteId, file, role);
        if (state.activeSiteId !== siteId) return;
        candidate = { candidate_id: media.id, local_media: true, publishable: true, source_url: media.url,
          title: "Foto propia", alt_text: destinations.get(dest) };
      }
      await applyLicensedPhotoFromUI(candidate, dest, picker);
    } catch (err) {
      toast("No se pudo subir la foto. " + err.message);
    } finally {
      photoBusy.delete(picker);
      if (state.activeSiteId === siteId) renderMessages();
    }
  };
  const upload = files => {
    if (files?.length === 1) void apply(null, files[0]);
    else if (files?.length) toast("Elige una foto a la vez.");
  };
  const input = h("input", { type: "file", hidden: true, accept: "image/png,image/jpeg,image/webp",
    onchange: () => { upload(input.files); input.value = ""; } });
  const drop = h("button", { type: "button", class: "photo-drop", disabled: busy,
    onclick: () => input.click(),
    ondragover: e => { e.preventDefault(); drop.classList.add("over"); },
    ondragleave: () => drop.classList.remove("over"),
    ondrop: e => { e.preventDefault(); drop.classList.remove("over"); upload(e.dataTransfer.files); },
    onpaste: e => { if (e.clipboardData?.files.length) { e.preventDefault(); upload(e.clipboardData.files); } },
  }, h("span", { "aria-hidden": true }, "+"), busy ? "Guardando…" : "Subir mi foto",
    expanded && h("small", {}, "Arrastra o pega · JPG, PNG o WebP · 5 MB"));
  const toggle = h("button", { type: "button", class: "subtle-btn", disabled: busy, "aria-expanded": String(!!expanded),
    onclick: () => {
      picker.expanded = !expanded;
      picker.destination = selected.target;
      const next = renderChatPhotoPicker(picker);
      box.replaceWith(next);
      next.querySelector(".chat-photo-select, .subtle-btn")?.focus({ preventScroll: true });
      next.scrollIntoView({ block: "nearest" });
    } }, expanded ? "Minimizar" : "Cambiar");
  const box = h("div", { class: "chat-picker photo-picker" }, input);
  if (!expanded) {
    box.append(h("div", { class: "photo-summary" },
      h("img", { src: selected.url, alt: selected.title || "Foto elegida", referrerpolicy: "no-referrer" }),
      h("div", {}, h("strong", {}, destinations.get(selected.target) || selected.target),
        h("small", {}, [selected.title, selected.credit].filter(Boolean).join(" · "))),
      toggle, drop));
    return box;
  }
  const targetProd = picker.targetSku ? products.find((p) => p.sku === picker.targetSku) : null;
  const heading = targetProd
    ? `Fotos para ${targetProd.name}${picker.query ? ` (${picker.query})` : ""}`
    : picker.targetRole === "hero"
      ? `Fotos para Portada${picker.query ? ` (${picker.query})` : ""}`
      : `Fotos con licencia${picker.query ? `: ${picker.query}` : ""}`;

  box.append(
    h("div", { class: "chat-picker-head" },
      h("div", {}, h("strong", {}, heading), h("span", {}, "Elige el destino y sube tu foto o usa una sugerencia.")),
      selected && toggle,
    ),
    h("div", { class: "photo-source" }, sel, drop),
    h("div", { class: "chat-photo-grid" }, ...picker.candidates.map((c) => {
      const decision = c.rights?.decision || (c.publishable ? "ALLOWED" : "BLOCKED");
      const assignedTo = picker.assigned?.[c.candidate_id] || null;
      const card = h("div", { class: "chat-photo-card" + (assignedTo ? " chosen" : "") + (!c.publishable ? " blocked" : "") });
      const imgEl = h("img", {
        src: c.preview_url || c.source_url,
        alt: c.alt_text || c.title || "Foto licenciada",
        loading: "lazy",
        referrerpolicy: "no-referrer",
        onerror: () => {
          if (c.source_url && imgEl.src !== c.source_url && !imgEl.dataset.retried) {
            imgEl.dataset.retried = "1";
            imgEl.src = c.source_url;
          } else {
            card.classList.add("is-broken");
          }
        },
      });
      card.append(
        h("div", { class: "chat-photo-thumb" }, imgEl),
        h("div", { class: "chat-photo-meta" },
          h("div", { class: "ed-row" },
            h("span", { class: "tpl-tag" }, c.license_code || "LICENCIA"),
            h("span", { class: "tpl-tag " + (decision === "ALLOWED" ? "ok" : decision === "REVIEW" ? "warn" : "bad") },
              decision === "ALLOWED" ? "Permitida" : decision === "REVIEW" ? "Revisión" : "Bloqueada"),
          ),
          h("strong", {}, c.title || "Imagen sin título"),
          h("p", {}, c.attribution_text || c.author || c.source_kind),
        ),
        c.publishable
          ? h("div", { class: "chat-photo-actions" },
              h("button", {
                type: "button", disabled: busy,
                class: assignedTo ? "subtle-btn" : "primary-btn",
                onclick: () => apply(c),
              }, assignedTo ? `En ${assignedTo === "__logo__" ? "logo" : assignedTo === "__hero__" ? "portada" : assignedTo}` : "Usar foto"),
            )
          : h("div", { class: "detail-muted" }, (c.rights?.reasons || ["No autorizada para uso comercial"]).slice(0, 1).join("")),
      );
      return card;
    })),
  );
  return box;
}

let editorLoadEpoch = 0;
async function loadAndRenderEditor(siteId) {
  const epoch = ++editorLoadEpoch;
  const tb = $("#editor-toolbar");
  const edFrame = $("#editor-frame");
  if (!tb || !edFrame) return;
  try {
    const prev = await api("GET", `/v1/sites/${siteId}/document/preview`);
    if (epoch !== editorLoadEpoch || state.activeSiteId !== siteId || state.artifactTab !== "editor") return;
    state.editorDoc = prev.document_state;
    state.editorSiteId = siteId;
    state.editorNonce = prev.editor_nonce;
    state.editorSequence = 0;
    state.editorSelectedRect = null;
    const loaded = new Promise(resolve => edFrame.addEventListener("load", resolve, { once: true }));
    edFrame.onload = () => {
      if (epoch === editorLoadEpoch && state.activeSiteId === siteId && state.editorSelectedId && state.editorNonce) {
        edFrame.contentWindow?.postMessage({ type: "isymarket.editor.highlight", nonce: state.editorNonce, nodeId: state.editorSelectedId }, "*");
      }
    };
    edFrame.srcdoc = prev.html;
    renderEditorToolbar();
    renderEditorInspector();
    renderEditorFloatingBar();
    await loaded;
  } catch (err) {
    if (epoch === editorLoadEpoch && state.activeSiteId === siteId) tb.replaceChildren(h("span", { class: "detail-muted" }, "No se pudo cargar el editor: " + err.message));
  }
}

const FRAMEWORKS_UI = [
  { id: "editorial", label: PROFILE_LABELS.editorial, hint: "Limpio y muy ligero: textos e imágenes, sin animaciones." },
  { id: "storefront", label: PROFILE_LABELS.storefront, hint: "Portada de alto impacto y tarjetas con movimiento suave." },
  { id: "spa", label: PROFILE_LABELS.spa, hint: "Buscador y filtros del catálogo sin recargar la página." },
  { id: "showcase_3d", label: PROFILE_LABELS.showcase_3d, hint: "Profundidad y efecto 3D; se simplifica si el visitante lo pide." },
];

function insertQuickBlock(kind) {
  const root = state.editorDoc?.document?.root;
  if (!root) return;
  const suffix = Math.random().toString(36).slice(2, 6);
  let node = null;
  if (kind.startsWith("comp:")) {
    const compId = kind.slice(5);
    const meta = state.frameworkComponents.find((c) => c.id === compId);
    node = {
      id: `comp_${suffix}`,
      type: "component",
      props: {
        component_id: compId,
        component_props: meta?.default_props ? JSON.parse(JSON.stringify(meta.default_props)) : {},
      },
      layout: { width: "wide" },
      style: { padding: "12px 0" },
    };
  } else {
    const templates = {
      text: {
        id: `sec_text_${suffix}`,
        type: "text",
        props: { heading: "Nueva sección", body: "Haz doble clic aquí para editar este texto directamente en el lienzo." },
        layout: { width: "wide" },
        style: { padding: "28px 24px", radius: "16px" },
      },
      cta: {
        id: `sec_cta_${suffix}`,
        type: "cta",
        props: { heading: "¿Listo para hacer tu pedido?", body: "Compra en línea y paga directo al negocio con CoDi.", cta_label: "Pedir ahora" },
        layout: { width: "wide" },
        style: { padding: "28px 24px", radius: "18px", text_align: "center" },
      },
      faq: {
        id: `sec_faq_${suffix}`,
        type: "faq",
        props: { heading: "Preguntas frecuentes", items: [{ q: "¿Cómo hago un pedido?", a: "Elige tus productos y confirma tu pago directo con CoDi." }] },
        layout: { width: "wide" },
        style: { padding: "24px", radius: "16px" },
      },
      image: {
        id: `sec_img_${suffix}`,
        type: "image",
        props: { image_url: state.activeMedia[0]?.url || "", alt: "Imagen de tienda", caption: "Imagen destacada", role: "lifestyle" },
        layout: { width: "wide" },
        style: { padding: "16px", radius: "16px" },
      },
    };
    node = templates[kind] || null;
  }
  if (!node) return;
  const kids = root.children || [];
  const footerIdx = kids.findIndex((c) => c.type === "footer");
  const idx = footerIdx >= 0 ? footerIdx : kids.length;
  state.editorSelectedId = node.id;
  state.editorPendingDeleteId = null;
  applyEditorOp([{ op: "node.insert", parent_id: root.id, index: idx, node }]);
}

function renderEditorToolbar() {
  const tb = $("#editor-toolbar");
  const d = state.editorDoc;
  if (!tb || !d) return;
  const curMode = d.document?.build_mode || "editorial";
  const curFw = FRAMEWORKS_UI.find((fw) => fw.id === curMode);
  const fwSel = h("select", {
    class: "ed-fw-select",
    "aria-label": "Estilo de diseño de la tienda",
    title: curFw ? `Estilo: ${curFw.label}. ${curFw.hint}` : "Estilo de diseño de la tienda",
    onchange: (e) => applyEditorOp([{ op: "framework.set", build_mode: e.target.value, apply_defaults: true }]),
  }, ...FRAMEWORKS_UI.map((fw) => h("option", { value: fw.id, selected: fw.id === curMode, title: fw.hint }, fw.label)));

  const compOpts = (state.frameworkComponents || []).map((c) =>
    h("option", { value: `comp:${c.id}` }, `+ Bloque extra: ${c.title}`),
  );
  const addSel = h("select", {
    class: "ed-fw-select",
    "aria-label": "Añadir bloque al lienzo",
    onchange: (e) => {
      const v = e.target.value;
      e.target.value = "";
      if (v) insertQuickBlock(v);
    },
  },
    h("option", { value: "" }, "+ Añadir bloque"),
    h("option", { value: "text" }, "+ Texto / Historia"),
    h("option", { value: "cta" }, "+ Botón de compra"),
    h("option", { value: "faq" }, "+ Preguntas frecuentes"),
    h("option", { value: "image" }, "+ Imagen"),
    ...compOpts,
  );

  const revisionNote = `${d.revision > 0 ? `Cambio ${d.revision}` : "Borrador"}${curFw ? ` · ${curFw.label}` : ""}`;

  tb.replaceChildren(
    h("div", { class: "ed-row" },
      fwSel,
      addSel,
    ),
    h("div", { class: "ed-row" },
      h("span", { class: "detail-muted num", id: "editor-profile-meta", title: curFw ? curFw.hint : "" }, revisionNote),
      h("button", { class: "subtle-btn ico-btn", "aria-label": "Deshacer", disabled: !d.can_undo, onclick: () => undoRedoEditor("undo"), title: "Deshacer (Ctrl+Z)" }, h("span", { class: "ico ico-undo", "aria-hidden": "true" })),
      h("button", { class: "subtle-btn ico-btn", "aria-label": "Rehacer", disabled: !d.can_redo, onclick: () => undoRedoEditor("redo"), title: "Rehacer (Ctrl+Y)" }, h("span", { class: "ico ico-redo", "aria-hidden": "true" })),
      h("button", { class: "primary-btn", onclick: async () => { await rebuildVersion(); toast("Vista previa actualizada desde el editor"); } }, "Generar vista previa"),
    ),
  );
}

function positionEditorFloatingBar() {
  // The bar sits in normal flow above the canvas, so wrapped controls never cover editable
  // text and no inline positioning is needed; layout lives in studio.css.
}

function renderEditorFloatingBar() {
  const bar = $("#editor-floating-bar");
  const d = state.editorDoc;
  if (!bar) return;
  const found = d && state.editorSelectedId ? findNodeInTree(d.document.root, state.editorSelectedId) : null;
  if (!found || found.node.id === d.document.root.id) {
    state.editorPendingDeleteId = null;
    bar.hidden = true;
    bar.replaceChildren();
    return;
  }
  const { node, parent, index } = found;
  if (state.editorPendingDeleteId && state.editorPendingDeleteId !== node.id) {
    state.editorPendingDeleteId = null;
  }
  const isProtected = node.type === "header" || node.type === "footer";
  const curWidth = node.layout?.width || "full";
  const curRadius = node.style?.radius || "14px";
  const curShadow = node.style?.shadow || "none";
  const curAlign = node.style?.text_align || "left";
  const bp = state.viewport === "mobile" ? "mobile" : "desktop";
  const bpLabel = bp === "mobile" ? "móvil" : "escritorio";
  const isHidden = Boolean(node.responsive?.[bp]?.hidden);
  const nextShadow = { none: "sm", sm: "md", md: "lg", lg: "none" }[curShadow] || "md";
  const confirmingDelete = state.editorPendingDeleteId === node.id;

  const bgPicker = h("input", {
    type: "color",
    class: "efb-color",
    title: "Color de fondo de esta caja",
    "aria-label": "Color de fondo de esta caja",
    value: /^#[0-9a-fA-F]{6}$/.test(node.style?.bg || "") ? node.style.bg : "#1c1410",
    onchange: (e) => applyEditorOp([{ op: "node.set_style", node_id: node.id, style: { bg: e.target.value } }]),
  });

  bar.replaceChildren(
    h("span", { class: "efb-tag", title: "Arrastra la caja en el lienzo o haz doble clic para editar el texto" }, `${NODE_TYPE_LABELS[node.type] || "Bloque"} · ${bp === "mobile" ? "móvil" : "escritorio"}`),
    h("span", { class: "efb-sep" }),
    h("span", { class: "efb-group" },
      h("button", { class: "efb-btn", "aria-label": "Subir sección", title: "Subir sección", disabled: !parent || index <= 0, onclick: () => moveEditorNode(node.id, -1) }, h("span", { class: "ico ico-up", "aria-hidden": "true" })),
      h("button", { class: "efb-btn", "aria-label": "Bajar sección", title: "Bajar sección", disabled: !parent || index >= (parent.children?.length || 1) - 1, onclick: () => moveEditorNode(node.id, 1) }, h("span", { class: "ico ico-down", "aria-hidden": "true" })),
    ),
    h("span", { class: "efb-sep" }),
    h("span", { class: "efb-group", title: "Ancho de la caja" },
      ...[
        ["narrow", "S"],
        ["medium", "M"],
        ["wide", "L"],
        ["full", "XL"],
      ].map(([w, lbl]) => h("button", {
        class: "efb-btn" + (curWidth === w ? " active" : ""), "aria-label": `Ancho ${lbl}`, "aria-pressed": curWidth === w,
        onclick: () => applyEditorOp([{ op: "node.resize", node_id: node.id, width: w }]),
      }, lbl)),
    ),
    h("span", { class: "efb-sep" }),
    h("span", { class: "efb-group", title: "Forma / redondeo de esquinas" },
      ...[
        ["0px", "ico-radius-none"],
        ["14px", "ico-radius-soft"],
        ["28px", "ico-radius-round"],
      ].map(([rad, ico]) => h("button", {
        class: "efb-btn" + (curRadius === rad ? " active" : ""), "aria-pressed": curRadius === rad,
        "aria-label": `Radio ${rad}`, title: `Radio ${rad}`,
        onclick: () => applyEditorOp([{ op: "node.set_style", node_id: node.id, style: { radius: rad } }]),
      }, h("span", { class: `ico ${ico}`, "aria-hidden": "true" }))),
    ),
    h("span", { class: "efb-sep" }),
    h("span", { class: "efb-group", title: "Alineación" },
      ...[["left", "ico-align-left", "izquierda"], ["center", "ico-align-center", "centro"], ["right", "ico-align-right", "derecha"]].map(([al, ico, name]) => h("button", {
        class: "efb-btn" + (curAlign === al ? " active" : ""), "aria-label": `Alinear a la ${name}`, "aria-pressed": curAlign === al, title: `Alinear a la ${name}`,
        onclick: () => applyEditorOp([{ op: "node.set_style", node_id: node.id, style: { text_align: al } }]),
      }, h("span", { class: `ico ${ico}`, "aria-hidden": "true" }))),
    ),
    h("span", { class: "efb-sep" }),
    h("button", {
      class: "efb-btn" + (curShadow !== "none" ? " active" : ""),
      "aria-label": "Cambiar sombra",
      "aria-pressed": curShadow !== "none",
      title: "Cambiar la sombra de esta caja",
      onclick: () => applyEditorOp([{ op: "node.set_style", node_id: node.id, style: { shadow: nextShadow } }]),
    }, `Sombra: ${({ none: "ninguna", sm: "suave", md: "media", lg: "alta" })[curShadow] || "media"}`),
    bgPicker,
    h("span", { class: "efb-sep" }),
    h("button", { class: "efb-btn", "aria-label": "Duplicar bloque", title: "Duplicar bloque", disabled: isProtected, onclick: () => applyEditorOp([{ op: "node.duplicate", node_id: node.id }]) }, h("span", { class: "ico ico-duplicate", "aria-hidden": "true" })),
    h("button", {
      class: "efb-btn" + (isHidden ? " active" : ""),
      "aria-label": isHidden ? `Mostrar en ${bpLabel}` : `Ocultar en ${bpLabel}`, "aria-pressed": isHidden,
      title: isHidden ? `Mostrar en ${bpLabel}` : `Ocultar en ${bpLabel}`,
      disabled: isProtected,
      onclick: () => applyEditorOp([{ op: "node.set_hidden", node_id: node.id, hidden: !isHidden, breakpoint: bp }]),
    }, h("span", { class: `ico ${isHidden ? "ico-eye-off" : "ico-eye"}`, "aria-hidden": "true" })),
    confirmingDelete
      ? h("span", { class: "efb-group" },
          h("button", {
            class: "efb-btn danger active",
            "aria-label": "Confirmar eliminación",
            title: "Confirmar eliminación (reversible con Deshacer)",
            onclick: () => {
              state.editorPendingDeleteId = null;
              state.editorSelectedId = null;
              state.editorSelectedRect = null;
              applyEditorOp([{ op: "node.remove", node_id: node.id }]);
            },
          }, "Eliminar"),
          h("button", {
            class: "efb-btn",
            "aria-label": "Cancelar eliminación",
            title: "Cancelar",
            onclick: () => {
              state.editorPendingDeleteId = null;
              renderEditorFloatingBar();
            },
          }, "Cancelar"),
        )
      : h("button", {
          class: "efb-btn danger",
          "aria-label": "Eliminar bloque",
          title: "Eliminar bloque",
          disabled: isProtected,
          onclick: () => {
            state.editorPendingDeleteId = node.id;
            renderEditorFloatingBar();
          },
        }, h("span", { class: "ico ico-trash", "aria-hidden": "true" })),
  );
  bar.hidden = false;
  positionEditorFloatingBar();
}

function findNodeInTree(node, id, parent = null) {
  if (!node) return null;
  if (node.id === id) return { node, parent, index: -1 };
  const kids = node.children || [];
  for (let i = 0; i < kids.length; i++) {
    if (kids[i].id === id) return { node: kids[i], parent: node, index: i };
    const r = findNodeInTree(kids[i], id, kids[i]);
    if (r) return r;
  }
  return null;
}

function renderEditorInspector() {
  const insp = $("#editor-inspector");
  const d = state.editorDoc;
  if (!insp || !d) return;
  const flat = [];
  const walk = (n, depth) => {
    flat.push({ n, depth });
    for (const c of n.children || []) walk(c, depth + 1);
  };
  walk(d.document.root, 0);

  const treeBox = h("div", {},
    h("strong", {}, "Secciones de tu página"),
    ...flat.map(({ n, depth }) => {
      const label = n.type === "component"
        ? (state.frameworkComponents.find((c) => c.id === n.props?.component_id)?.title || n.props?.component_id || "Bloque")
        : (NODE_TYPE_LABELS[n.type] || n.id);
      return h("button", {
        type: "button",
        class: "ed-tree-item" + (state.editorSelectedId === n.id ? " sel" : ""),
        "data-depth": Math.min(depth, 5),
        onclick: () => {
          state.editorSelectedId = n.id;
          state.editorPendingDeleteId = null;
          $("#editor-frame")?.contentWindow?.postMessage({ type: "isymarket.editor.highlight", nonce: state.editorNonce, nodeId: n.id }, "*");
          renderEditorInspector();
          renderEditorFloatingBar();
        },
      }, h("span", {}, label), h("span", { class: "detail-muted" }, n.type === "page" ? "" : NODE_TYPE_LABELS[n.type] ? "" : n.type));
    }),
  );

  // Global Design Tokens box
  const tokens = d.document.tokens || {};
  const tokenFields = [
    ["color-bg", "Fondo de la página", "#faf8f4"],
    ["color-surface", "Tarjetas y bloques", "#ffffff"],
    ["color-primary", "Color principal", "#14532d"],
    ["color-accent", "Color de acento", "#c2410c"],
    ["color-text", "Color del texto", "#171412"],
  ];
  const tokensBox = h("div", { class: "detail-box" },
    h("h3", {}, "Colores de tu marca"),
    ...tokenFields.map(([key, label, defHex]) => {
      const curVal = /^#[0-9a-fA-F]{6}$/.test(tokens[key] || "") ? tokens[key] : defHex;
      const picker = h("input", {
        type: "color",
        value: curVal,
        "data-token": key,
        "aria-label": label,
        onchange: (e) => applyEditorOp([{ op: "tokens.set", tokens: { [key]: e.target.value } }]),
      });
      return h("div", { class: "detail-row" },
        h("span", { class: "detail-muted" }, label),
        h("div", { class: "ed-row" }, h("span", { class: "detail-muted" }, curVal), picker),
      );
    }),
  );

  const propsBox = h("div", { class: "detail-box" });
  const found = state.editorSelectedId ? findNodeInTree(d.document.root, state.editorSelectedId) : null;
  if (!found) {
    propsBox.append(h("div", { class: "detail-muted" }, "Haz clic en un bloque en la vista previa o en el árbol para editarlo."));
  } else {
    const { node, parent, index } = found;
    propsBox.append(h("h3", { title: node.id }, NODE_TYPE_LABELS[node.type] || node.type));

    // Editable text fields
    const textFields = ["title", "heading", "tagline", "subheading", "body", "brand", "cta_label", "label", "line", "note", "eyebrow", "caption"].filter((f) => typeof node.props?.[f] === "string");
    for (const f of textFields) {
      const inp = h("input", { value: node.props[f] });
      propsBox.append(h("div", { class: "ed-field" },
        h("label", {}, TEXT_FIELD_LABELS[f] || f),
        inp,
        h("button", { class: "subtle-btn", onclick: () => applyEditorOp([{ op: "node.set_text", node_id: node.id, field: f, value: inp.value }]) }, "Guardar texto"),
      ));
    }

    // Component SDK props editor
    if (node.type === "component") {
      const compId = String(node.props?.component_id || "");
      const meta = state.frameworkComponents.find((c) => c.id === compId);
      const curProps = (node.props?.component_props && typeof node.props.component_props === "object") ? { ...node.props.component_props } : {};
      if (meta?.props_schema) {
        const inputs = [];
        const commitCompProps = () => {
          if (!parent) return;
          const nextProps = { ...curProps };
          for (const { pkey, pspec, inp } of inputs) {
            nextProps[pkey] = pspec.type === "number" ? Number(inp.value) : inp.value;
          }
          const nextNode = { ...node, props: { ...node.props, component_props: nextProps } };
          applyEditorOp([
            { op: "node.remove", node_id: node.id },
            { op: "node.insert", parent_id: parent.id, index, node: nextNode },
          ]);
        };
        for (const [pkey, pspec] of Object.entries(meta.props_schema)) {
          if (pspec.type === "string" || pspec.type === "number") {
            const inp = h("input", {
              value: curProps[pkey] ?? pspec.default ?? "",
              onchange: commitCompProps,
            });
            inputs.push({ pkey, pspec, inp });
            propsBox.append(h("div", { class: "ed-field" },
              h("label", {}, pspec.label || pkey),
              inp,
            ));
          }
        }
        if (inputs.length) {
          propsBox.append(h("button", { class: "subtle-btn", onclick: commitCompProps }, "Guardar estos datos"));
        }
      }
    }

    // Asset URL & uploaded media picker for image/hero/header nodes
    if (node.type === "hero" || node.type === "image" || node.type === "header") {
      const curUrl = node.type === "header" ? (node.props?.logo_url || "") : (node.props?.image_url || node.props?.url || "");
      const urlInp = h("input", { placeholder: "Elige una foto subida o pega su enlace", value: curUrl });
      const mediaQuick = state.activeMedia.length
        ? h("select", {
            onchange: (e) => {
              if (!e.target.value) return;
              urlInp.value = e.target.value;
              applyEditorOp([{ op: "node.set_asset", node_id: node.id, url: e.target.value, role: node.type === "header" ? "logo" : node.type === "hero" ? "hero" : "lifestyle" }]);
            },
          },
            h("option", { value: "" }, "Elegir foto subida…"),
            ...state.activeMedia.map((m) => h("option", { value: m.url, selected: m.url === curUrl }, m.filename || m.id)),
          )
        : null;
      propsBox.append(h("div", { class: "ed-field" },
        h("label", {}, node.type === "header" ? "Logo (foto subida o enlace)" : "Imagen del bloque (foto subida o enlace)"),
        urlInp,
        mediaQuick,
        h("button", {
          class: "subtle-btn",
          onclick: () => applyEditorOp([{ op: "node.set_asset", node_id: node.id, url: urlInp.value.trim(), role: node.type === "header" ? "logo" : node.type === "hero" ? "hero" : "lifestyle" }]),
        }, "Usar esta imagen"),
      ));
    }

    // Reorder & responsive width + breakpoint visibility
    if (parent && node.id !== d.document.root.id) {
      const bp = state.viewport === "mobile" ? "mobile" : "desktop";
      const bpLabel = bp === "mobile" ? "móvil" : "escritorio";
      const isHiddenBp = Boolean(node.responsive?.[bp]?.hidden);
      const widthLabels = { full: "Todo el ancho", wide: "Amplio", medium: "Medio", narrow: "Angosto" };
      const widthSel = h("select", { "aria-label": "Ancho del bloque" }, ...["full", "wide", "medium", "narrow"].map((w) => h("option", { value: w, selected: (node.layout?.width || "full") === w }, widthLabels[w])));
      widthSel.addEventListener("change", () => applyEditorOp([{ op: "node.resize", node_id: node.id, width: widthSel.value }]));
      propsBox.append(
        h("div", { class: "ed-field" }, h("label", {}, "Ancho del bloque"), widthSel),
        h("div", { class: "ed-row" },
          h("button", { class: "subtle-btn", disabled: index <= 0, onclick: () => moveEditorNode(node.id, -1) }, "Subir"),
          h("button", { class: "subtle-btn", disabled: index >= (parent.children?.length || 1) - 1, onclick: () => moveEditorNode(node.id, 1) }, "Bajar"),
          h("button", {
            class: "subtle-btn",
            onclick: () => applyEditorOp([{ op: "node.set_hidden", node_id: node.id, hidden: !isHiddenBp, breakpoint: bp }]),
          }, isHiddenBp ? `Mostrar en ${bpLabel}` : `Ocultar en ${bpLabel}`),
        ),
      );
    }

    // Style controls (form, spacing, shadow, background color)
    const curRad = node.style?.radius || "14px";
    const curPad = node.style?.padding || "24px";
    const curSh = node.style?.shadow || "none";
    const bgInp = h("input", { placeholder: "#FFFDF9", value: node.style?.bg || "", "aria-label": "Color de fondo en código de color" });
    propsBox.append(
      h("div", { class: "ed-field" },
        h("label", {}, "Forma / esquinas"),
        h("div", { class: "ed-chip-row" }, ...[["0px", "Recto"], ["14px", "Suave"], ["28px", "Curvo"], ["40px", "Cápsula"]].map(([r, l]) =>
          h("button", { type: "button", class: curRad === r ? "active" : "", onclick: () => applyEditorOp([{ op: "node.set_style", node_id: node.id, style: { radius: r } }]) }, l),
        )),
      ),
      h("div", { class: "ed-field" },
        h("label", {}, "Espaciado interior"),
        h("div", { class: "ed-chip-row" }, ...[["14px", "Compacto"], ["26px", "Normal"], ["44px 28px", "Amplio"]].map(([p, l]) =>
          h("button", { type: "button", class: curPad === p ? "active" : "", onclick: () => applyEditorOp([{ op: "node.set_style", node_id: node.id, style: { padding: p } }]) }, l),
        )),
      ),
      h("div", { class: "ed-field" },
        h("label", {}, "Sombra"),
        h("div", { class: "ed-chip-row" }, ...[["none", "Sin"], ["sm", "SM"], ["md", "MD"], ["lg", "LG"]].map(([sh, l]) =>
          h("button", { type: "button", class: curSh === sh ? "active" : "", onclick: () => applyEditorOp([{ op: "node.set_style", node_id: node.id, style: { shadow: sh } }]) }, l),
        )),
      ),
      h("div", { class: "ed-field" },
        h("label", {}, "Color de fondo (código como #FFFDF9)"),
        bgInp,
        h("button", { class: "subtle-btn", onclick: () => applyEditorOp([{ op: "node.set_style", node_id: node.id, style: { bg: bgInp.value.trim() } }]) }, "Aplicar color"),
      ),
    );
  }

  insp.replaceChildren(treeBox, propsBox, tokensBox);
}

// Capture the target and account at enqueue time. Each write obtains a fresh revision,
// then uses CAS; no two local actions compete for the same revision.
let editorMutationTail = Promise.resolve();
let editorPendingMutations = 0;
function enqueueEditorMutation(direction, ops) {
  const siteId = state.activeSiteId;
  const token = state.account?.token;
  if (!siteId || !state.editorDoc || state.editorSiteId !== siteId) return Promise.resolve();
  editorPendingMutations++;
  $("#editor-stage")?.setAttribute("aria-busy", "true");
  const task = editorMutationTail.then(async () => {
    if (state.account?.token !== token) return;
    const current = await api("GET", `/v1/sites/${siteId}/document`, undefined, token);
    const resolvedOps = typeof ops === "function" ? ops(current.document) : ops;
    if (!direction && !resolvedOps.length) return;
    await api("POST", `/v1/sites/${siteId}/document/${direction || "patch"}`, {
      expected_revision: current.revision,
      ...(direction ? {} : { ops: resolvedOps }),
    }, token);
    if (state.activeSiteId === siteId && state.account?.token === token) {
      await loadAndRenderEditor(siteId);
      toast(direction === "undo" ? "Cambio deshecho" : direction === "redo" ? "Cambio rehecho" : "Cambio guardado en borrador");
    }
  });
  editorMutationTail = task.catch(async (err) => {
    if (state.activeSiteId !== siteId || state.account?.token !== token) return;
    await loadAndRenderEditor(siteId);
    toast("No se guardó el cambio: " + err.message);
  }).finally(() => {
    editorPendingMutations--;
    if (!editorPendingMutations) {
      $("#editor-stage")?.setAttribute("aria-busy", "false");
    }
  });
  return editorMutationTail;
}
function applyEditorOp(ops) { return enqueueEditorMutation(null, ops); }
function moveEditorNode(nodeId, delta) {
  return applyEditorOp(doc => {
    const found = findNodeInTree(doc.root, nodeId);
    if (!found?.parent) return [];
    return [{ op: "node.move", node_id: nodeId, target_parent_id: found.parent.id, index: Math.max(0, Math.min(found.parent.children.length - 1, found.index + delta)) }];
  });
}
function undoRedoEditor(dir) { return enqueueEditorMutation(dir); }

const picker = installModelPicker({ h, state, options: backendOptions, labels: BACKEND_LABELS, manage: () => codia.open() });
const setupOptions = {
  state, h, api, isPagesDemo, ensureClientAccount, refreshBackends, renderBackends, renderAll, save, toast,
  openChat() {
    if (isMobileOverlay()) {
      setRail(false, false);
      setArtifactOpen(false);
    }
    $("#prompt")?.focus();
  },
};
let setupPromise;
function setupCodia() {
  return setupPromise ??= import("./codia_setup.js").then(({ installCodiaSetup }) => {
    const setup = installCodiaSetup(setupOptions);
    setup.ready();
    return setup;
  }).catch(() => {
    setupPromise = null;
    toast("No se pudo cargar la configuración de CoDiA. Vuelve a intentarlo.");
  });
}
const codia = { open: async () => (await setupCodia())?.open() };
document.querySelector(".account-card").before(h("button", {
  id: "codia-account", class: "pill-btn", type: "button", onclick: codia.open,
}, "Configurar CoDiA"));

async function boot() {
  loadSaved();
  wireEvents();
  try {
    const [cfg, caps, profs, comps] = await Promise.all([
      api("GET", "/v1/config", undefined, null),
      api("GET", "/v1/capabilities", undefined, null).catch(() => null),
      api("GET", "/v1/framework/profiles", undefined, null).catch(() => ({ profiles: [] })),
      api("GET", "/v1/framework/components", undefined, null).catch(() => ({ components: [] })),
    ]);
    state.config = cfg;
    $("#codia-memory").checked = localStorage.getItem("ism.shareDesignHistory") !== "no";
    $("#codia-memory").onchange = e => localStorage.setItem("ism.shareDesignHistory", e.target.checked ? "yes" : "no");
    state.capabilities = caps;
    state.frameworkProfiles = profs?.profiles || [];
    state.frameworkComponents = comps?.components || [];
  } catch {}
  if (state.account?.token) {
    await Promise.all([refreshBackends(), refreshSites()]);
    // A link from Modo Fácil takes priority over a different tab's saved selection.
    if (editSiteId) state.activeSiteId = editSiteId;
    if (state.activeSiteId && state.sites.some((s) => s.id === state.activeSiteId)) {
      if (directEditor) {
        state.artifactTab = "editor";
        setRail(false, false);
      }
      await loadActiveSite(state.activeSiteId, directEditor || !isMobileOverlay());
    } else {
      state.activeSiteId = null;
      if (editSiteId) toast("Esta tienda no está disponible en tu cuenta.");
      setArtifactOpen(false);
      renderAll();
    }
  } else {
    setArtifactOpen(false);
    renderBackends();
    renderAll();
  }
  const query = new URLSearchParams(location.search);
  if (query.has("conectar") || query.has("importar")) await setupCodia();
}

function mountStudioMagneticField() {
  const canvas = document.getElementById("studio-field");
  const pane = canvas?.parentElement;
  if (!canvas || !pane) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const themeQuery = window.matchMedia?.("(prefers-color-scheme: light)");
  let reduced = motionQuery?.matches ?? false;
  let light = themeQuery?.matches ?? false;
  // The field is paper grain, not confetti: one hue pulled from the product palette
  // (petroleum green, with the warm note only as a rare speck). No blue, violet or pastel.
  let palette = ["#2fd68a"];
  const readPalette = () => {
    const cs = getComputedStyle(document.documentElement);
    const accent = (cs.getPropertyValue("--accent").trim() || "#2fd68a");
    const terra = (cs.getPropertyValue("--terra").trim() || accent);
    palette = [accent, accent, accent, accent, accent, accent, accent, terra];
  };
  readPalette();
  let w = 0, hgt = 0, dpr = 1, pts = [], raf = 0;
  let targetX = 0.5, targetY = 0.44, curX = 0.5, curY = 0.44, vx = 0, vy = 0, active = false;

  const rebuild = () => {
    const r = canvas.getBoundingClientRect();
    w = Math.max(1, Math.round(r.width));
    hgt = Math.max(1, Math.round(r.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pts = [];
    const step = w < 640 ? 46 : 44;
    for (let y = step * 0.5; y < hgt; y += step) {
      for (let x = step * 0.5; x < w; x += step) {
        const jx = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
        const jy = (Math.sin(x * 39.346 + y * 11.135) * 24634.6345) % 1;
        pts.push({
          x: x + (jx - 0.5) * 16,
          y: y + (jy - 0.5) * 16,
          color: palette[Math.abs(Math.floor(x * 7 + y * 13)) % palette.length],
        });
      }
    }
  };

  const draw = (t) => {
    ctx.clearRect(0, 0, w, hgt);
    const time = t * 0.001;
    if (!active) {
      targetX = 0.5 + Math.cos(time * 0.35) * 0.16;
      targetY = 0.45 + Math.sin(time * 0.28) * 0.12;
    }
    vx = (vx + (targetX - curX) * 0.12) * 0.76;
    vy = (vy + (targetY - curY) * 0.12) * 0.76;
    curX += vx;
    curY += vy;
    const mx = curX * w;
    const my = curY * hgt;
    const maxR = Math.min(w, hgt) * 0.52;
    const ringR = maxR * 0.54;
    const peak = light ? 0.26 : 0.42;

    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i];
      const dx = p.x - mx;
      const dy = p.y - my;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR * 1.15) {
        ctx.globalAlpha = light ? 0.1 : 0.07;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - 0.6, p.y - 0.6, 1.2, 1.2);
        continue;
      }
      const ringBell = Math.exp(-Math.pow((dist - ringR) / (maxR * 0.34), 2));
      const coreFade = Math.min(1, dist / 52);
      const strength = ringBell * coreFade;
      if (strength < 0.03) continue;

      const angle = Math.atan2(dy, dx);
      const len = 1.8 + strength * 5.4;
      const thick = 1 + strength * 0.9;
      const push = strength * 7;
      ctx.save();
      ctx.translate(p.x + Math.cos(angle) * push, p.y + Math.sin(angle) * push);
      ctx.rotate(angle);
      ctx.globalAlpha = 0.03 + strength * peak;
      ctx.fillStyle = p.color;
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

  motionQuery?.addEventListener("change", (e) => { reduced = e.matches; if (reduced) { if (raf) cancelAnimationFrame(raf); raf = 0; draw(0); } else if (!document.hidden && !raf) raf = requestAnimationFrame(loop); });
  themeQuery?.addEventListener("change", (e) => { light = e.matches; readPalette(); rebuild(); if (reduced) draw(0); });
  pane.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    targetX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    targetY = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    active = true;
  }, { passive: true });
  pane.addEventListener("pointerleave", () => { active = false; }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !reduced && !raf) raf = requestAnimationFrame(loop);
  });
  new ResizeObserver(() => { rebuild(); if (reduced) draw(0); }).observe(canvas);
  rebuild();
  if (reduced) draw(0);
  else raf = requestAnimationFrame(loop);
}

mountStudioMagneticField();
$("#shell")?.setAttribute("data-rail", isMobileOverlay() ? "closed" : "open");
$("#shell")?.setAttribute("data-artifact", "closed");
syncInert();
window.matchMedia?.("(max-width: 1080px)")?.addEventListener?.("change", () => syncInert());
boot();

// Cada panel pertenece a una tienda. El refresco conserva el formulario y los minutos en edición.
function mountLinq(box, site, published) {
  const path = "/v1/sites/" + site.id + "/linq";
  const btn = (label, onclick, primary = false) => h("button", {
    type: "button", class: primary ? "primary-btn" : "ghost-btn", onclick,
  }, label);
  const row = (...kids) => h("div", { class: "shop-actions" }, ...kids);
  const metrics = h("p");
  const inbox = h("div", { class: "linq-inbox", "aria-live": "polite" });
  const settings = h("details", {}, h("summary", {}, "Configurar canal"));
  const status = h("span", { class: "pill" }, "Conectando…");
  const error = h("p", { role: "alert" });
  const card = h("section", { class: "shop-card linq-card" },
    h("div", { class: "shop-card-content" },
      row(h("h2", {}, "Pedidos por iMessage"), status),
      metrics, error, inbox, settings, btn("Actualizar pedidos", () => sync())));
  box.prepend(card);
  let busy = false, last = "", loaded = false;
  const current = () => card.isConnected && state.activeSiteId === site.id;
  async function sync(url, data) {
    if (busy || !current()) return;
    busy = true;
    card.setAttribute("aria-busy", "true");
    try {
      if (url) await api("POST", url, data);
      const r = await api("GET", path);
      if (!current()) return;
      error.textContent = "";
      const test = r.mode === "fixture";
      status.textContent = (test ? "Prueba · " : "En vivo · ") + (r.settings.enabled ? "Activo" : "Apagado");
      metrics.textContent = `${r.stats.conversations} ${r.stats.conversations === 1 ? "chat" : "chats"} · ${r.stats.orders_7d} ${r.stats.orders_7d === 1 ? "pedido" : "pedidos"} en 7 días · ${r.stats.sent_24h}/${r.settings.daily_cap} mensajes en 24 h`;
      const signature = JSON.stringify([r.orders, r.needs_human]);
      if (last !== signature) {
        const mins = new Map([...inbox.querySelectorAll("input")].map(i => [i.name, i.value]));
        last = signature;
        inbox.replaceChildren(...r.needs_human.map(c => {
          const url = path + "/conversations/" + c.conversation_id + "/resolve";
          const reply = h("input", { name: c.conversation_id, value: mins.get(c.conversation_id), maxlength: 500, placeholder: "Escribe una respuesta", "aria-label": "Respuesta al cliente" });
          return h("article", {}, h("strong", {}, "Atención solicitada · " + new Date(c.since).toLocaleTimeString("es-MX")),
            reply, row(btn("Responder", async () => {
              const text = reply.value.trim();
              if (!text) return reply.focus();
              if (await confirmAction("¿Enviar esta respuesta y cerrar la solicitud de atención?")) sync(url, { reply: text });
            }, true), btn("Marcar atendida", () => sync(url, {}))));
        }),
          ...r.orders.map(o => orderCard(o, mins.get(o.id))));
        if (!inbox.childElementCount) inbox.append(h("p", {}, published ? "Aquí verás los pedidos y las solicitudes de atención." : "Publica la tienda para recibir pedidos."));
      }
      if (!loaded || url?.startsWith(path) && !url.includes("/conversations/")) {
        configure(r, test);
        loaded = true;
        if (url) toast("Ajustes de iMessage guardados");
      } else if (url?.includes("/conversations/")) toast(data.reply ? "Respuesta en cola" : "Solicitud atendida");
    } catch (e) { error.textContent = e.message || "No se pudo actualizar el canal."; }
    finally { busy = false; card.removeAttribute("aria-busy"); }
  }
  function orderCard(o, minutes) {
    const url = "/v1/orders/" + o.id;
    const actions = row();
    let label = "Cancelado";
    if (o.status === "OPEN") {
      if (o.negotiation === "PROPOSED") label = "Esperando respuesta · " + o.prep_minutes + " min";
      else if (o.must_approve && o.negotiation !== "ACCEPTED") {
        label = "Por aceptar";
        const input = h("input", { type: "number", min: 10, max: 240, required: true, name: o.id, value: minutes ?? 15, "aria-label": "Minutos de preparación" });
        actions.append(input, "min", btn("Proponer tiempo", () => {
          if (input.reportValidity()) sync(url + "/propose-time", { prep_minutes: input.valueAsNumber });
        }, true));
      } else label = "Pendiente de pago";
      actions.append(btn("Cancelar pedido", async () => {
        if (await confirmAction("¿Cancelar este pedido y liberar el apartado?")) sync(url + "/cancel", {});
      }));
    } else if (o.status === "PAID") {
      const step = { PREPARING: 1, READY: 2, DELIVERED: 3 }[o.fulfillment] || 0;
      label = ["Pago confirmado", "En preparación", "Listo para recoger", "Entregado"][step];
      if (step < 3) actions.append(btn(["Preparar", "Marcar listo", "Entregar"][step],
        () => sync(url + "/fulfillment", {status: ["PREPARING", "READY", "DELIVERED"][step]}), true));
    }
    return h("article", {}, row(h("strong", {}, "#" + o.id.slice(-6).toUpperCase()), h("span", {}, label)),
      h("p", {}, o.items.map(i => i.qty + " × " + i.name).join(" · ")), row(h("strong", {}, mxn(o.total_cents)), actions));
  }
  function configure(r, test) {
    const s = r.settings;
    const field = (key, attrs = {}) => h("input", { name: key, value: s[key] ?? "", ...attrs });
    const check = (key, label) => h("label", {}, h("input", { type: "checkbox", name: key, checked: s[key] }), label);
    const form = h("form", { onsubmit(e) {
      e.preventDefault();
      const values = new FormData(form);
      sync(path, { enabled: values.has("enabled"), can_order: values.has("can_order"), studio_approval: values.has("studio_approval"),
        welcome: values.get("welcome"), daily_cap: Number(values.get("daily_cap")), zone_cp: values.get("zone_cp"), hours: values.get("hours") });
    } },
      r.shared_number && h("p", {}, `Número compartido ${r.shared_number.number} · Envía «${r.shared_number.text}»${test ? " en el simulador" : ""}.`),
      check("enabled", "Activar iMessage"), check("can_order", "Permitir pedidos y enlaces de pago"),
      check("studio_approval", "Pedir mi aprobación antes de cobrar"),
      h("p", {}, "Con inventario controlado o negociación obligatoria siempre debes aprobar."),
      h("label", {}, "Bienvenida", field("welcome", { maxlength: 280 })),
      row(h("label", {}, "Código postal", field("zone_cp", { pattern: "[0-9]{5}", inputmode: "numeric", maxlength: 5 })),
          h("label", {}, "Mensajes por día", field("daily_cap", { type: "number", min: 10, max: 2000, required: true }))),
      h("label", {}, "Horario de De vecinito", field("hours", { maxlength: 120, value: r.hours, placeholder: "08:00-20:00 o 24/7" })),
      h("p", {}, (r.nearby ? "De vecinito activo. " : "Activa De vecinito para aparecer en búsquedas cercanas. ") + "Usa un horario diario en hora del centro de México."),
      h("button", { type: "submit", class: "primary-btn" }, "Guardar ajustes"));
    const own = r.own_connection;
    const number = h("input", { type: "tel", placeholder: "+52…", required: true });
    const key = h("input", { type: "password", autocomplete: "off", required: true });
    settings.replaceChildren(h("summary", {}, "Configurar canal"), form, h("strong", {}, "Número propio"),
      own?.status === "ACTIVE" ? row(own.linq_number + " · ••••" + own.key_hint, btn("Desconectar", async () => {
        if (await confirmAction("¿Desconectar este número? Retira también la suscripción en Linq.")) sync(path + "/disconnect", {});
      })) : test ? h("p", {}, "En esta prueba usamos el número compartido simulado.") :
        !window.isSecureContext ? h("p", {}, "Abre Studio con HTTPS para conectar tu número.") :
        h("form", { onsubmit(e) {
          e.preventDefault();
          sync(path + "/connect", { linq_number: number.value, api_key: key.value });
          key.value = "";
        } }, h("label", {}, "Teléfono de Linq", number), h("label", {}, "Clave de Linq", key), h("button", { class: "ghost-btn" }, "Conectar número")));
    if (!loaded && !s.enabled) settings.open = true;
  }
  sync();
  const timer = setInterval(() => {
    if (!current() || box.hidden) return clearInterval(timer);
    if (!document.hidden && !inbox.querySelector("input:focus")) sync();
  }, 5000);
}
