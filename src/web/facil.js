import { COVER_ART, MARKET_COVER_ART, STYLE_COVER_ART, marketCoverUrl, styleStorefrontPrint } from "./escaparate.js";
// CoDIA en las fotos del perfil: la misma IA de las fotos de producto
// (la red la dispara el clic del comerciante; el canvas nunca llama a IA).
const photoAssist = () => import("./product_photo_assist.js");
// Carga masiva del catálogo: el mismo bloque de la portada (catalog_import.js),
// sin modificaciones; todo lo que cambia de página en página llega en deps.
import { catalogImportBlock } from "./catalog_import.js";
// Categoría asistida en la ficha: solo los 12 estantes de taxonomy.js y la
// misma heurística local de Studio para sugerir (nada generativo, sin red).
import { CATEGORIES } from "./taxonomy.js";
import { suggestCatalogListing } from "./catalog_suggestions.js";
import {
  BUSINESS_PRESETS,
  BUTTON_SIZE_OPTIONS,
  COLOR_PALETTES,
  STYLE_OPTIONS,
  buildWhatsAppShareUrl,
  cleanWhatsAppDigits,
  splitWhatsAppNumber,
  WHATSAPP_DEFAULT_COUNTRY,
  WHATSAPP_COUNTRIES,
  EMAIL_DOMAINS,
  whatsappCountry,
  whatsappFullNumber,
  clampCropPan,
  clampCropZoom,
  cropDisplayMetrics,
  cropSourceRect,
  cropZoomAbout,
  suggestProfileCrop,
  computeOnboardingTasks,
  computePublishChecklist,
  validDeliveryZones,
  conditionLabel,
  defaultPhotoFraming,
  FIXTURE_PAYOUT,
  formatMxn,
  generateSku,
  getPresetById,
  isHeicFile,
  normalizeOfferKind,
  profileHeroFromDocument,
  productsSyncFingerprint,
  splitContactAddress,
  parseBusinessHours,
  emptyBusinessHours,
  formatBusinessHours,
  mergeContactAddress,
  daysInMonth,
  WEEKDAY_LABELS,
  MONTHS_SHORT,
  parsePriceToCents,
  parseStockAmount,
  parseVariantsLine,
  PRODUCT_CONDITIONS,
  renderLocalPreviewHtml,
  renderQrSvg,
  slugifyStoreName,
  validateClabe,
  pickHolidayAlert,
  holidayShortLabel,
  holidayCountdownText,
  fitPhoto,
} from "./facil_logic.js";

const STUDIO_STORE_KEY = "ism.studio.v1";
const FACIL_DRAFT_KEY = "ism.facil.draft.v1";
const FACIL_GUIDE_KEY = "ism.facil.guide.v1";
const HOLIDAY_ALERTS_KEY = "ism.holiday.alerts.v1";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const isSafePublishedUrl = (url) => /^https?:\/\//i.test(String(url || ""));
function publishedStoreUrl(slug) {
  if (state.config.browser_demo && typeof window.isymarketDemoStoreUrl === "function") {
    return window.isymarketDemoStoreUrl(slug);
  }
  return `${location.origin}/s/${slug}/`;
}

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
  step: 1,
  viewport: "mobile",
  config: { payments_mode: "off", dev_signup: false, ai_editor: { configured: false, provider: "local-parser" } },
  account: null, // shared with Studio: { handle, name, token, providerId }
  siteId: null,
  slug: null,
  published: false,
  publishedUrl: null,
  syncStatus: "saved", // saved | saving | local | error
  undoStack: [],
  editingProductIdx: null, // null = closed, -1 = new, >=0 = edit existing
  pendingDeleteIdx: null,
  productError: "",
  productDraft: null,
  publishing: false,
  publishConfirmOpen: false,
  publishError: "",
  listeningField: null,
  showTokenConnect: false,
  guideOpen: true,
  guideSelectedTaskId: null,
  editMode: false,
  editSection: "perfil",
  photoGuideOpen: false,
  photoInfoRole: null, // ⓘ activo por foto: "logo" | "cover" | null
  profileCrop: null, // encuadre activo: { role, src, w, h, zoom, tx, ty, saving }
  productsFingerprint: null, // huella del catálogo: Perfil solo se guarda si NO cambió
  newOfferKind: "product",
  presetTouched: false,
  styleTouched: false,
  payoutSummary: null, // { configured, clabe_last4, pey_bank_account_id, holder_name, codi_status }
  payoutInput: { clabe: "", peyAccountId: "", holderName: "" },
  fixturePayoutPrefilled: false,
  draft: {
    presetId: "comida",
    name: "",
    tagline: "",
    about: "",
    theme: "editorial-luxury",
    accent: "#b45309",
    buttonSize: "md",
    promoBanner: "",
    logo_url: "",
    cover_url: "",
    cover_art: "",
    contact: { whatsapp: "", whatsapp_country: WHATSAPP_DEFAULT_COUNTRY, address: "", hours: "", email: "", phone: "" },
    framing: {
      logo: { zoom: 1, x: 50, y: 50 },
      cover: { zoom: 1, x: 50, y: 50 },
    },
    faq: [],
    products: [],
  },
};

let toastTimer = null;
let previewTimer = null;
let syncQueue = Promise.resolve();
function toast(msg, kind = "") {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  // «error» (bloque «Cargar varios», entre otros): aviso que no se va en un parpadeo.
  el.classList.toggle("error", kind === "error");
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), kind === "error" ? 6000 : 3000);
}

function loadLocalState(requestedSite, fromCodia) {
  let studioForSite = null;
  try {
    const studioRaw = JSON.parse(localStorage.getItem(STUDIO_STORE_KEY) || "null");
    if (studioRaw?.account?.token) state.account = studioRaw.account;
    if (studioRaw?.activeSiteId) state.siteId = studioRaw.activeSiteId;
    if (fromCodia && requestedSite && studioRaw?.activeSiteId === requestedSite && studioRaw.account?.token) {
      studioForSite = studioRaw.account;
    }
  } catch {}
  // Sesión de la portada (/entrar · app.js): «ism.current» + «ism.accounts».
  // Adopción aditiva: si hay una sesión activa, el editor carga el sitio de ESA
  // cuenta (la que abrió «Mi negocio»); nunca se borra ni cambia otra cuenta.
  try {
    const handle = localStorage.getItem("ism.current") || "";
    const cur = handle ? (JSON.parse(localStorage.getItem("ism.accounts") || "{}") || {})[handle] : null;
    if (cur?.token && state.account?.token !== cur.token) {
      let name = handle;
      try {
        const meta = JSON.parse(localStorage.getItem("ism.accountMeta") || "{}") || {};
        name = meta?.[handle]?.providerName || (state.account?.handle === handle ? state.account.name : handle);
      } catch {}
      state.account = { handle, name, token: cur.token, providerId: cur.id || (state.account?.handle === handle ? state.account.providerId : "") };
    }
  } catch {}

  try {
    if (studioForSite && studioForSite.token !== state.account?.token) state.codiaAccount = studioForSite;
    const draftRaw = JSON.parse(localStorage.getItem(FACIL_DRAFT_KEY) || "null");
    if (requestedSite && draftRaw?.siteId !== requestedSite) return false;
    if (draftRaw && typeof draftRaw === "object") {
      if (draftRaw.draft) state.draft = { ...state.draft, ...draftRaw.draft, contact: { ...state.draft.contact, ...(draftRaw.draft.contact || {}) }, framing: { ...state.draft.framing, ...(draftRaw.draft.framing || {}) } };
      if (draftRaw.siteId && !state.siteId) state.siteId = draftRaw.siteId;
      if (draftRaw.slug) state.slug = draftRaw.slug;
      if (draftRaw.published) state.published = Boolean(draftRaw.published);
      if (isSafePublishedUrl(draftRaw.publishedUrl)) state.publishedUrl = draftRaw.publishedUrl;
      if (draftRaw.payoutSummary?.configured) state.payoutSummary = draftRaw.payoutSummary;
      state.styleTouched = Boolean(draftRaw.styleTouched);
      return Boolean(draftRaw.draft);
    }
  } catch {}
}

function saveLocalState() {
  try {
    localStorage.setItem(FACIL_DRAFT_KEY, JSON.stringify({
      draft: state.draft,
      styleTouched: state.styleTouched,
      siteId: state.siteId,
      slug: state.slug,
      published: state.published,
      publishedUrl: state.publishedUrl,
      payoutSummary: state.config.browser_demo
        // Demo estática: en el borrador local solo sobrevive la cuenta ficticia fija;
        // metadatos bancarios previos no se arrastran.
        ? (isDemoPayoutSummary(state.payoutSummary) ? state.payoutSummary : null)
        : state.payoutSummary,
    }));
  } catch (err) {
    if (err?.name === "QuotaExceededError") toast("El almacenamiento local está lleno. Quita alguna foto o descarga una copia HTML.");
  }
  try {
    const prev = JSON.parse(localStorage.getItem(STUDIO_STORE_KEY) || "{}") || {};
    // Nunca se pisa la cuenta guardada con la de otra sesión: sólo se escribe si
    // es la misma cuenta o si no había ninguna (adopción, no reemplazo).
    if (!prev.account?.token || prev.account.handle === state.account?.handle) {
      localStorage.setItem(STUDIO_STORE_KEY, JSON.stringify({
        ...prev,
        account: state.account || prev.account || null,
        activeSiteId: state.siteId || prev.activeSiteId || null,
      }));
    } else if (prev.activeSiteId !== state.siteId && state.siteId) {
      // Cuenta distinta: sólo se registra su sitio activo, sin tocar la cuenta.
      localStorage.setItem(STUDIO_STORE_KEY, JSON.stringify({ ...prev, activeSiteId: prev.activeSiteId || state.siteId }));
    }
  } catch {}
}

function pushUndoSnapshot() {
  state.undoStack.push(JSON.parse(JSON.stringify(state.draft)));
  if (state.undoStack.length > 25) state.undoStack.shift();
  const btn = $("#undo-btn");
  if (btn) btn.disabled = state.undoStack.length === 0;
}

function undoLastChange() {
  if (!state.undoStack.length) return;
  state.draft = state.undoStack.pop();
  const btn = $("#undo-btn");
  if (btn) btn.disabled = state.undoStack.length === 0;
  saveLocalState();
  updatePreview();
  scheduleServerSync();
  renderAll();
  toast("Cambio deshecho");
}

async function api(method, path, body, tokenOverride, idempotencyKey) {
  const headers = { "content-type": "application/json" };
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  const tok = tokenOverride !== undefined ? tokenOverride : state.account?.token;
  if (tok) headers.authorization = `Bearer ${tok}`;
  const r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j?.error?.message || `HTTP ${r.status}`);
    err.code = j?.error?.code;
    err.status = r.status;
    throw err;
  }
  return j;
}

/* ---------- «Cargar varios» (carga masiva del catálogo, nodo 34) -----------
 * Se reutiliza el bloque de la portada (catalog_import.js) tal cual: mismos
 * endpoints (/catalog/import/preview y /commit), previsualización honesta e
 * idempotencia. La adaptación al editor vive en las deps:
 *  · api: ESTA envoltura deja plana la cola de autoguardado antes de tocar el
 *    catálogo — un sync tardío (debounce de 550 ms) no puede pisar la
 *    importación con el borrador viejo. Si el flush falla, se aborta (throw):
 *    no se importa nada sin saber qué hay en el servidor.
 *  · reload: rehidrata desde el servidor (hydrateExistingSite) y re-renderiza;
 *    el nodo del bloque se conserva (cache) para no perder el pegado/estado.
 *  · dirtyCount: si hay una ficha abierta o una eliminación por confirmar,
 *    el commit avisa «guarda o descarta primero» en lugar de pisar nada.
 * -------------------------------------------------------------------------- */
const importKeep = (k) => k !== null && k !== undefined && k !== false && k !== "";
const fillImportEl = (el, ...kids) => {
  el.replaceChildren(...kids.flat().filter(importKeep).map((k) => (k instanceof Node ? k : document.createTextNode(String(k)))));
};
const runImportHandler = (fn) => async (e) => {
  e?.preventDefault?.();
  const btn = e?.currentTarget instanceof HTMLButtonElement ? e.currentTarget : null;
  if (btn?.getAttribute("aria-busy") === "true") return;
  btn?.setAttribute("aria-busy", "true");
  try { await fn(e); } catch (err) { toast(err?.message || "Algo salió mal. Inténtalo de nuevo.", "error"); } finally { btn?.removeAttribute("aria-busy"); }
};

/** Confirmación modal del import: <dialog> nativo, foco en Cancelar. */
function importConfirmDialog({ title, body, confirm: confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    const cancel = h("button", { type: "button", class: "btn-secondary btn-sm" }, "Cancelar");
    const ok = h("button", { type: "button", class: danger ? "btn-danger btn-sm" : "btn-primary btn-sm" }, confirmLabel);
    const dlg = h("dialog", { class: "facil-confirm", "aria-labelledby": "facil-confirm-title" },
      h("h2", { id: "facil-confirm-title" }, title),
      h("p", {}, body),
      h("div", { class: "facil-confirm-actions" }, cancel, ok));
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    cancel.addEventListener("click", () => done(false));
    ok.addEventListener("click", () => done(true));
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); done(false); });
    document.body.append(dlg);
    dlg.showModal();
    cancel.focus();
  });
}

/** API del bloque con flush previo del autoguardado (ver comentario de sección). */
async function importApi(method, path, body, idempotencyKey) {
  if (!path.endsWith("/products/batch")) {
    const synced = await syncToServer({ createIfMissing: Boolean(state.account?.token || state.config.dev_signup) });
    if (!synced) throw new Error("No pude guardar los cambios previos del catálogo.");
  }
  return api(method, path, body, undefined, idempotencyKey);
}

const catalogImportWidgets = new Map();
let catalogImportSite = null;
let wizardBatchKind = null;

function advanceToPublish() {
  state.step = 4;
  saveLocalState();
  renderAll();
  $(".step-head h1")?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
function getCatalogImportWidget(fixedKind = null) {
  const siteId = state.siteId;
  if (!siteId || !state.account?.token) {
    if (fixedKind || state.editMode || !state.config.dev_signup) return null;
    return h("button", { type: "button", class: "btn-secondary", onclick: runImportHandler(async () => {
      if (!await syncToServer({ createIfMissing: true })) {
        toast("Escribe el nombre de tu tienda antes de cargar publicaciones.", "error");
        return;
      }
      renderAll();
      const toggle = getCatalogImportWidget()?.querySelector("[aria-controls='cargar-panel']");
      if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
    }) }, "Cargar varios");
  }
  if (catalogImportSite !== siteId) {
    catalogImportWidgets.clear();
    catalogImportSite = siteId;
  }
  if (!catalogImportWidgets.has(fixedKind)) {
    catalogImportWidgets.set(fixedKind, catalogImportBlock({
        siteId,
        fixedKind,
        editPhoto: editCatalogPhoto,
        photoHelp,
        prepareFile: resizeLargePhoto,
        // Se evalúa en CADA preview/commit: siempre ve el catálogo vigente.
        existingSkus: () => new Set((state.draft.products || []).map((p) => String(p?.sku ?? "").trim().toUpperCase()).filter(Boolean)),
        dirtyCount: () => (state.editingProductIdx !== null || state.pendingDeleteIdx !== null ? 1 : 0),
        reload: async (advance = false) => {
          // Tras importar: se trae LO QUE QUEDÓ en el servidor; se descarta
          // cualquier ficha a medio editar para no revivir datos viejos.
          state.editingProductIdx = null;
          state.productDraft = null;
          state.productError = "";
          state.pendingDeleteIdx = null;
          const loaded = await hydrateExistingSite(siteId);
          const current = fixedKind && wizardBatchKind === fixedKind && state.siteId === siteId;
          if (current) wizardBatchKind = null;
          if (current && advance && loaded && state.editMode && state.editSection === "productos") {
            selectEditSection("cobro");
            $(".step-head h1")?.focus({ preventScroll: true });
            window.scrollTo(0, 0);
          } else if (current && advance && loaded && !state.editMode && state.step === 3) {
            advanceToPublish();
          } else {
            renderAll();
            if (!loaded) toast("Lote guardado. Recarga para ver los cambios.", "error");
          }
        },
        api: importApi,
        aiConfigured: () => Boolean(state.config.ai_editor?.configured),
        prepareBatch: async () => {
          const synced = await syncToServer({ createIfMissing: false });
          if (synced !== siteId || !state.account?.token) throw new Error("No pude guardar los cambios previos de esta tienda.");
        },
        privateSku: state.config.seller_skus,
        uploadPhoto: (fixedKind || (!state.editMode && state.config.catalog_batch)) ? async (file) => {
          const data = new FormData();
          data.append("file", file);
          data.append("role", "product");
          const result = await fetch(`/v1/sites/${siteId}/media`, {
            method: "POST", headers: { authorization: `Bearer ${state.account.token}` }, body: data,
          });
          const payload = await result.json().catch(() => ({}));
          if (!result.ok || !payload.url) throw new Error(payload.error?.message || "No se pudo subir la foto.");
          return payload.url;
        } : null,
        h,
        fill: fillImportEl,
        icon: () => null, // facil.css no pinta .i-*: el bloque queda limpio sin iconos
        toast,
        run: runImportHandler,
        confirmDialog: importConfirmDialog,
        fmtMoney: (cents) => formatMxn(cents),
    }));
  }
  return catalogImportWidgets.get(fixedKind);
}

async function ensureServerAccount() {
  if (state.account?.token && state.account?.providerId) return state.account;
  // Editar una tienda existente nunca crea cuentas nuevas: si no hay sesión,
  // se pide abrir la edición desde «Mi negocio» (nadie hereda la tienda de nadie).
  if (state.editMode) return state.account?.token ? state.account : null;
  if (!state.config.dev_signup) return null;
  const suffix = Math.random().toString(36).slice(2, 7);
  // Contrato real de /v1/users: handle + display_name (opcional). El campo
  // «name» nunca existió en el servidor y «name» de la respuesta tampoco:
  // devolvemos display_name; se conserva la lectura tolerante por si acaso.
  const u = await api("POST", "/v1/users", { handle: `comerciante_${suffix}`, display_name: state.draft.name || "Mi Negocio" }, null);
  const prov = await api("POST", "/v1/providers", { display_name: state.draft.name || "Mi Negocio", kind: "HUMAN", capabilities: ["commerce"] }, u.token);
  state.account = { handle: u.user.handle, name: u.user.display_name || u.user.name, token: u.token, providerId: prov.id };
  saveLocalState();
  return state.account;
}

function setSaveStatus(mode, text) {
  state.syncStatus = mode;
  const el = $("#save-status");
  if (el) {
    el.textContent = text;
    el.dataset.state = mode;
  }
}

const compactPreview = matchMedia("(max-width: 980px)");
compactPreview.addEventListener("change", () => schedulePreview());
let previewEpoch = 0;
function storefrontDraft() {
  const draft = state.draft;
  return !state.editMode && !draft.cover_art ? { ...draft, cover_art: STYLE_COVER_ART } : draft;
}

async function updatePreview() {
  const frame = $("#live-preview-frame");
  if (!frame) return;
  const epoch = ++previewEpoch;
  const titleEl = $("#preview-title");
  if (titleEl) titleEl.textContent = state.draft.name?.trim() ? `Vista previa · ${state.draft.name.trim()}` : "Así se ve tu página";
  const draft = storefrontDraft();
  let html;
  try {
    if (state.config.browser_demo && state.siteId && localStorage.getItem("ism.pages.editor.v1." + state.siteId)) {
      const { previewDraft } = await import("./pages_editor.js");
      if (epoch !== previewEpoch) return;
      html = previewDraft({ id: state.siteId, slug: state.slug, spec: draft, products: draft.products });
    }
  } catch {
    if (epoch !== previewEpoch) return;
    toast("No se pudo cargar el diseño guardado. Abre el editor visual para revisarlo.");
  }
  html ??= renderLocalPreviewHtml(draft, state.published && !state.config.browser_demo ? state.slug : null);
  if ((!state.editMode || state.fromCodia) && compactPreview.matches) {
    html = html.replace("</head>", `<style>
      .wrap{padding-top:8px}
      .wrap>.head{margin-bottom:8px}
      .wrap>.head .nav{display:none}
      :is(.hero,.ism-hero)[data-shop-hero]{grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:stretch}
      :is(.hero,.ism-hero)[data-shop-hero]>div:first-child{padding:12px}
      :is(.hero,.ism-hero)[data-shop-hero] h1{font-size:clamp(1.2rem,5vw,1.8rem);margin-bottom:6px}
      [data-shop-hero] .lead{font-size:.82rem;margin-bottom:8px}
      [data-shop-hero]>figure{align-self:start}
    </style></head>`);
  }
  if (frame.srcdoc !== html) frame.srcdoc = html;
}

function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(updatePreview, 180);
}

function buildServerProductsPayload() {
  const used = [];
  return (state.draft.products || [])
    .filter((p) => p && p.active !== false && Number(p.price_cents) > 0)
    .map((p, idx) => {
      const sku = p.sku && /^[A-Za-z0-9_-]{1,32}$/.test(p.sku) ? p.sku : generateSku(p.name, idx, used);
      used.push(sku);
      p.sku = sku;
      const item = {
        sku,
        name: String(p.name || "Producto").slice(0, 80),
        price_cents: Number(p.price_cents),
        category: String(p.category || "General").slice(0, 40),
        description: String(p.description || "").slice(0, 240),
        shippable: p.shippable !== false,
      };
      if (p.image_url && (p.image_url.startsWith("/media/") || p.image_url.startsWith("https://"))) {
        item.image_url = p.image_url;
      }
      if (Array.isArray(p.image_urls)) {
        item.image_urls = p.image_urls.filter(url => /^\/media\/|^https:\/\//.test(url));
        if (item.image_urls.length) item.image_url = item.image_urls[0];
      }
      if (Array.isArray(p.variants) && p.variants.length) {
        item.variants = p.variants;
      }
      // Metadatos del editor posterior: el servidor los persiste en site_products y
      // reutiliza el inventario ya rastreado en merchant_offers (nunca lo reemplaza).
      item.kind = normalizeOfferKind(p.kind) === "service" ? "SERVICE" : "PRODUCT";
      if (item.kind === "PRODUCT") {
        item.stock_qty = Number.isInteger(p.stock_qty) && p.stock_qty >= 0 ? p.stock_qty : null;
        item.condition = p.condition === "usado" ? "USED" : "NEW";
      }
      return item;
    });
}

// Track Modo Fácil edits without replacing custom text or colors set in Studio.
const visualFields = () => {
  const { name, tagline, theme, accent, cover_url } = state.draft;
  return { name, tagline, theme, accent, cover_url };
};
let previousVisual;

async function syncToServerNow({ createIfMissing = false, strict = false } = {}) {
  const visual = visualFields();
  const name = visual.name.trim();
  if (!state.editMode && state.step === 1 && document.querySelector(".business-contact input:invalid")) {
    setSaveStatus("local", "Guardado aquí");
    return null;
  }
  if (name.length < 2) return null;
  const acc = await ensureServerAccount().catch(error => { if (strict) throw error; return null; });
  if (!acc) {
    setSaveStatus("local", "Guardado aquí");
    return null;
  }
  // Modo edición sin sitio explícito: nunca se inventa una segunda tienda.
  if (state.editMode && !state.siteId) {
    setSaveStatus("local", "Guardado aquí");
    return null;
  }

  setSaveStatus("saving", "Guardando…");
  try {
    const style = STYLE_OPTIONS.find((s) => s.id === state.draft.theme) || STYLE_OPTIONS[0];
    const coverArt = storefrontDraft().cover_art || "";
    const hasCoverArt = coverArt === STYLE_COVER_ART ? state.config.style_cover_art
      : !marketCoverUrl(coverArt) || state.config.market_cover_art;
    const specPayload = {
      name: name.slice(0, 80),
      tagline: (state.draft.tagline.trim() || "Pedidos en línea").slice(0, 140),
      about: state.draft.about.trim().slice(0, 800),
      theme: style.id,
      cover_art: hasCoverArt ? coverArt : "",
      business_giro: (state.draft.business_giro || "").trim(),
      accent: state.draft.accent || "#0f766e",
      palette: {
        bg: style.bg,
        surface: style.surface,
        text: style.text,
        accent: state.draft.accent || "#0f766e",
      },
      contact: {
        ...state.publicLinks,
        whatsapp: whatsappFullNumber(state.draft.contact.whatsapp, state.draft.contact.whatsapp_country) || cleanWhatsAppDigits(state.draft.contact.whatsapp),
        // Teléfono fijo/de llamadas: sólo dígitos; el server lo valida en sitegen.
        phone: cleanWhatsAppDigits(state.draft.contact.phone || ""),
        email: state.draft.contact.email.trim(),
        // Dirección y horario viajan juntos en contact.address; el servidor
        // exige ≤160: la dirección manda y el horario se recorta por cláusulas
        // completas (nunca a medias, jamás se pierde la dirección).
        delivery_zones: validDeliveryZones(state.draft.contact.delivery_zones),
        address: mergeContactAddress(state.draft.contact.address.trim(), state.draft.contact.hours.trim()),
      },
      faq: (state.draft.faq || []).filter((f) => f?.q && f?.a).slice(0, 6),
    };
    // The static demo has no DocumentIR endpoint. Snapshot its cover with
    // the published catalog, independently of subsequent local edits.
    if (state.config.browser_demo) specPayload.cover_url = state.draft.cover_url || "";
    if (state.draft.logo_url && (state.draft.logo_url.startsWith("/media/") || state.draft.logo_url.startsWith("https://"))) {
      specPayload.logo_url = state.draft.logo_url;
    }

    if (!state.siteId) {
      if (!createIfMissing) {
        setSaveStatus("local", "Guardado aquí");
        return null;
      }
      const suffix = Math.random().toString(36).slice(2, 6);
      const slug = slugifyStoreName(name, suffix);
      const created = await api("POST", "/v1/sites", { provider_id: acc.providerId, slug, ...specPayload });
      state.siteId = created.id;
      state.slug = created.slug;
    } else {
      await api("POST", `/v1/sites/${state.siteId}/spec`, specPayload);
    }

    const products = buildServerProductsPayload();
    // Guardián del catálogo: los productos (sus fotos y vídeos incluidos) sólo se
    // reenvían si la persona los TOCÓ en esta sesión. Un cambio solo de Perfil
    // nunca reescribe ni desactiva fichas editadas en otra pantalla.
    const fp = productsSyncFingerprint(state.draft.products);
    if (products.length && fp !== state.productsFingerprint) {
      const saved = await api("POST", `/v1/sites/${state.siteId}/products`, { products });
      // El servidor es la fuente de verdad del inventario (merchant_offers) y de los
      // metadatos existentes: refleja en el borrador lo que quedó guardado, sin
      // reescribir la ficha que la persona tiene abierta.
      const server = Array.isArray(saved?.products) ? saved.products : [];
      for (const sp of server) {
        if (!sp?.sku) continue;
        const local = state.draft.products.find((p) => p.sku === sp.sku);
        if (!local || state.editingProductIdx !== null && state.draft.products[state.editingProductIdx] === local) continue;
        local.stock_qty = Number.isInteger(sp.stock_qty) ? sp.stock_qty : null;
        local.condition = sp.condition === "usado" ? "usado" : "nuevo";
        local.kind = normalizeOfferKind(sp.kind || local.kind);
      }
      // Lo guardado ya es lo publicado: la huella se actualiza para que el silencio
      // posterior (p. ej. sólo Perfil) no vuelva a mandar la lista completa.
      state.productsFingerprint = productsSyncFingerprint(state.draft.products);
    }

    // Sync DocumentIR (single source of truth): cover image, button size tokens, promo eyebrow
    try {
      const docRes = await api("GET", `/v1/sites/${state.siteId}/document`);
      const docOps = [];
      const shop = docRes.document;
      const hero = !shop?.template_id && shop?.root?.children?.find(n => n.id === "hero_main");
      const header = !shop?.template_id && shop?.root?.children?.find(n => n.id === "header_main");
      const changed = key => previousVisual && previousVisual[key] !== visual[key];
      const palette = {};
      if (hero && (changed("theme") || changed("accent"))) {
        const dark = style.id === "technical-dark";
        Object.assign(palette, {
          "color-bg": style.bg, "color-surface": style.surface, "color-text": style.text,
          "color-primary": style.text, "color-accent": specPayload.accent,
          "color-muted": dark ? "#b1b9c8" : "#596270", "color-border": dark ? "#424956" : "#dededc",
        });
      }
      if (hero && changed("name")) docOps.push({ op: "node.set_text", node_id: hero.id, field: "title", value: name });
      if (header && changed("name")) docOps.push({ op: "node.set_text", node_id: header.id, field: "brand", value: name });
      if (hero && changed("tagline")) docOps.push({ op: "node.set_text", node_id: hero.id, field: "tagline", value: specPayload.tagline });
      const btnSpec = BUTTON_SIZE_OPTIONS[state.draft.buttonSize] || BUTTON_SIZE_OPTIONS.md;
      if (!shop?.template_id) docOps.push({
        op: "tokens.set",
        tokens: {
          ...palette,
          "btn-pad": btnSpec.pad,
          "btn-font-size": btnSpec.fontSize,
          "btn-radius": btnSpec.radius,
          "btn-sm-pad": btnSpec.smPad,
          "btn-sm-font-size": btnSpec.smFontSize,
        },
      });
      if (hero && (changed("cover_url") || (docRes.migrated_on_read && visual.cover_url)) && (!visual.cover_url || /^(\/media\/|https:\/\/)/.test(visual.cover_url))) {
        docOps.push({ op: "node.set_asset", node_id: hero.id, url: visual.cover_url, role: "hero", alt: name });
      }
      // El logo recortado también vive en el documento: la vitrina /s/ compila el
      // header desde header_main.props.logo_url (no desde el spec). Sin este op,
      // el directorio Comprar muestra el recorte pero la vitrina conserva el original.
      if (state.draft.logo_url && (state.draft.logo_url.startsWith("/media/") || state.draft.logo_url.startsWith("https://"))) {
        docOps.push({ op: "node.set_asset", node_id: "header_main", url: state.draft.logo_url, role: "logo", alt: name });
      }
      if (hero && state.draft.promoBanner && state.draft.promoBanner.trim()) {
        docOps.push({ op: "node.set_text", node_id: "hero_main", field: "eyebrow", value: state.draft.promoBanner.trim().slice(0, 120) });
      }
      if (docOps.length) {
        await api("POST", `/v1/sites/${state.siteId}/document/patch`, {
          expected_revision: docRes.revision,
          ops: docOps,
        });
      }
      previousVisual = visual;
    } catch (error) {
      if (!state.config.browser_demo) throw error;
    }

    // Sync optional merchant payout account (CLABE / Pey) without storing full 18-digit CLABE in SiteSpec or localStorage.
    // En el editor posterior sólo se guarda al presionar «Guardar» en Cobro.
    if (!state.editMode) await syncPayoutAccountIfNeeded(acc, { strict: false });

    saveLocalState();
    if (!syncTimer) setSaveStatus("saved", "Guardado");
    return state.siteId;
  } catch (err) {
    setSaveStatus("error", "Guardado aquí");
    if (createIfMissing || strict) throw err;
    return null;
  }
}

let syncTimer = null;
function syncToServer(options = {}) {
  clearTimeout(syncTimer);
  syncTimer = null;
  const run = syncQueue.then(() => syncToServerNow(options));
  syncQueue = run.catch(() => null);
  return run;
}

function scheduleServerSync() {
  saveLocalState();
  if (state.account?.token) setSaveStatus("saving", "Guardando…");
  if (state.step === 4 && !state.editMode) updateChecklistBanner();
  schedulePreview();
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncToServer({ createIfMissing: Boolean(state.account?.token || state.config.dev_signup) }).catch(() => {});
  }, 550);
}

// Solo se reduce la copia de subida si excede el límite real de la API.
async function resizeLargePhoto(file) {
  if (file.size <= 5 * 1024 * 1024) return file;
  const message = "No se pudo reducir la foto. Usa JPG, PNG o WebP de hasta 5 MB.";
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.88));
    if (!blob || blob.size > 5 * 1024 * 1024) throw new Error(message);
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + (blob.type === "image/png" ? ".png" : ".webp"), { type: blob.type });
  } catch { throw new Error(message); }
  finally { bitmap?.close(); }
}

async function handleImageFile(file, role) {
  if (!file) return "";
  try { file = await resizeLargePhoto(file); }
  catch (error) { toast(error.message, "error"); return ""; }
  const heic = isHeicFile(file);
  if (state.config.browser_demo && role === "hero" && !heic && file.size > 160_000) {
    // Browser-only snapshots live in localStorage alongside the working draft.
    try {
      const photo = await createImageBitmap(file);
      const ratio = Math.min(1, 1200 / Math.max(photo.width, photo.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(photo.width * ratio));
      canvas.height = Math.max(1, Math.round(photo.height * ratio));
      canvas.getContext("2d").drawImage(photo, 0, 0, canvas.width, canvas.height);
      photo.close();
      return canvas.toDataURL("image/webp", 0.8);
    } catch {
      toast("No se pudo leer la foto. Prueba con una imagen JPG o PNG.");
      return "";
    }
  }
  // If we have a live site (or can create one), upload directly to /v1/sites/:id/media.
  // El servidor convierte HEIC/HEIF real a JPEG antes de guardarla.
  let siteId = state.siteId;
  if (!siteId && state.draft.name.trim().length >= 2 && (state.account?.token || state.config.dev_signup)) {
    siteId = await syncToServer({ createIfMissing: true });
  }
  if (siteId && state.account?.token) {
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("role", role || "product");
      const r = await fetch(`/v1/sites/${siteId}/media`, {
        method: "POST",
        headers: { authorization: `Bearer ${state.account.token}` },
        body: fd,
      });
      if (r.ok) {
        const j = await r.json();
        if (j?.url) return j.url;
      }
    } catch {}
  }
  if (heic) {
    // Sin cuenta no hay servidor que convierta: intenta el decodificador nativo del navegador.
    const native = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const bitmap = await createImageBitmap(file);
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.min(1600, bitmap.width));
          canvas.height = Math.max(1, Math.round((bitmap.height || 1) * (canvas.width / (bitmap.width || 1))));
          canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.86));
        } catch {
          resolve("");
        }
      };
      reader.onerror = () => resolve("");
      reader.readAsArrayBuffer(file);
    });
    if (native) return native;
    toast("Esta foto HEIC no se pudo convertir aquí. Conecta tu cuenta para convertirla al guardarla.");
    return "";
  }
  // Instant offline/local fallback via Data URL, downscaled for localStorage.
  return await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return resolve("");
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1200 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.onerror = () => resolve(reader.result);
      img.src = reader.result;
    };
    reader.onerror = () => resolve("");
    reader.readAsDataURL(file);
  });
}

function startVoiceInput(fieldName, onText) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    toast("Tu navegador no tiene dictado por voz; puedes escribirlo normalmente.");
    return;
  }
  try {
    const rec = new SR();
    rec.lang = "es-MX";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    state.listeningField = fieldName;
    renderStep();
    rec.onresult = (e) => {
      const spoken = e.results?.[0]?.[0]?.transcript?.trim();
      state.listeningField = null;
      if (spoken) {
        pushUndoSnapshot();
        onText(spoken);
        scheduleServerSync();
        toast("Texto dictado agregado");
      }
      renderStep();
    };
    rec.onerror = () => {
      state.listeningField = null;
      renderStep();
      toast("No se pudo escuchar el micrófono.");
    };
    rec.onend = () => {
      state.listeningField = null;
      renderStep();
    };
    rec.start();
  } catch {
    state.listeningField = null;
    toast("No se pudo iniciar el micrófono.");
  }
}

function applyPreset(presetId) {
  const p = getPresetById(presetId);
  pushUndoSnapshot();
  state.presetTouched = true;
  const prevPreset = getPresetById(state.draft.presetId);
  state.draft.presetId = p.id;
  if (!state.styleTouched) {
    state.draft.theme = p.defaultTheme;
    state.draft.accent = p.defaultAccent;
  }
  if (!state.draft.tagline || state.draft.tagline === prevPreset.tagline) state.draft.tagline = p.tagline;
  if (!state.draft.about || state.draft.about === prevPreset.about) state.draft.about = p.about;
  if (!state.draft.faq?.length || JSON.stringify(state.draft.faq) === JSON.stringify(prevPreset.faq)) {
    state.draft.faq = p.faq.map((x) => ({ ...x }));
  }
  scheduleServerSync();
  renderAll();
}

// Cuenta ficticia única que la demo estática (GitHub Pages) reconoce como
// configuración de cobro. Debe coincidir con DEMO_PAYOUT de scripts/pages_demo_shim.js;
// holder y últimos 4 dígitos derivan de la CLABE sintética de facil_logic (FIXTURE_PAYOUT).
// La demo nunca pide, envía ni guarda CLABE, titular ni ID bancario del visitante.
const DEMO_PAYOUT = Object.freeze({
  holder: FIXTURE_PAYOUT.holder,
  clabeLast4: FIXTURE_PAYOUT.clabe.slice(-4),
  peyAccountId: "fxba_demo_prueba_cuenta_01",
});

function isDemoPayoutSummary(summary) {
  return Boolean(summary?.configured)
    && summary.holder_name === DEMO_PAYOUT.holder
    && summary.clabe_last4 === DEMO_PAYOUT.clabeLast4
    && summary.pey_bank_account_id === DEMO_PAYOUT.peyAccountId;
}

async function syncPayoutAccountIfNeeded(acc, { strict = false } = {}) {
  if (state.config.browser_demo) {
    // Privacidad de la demo estática: ningún dato bancario del visitante saldrá de
    // aquí. La cuenta de cobro solo se configura con saveDemoPayoutAccount(), que
    // envía la cuenta ficticia fija etiquetada; esto no rompe el flujo de publicar.
    return state.payoutSummary || null;
  }
  const rawClabe = state.payoutInput?.clabe || "";
  const rawPeyId = (state.payoutInput?.peyAccountId || "").trim();
  if (!rawClabe.trim() && !rawPeyId) return state.payoutSummary;

  const clabeCheck = validateClabe(rawClabe);
  if (!clabeCheck.empty && !clabeCheck.valid) {
    if (strict) throw new Error(clabeCheck.error || "CLABE inválida");
    return null;
  }
  if (!acc?.providerId) return null;

  const res = await api("POST", `/v1/providers/${acc.providerId}/payout-account`, {
    ...(clabeCheck.normalized ? { clabe: clabeCheck.normalized } : {}),
    ...(rawPeyId ? { pey_bank_account_id: rawPeyId } : {}),
    ...(state.payoutInput.holderName.trim() ? { holder_name: state.payoutInput.holderName.trim() } : state.draft.name.trim() ? { holder_name: state.draft.name.trim() } : {}),
  });
  state.payoutSummary = res;
  state.payoutInput.clabe = "";
  state.payoutInput.peyAccountId = "";
  saveLocalState();
  return res;
}

async function saveDemoPayoutAccount() {
  try {
    const acc = await ensureServerAccount();
    if (!acc) {
      toast("Conecta tu cuenta primero para guardar la cuenta de prueba.");
      return;
    }
    // Demo estática (privacidad): no se envía CLABE, titular ni ID bancario del
    // visitante. El cuerpo solo marca la intención demo; el simulador responde
    // siempre con la cuenta ficticia fija identificada, manteniendo el flujo.
    const res = await api("POST", `/v1/providers/${acc.providerId}/payout-account`, { demo_fixture: true });
    state.payoutSummary = isDemoPayoutSummary(res) ? res : null;
    state.payoutInput = { clabe: "", peyAccountId: "", holderName: "" };
    saveLocalState();
    renderStep();
    toast("Cuenta de prueba configurada (sin datos bancarios reales).");
  } catch (err) {
    toast(err?.message || "No se pudo guardar la cuenta de prueba.");
  }
}

async function savePayoutAccountFromStep4() {
  const clabeCheck = validateClabe(state.payoutInput.clabe);
  if (!clabeCheck.empty && !clabeCheck.valid) {
    toast(clabeCheck.error || "Revisa los 18 dígitos de tu CLABE.");
    $("#f-clabe")?.focus();
    return;
  }
  if (clabeCheck.empty && !state.payoutInput.peyAccountId.trim()) {
    toast("Escribe tu CLABE de 18 dígitos o tu ID de cuenta Pey.");
    $("#f-clabe")?.focus();
    return;
  }
  try {
    const acc = await ensureServerAccount();
    if (!acc) {
      toast("Conecta tu cuenta primero para guardar la CLABE.");
      return;
    }
    await syncPayoutAccountIfNeeded(acc, { strict: true });
    toast("Cuenta destino guardada (0% custodia).");
    renderStep();
  } catch (err) {
    toast(err?.message || "No se pudo guardar la cuenta.");
  }
}

async function refreshPayoutAccountStatus() {
  if (!state.account?.providerId) return;
  try {
    const res = await api("POST", `/v1/providers/${state.account.providerId}/payout-account/refresh`, {});
    // En la demo estática solo se acepta la cuenta ficticia fija; cualquier metadato
    // previo que el simulador aún arrastrara se descarta y no llega al borrador local.
    state.payoutSummary = state.config.browser_demo && !isDemoPayoutSummary(res) ? null : res;
    saveLocalState();
    renderStep();
    toast(state.config.payments_mode === "fixture"
      ? "Estado de la cuenta sintética actualizado en modo prueba."
      : res?.codi_status === "ACTIVE" ? "Cuenta verificada y activa en Pey." : `Estado en Pey: ${res?.codi_status || "PENDING"}`);
  } catch (err) {
    toast(err?.message || "No se pudo consultar el estado en Pey.");
  }
}

async function publishStoreNow() {
  if (state.publishing) return;
  if (wizardBatchKind || state.editingProductIdx !== null) {
    toast("Guarda o cancela la ficha antes de publicar.");
    return;
  }
  if (state.fromCodia && !state.draft.products.some(p => p.active !== false && p.price_cents > 0)) {
    selectEditSection("productos");
    toast("Agrega un producto o servicio con precio antes de publicar.", "error");
    return;
  }
  if (!state.editMode || state.fromCodia) {
    const zones = state.draft.contact.delivery_zones || [];
    if (validDeliveryZones(zones).length !== zones.length) {
      toast("Completa cada zona con un CP o una dirección y su radio.");
      return;
    }
  }
  if (!state.editMode) {
    const clabeCheck = validateClabe(state.payoutInput.clabe);
    if (!clabeCheck.empty && !clabeCheck.valid) {
      state.step = 4;
      renderAll();
      toast(`Revisa tu CLABE antes de publicar: ${clabeCheck.error}`);
      $("#f-clabe")?.focus();
      return;
    }
    const check = computePublishChecklist(state.draft);
    if (!check.canPublish) {
      const firstMissing = check.items.find((i) => i.required && !i.done);
      if (firstMissing) {
        state.step = firstMissing.step;
        renderAll();
        toast(`Antes de publicar falta: ${firstMissing.label}`);
      }
      return;
    }
    if (!state.publishConfirmOpen) {
      state.publishConfirmOpen = true;
      state.publishError = "";
      renderAll();
      return;
    }
  }
  state.publishing = true;
  state.publishConfirmOpen = false;
  state.publishError = "";
  renderAll();
  const btn = $("#publish-now-btn");
  if (btn) { btn.disabled = true; btn.textContent = "Publicando tu página…"; }

  try {
    const siteId = await syncToServer({ createIfMissing: !state.editMode, strict: true });
    if (!siteId || !state.account?.token) {
      if (state.editMode) throw new Error("No se pudieron guardar los cambios de tu tienda.");
      // Server doesn't allow anonymous signup and user hasn't entered a token yet
      state.published = false;
      state.showTokenConnect = true;
      renderAll();
      toast("Tu página está lista. Puedes descargarla en HTML o conectar tu cuenta para publicarla en línea.");
      return;
    }

    const res = await api("POST", `/v1/sites/${siteId}/publish`, {});
    if (state.account && !state.editMode) {
      await syncPayoutAccountIfNeeded(state.account, { strict: true }).catch((err) => {
        toast(err?.message || "Tienda publicada, pero revisa tu CLABE en Paso 4.");
      });
    }
    const slug = res?.site?.slug || state.slug;
    state.slug = slug;
    state.published = true;
    state.publishedUrl = publishedStoreUrl(slug);
    saveLocalState();
    setSaveStatus("saved", "Publicada");
    renderAll();
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    toast(state.config.browser_demo ? "Tu tienda de prueba está lista en este navegador." : state.editMode ? "¡Listo! Tu vitrina ya muestra los cambios." : "¡Listo! Tu página ya está publicada.");
  } catch (error) {
    const status = error?.status;
    state.publishError = status === 401 ? "La sesión venció. Vuelve a entrar desde Mi negocio."
      : status === 403 || status === 404 ? "Abre Mi negocio con la cuenta que creó esta tienda."
      : status === 429 ? "Hay demasiadas solicitudes. Espera un minuto antes de volver a publicar."
      : status === 409 ? "Hay cambios pendientes. Espera a que termine el guardado y vuelve a publicar."
      : error?.code === "BUILD_FAILED" ? "El servidor no pudo generar tu página. Revisa la vista previa."
      : status === 400 || status === 422 ? "Revisa los datos de la tienda. " + error.message.slice(0, 180)
      : status ? "El servidor no pudo completar la publicación (HTTP " + status + ")."
      : error instanceof TypeError && /fetch|network/i.test(error.message) ? "No se pudo contactar con el servidor de la tienda. Comprueba que la demo esté encendida."
      : "No se pudo completar el guardado. Revisa el nombre del negocio y tu sesión.";
    if (state.editMode) toast(state.publishError, "error");
  } finally {
    state.publishing = false;
    renderAll();
  }
}

function downloadPrintableQrPoster(storeName, storeUrl) {
  const svgStr = renderQrSvg(storeUrl, { size: 420, fg: "#18181b", bg: "#ffffff" });
  const img = new Image();
  const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 960;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = state.draft.accent || "#0f766e";
    ctx.fillRect(0, 0, canvas.width, 28);
    ctx.fillStyle = "#18181b";
    ctx.textAlign = "center";
    ctx.font = "700 44px Georgia, serif";
    ctx.fillText((storeName || "Mi Tienda").slice(0, 28), 360, 128);
    ctx.fillStyle = "#52525b";
    ctx.font = "500 24px system-ui, sans-serif";
    ctx.fillText("Escanea para ver nuestro catálogo y pedir", 360, 178);
    ctx.drawImage(img, 150, 230, 420, 420);
    ctx.fillStyle = "#18181b";
    ctx.font = "600 20px system-ui, sans-serif";
    ctx.fillText(storeUrl.replace(/^https?:\/\//, "").slice(0, 48), 360, 720);
    ctx.fillStyle = "#71717a";
    ctx.font = "400 18px system-ui, sans-serif";
    ctx.fillText("Pedidos en línea · Hecho con ISyMarket", 360, 880);
    URL.revokeObjectURL(url);

    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `qr-${slugifyStoreName(storeName || "mi-tienda")}.png`;
    a.click();
    toast("Cartel con QR descargado listo para imprimir");
  };
  img.src = url;
}

function downloadOfflineHtml() {
  const html = renderLocalPreviewHtml(storefrontDraft());
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slugifyStoreName(state.draft.name || "mi-pagina")}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Página descargada en archivo HTML");
}

/* ============================================================================
 * Step Renderers
 * ============================================================================ */

function renderGiroSearch() {
  const normalize = (value) => value.trim().toLocaleLowerCase("es-MX").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const choices = h("div", { id: "f-giro-options", class: "giro-options", role: "listbox", "aria-label": "Giros sugeridos", hidden: true });
  let matches = [];
  let active = -1;
  const input = h("input", {
    id: "f-giro", class: "input", value: state.draft.business_giro || "",
    placeholder: "Ej. Taquería", maxlength: 120, autocomplete: "off",
    role: "combobox", "aria-autocomplete": "list", "aria-controls": "f-giro-options", "aria-expanded": "false",
    oninput: () => {
      const draft = state.draft;
      const suggestion = draft.giro_suggestion;
      if (suggestion && input.value !== draft.business_giro) {
        const preset = getPresetById(suggestion);
        if (draft.tagline === preset.tagline) draft.tagline = "";
        if (draft.about === preset.about) draft.about = "";
        if (JSON.stringify(draft.faq) === JSON.stringify(preset.faq)) draft.faq = [];
        draft.giro_suggestion = "";
      }
      draft.business_giro = input.value;
      scheduleServerSync();
      const prefix = normalize(input.value);
      matches = prefix ? BUSINESS_PRESETS.flatMap((preset) => {
        const label = [preset.title, ...preset.examples.split(",").map((part) => part.trim())]
          .find((name) => normalize(name).startsWith(prefix));
        return label ? [{ preset, label }] : [];
      }).slice(0, 5) : [];
      active = -1;
      paint();
    },
    onkeydown: (event) => {
      if (event.key === "Escape") { close(); return; }
      if (!matches.length) return;
      if (event.key === "Enter" && active >= 0) {
        event.preventDefault();
        choose(matches[active]);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        active = active === -1 ? (event.key === "ArrowDown" ? 0 : matches.length - 1)
          : (active + matches.length + (event.key === "ArrowDown" ? 1 : -1)) % matches.length;
        paint();
      }
    },
    onblur: close,
  });
  function close() {
    matches = [];
    active = -1;
    paint();
  }
  function choose({ preset, label }) {
    state.draft.business_giro = label;
    state.draft.giro_suggestion = preset.id;
    applyPreset(preset.id);
    $("#f-giro")?.focus({ preventScroll: true });
  }
  function paint() {
    choices.hidden = !matches.length;
    input.setAttribute("aria-expanded", String(matches.length > 0));
    if (active < 0) input.removeAttribute("aria-activedescendant");
    else input.setAttribute("aria-activedescendant", `f-giro-option-${active}`);
    choices.replaceChildren(...matches.map((match, index) => h("button", {
      id: `f-giro-option-${index}`, type: "button", role: "option", tabindex: "-1",
      "aria-selected": String(index === active),
      onpointerdown: (event) => event.preventDefault(),
      onclick: () => choose(match),
    }, match.label)));
  }
  return h("div", { class: "field giro-search" }, h("label", { for: "f-giro" }, "¿A qué te dedicas?"), input, choices);
}

function canLeaveContact(step) {
  if (state.editMode || state.step !== 1 || step <= 1) return true;
  const invalid = document.querySelector(".business-contact input:invalid");
  if (!invalid) return true;
  invalid.reportValidity();
  invalid.focus();
  return false;
}

function businessContactFields(contact) {
  const country = h("select", { id: "f-wa-country", class: "input", "aria-label": "País y lada de WhatsApp" },
    WHATSAPP_COUNTRIES.map(c => h("option", { value: c.id, selected: c.id === contact.whatsapp_country }, "+" + c.cc + " · " + c.label)));
  const phone = h("input", { id: "f-wa", class: "input", required: true, type: "tel", inputmode: "tel",
    autocomplete: "tel-national", maxlength: 24, value: contact.whatsapp, placeholder: whatsappCountry(country.value).example });
  function updatePhone(event) {
    const digits = cleanWhatsAppDigits(phone.value);
    const selected = whatsappCountry(country.value);
    const pasted = splitWhatsAppNumber(digits, "");
    if (pasted.country && (phone.value.trim().startsWith("+") ||
        (pasted.country === selected.id && !selected.localLens.includes(digits.length)))) {
      country.value = pasted.country;
      phone.value = pasted.local;
    }
    const c = whatsappCountry(country.value);
    phone.placeholder = c.example;
    contact.whatsapp_country = c.id;
    contact.whatsapp = cleanWhatsAppDigits(phone.value);
    phone.setCustomValidity(phone.value && !c.localLens.includes(contact.whatsapp.length)
      ? "Revisa el número de WhatsApp de " + c.label + ". Ejemplo " + c.example : "");
    if (event) scheduleServerSync();
  }
  updatePhone();
  country.addEventListener("change", updatePhone);
  phone.addEventListener("input", updatePhone);

  const domains = EMAIL_DOMAINS;
  const list = h("div", { id: "email-domains", class: "email-domains", role: "listbox", hidden: true, "aria-label": "Correos sugeridos" });
  const email = h("input", { id: "f-email", class: "input", required: true, type: "email", maxlength: 120,
    autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "nombre@gmail.com",
    value: contact.email, role: "combobox", "aria-autocomplete": "list", "aria-controls": list.id, "aria-expanded": "false" });
  let current = -1;
  function close() {
    current = -1;
    list.hidden = true;
    email.setAttribute("aria-expanded", "false");
    email.removeAttribute("aria-activedescendant");
  }
  function saveEmail(sync = true) {
    contact.email = email.value.trim();
    email.setCustomValidity(contact.email && !/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(contact.email)
      ? "Escribe un correo completo, por ejemplo nombre@gmail.com." : "");
    if (sync) scheduleServerSync();
  }
  saveEmail(false);
  function choose(value) {
    email.value = value;
    saveEmail();
    close();
  }
  function suggest() {
    close();
    const [name, prefix = "", extra] = email.value.trim().split("@");
    if (!name || /\s/.test(name) || extra !== undefined || domains.includes(prefix.toLowerCase())) return;
    const matches = domains.filter(domain => domain.startsWith(prefix.toLowerCase()) && name.length + domain.length < 120);
    if (!matches.length) return;
    list.replaceChildren(...matches.map((domain, i) => {
      const value = name + "@" + domain;
      return h("div", { role: "option", id: "email-option-" + i, "aria-selected": "false",
        onmousedown: e => e.preventDefault(), onclick: () => choose(value) }, name, h("strong", {}, "@" + domain));
    }));
    list.hidden = false;
    email.setAttribute("aria-expanded", "true");
  }
  email.addEventListener("input", () => { saveEmail(); suggest(); });
  email.addEventListener("focus", suggest);
  email.addEventListener("blur", close);
  email.addEventListener("keydown", e => {
    if (e.key === "Escape") return close();
    if (e.key === "Enter" && !list.hidden && current >= 0) {
      e.preventDefault();
      return choose(list.children[current].textContent);
    }
    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
    if (list.hidden) suggest();
    if (list.hidden) return;
    e.preventDefault();
    const n = list.children.length;
    list.children[current]?.setAttribute("aria-selected", "false");
    current = e.key === "ArrowDown" ? (current + 1) % n : current <= 0 ? n - 1 : current - 1;
    const option = list.children[current];
    option.setAttribute("aria-selected", "true");
    email.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  });
  return h("div", { class: "business-contact" },
    h("div", { class: "field" }, h("label", { for: phone.id }, "🔒 WhatsApp"),
      h("div", { class: "wa-country-row" }, country, phone)),
    h("div", { class: "field" }, h("label", { for: email.id }, "🔒 Correo electrónico"), email, list),
    h("p", { class: "field-hint" }, "Ambos datos son obligatorios y se mostrarán en tu tienda al publicar."));
}

function renderStep1() {
  const d = state.draft;
  const listeningName = state.listeningField === "name";

  return h("div", { class: "step-container" },
    h("div", { class: "step-head" },
      h("h1", { tabindex: "-1" }, "Cuéntanos de tu negocio"),
    ),

    h("div", { class: "field" },
      h("label", { for: "f-name" }, "¿Cómo se llama tu negocio? (obligatorio)"),
      h("div", { class: "input-with-mic" },
        h("input", {
          id: "f-name",
          class: "input",
          placeholder: "Ej. Panadería Sol",
          value: d.name,
          "aria-required": "true",
          "aria-invalid": String(d.name || "").trim().length >= 2 ? "false" : "true",
          oninput: (e) => {
            if (!state.draft.name) pushUndoSnapshot();
            state.draft.name = e.target.value;
            scheduleServerSync();
            updateChecklistBanner();
            renderGuideOverlay();
          },
        }),
        h("button", {
          type: "button",
          class: "mic-btn" + (listeningName ? " listening" : ""),
          "aria-label": "Dictar nombre de tu negocio con voz",
          onclick: () => startVoiceInput("name", (txt) => { state.draft.name = txt; }),
        }, listeningName ? "Escuchando…" : "Dictar"),
      ),
    ),

    renderGiroSearch(),
    businessContactFields(d.contact),
  );
}

/* ---------- Perfil: galería y encuadre (recorte real, sin controles técnicos) ----------
 * Tocar la foto elige una nueva; luego se arrastra con el dedo o el mouse, se
 * acerca con pellizco, rueda, botones +/− o teclado, y «Guardar recorte» guarda
 * exactamente lo que se ve en el marco, sin deformar la foto.
 * ---------------------------------------------------------------------------------- */

const PROFILE_PHOTO_META = {
  product: { title: "Foto de catálogo", uploadRole: "product", square: true, alt: "Foto de catálogo",
    info: { shape: "Cuadrada (1:1)", px: "ideal 1200 × 1200 px",
      tip: "Usa luz natural y un fondo sencillo. La primera foto es la portada. Puedes añadir hasta 10 por publicación." } },
  logo: {
    title: "Foto de perfil", help: "Se ve junto al nombre de tu tienda.", uploadRole: "logo", square: true, alt: "Foto de perfil de tu tienda", short: "Perfil",
    // Recomendaciones ⓘ honestas: el marco del recorte es cuadrado y el editor
    // guarda hasta 1600 px por lado; en la tienda se muestra como círculo pequeño.
    info: {
      shape: "Cuadrada (1:1)",
      px: "nítida desde 400 × 400 px; ideal 800 × 800 o mayor",
      tip: "Se ve como círculo junto al nombre de tu tienda: usa tu logo o el rostro del negocio, con luz pareja y fondo limpio.",
    },
  },
  cover: {
    title: "Foto de portada", help: "Aparece al abrir tu tienda.", uploadRole: "hero", square: false, alt: "Foto de portada de tu tienda", short: "Portada",
    // El marco del recorte es 16:9 (panorámica) y se guarda hasta 1600 × 900 px.
    info: {
      shape: "Horizontal (16:9), panorámica",
      px: "nítida desde 1280 × 720 px; ideal 1600 × 900 o mayor",
      tip: "Es lo primero que ven al abrir tu tienda: muestra tu local o tu producto estrella y deja aire alrededor de lo importante.",
    },
  },
};

const CROP_PAN_STEP = 12; // px por bloqueo de teclado; con Shift, el triple
let cropResizeFallbackBound = false; // fallback window-resize para navegadores sin ResizeObserver

/** Lee un archivo o blob como data: URL. La CSP del sitio es
 *  img-src 'self' data: https:, así que data: carga y blob: no. */
function readFileAsDataUrl(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => resolve("");
    reader.readAsDataURL(file);
  });
}

/** Decodifica una imagen ya en data: URL (misma CSP, lienzo limpio al recortar). */
function decodeDataUrlForCrop(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ src, w: img.naturalWidth || 0, h: img.naturalHeight || 0 });
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Trae el JPG que el servidor convirtió (HEIC) o la foto ya guardada, lo pasa
 *  a data: y lo decodifica: el lienzo del recorte nunca queda contaminado. */
async function decodeUrlForCrop(url) {
  try {
    const res = await fetch(url);
    if (res.ok) {
      const dataUrl = await readFileAsDataUrl(await res.blob());
      if (dataUrl) return decodeDataUrlForCrop(dataUrl);
    }
  } catch {}
  return decodeDataUrlForCrop(url); // último recurso: URL directa ('self' y https: sí cargan)
}

/**
 * Prepara la foto elegida para encuadrarla. NUNCA se aplica automáticamente al
 * fallar: si el navegador no la decodifica (HEIC sin códec), sube el original al
 * servidor y se encuadra el JPG convertido; si tampoco, se avisa y el borrador
 * queda intacto.
 */
async function preparePhotoForCrop(role, file) {
  const localData = await readFileAsDataUrl(file);
  const local = localData ? await decodeDataUrlForCrop(localData) : null;
  if (local?.w) return local;
  const converted = await handleImageFile(file, PROFILE_PHOTO_META[role].uploadRole);
  if (!converted) return null;
  const remote = await decodeUrlForCrop(converted);
  return remote?.w ? remote : null;
}

function openProfileCrop(role, decoded) {
  state.profileCrop = { role, src: decoded.src, w: decoded.w, h: decoded.h, fit: true, zoom: 1, tx: 0, ty: 0, saving: false };
  renderStep();
  requestAnimationFrame(() => $("#crop-stage")?.focus({ preventScroll: true }));
}

/** Reencuadra la foto ya guardada, sin volver a elegirla del dispositivo. */
async function reframeExistingPhoto(role) {
  if (state.profileCrop) return;
  const url = role === "logo" ? state.draft.logo_url : state.draft.cover_url;
  if (!url) return;
  const decoded = await decodeUrlForCrop(url);
  if (!decoded?.w) {
    toast("No pudimos abrir la foto para reencuadrarla.");
    return;
  }
  openProfileCrop(role, decoded);
}

/** Pinta en pantalla el encuadre actual: lo que se ve es el recorte que se guarda. */
function applyCropToStage() {
  const crop = state.profileCrop;
  const stage = $("#crop-stage");
  const img = $("#crop-img");
  if (!crop || !stage || !img) return;
  const rect = stage.getBoundingClientRect();
  stage.classList.toggle("whole-photo", !!crop.fit);
  const m = crop.fit ? fitPhoto(rect.width, rect.height, crop.w, crop.h) : cropDisplayMetrics({ frameW: rect.width, frameH: rect.height, imgW: crop.w, imgH: crop.h, zoom: crop.zoom, tx: crop.tx, ty: crop.ty });
  img.style.width = `${m.dispW}px`;
  img.style.height = `${m.dispH}px`;
  img.style.left = `${m.left}px`;
  img.style.top = `${m.top}px`;
}

/** Acercar / alejar conservando el punto de la foto que está en el centro del marco. */
function cropStepZoom(factor) {
  const crop = state.profileCrop;
  if (!crop) return;
  const rect = $("#crop-stage")?.getBoundingClientRect();
  if (crop.zoom === 1 && factor < 1) return resetProfileCrop();
  crop.fit = false;
  const next = cropZoomAbout({
    frameW: rect?.width || 0, frameH: rect?.height || 0, imgW: crop.w, imgH: crop.h,
    zoom: crop.zoom, tx: crop.tx, ty: crop.ty,
  }, crop.zoom * factor);
  Object.assign(crop, next);
  applyCropToStage();
}

/** Arrastre con dedo, mouse o flechas; nunca se desnuda el marco. */
function cropPanBy(dx, dy) {
  const crop = state.profileCrop;
  if (!crop) return;
  const rect = $("#crop-stage")?.getBoundingClientRect();
  if (crop.fit) return;
  const p = clampCropPan({
    frameW: rect?.width || 0, frameH: rect?.height || 0, imgW: crop.w, imgH: crop.h,
    zoom: crop.zoom, tx: crop.tx + dx, ty: crop.ty + dy,
  });
  crop.tx = p.tx;
  crop.ty = p.ty;
  applyCropToStage();
}

function resetProfileCrop() {
  const crop = state.profileCrop;
  if (!crop) return;
  crop.fit = true;
  crop.zoom = 1;
  crop.tx = 0;
  crop.ty = 0;
  applyCropToStage();
}

async function editCatalogPhoto(photo, apply) {
  if (state.profileCrop) return;
  const decoded = typeof photo === "string"
    ? await decodeUrlForCrop(photo)
    : await preparePhotoForCrop("product", photo);
  if (!decoded?.w || state.profileCrop) {
    if (!decoded?.w) toast("No pudimos abrir esta foto.");
    return;
  }
  const dialog = h("dialog", { class: "catalog-photo-dialog", "aria-label": "Encuadre de foto" });
  state.profileCrop = { role: "product", src: decoded.src, w: decoded.w, h: decoded.h,
    fit: true, zoom: 1, tx: 0, ty: 0, saving: false, dialog, apply };
  dialog.append(renderCropEditor());
  dialog.addEventListener("cancel", e => { e.preventDefault(); cancelProfileCrop(); });
  document.body.append(dialog);
  dialog.showModal();
  applyCropToStage();
  $("#crop-stage")?.focus();
}

function cancelProfileCrop() {
  const crop = state.profileCrop;
  if (typeof crop?.src === "string" && crop.src.startsWith("blob:")) URL.revokeObjectURL(crop.src);
  state.profileCrop = null;
  if (crop?.dialog) crop.dialog.remove();
  else renderStep();
}

/** Guarda el recorte visible: recorta los píxeles reales y lo sube como foto final. */
async function saveProfileCrop() {
  const crop = state.profileCrop;
  if (!crop || crop.saving) return;
  const stage = $("#crop-stage");
  const img = $("#crop-img");
  const rect = stage?.getBoundingClientRect();
  if (!stage || !img || !rect?.width) { cancelProfileCrop(); return; }
  const src = cropSourceRect({ frameW: rect.width, frameH: rect.height, imgW: crop.w, imgH: crop.h, zoom: crop.zoom, tx: crop.tx, ty: crop.ty });
  const outW = Math.max(1, Math.min(1600, Math.round(crop.fit ? Math.max(crop.w, crop.h * rect.width / rect.height) : src.w)));
  const outH = Math.max(1, Math.round(outW * (rect.height / rect.width)));
  crop.saving = true;
  const saveBtn = $("#crop-save-btn");
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Guardando recorte…"; }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    await img.decode();
    if (crop.fit) {
      const m = fitPhoto(outW, outH, crop.w, crop.h);
      if (!crop.hasAlpha) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, outW, outH);
      }
      ctx.drawImage(img, m.left, m.top, m.dispW, m.dispH);
    } else {
      ctx.drawImage(img, src.x, src.y, src.w, src.h, 0, 0, outW, outH);
    }
    // «Quitar fondo» deja transparencia: se guarda PNG; el resto, JPG ligero.
    const asPng = !!crop.hasAlpha;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, asPng ? "image/png" : "image/jpeg", asPng ? undefined : 0.88));
    if (!blob) throw new Error("recorte vacío");
    const file = new File([blob], asPng ? "recorte.png" : "recorte.jpg", { type: asPng ? "image/png" : "image/jpeg" });
    if (crop.apply) {
      await crop.apply(file);
      if (state.profileCrop === crop) cancelProfileCrop();
      return;
    }
    const uploaded = await handleImageFile(file, PROFILE_PHOTO_META[crop.role].uploadRole);
    if (!uploaded) throw new Error("no se pudo subir el recorte");
    pushUndoSnapshot();
    if (crop.role === "logo") state.draft.logo_url = uploaded;
    else state.draft.cover_url = uploaded;
    state.draft.framing = { ...(state.draft.framing || {}), [crop.role]: defaultPhotoFraming() };
    if (typeof crop.src === "string" && crop.src.startsWith("blob:")) URL.revokeObjectURL(crop.src);
    state.profileCrop = null;
    scheduleServerSync();
    renderStep();
    toast(crop.role === "logo" ? "Foto de perfil actualizada" : "Foto de portada actualizada");
  } catch {
    crop.saving = false;
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Guardar foto"; }
    toast("No se pudo guardar el recorte. Inténtalo de nuevo.");
  }
}

/* ---------- CoDIA en las fotos del perfil: las mismas utilidades de la ficha ----------
 * «Mejorar foto» es local y determinista (luces y nitidez de lo que ya existe);
 * «Encuadre de CoDIA» y «Quitar fondo» usan la IA del servidor con el clic del
 * comerciante, igual que en la ficha de producto. Ninguna se aplica a ciegas:
 * el comerciante ve el resultado en el marco y decide si guarda el recorte.
 * -------------------------------------------------------------------------------------- */

/** adopta un canvas mejorado/mascarado: actualiza medidas y repinta el encuadre. */
async function adoptCropCanvas(canvas, { png = false } = {}) {
  const crop = state.profileCrop;
  const img = $("#crop-img");
  if (!crop || !img) return;
  const asPng = png || !!crop.hasAlpha;
  const { previewDataUrl } = await photoAssist();
  const dataUrl = previewDataUrl(canvas, { max: 1600, type: asPng ? "image/png" : "image/jpeg" });
  if (!dataUrl) throw new Error("No pudimos preparar la foto.");
  await new Promise((resolve) => {
    img.onload = () => resolve(null);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
  crop.src = dataUrl;
  crop.w = img.naturalWidth || canvas.width;
  crop.h = img.naturalHeight || canvas.height;
  // El aspecto no cambia: el encuadre en pantalla sigue describiendo el mismo recorte.
  applyCropToStage();
}

/** fetch con el Bearer de la sesión (igual que api()): CoDIA lo usa para /media/assist. */
async function assistFetch(path, options) {
  const tok = state.account?.token;
  if (!tok) throw new Error("Entra a tu cuenta para usar la IA de fotos.");
  return fetch(path, { ...options, headers: { ...(options?.headers || {}), authorization: `Bearer ${tok}` } });
}

/** Pide el análisis de CoDIA de la foto en pantalla (con caché por foto abierta). */
async function codiaAnalyzeCrop() {
  const crop = state.profileCrop;
  if (!crop) throw new Error("Abre una foto para que CoDIA pueda analizarla.");
  if (crop.assist) return crop.assist;
  if (crop.assistBusy) throw new Error("Ya estamos analizando esta foto: espera un momento.");
  crop.assistBusy = true;
  try {
    // Igual que al subir una foto: si aún no hay sitio, se crea el borrador primero.
    let siteId = state.siteId;
    if (!siteId && !state.editMode) siteId = await syncToServer({ createIfMissing: true });
    if (!siteId) throw new Error("Guarda tu tienda primero para que CoDIA pueda analizar tus fotos.");
    const img = $("#crop-img");
    if (!img) throw new Error("Abre la foto para que CoDIA pueda analizarla.");
    const { assistProductPhoto } = await photoAssist();
    const res = await assistProductPhoto(img, { siteId, authFetch: assistFetch });
    if (state.profileCrop === crop) crop.assist = res; // se guarda sólo si sigue abierta
    return res;
  } finally {
    crop.assistBusy = false;
  }
}

/** «Mejorar foto»: luz y nitidez conservadoras, local, sin red y sin inventar nada. */
async function codiaEnhanceCrop() {
  const crop = state.profileCrop;
  const img = $("#crop-img");
  const btn = $("#crop-enhance-btn");
  if (!crop || !img || crop.enhanceBusy) return;
  if (crop.enhanced) { toast("Esta foto ya está mejorada."); return; }
  crop.enhanceBusy = true;
  if (btn) { btn.disabled = true; btn.textContent = "Mejorando…"; }
  try {
    const { enhanceProductPhotoCanvas } = await import("./product_photo_enhance.js");
    const { canvas } = enhanceProductPhotoCanvas(img);
    await adoptCropCanvas(canvas);
    crop.enhanced = true;
    if (btn) btn.textContent = "Foto mejorada";
    toast("Foto mejorada: ajusta el encuadre y guarda el recorte.");
  } catch {
    toast("No pudimos mejorar esta foto. Queda como está.");
    if (btn) { btn.disabled = false; btn.textContent = "Mejorar foto"; }
  } finally {
    crop.enhanceBusy = false;
  }
}

/** «Encuadre de CoDIA»: centra el marco en el sujeto detectado; el ajuste sigue a mano. */
async function codiaSuggestCrop() {
  const crop = state.profileCrop;
  const btn = $("#crop-frame-btn");
  if (!crop) return;
  if (btn) { btn.disabled = true; btn.textContent = "Analizando…"; }
  try {
    const res = await codiaAnalyzeCrop();
    if (state.profileCrop !== crop) return; // se cerró o cambió la foto: no se toca nada
    if (!res.detected) {
      resetProfileCrop();
      toast(res.note || "No detectamos un sujeto claro: te sugerimos el encuadre centrado.");
      return;
    }
    const rect = $("#crop-stage")?.getBoundingClientRect();
    if (!rect?.width) return;
    const s = suggestProfileCrop({ frameW: rect.width, frameH: rect.height, imgW: crop.w, imgH: crop.h, bounds: res.boundsSource });
    crop.fit = false;
    crop.zoom = s.zoom;
    crop.tx = s.tx;
    crop.ty = s.ty;
    applyCropToStage();
    toast(res.note || "Encuadre de CoDIA aplicado: ajústalo a tu gusto antes de guardar.");
  } catch (e) {
    toast(e?.message || "No pudimos pedir el encuadre a CoDIA. Inténtalo de nuevo.");
  } finally {
    if (btn && state.profileCrop === crop) { btn.disabled = false; btn.textContent = "Encuadre de CoDIA"; }
  }
}

/** «Quitar fondo» (solo foto de perfil): recorta el sujeto con la máscara de CoDIA
 *  y se guarda con transparencia (PNG). La foto original jamás se toca. */
async function codiaRemoveBg() {
  const crop = state.profileCrop;
  const btn = $("#crop-bg-btn");
  if (!crop || crop.role !== "logo") return;
  if (crop.hasAlpha) { toast("El fondo ya está quitado en esta foto."); return; }
  if (btn) { btn.disabled = true; btn.textContent = "Analizando…"; }
  try {
    const res = await codiaAnalyzeCrop();
    if (state.profileCrop !== crop) return;
    if (!res.mask) {
      toast(res.detected
        ? "Esta foto no trajo una máscara válida para quitar el fondo; queda como está."
        : "No detectamos un sujeto claro en la foto: no podemos quitar el fondo.");
      return;
    }
    const img = $("#crop-img");
    if (!img) return;
    const { applyAssistMaskToCanvas } = await photoAssist();
    await adoptCropCanvas(applyAssistMaskToCanvas(img, res.mask), { png: true });
    crop.hasAlpha = true;
    toast("Fondo quitado: guarda el recorte y tu perfil se verá limpio.");
  } catch (e) {
    toast(e?.message || "No pudimos quitar el fondo. Inténtalo de nuevo.");
    if (btn) { btn.disabled = false; btn.textContent = "Quitar fondo"; }
  } finally {
    if (btn && state.profileCrop === crop && !crop.hasAlpha) { btn.disabled = false; btn.textContent = "Quitar fondo"; }
  }
}

function renderPhotoGuideCard() {
  if (!state.photoGuideOpen) return null;
  return h("section", { class: "photo-guide", role: "dialog", "aria-labelledby": "photo-guide-title" },
    h("div", { class: "photo-guide-head" },
      h("h2", { id: "photo-guide-title" }, "Guía para tus fotos"),
      h("button", { type: "button", class: "btn-secondary btn-sm", onclick: () => { state.photoGuideOpen = false; renderStep(); } }, "Cerrar"),
    ),
    h("p", {}, "Formatos: JPG, PNG, WebP y HEIC (se convierte automáticamente). Máximo 5 MB por foto."),
    h("ul", {},
      h("li", {}, "Foto de perfil: tu logo o el rostro del negocio; se ve junto al nombre. Cuadrada (1:1), ideal 800 × 800 px o mayor."),
      h("li", {}, "Portada: tu local o tu producto estrella; es lo primero que ven al abrir tu tienda. Panorámica (16:9), ideal 1600 × 900 px o mayor."),
      h("li", {}, "Usa luz natural y un fondo limpio; deja aire alrededor de lo importante."),
      h("li", {}, "El encuadre lo ajustas tú: arrastra la foto hasta que se vea como quieras y guarda el recorte."),
    ),
  );
}

/** Tarjeta de la galería: tocar la foto (o el botón) elige una nueva y abre el encuadre. */
/** Botón-foto compacto con acción de cámara: tocar elige archivo y abre el encuadre. */
function profilePhotoPickControl(role) {
  const meta = PROFILE_PHOTO_META[role];
  const url = role === "logo" ? state.draft.logo_url : state.draft.cover_url;
  const input = h("input", {
    type: "file",
    accept: "image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif",
    hidden: true,
    onchange: async (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      let prepared;
      try { prepared = await resizeLargePhoto(f); }
      catch (error) { toast(error.message, "error"); return; }
      const decoded = await preparePhotoForCrop(role, prepared);
      if (!decoded?.w) {
        // Nunca se aplica la foto completa a ciegas: sin encuadre no hay cambio.
        toast("No pudimos abrir esa foto para encuadrarla. Prueba con un JPG o PNG.");
        return;
      }
      openProfileCrop(role, decoded);
    },
  });
  const btn = h("button", {
    type: "button",
    class: `profile-photo ${role}${url ? " has-image" : ""}`,
    "aria-label": `${meta.title}: ${url ? "tocar para cambiarla y encuadrarla" : "tocar para elegir una foto"}`,
    onclick: () => input.click(),
  },
    url
      ? h("img", { src: url, alt: meta.alt, draggable: "false" })
      : h("span", { class: "profile-photo-empty" }, meta.short),
    h("span", { class: "camera-chip", "aria-hidden": "true" }, "＋"),
  );
  return { btn, input };
}

/** Portada horizontal y foto de perfil en una sola composición compacta. */
function renderProfileHeroComposition() {
  const cover = profilePhotoPickControl("cover");
  const logo = profilePhotoPickControl("logo");
  // ⓘ por foto: hermano del control (un botón no puede vivir dentro de otro botón),
  // flotando sobre la foto; abre los consejos de esa foto.
  const infoChip = (role) => h("button", {
    type: "button",
    class: `photo-info-chip ${role}`,
    "aria-label": `Consejos para la ${PROFILE_PHOTO_META[role].title.toLowerCase()}`,
    "aria-expanded": state.photoInfoRole === role ? "true" : "false",
    onclick: (e) => {
      e.stopPropagation();
      state.photoInfoRole = state.photoInfoRole === role ? null : role;
      renderStep();
    },
  }, "ⓘ");
  return h("div", { class: "profile-hero" },
    cover.btn, cover.input,
    logo.btn, logo.input,
    infoChip("cover"), infoChip("logo"),
  );
}

/** Tarjeta ⓘ de una foto (rol): forma, píxeles recomendados, formatos y encuadre. */
function photoHelp(role, number = "") {
  const { title, info } = PROFILE_PHOTO_META[role];
  const label = (title + " " + number).trim();
  return h("button", { type: "button", class: "photo-help", "aria-label": "Información de " + label,
    onclick: () => {
      const close = h("button", { type: "button", class: "btn-secondary", onclick: () => dialog.close() }, "Cerrar");
      const dialog = h("dialog", { class: "facil-confirm photo-help-dialog", "aria-label": label },
        h("strong", {}, label), h("p", {}, info.shape + " · " + info.px + "."),
        h("p", {}, "JPG, PNG, WebP o HEIC/HEIF. Hasta 5 MB por foto al subir. Si pesa más, intentamos reducirla en tu dispositivo."),
        h("p", {}, info.tip), close);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      document.body.append(dialog);
      dialog.showModal();
    } }, "ⓘ");
}

function renderPhotoInfoCard() {
  const role = state.photoInfoRole;
  if (!role) return null;
  const meta = PROFILE_PHOTO_META[role];
  return h("section", { class: "photo-info-card", role: "region", "aria-labelledby": "photo-info-title" },
    h("div", { class: "photo-guide-head" },
      h("h2", { id: "photo-info-title" }, `${meta.title}: consejos`),
      h("button", { type: "button", class: "btn-secondary btn-sm", onclick: () => { state.photoInfoRole = null; renderStep(); } }, "Cerrar"),
    ),
    h("ul", {},
      h("li", {}, h("b", {}, meta.info.shape), ` · ${meta.info.px}.`),
      h("li", {}, "Formatos: JPG, PNG, WebP o HEIC (se convierte automáticamente). Máximo 5 MB por foto."),
      h("li", {}, meta.info.tip),
      h("li", {}, "Si sale chica o borrosa, encuádrala de nuevo: «Mejorar foto» arregla luz y nitidez antes de guardar el recorte."),
    ),
  );
}

/** Encuadre en pantalla: dedo/mouse, pellizco, rueda, +/− y teclado, todo accesible. */
function renderCropEditor() {
  const crop = state.profileCrop;
  const meta = PROFILE_PHOTO_META[crop.role];
  const stage = h("div", {
    id: "crop-stage",
    class: `crop-stage${meta.square ? " square" : ""}`,
    role: "application",
    tabindex: "0",
    "aria-label": `Encuadre de tu ${meta.title.toLowerCase()}: arrastra con el dedo o el mouse; acerca con dos dedos, la rueda o los botones más y menos.`,
  },
    h("img", { id: "crop-img", src: crop.src, alt: meta.alt, draggable: "false" }),
  );

  // Arrastre con un dedo / mouse y pellizco con dos (Pointer Events cubre ambos).
  const pointers = new Map();
  let pinchDist = 0;
  stage.addEventListener("pointerdown", (e) => {
    stage.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    }
    e.preventDefault();
  });
  stage.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      cropPanBy(e.clientX - prev.x, e.clientY - prev.y);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || pinchDist || 1;
      if (pinchDist > 0) cropStepZoom(dist / pinchDist);
      pinchDist = dist;
    }
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
  };
  stage.addEventListener("pointerup", endPointer);
  stage.addEventListener("pointercancel", endPointer);

  // Rueda del mouse o trackpad: acercar y alejar.
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    cropStepZoom(e.deltaY < 0 ? 1.08 : 1 / 1.08);
  }, { passive: false });

  // Teclado: flechas mueven, +/− acercan, 0 restablece, Esc cancela.
  stage.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? CROP_PAN_STEP * 3 : CROP_PAN_STEP;
    if (e.key === "ArrowLeft") { cropPanBy(step, 0); e.preventDefault(); }
    else if (e.key === "ArrowRight") { cropPanBy(-step, 0); e.preventDefault(); }
    else if (e.key === "ArrowUp") { cropPanBy(0, step); e.preventDefault(); }
    else if (e.key === "ArrowDown") { cropPanBy(0, -step); e.preventDefault(); }
    else if (e.key === "+" || e.key === "=") { cropStepZoom(1.2); e.preventDefault(); }
    else if (e.key === "-" || e.key === "_") { cropStepZoom(1 / 1.2); e.preventDefault(); }
    else if (e.key === "0") { resetProfileCrop(); e.preventDefault(); }
    else if (e.key === "Escape") { cancelProfileCrop(); e.preventDefault(); }
  });

  // Al girar el móvil o redimensionar la ventana el marco se recalcula solo:
  // el encuadre visible vuelve a corresponderse con el recorte que se guardará.
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => requestAnimationFrame(applyCropToStage)).observe(stage);
  } else if (!cropResizeFallbackBound) {
    cropResizeFallbackBound = true;
    window.addEventListener("resize", () => { if (state.profileCrop) requestAnimationFrame(applyCropToStage); });
  }

  requestAnimationFrame(applyCropToStage);

  return h("div", { class: "upload-card photo-card crop-card" },
    // Solo el título se ve. El «cómo» (arrastra, pellizca, rueda, flechas) vive
    // en el aria-label del marco y en este párrafo sr-only: cero texto visual.
    h("strong", { class: "crop-title" }, `Encuadra tu ${meta.title.toLowerCase()}`),
    h("p", { class: "sr-only" }, "Arrastra la foto para moverla; pellizca con dos dedos o usa la rueda para acercar. Con teclado: flechas mueven, + y − acercan, 0 restablece, Esc cancela. También puedes pedir a CoDIA el encuadre, mejorar la foto o quitar el fondo."),
    stage, photoHelp(crop.role),
    h("div", { class: "crop-tools", role: "group", "aria-label": "Utilidades de CoDIA para esta foto" },
      h("button", { type: "button", class: "btn-secondary btn-sm", id: "crop-enhance-btn", onclick: () => { codiaEnhanceCrop(); } }, "Mejorar foto"),
      h("button", { type: "button", class: "btn-secondary btn-sm", id: "crop-frame-btn", onclick: () => { codiaSuggestCrop(); } }, "Encuadre de CoDIA"),
      crop.role === "logo"
        ? h("button", { type: "button", class: "btn-secondary btn-sm", id: "crop-bg-btn", onclick: () => { codiaRemoveBg(); } }, "Quitar fondo")
        : null,
    ),
    h("div", { class: "crop-controls" },
      h("button", { type: "button", class: "btn-secondary crop-zoom", "aria-label": "Alejar la foto", onclick: () => cropStepZoom(1 / 1.25) }, "−"),
      h("button", { type: "button", class: "btn-secondary crop-zoom", "aria-label": "Acercar la foto", onclick: () => cropStepZoom(1.25) }, "+"),
      h("button", { type: "button", class: "btn-secondary btn-sm", onclick: resetProfileCrop }, "Foto completa"),
    ),
    h("div", { class: "upload-actions crop-actions" },
      h("button", { type: "button", class: "btn-secondary", onclick: cancelProfileCrop }, "Cancelar"),
      h("button", { type: "button", class: "btn-primary", id: "crop-save-btn", onclick: saveProfileCrop }, "Guardar foto"),
    ),
  );
}

function profileField(label, id, value, { oninput, placeholder = "", maxlength, inputmode, textarea = false } = {}) {
  if (textarea) {
    return h("div", { class: "field" },
      h("label", { for: id }, label),
      h("textarea", { id, class: "textarea", maxlength, placeholder, oninput }, value || ""),
    );
  }
  return h("div", { class: "field" },
    h("label", { for: id }, label),
    h("input", { id, class: "input", maxlength, inputmode, placeholder, value: value || "", oninput }),
  );
}

const HOURS_STATUS_OPTIONS = [
  { id: "hours", label: "Abierto" },
  { id: "closed", label: "Cerrado" },
  { id: "24h", label: "24 horas" },
];

/** Editor de horario tipo Google My Business: estado por día (abierto,
 *  cerrado, 24 horas), uno o dos tramos, copiar un día a toda la semana y
 *  fechas especiales. Todo se serializa al texto canónico que ya publica la
 *  tienda; el texto heredado que no sigue esa gramática se muestra tal cual
 *  (legado), sin perder nada. */
function hoursEditor(contact, { inputId, onChange }) {
  const legacyText = String(contact.hours || "");
  const parsed = parseBusinessHours(legacyText);
  const plan = parsed ?? emptyBusinessHours();
  const commit = () => {
    contact.hours = formatBusinessHours(plan);
    onChange?.();
  };
  // Transitorios: día origen de «Aplicar a todos» y la forma de fecha especial.
  let copyFrom = 0;
  let spOpen = false;
  let spDraft = { day: "", month: "", status: "closed", open: "", close: "" };
  let spError = "";
  const spReset = () => {
    spOpen = false;
    spDraft = { day: "", month: "", status: "closed", open: "", close: "" };
    spError = "";
  };

  if (legacyText && !parsed) {
    // Legado: texto libre que no supimos traducir a días. Se conserva igual.
    return h("div", { class: "field" },
      h("label", { for: inputId }, "Horario (opcional)"),
      h("input", {
        id: inputId,
        class: "input",
        maxlength: 140,
        placeholder: "Ej. Lun a Sáb, 9:00 a 19:00",
        value: legacyText,
        oninput: (e) => { contact.hours = e.target.value; onChange?.(); },
      }),
      h("p", { class: "field-hint" }, "Este horario está escrito a mano: lo dejamos igual para no cambiar tu texto."),
    );
  }

  const dayStatus = (d) => (d?.status === "24h" ? "24h" : d?.status === "hours" ? "hours" : "closed");

  const dayTimes = (i) => {
    const d = plan.days[i];
    const t = (slot, label) => h("input", {
      class: "input hours-time",
      type: "time",
      value: d[slot] || "",
      "aria-label": `${label} ${WEEKDAY_LABELS[i]}`,
      onchange: (e) => { d[slot] = e.target.value || ""; commit(); },
    });
    const secondTramo = d.open2 || d.close2
      ? [
          h("span", { class: "hours-sep", "aria-hidden": "true" }, "y"),
          t("open2", "Segunda apertura"),
          h("span", { class: "hours-sep", "aria-hidden": "true" }, "a"),
          t("close2", "Segundo cierre"),
          h("button", {
            type: "button",
            class: "hours-tramo-toggle",
            "aria-label": `Quitar el segundo tramo del ${WEEKDAY_LABELS[i]}`,
            onclick: () => { d.open2 = ""; d.close2 = ""; commit(); paint(); },
          }, "–"),
        ]
      : h("button", {
          type: "button",
          class: "hours-tramo-toggle",
          "aria-label": `Agregar un segundo tramo al ${WEEKDAY_LABELS[i]}`,
          title: "Ej. cierras al mediodía y vuelves a abrir por la tarde",
          onclick: () => { d.open2 = "16:00"; d.close2 = "20:00"; commit(); paint(); },
        }, "+");
    return h("div", { class: "hours-times", hidden: dayStatus(d) !== "hours" },
      t("open", "Apertura"),
      h("span", { class: "hours-sep", "aria-hidden": "true" }, "a"),
      t("close", "Cierre"),
      secondTramo,
    );
  };

  const dayRow = (i) => {
    const d = plan.days[i];
    const status = dayStatus(d);
    return h("div", { class: "hours-day" },
      h("span", { class: "hours-day-name" }, WEEKDAY_LABELS[i]),
      h("select", {
        class: "input select hours-day-status",
        "aria-label": `Horario del ${WEEKDAY_LABELS[i]}`,
        onchange: (e) => {
          const next = e.target.value;
          if (next === "hours") {
            d.status = "hours";
            if (!d.open) d.open = "09:00";
            if (!d.close) d.close = "19:00";
          } else {
            d.status = next;
            d.open = ""; d.close = ""; d.open2 = ""; d.close2 = "";
          }
          commit();
          paint();
        },
      },
        HOURS_STATUS_OPTIONS.map((o) => h("option", { value: o.id, selected: o.id === status }, o.label)),
      ),
      dayTimes(i),
    );
  };

  const copyRow = () => h("div", { class: "hours-copy" },
    h("select", {
      class: "input select hours-copy-day",
      "aria-label": "Día cuyo horario se copiará",
      onchange: (e) => { copyFrom = parseInt(e.target.value, 10) || 0; },
    },
      WEEKDAY_LABELS.map((label, i) => h("option", { value: String(i), selected: i === copyFrom }, label)),
    ),
    h("button", {
      type: "button",
      class: "btn-secondary hours-copy-btn",
      onclick: () => {
        const src = plan.days[copyFrom] || plan.days[0];
        plan.days = plan.days.map(() => ({ ...src }));
        commit();
        paint();
      },
    }, "Aplicar a todos los días"),
  );

  const specialLabel = (sp) =>
    sp.status === "closed" ? "Cerrado" : sp.status === "24h" ? "24 horas" : `${sp.open} a ${sp.close}`;

  const specialItem = (sp, idx) => h("div", { class: "hours-special-item" },
    h("span", {}, `${sp.day} ${MONTHS_SHORT[sp.month - 1]} · ${specialLabel(sp)}`),
    h("button", {
      type: "button",
      class: "hours-special-remove",
      "aria-label": `Quitar la fecha especial del ${sp.day} de ${MONTHS_SHORT[sp.month - 1]}`,
      onclick: () => { plan.special.splice(idx, 1); commit(); paint(); },
    }, "Quitar"),
  );

  const saveSpecial = () => {
    const day = parseInt(spDraft.day, 10);
    const month = parseInt(spDraft.month, 10);
    spError = "";
    if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= daysInMonth(month))) {
      spError = "Elige un día y un mes válidos.";
      paint();
      return;
    }
    const entry = { month, day, status: spDraft.status === "24h" ? "24h" : spDraft.status === "hours" ? "hours" : "closed" };
    if (entry.status === "hours") {
      if (!spDraft.open || !spDraft.close || (spDraft.open >= spDraft.close && spDraft.close !== "24:00")) {
        spError = "Escribe la apertura y el cierre de ese día.";
        paint();
        return;
      }
      entry.open = spDraft.open;
      entry.close = spDraft.close;
    }
    const at = plan.special.findIndex((x) => x.month === month && x.day === day);
    if (at >= 0) plan.special.splice(at, 1);
    plan.special.push(entry);
    plan.special.sort((a, b) => a.month - b.month || a.day - b.day);
    spReset();
    commit();
    paint();
  };

  const spTime = (slot, label) => h("input", {
    class: "input hours-time",
    type: "time",
    value: spDraft[slot] || "",
    "aria-label": label,
    onchange: (e) => { spDraft[slot] = e.target.value || ""; },
  });

  const specialForm = () => spOpen
    ? h("div", { class: "hours-special-form" },
        h("input", {
          class: "input hours-sp-day",
          type: "number",
          min: "1",
          max: "31",
          inputmode: "numeric",
          placeholder: "Día",
          value: spDraft.day,
          "aria-label": "Día de la fecha especial",
          oninput: (e) => { spDraft.day = e.target.value; },
        }),
        h("select", {
          class: "input select hours-sp-month",
          "aria-label": "Mes de la fecha especial",
          onchange: (e) => { spDraft.month = e.target.value; },
        },
          MONTHS_SHORT.map((m, i) => h("option", { value: String(i + 1), selected: spDraft.month === String(i + 1) }, m)),
        ),
        h("select", {
          class: "input select hours-sp-status",
          "aria-label": "Cómo atiendes ese día",
          onchange: (e) => { spDraft.status = e.target.value; spError = ""; paint(); },
        },
          [
            { id: "closed", label: "Cerrado" },
            { id: "hours", label: "Horario especial" },
            { id: "24h", label: "24 horas" },
          ].map((o) => h("option", { value: o.id, selected: spDraft.status === o.id }, o.label)),
        ),
        spDraft.status === "hours" ? [
          spTime("open", "Apertura de la fecha especial"),
          h("span", { class: "hours-sep", "aria-hidden": "true" }, "a"),
          spTime("close", "Cierre de la fecha especial"),
        ] : null,
        h("button", { type: "button", class: "btn-secondary", onclick: saveSpecial }, "Guardar fecha"),
        h("button", { type: "button", class: "text-action", onclick: () => { spReset(); paint(); } }, "Cancelar"),
        spError ? h("p", { class: "input-error", role: "alert" }, spError) : null,
      )
    : h("button", {
        type: "button",
        class: "text-action hours-special-add",
        onclick: () => { spOpen = true; paint(); },
      }, "+ Agregar fecha especial (día festivo o cierre)");

  const wrap = h("div", { class: "field hours-field", id: `${inputId}-field` });
  const paint = () => {
    wrap.replaceChildren(
      h("span", { class: "hours-legend", id: `${inputId}-label` }, "Horario (opcional)"),
      h("div", { class: "hours-days", role: "group", "aria-labelledby": `${inputId}-label` },
        plan.days.map((_, i) => dayRow(i)),
      ),
      copyRow(),
      h("div", { class: "hours-special" },
        h("p", { class: "hours-special-title" }, "Fechas especiales (opcional)"),
        h("div", { class: "hours-special-list" },
          plan.special.length
            ? plan.special.map((sp, idx) => specialItem(sp, idx))
            : h("p", { class: "field-hint" }, "¿Cierras o cambias el horario un día festivo? Añádelo para que tus clientes lo sepan."),
        ),
        specialForm(),
      ),
      h("p", { class: "field-hint" }, "Un día a la vez, como en Google: se publica exactamente lo que ves aquí."),
    );
  };
  paint();
  return wrap;
}

/** Panel Perfil: fotos + los datos públicos que de verdad muestra la tienda. */

/** Versión para mostrar en confirmaciones: completa con lada («+52 55 …») o tal cual. */


/* ---------- Alerta de festivos fijos (plus de Diego) --------------------
 * Una semana antes de cada festivo fijo del calendario mexicano, el negocio
 * ve una alerta en el editor (Perfil y paso 4 del asistente) que pregunta si
 * atenderá servicio normal, horario especial o cerrado. Un día antes se lo
 * recuerda si no registró cambios. «Servicio normal» solo silencia (vive en
 * localStorage); «Cerrado»/«Horario especial» escriben una fecha especial
 * real en el horario, que se publica igual que siempre.
 * El parámetro «hol-hoy» en la URL finge la fecha de hoy: es la palanca de
 * prueba para verificar la ventana en la demo sin esperar al festivo.
 * ---------------------------------------------------------------------- */
let holidayToday = null;

function holidayAnswersStore() {
  try {
    return JSON.parse(localStorage.getItem(HOLIDAY_ALERTS_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function readHolidayAnswers() {
  const store = holidayAnswersStore();
  // En modo edición se suman las respuestas dadas como borrador (antes de
  // publicar); si no, las del borrador actual.
  const keys = state.siteId ? [state.siteId, "borrador"] : ["borrador"];
  const normal = new Set();
  const reminder = new Set();
  for (const k of keys) {
    for (const x of store[k]?.normal || []) normal.add(String(x));
    for (const x of store[k]?.reminder || []) reminder.add(String(x));
  }
  return { normal: [...normal], reminder: [...reminder] };
}

function markHolidayAnswer(kind /* "normal" | "reminder" */, iso) {
  try {
    const store = holidayAnswersStore();
    const key = state.siteId || "borrador";
    const bucket = (store[key] = store[key] || { normal: [], reminder: [] });
    const slot = kind === "reminder" ? "reminder" : "normal";
    if (!bucket[slot].includes(iso)) bucket[slot].push(iso);
    localStorage.setItem(HOLIDAY_ALERTS_KEY, JSON.stringify(store));
  } catch {}
}

function holidayAlertCard(contact, { onChange } = {}) {
  const legacyText = String(contact.hours || "");
  const plan = parseBusinessHours(legacyText);
  const answers = readHolidayAnswers();
  const alert = pickHolidayAlert({
    special: plan?.special || [],
    answeredNormal: answers.normal,
    reminderDone: answers.reminder,
    today: holidayToday || new Date(),
  });
  if (!alert) return null;

  const label = holidayShortLabel(alert);
  const when = holidayCountdownText(alert.daysUntil);

  // Respuestas que sí cambian el horario: escriben (o anexan) una fecha
  // especial real, visible y editable justo abajo en el editor de horario.
  const applySpecial = (entry) => {
    if (plan) {
      const special = plan.special.filter((x) => !(x.month === alert.month && x.day === alert.day));
      special.push(entry);
      special.sort((a, b) => a.month - b.month || a.day - b.day);
      contact.hours = formatBusinessHours({ days: plan.days, special });
    } else {
      // Horario legado de texto libre: se anexa la cláusula sin tocar lo escrito.
      const clause = entry.status === "closed" ? `${label} cerrado` : `${label} ${entry.open} a ${entry.close}`;
      const glued = legacyText.trim() ? `${legacyText.trim()}; ${clause}` : clause;
      contact.hours = glued.slice(0, 140);
    }
    onChange?.();
    toast(entry.status === "closed"
      ? `Listo: el ${label} aparecerá «Cerrado» en tu página.`
      : `Listo: horario especial del ${label} agregado. Ajústalo abajo si quieres.`);
    renderStep();
  };

  // Sugerencia de horario especial: el mismo que ese día de la semana.
  const weekdayIdx = (new Date(alert.year, alert.month - 1, alert.day).getDay() + 6) % 7;
  const weekdayPlan = plan?.days[weekdayIdx];
  const specialHours = weekdayPlan && weekdayPlan.status === "hours" && weekdayPlan.open && weekdayPlan.close
    ? { open: weekdayPlan.open, close: weekdayPlan.close }
    : { open: "09:00", close: "19:00" };

  const answerNormal = () => {
    markHolidayAnswer(alert.isReminder ? "reminder" : "normal", alert.iso);
    toast(`Ok: servicio normal el ${label}.`);
    renderStep();
  };

  return h("div", { class: "holiday-alert-box", "data-holiday": alert.iso, role: "status" },
    h("p", { class: "holiday-alert-title" },
      alert.isReminder
        ? `Recuerda: ${alert.name} es ${when}`
        : `${alert.name} es ${when}`),
    h("p", { class: "holiday-alert-text" },
      plan?.special?.length || (!plan && legacyText)
        ? `Todavía no sabemos cómo atenderás el ${label}. ¿Cierras, cambias el horario o servicio normal?`
        : `¿Cómo atenderás el ${label}? Tus clientes verán la respuesta en tu página.`),
    h("div", { class: "holiday-alert-actions" },
      h("button", {
        type: "button",
        class: "btn-secondary btn-sm",
        onclick: () => applySpecial({ month: alert.month, day: alert.day, status: "closed" }),
      }, "Estaré cerrado"),
      h("button", {
        type: "button",
        class: "btn-secondary btn-sm",
        onclick: () => applySpecial({ month: alert.month, day: alert.day, status: "hours", open: specialHours.open, close: specialHours.close }),
      }, "Horario especial"),
      h("button", {
        type: "button",
        class: "text-action",
        onclick: answerNormal,
      }, "Servicio normal"),
    ),
  );
}

function removePhoto(role) {
    const d = state.draft;
    pushUndoSnapshot();
    if (role === "logo") d.logo_url = "";
    else d.cover_url = "";
    d.framing = { ...(d.framing || {}), [role]: defaultPhotoFraming() };
    scheduleServerSync();
    renderStep();
}
function profilePhotoTools() {
  const d = state.draft;
  return h("div", { class: "edit-toolbar profile-photo-tools" },
      d.cover_url ? h("button", { type: "button", class: "text-action", onclick: () => reframeExistingPhoto("cover") }, "Reencuadrar portada") : null,
      d.logo_url ? h("button", { type: "button", class: "text-action", onclick: () => reframeExistingPhoto("logo") }, "Reencuadrar foto") : null,
      d.cover_url ? h("button", { type: "button", class: "text-action", onclick: () => removePhoto("cover") }, "Quitar portada") : null,
      d.logo_url ? h("button", { type: "button", class: "text-action", onclick: () => removePhoto("logo") }, "Quitar foto") : null,
      h("button", {
        type: "button",
        class: "text-action",
        "aria-expanded": state.photoGuideOpen ? "true" : "false",
        onclick: () => { state.photoGuideOpen = !state.photoGuideOpen; renderStep(); },
      }, state.photoGuideOpen ? "Ocultar guía" : "Guía para fotos"),
    );
}
function renderEditProfile() {
  const d = state.draft;
  const bind = (setter) => (e) => { setter(e.target.value); scheduleServerSync(); };
  if (state.profileCrop) {
    return h("div", { class: "step-container edit-panel" }, renderCropEditor());
  }
  return h("div", { class: "step-container edit-panel" },
    // Sin rótulo repetido: la pestaña ya dice «Perfil»; el h1 queda para lectores de pantalla.
    h("h1", { class: "sr-only", tabindex: "-1" }, "Perfil"),
    renderProfileHeroComposition(),
    renderPhotoInfoCard(),
    profilePhotoTools(),
    renderPhotoGuideCard(),
    state.fromCodia && !state.customTemplate ? h("details", {
      class: "catalog-more profile-style", open: !!state.styleOpen,
      ontoggle: e => { if (e.target.isConnected) state.styleOpen = e.target.open; },
    }, h("summary", {}, "Estilo de tu página"),
      h("div", { class: "profile-fields" }, ...storeStyleFields(false))) : null,
    h("div", { class: "profile-fields" },
      profileField("Nombre de tu tienda", "pf-name", d.name, { maxlength: 80, oninput: bind((v) => { d.name = v; }) }),
      profileField("Descripción corta", "pf-tagline", d.tagline, { maxlength: 140, placeholder: "La frase principal de tu tienda", oninput: bind((v) => { d.tagline = v; }) }),
      profileField("Sobre tu negocio", "pf-about", d.about, { maxlength: 800, textarea: true, placeholder: "Cuenta qué vendes o qué hace especial a tu negocio", oninput: bind((v) => { d.about = v; }) }),
      profileField("Aviso o promoción breve", "pf-promo", d.promoBanner, { maxlength: 120, placeholder: "p. ej. Hoy: 2×1 en cafés de olla", oninput: bind((v) => { d.promoBanner = v; }) }),
      // Correo y WhatsApp no se editan aquí (pedido de Diego): viven en
      // «Textos y estilo» de Mi negocio y, para la cuenta, en el resumen de
      // descubre. El valor ya guardado se conserva intacto.
      state.fromCodia ? deliveryZonesEditor(d.contact) : profileField("Dirección", "pf-address", d.contact.address, { maxlength: 120, placeholder: "Calle y colonia", oninput: bind((v) => { d.contact.address = v; }) }),
      holidayAlertCard(d.contact, { onChange: () => scheduleServerSync() }),
      hoursEditor(d.contact, { inputId: "pf-hours", onChange: () => scheduleServerSync() }),
    ),
    state.publishError ? h("p", { role: "alert" }, state.publishError) : null,
    h("div", { class: "edit-save-row" },
      state.fromCodia && !state.config.browser_demo && state.siteId
        ? h("a", { class: "btn-secondary", href: "/#pedidos/" + encodeURIComponent(state.siteId) }, "Caja y pedidos") : null,
      h("button", {
        type: "button",
        class: "btn-primary",
        id: "pf-save-btn",
        disabled: state.publishing,
        onclick: publishStoreNow,
      }, state.publishing ? "Guardando…" : state.fromCodia ? (state.published ? "Publicar cambios" : "Publicar mi tienda") : "Guardar cambios"),
    ),
  );
}


function renderWizardPhotos() {
  return h("section", { class: "card-box wizard-photos", "aria-labelledby": "wizard-photos-title" },
    h("h2", { id: "wizard-photos-title" }, "Tus fotos (opcional)"),
    state.profileCrop ? renderCropEditor() : h("div", { class: "wizard-photo-actions" },
      ...["logo", "cover"].map((role) => {
        const picker = profilePhotoPickControl(role);
        const hasPhoto = Boolean(role === "logo" ? state.draft.logo_url : state.draft.cover_url);
        return h("div", { class: "wizard-photo-control" },
          h("button", { type: "button", class: "btn-secondary", onclick: () => picker.input.click() },
            `${hasPhoto ? "Cambiar" : "Agregar"} foto de ${role === "logo" ? "perfil" : "portada"}`),
          picker.input, photoHelp(role),
          hasPhoto ? h("button", { type: "button", class: "text-action", onclick: () => removePhoto(role) },
            `Quitar foto de ${role === "logo" ? "perfil" : "portada"}`) : null);
      })));
}

function renderStep2() {
  return h("div", { class: "step-container" },
    h("div", { class: "step-head" },
      h("h1", { tabindex: "-1" }, "Elige el estilo y tus fotos"),
    ),

    ...storeStyleFields(true),
  );
}

function storeStyleFields(includePhotos) {
  const d = state.draft;
  return [
    h("div", { class: "field" },
      h("label", {}, "Tipo de ilustración"),
      h("div", { class: "art-grid market-art-grid", role: "group", "aria-label": "Tipo de ilustración" },
        ...Object.entries(MARKET_COVER_ART).map(([key, label]) =>
          h("button", {
            type: "button", "aria-pressed": String((d.cover_art || "") === key),
            onclick: () => {
              pushUndoSnapshot();
              state.draft.cover_art = key;
              scheduleServerSync();
              renderAll();
              $(".art-grid [aria-pressed=true]")?.focus({ preventScroll: true });
            },
          }, h("img", { alt: "", src: marketCoverUrl(key), loading: "lazy" }), h("span", {}, label)),
        ),
      ),
      d.cover_art && d.cover_art !== STYLE_COVER_ART && !d.cover_url ? h("button", {
        type: "button", class: "text-action", onclick: () => {
          pushUndoSnapshot();
          d.cover_art = STYLE_COVER_ART;
          scheduleServerSync();
          renderAll();
        },
      }, "Usar ilustración del estilo") : null,
      !state.config.market_cover_art ? h("span", { class: "field-help" }, "Puedes probar estas portadas aquí. Para publicarlas, actualiza el servidor.")
        : d.cover_url ? h("span", { class: "field-help" }, "Tu foto de portada está visible. Si la quitas, se verá la ilustración elegida.") : null,
    ),
    includePhotos ? renderWizardPhotos() : null,

    h("div", { class: "field" },
      h("label", {}, "Estilo de tu página"),
      h("div", { class: "style-grid" },
        ...STYLE_OPTIONS.map((st) =>
          h("button", {
            type: "button",
            class: "choice-card" + (d.theme === st.id ? " on" : ""),
            "aria-pressed": d.theme === st.id ? "true" : "false",
            onclick: () => {
              pushUndoSnapshot();
              state.styleTouched = true;
              state.draft.theme = st.id;
              if (!state.draft.cover_art) state.draft.cover_art = STYLE_COVER_ART;
              scheduleServerSync();
              renderAll();
            },
          },
            h("img", { class: "style-print", alt: "", src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(styleStorefrontPrint(st.id)) }),
            h("strong", {}, st.label),
          ),
        ),
      ),
    ),


    h("div", { class: "field" },
      h("label", {}, "Color principal de tus botones"),
      h("div", { class: "color-grid" },
        ...COLOR_PALETTES.map((c) =>
          h("button", {
            type: "button",
            class: "color-btn" + (d.accent === c.hex ? " on" : ""),
            "aria-pressed": d.accent === c.hex ? "true" : "false",
            onclick: () => {
              pushUndoSnapshot();
              state.styleTouched = true;
              state.draft.accent = c.hex;
              scheduleServerSync();
              renderAll();
            },
          },
            h("span", { class: "swatch", style: `background:${c.hex}` }),
            h("span", {}, c.label),
          ),
        ),
      ),
    ),

    h("div", { class: "field" },
      h("label", {}, "Tamaño de los botones"),
      h("div", { class: "style-grid" },
        ...Object.entries(BUTTON_SIZE_OPTIONS).map(([sizeId, spec]) =>
          h("button", {
            type: "button",
            class: "choice-card" + ((d.buttonSize || "md") === sizeId ? " on" : ""),
            "aria-pressed": (d.buttonSize || "md") === sizeId ? "true" : "false",
            onclick: () => {
              pushUndoSnapshot();
              state.styleTouched = true;
              state.draft.buttonSize = sizeId;
              scheduleServerSync();
              renderAll();
            },
          },
            h("strong", {}, spec.label),
            h("span", {}, sizeId === "lg" ? "Más visibles y fáciles de tocar en celular" : sizeId === "sm" ? "Más compactos y discretos" : "Tamaño equilibrado"),
          ),
        ),
      ),
    ),

  ];
}

/* ---------- Categoría asistida en la ficha (punto 38) -------------------
 * La categoría se elige de los 12 estantes de taxonomy.js (el vocabulario
 * de toda la plataforma) o se escribe una propia con «Otra…». La sugerencia
 * de CoDIA es la heurística local y determinista de Studio
 * (catalog_suggestions.js): NADA se aplica solo, cada «Usar» es un clic
 * explícito del comerciante.
 * ---------------------------------------------------------------------- */
const PRODUCT_CATEGORY_LABELS = CATEGORIES.map((c) => c.label);
// Variantes típicas por subcategoría/categoría de la taxonomía: solo donde
// el giro de verdad las usa. Nada fuera del estante, nada inventado.
const VARIANT_HINTS_BY_SUB = {
  "Ropa de mujer": "Chica, Mediana, Grande, Extra grande",
  "Ropa de hombre": "Chica, Mediana, Grande, Extra grande",
  "Ropa de niños": "2 a 4, 6 a 8, 10 a 12, 14 a 16",
  "Ropa y calzado deportivo": "Chica, Mediana, Grande",
  "Calzado": "Talla 22, Talla 24, Talla 26, Talla 28",
  "Café y bebidas preparadas": "Chico, Mediano, Grande",
  "Bebidas sin alcohol": "355 ml, 600 ml, 1 L",
  "Postres y helados": "Chico, Mediano, Grande",
  "Perfumes y aromas": "30 ml, 50 ml, 100 ml",
};
const VARIANT_HINTS_BY_CATEGORY = {
  "Moda y accesorios": "Chica, Mediana, Grande, Extra grande",
};

function renderProductEditorForm() {
  const isNew = state.editingProductIdx === -1;
  const existing = isNew ? null : state.draft.products[state.editingProductIdx];
  const initialKind = normalizeOfferKind(existing?.kind || state.newOfferKind || "product");
  if (!state.productDraft || state.productDraft.index !== state.editingProductIdx) {
    state.productDraft = {
      index: state.editingProductIdx,
      kind: initialKind,
      name: existing?.name || "",
      price: existing ? String((existing.price_cents / 100).toFixed(existing.price_cents % 100 ? 2 : 0)) : "",
      category: existing?.category || "",
      description: existing?.description || "",
      variants: existing?.variants?.[0]?.options?.join(", ") || "",
      image: existing?.image_url || "",
      gallery: [...(existing?.image_urls || (existing?.image_url ? [existing.image_url] : []))],
      pickup: existing?.shippable === false,
      stock: Number.isInteger(existing?.stock_qty) ? String(existing.stock_qty) : "",
      condition: existing?.condition === "usado" ? "usado" : "nuevo",
    };
  }
  const pd = state.productDraft;
  const canChangeKind = state.editMode && !isNew;
  let tempImage = pd.image;

  const nameInp = h("input", { id: "p-name", class: "input", required: true, minlength: 2, placeholder: "Ej. 4 tacos al pastor", value: pd.name, oninput: (e) => { pd.name = e.target.value; paintSuggestions(); } });
  const priceInp = h("input", {
    id: "p-price",
    class: "input", required: true,
    inputmode: "decimal",
    placeholder: "Ej. 85 o 0.01",
    value: pd.price,
    oninput: (e) => { pd.price = e.target.value; },
  });
  // Categoría: los 12 estantes de la taxonomía o «Otra…» con texto propio.
  // Un valor heredado que no calce con ningún estante queda en «Otra…»
  // visible en el campo de texto: sin pérdida, siempre editable.
  const initialCat = String(pd.category || "");
  const categoryOptions = [...PRODUCT_CATEGORY_LABELS, "Otra"];
  if (!isNew && initialCat && !categoryOptions.includes(initialCat)) categoryOptions.push(initialCat);
  const normalizeCategory = (value) => categoryOptions.includes(value) ? value : "Otra";
  const catSel = h("select", {
    id: "p-cat", class: "input", required: true,
    onchange: (e) => { pd.category = e.target.value; pd.categoryChosen = true; paintSuggestions(); },
  },
    h("option", { value: "", selected: !initialCat }, "Selecciona una categoría"),
    ...categoryOptions.map((label) => h("option", { value: label, selected: !!initialCat && normalizeCategory(initialCat) === label }, label)),
  );
  const readCategory = () => catSel.value;
  const setCategory = (value) => { catSel.value = normalizeCategory(value); pd.category = catSel.value; };
  const descInp = h("textarea", { id: "p-desc", class: "textarea", placeholder: "Cuenta brevemente qué incluye o de qué está hecho (opcional)", value: pd.description, oninput: (e) => { pd.description = e.target.value; paintSuggestions(); } });
  const varsInp = h("input", { id: "p-vars", class: "input", placeholder: "Ej. Chico, Mediano, Grande", value: pd.variants, oninput: (e) => { pd.variants = e.target.value; } });
  const pickupChk = h("input", { type: "checkbox", id: "p-pickup", checked: pd.pickup, onchange: (e) => { pd.pickup = e.target.checked; } });

  // Sugerencias de CoDIA (categoría y variantes) según lo ya escrito. La caja
  // se recalcula al escribir el nombre, la descripción o el tipo de ficha; y
  // cada «Usar» es un clic explícito: nada se pisa sin permiso.
  const suggBox = h("div", { class: "codia-sugg-box", id: "p-codia-sugg", hidden: true });
  const paintSuggestions = () => {
    const sg = suggestCatalogListing({
      name: pd.name,
      description: pd.description,
      kind: pd.kind === "service" ? "SERVICE" : "PRODUCT",
      storeName: state.draft.name,
      tagline: state.draft.tagline || "",
    });
    const rows = [];
    if (isNew && !pd.categoryChosen && pd.name.trim().length >= 2) {
      setCategory(sg.category || "Otra");
    }
    const currentCat = String(pd.category || "").trim();
    if (sg.category && PRODUCT_CATEGORY_LABELS.includes(sg.category) && sg.category !== currentCat) {
      const detail = sg.subcategory && sg.subcategory !== sg.category ? ` — ${sg.subcategory}` : "";
      rows.push(h("div", { class: "codia-sugg-row" },
        h("span", { class: "codia-sugg-t" }, "CoDIA sugiere: ", h("b", {}, `${sg.category}${detail}`)),
        h("button", {
          type: "button",
          class: "btn-secondary btn-sm",
          onclick: () => { setCategory(sg.category); paintSuggestions(); },
        }, "Usar"),
      ));
    }
    const variantHint =
      VARIANT_HINTS_BY_SUB[sg.subcategory] ||
      VARIANT_HINTS_BY_CATEGORY[sg.category] ||
      VARIANT_HINTS_BY_CATEGORY[currentCat];
    if (pd.kind !== "service" && variantHint && variantHint !== String(pd.variants || "").trim()) {
      rows.push(h("div", { class: "codia-sugg-row" },
        h("span", { class: "codia-sugg-t" }, "Variantes típicas: ", h("b", {}, variantHint)),
        h("button", {
          type: "button",
          class: "btn-secondary btn-sm",
          onclick: () => { varsInp.value = variantHint; pd.variants = variantHint; paintSuggestions(); },
        }, "Usar"),
      ));
    }
    suggBox.replaceChildren(...rows);
    suggBox.hidden = rows.length === 0;
  };
  paintSuggestions();

  const stockInp = h("input", {
    id: "p-stock",
    class: "input", required: pd.kind === "product",
    inputmode: "numeric",
    placeholder: "Ej. 12",
    value: pd.stock,
    oninput: (e) => { pd.stock = e.target.value; },
  });
  const conditionSel = h("select", { id: "p-condition", class: "input", value: pd.condition, onchange: (e) => { pd.condition = e.target.value; } },
    ...PRODUCT_CONDITIONS.map((c) => h("option", { value: c.id, selected: pd.condition === c.id }, c.label)),
  );
  const stockConditionHost = h("div", { class: "form-two stock-condition", id: "p-stock-condition", hidden: pd.kind === "service" },
    h("div", { class: "field" }, h("label", { for: "p-stock" }, "🔒 Stock disponible"), stockInp),
    h("div", { class: "field" }, h("label", { for: "p-condition" }, "Condición"), conditionSel),
  );
  const pickupHost = h("label", { class: "check-line", hidden: pd.kind === "service" }, pickupChk, h("span", {}, "Solo para recoger en tienda o consumo en local"));
  const kindRadios = h("div", { class: "kind-choice", role: "radiogroup", "aria-label": "Tipo de ficha" },
    h("label", { class: "check-line" }, h("input", {
      type: "radio",
      name: "p-kind",
      value: "product",
      checked: pd.kind !== "service",
      onchange: () => {
        pd.kind = "product";
        state.newOfferKind = "product";
        stockInp.required = true;
        stockConditionHost.hidden = false;
        pickupHost.hidden = false;
        paintSuggestions();
      },
    }), h("span", {}, "Producto")),
    h("label", { class: "check-line" }, h("input", {
      type: "radio",
      name: "p-kind",
      value: "service",
      checked: pd.kind === "service",
      onchange: () => {
        pd.kind = "service";
        state.newOfferKind = "service";
        pd.stock = "";
        pd.condition = "nuevo";
        stockInp.value = "";
        conditionSel.value = "nuevo";
        stockInp.required = false;
        stockConditionHost.hidden = true;
        pickupHost.hidden = true;
        paintSuggestions();
      },
    }), h("span", {}, "Servicio")),
  );

  const syncDraftFields = () => {
    Object.assign(pd, {
      name: nameInp.value,
      price: priceInp.value,
      category: readCategory(),
      description: descInp.value,
      variants: varsInp.value,
      image: tempImage,
      pickup: pickupChk.checked,
      kind: pd.kind,
      stock: pd.stock,
      condition: pd.condition,
    });
  };

  const gallery = pd.gallery;
  const photoFile = h("input", {
    type: "file", multiple: true, "aria-label": "Agregar fotos", hidden: true,
    accept: "image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif",
    onchange: async (e) => {
      const files = [...(e.target.files || [])];
      e.target.value = "";
      if (files.length + gallery.length > 10) { toast("Puedes agregar hasta 10 fotos."); return; }
      photoFile.disabled = pd.photoUploading = true;
      try {
        for (const file of files) {
          const url = await handleImageFile(file, "product");
          if (state.productDraft !== pd) return;
          if (url) gallery.push(url);
        }
        tempImage = gallery[0] || "";
        syncDraftFields();
        renderStep();
      } finally { photoFile.disabled = pd.photoUploading = false; }
    },
  });

  const saveProduct = async (e) => {
    e.preventDefault();
    if (pd.photoUploading) { toast("Espera a que terminen de cargarse las fotos."); return; }
    const kind = normalizeOfferKind(pd.kind);
    const keepDraft = () => Object.assign(pd, {
      name: nameInp.value,
      price: priceInp.value,
      category: readCategory(),
      description: descInp.value,
      variants: varsInp.value,
      image: tempImage,
      pickup: pickupChk.checked,
      kind,
      stock: stockInp.value,
      condition: conditionSel.value,
    });
    const cleanName = nameInp.value.trim();
    if (cleanName.length < 2) {
      keepDraft();
      state.productError = "Escribe el nombre del producto o servicio (al menos 2 letras).";
      renderStep();
      requestAnimationFrame(() => $("#p-name")?.focus());
      return;
    }
    const parsedPrice = parsePriceToCents(priceInp.value);
    if (!parsedPrice.ok) {
      keepDraft();
      state.productError = parsedPrice.error;
      renderStep();
      requestAnimationFrame(() => $("#p-price")?.focus());
      return;
    }
    const stockCheck = parseStockAmount(kind === "service" ? "" : stockInp.value);
    if (!stockCheck.ok || (kind === "product" && stockCheck.amount === null)) {
      keepDraft();
      state.productError = stockCheck.error || "Escribe el stock disponible.";
      renderStep();
      requestAnimationFrame(() => $("#p-stock")?.focus());
      return;
    }
    state.productError = "";
    pushUndoSnapshot();
    const existingSkus = state.draft.products.map((x) => x.sku).filter(Boolean);
    const nextItem = {
      ...existing,
      image_urls: [...gallery],
      sku: existing?.sku || generateSku(cleanName, state.draft.products.length, existingSkus),
      name: cleanName.slice(0, 80),
      price_cents: parsedPrice.cents,
      category: readCategory().trim().slice(0, 40) || "General",
      description: descInp.value.trim().slice(0, 240),
      variants: parseVariantsLine(varsInp.value, "Opciones"),
      shippable: kind === "service" ? false : !pickupChk.checked,
      image_url: tempImage,
      active: existing ? existing.active !== false : true,
      kind,
    };
    if (kind === "product") {
      if (stockCheck.amount !== null) nextItem.stock_qty = stockCheck.amount;
      nextItem.condition = conditionSel.value === "usado" ? "usado" : "nuevo";
    }
    if (isNew) state.draft.products.push(nextItem);
    else state.draft.products[state.editingProductIdx] = nextItem;
    state.editingProductIdx = null;
    state.productDraft = null;
    state.newOfferKind = "product";
    scheduleServerSync();
    renderAll();
    if (isNew && !state.editMode && state.step === 3) {
      if (state.account?.token || state.config.dev_signup) {
        const saved = await syncToServer({ createIfMissing: true }).catch(() => null);
        if (!saved) return toast("La ficha quedó en este navegador. Revisa el guardado antes de publicar.", "error");
      }
      if (state.step !== 3 || state.editingProductIdx !== null || wizardBatchKind) return;
      advanceToPublish();
    }
    toast(isNew ? (kind === "service" ? "Servicio agregado" : "Producto agregado") : "Ficha actualizada");
  };

  return h("form", { class: "product-form", onsubmit: saveProduct },
    h("strong", {}, isNew ? (pd.kind === "service" ? "Nuevo servicio" : "Nuevo producto") : `Editando: ${existing?.name || "Producto"}`),
    state.productError ? h("div", { class: "input-error", role: "alert" }, state.productError) : null,
    canChangeKind ? h("div", { class: "field" }, kindRadios) : null,
    h("div", { class: "form-two" },
      h("div", { class: "field" }, h("label", { for: "p-name" }, "🔒 Nombre"), nameInp),
      h("div", { class: "field" }, h("label", { for: "p-price" }, "🔒 Precio ($ MXN)"), priceInp),
    ),
    suggBox,
    h("div", { class: "form-two" },
      h("div", { class: "field" }, h("label", { for: "p-cat" }, "🔒 Categoría"), catSel),
      h("div", { class: "field" }, h("label", { for: "p-vars" }, "Variantes (opcional)"), varsInp,
        h("span", { class: "field-help" }, "Tallas, sabores, colores o presentaciones, separadas por comas.")),
    ),
    h("div", { class: "field" }, h("label", { for: "p-desc" }, "Descripción corta (opcional)"), descInp),
    stockConditionHost,
    h("div", { class: "field" },
      h("div", { class: "photo-caption" }, "Fotos (" + gallery.length + "/10)", photoHelp("product")),
      photoFile,
      h("ul", { class: "batch-photo-list" }, ...gallery.map((url, index) => h("li", {},
        h("img", { class: "upload-thumb", src: url, alt: "Foto " + (index + 1) }),
        photoHelp("product", index + 1),
        h("button", { type: "button", class: "btn-secondary btn-sm", onclick: () => editCatalogPhoto(url, async (file) => {
          const updated = await handleImageFile(file, "product");
          if (!updated) throw new Error("No se pudo guardar la foto.");
          if (state.productDraft !== pd) return;
          gallery[index] = updated;
          tempImage = gallery[0];
          syncDraftFields();
          renderStep();
        }) }, "Editar encuadre"),
        h("button", { type: "button", class: "btn-secondary btn-sm", onclick: () => {
          gallery.splice(index, 1);
          tempImage = gallery[0] || "";
          syncDraftFields();
          renderStep();
        } }, "Quitar")))),
      gallery.length < 10 ? h("button", { type: "button", class: "btn-secondary btn-sm", onclick: () => photoFile.click() }, "Agregar fotos") : null),
    pickupHost,
    h("div", { class: "upload-actions" },
      h("button", { type: "submit", class: "btn-primary" }, isNew ? (pd.kind === "service" ? "Guardar servicio" : "Guardar producto") : "Guardar cambios"),
      h("button", { type: "button", class: "btn-secondary", onclick: () => { state.editingProductIdx = null; state.productError = ""; state.newOfferKind = "product"; renderAll(); } }, "Cancelar"),
    ),
  );
}

function wizardCatalogButtons() {
  const openSingle = (kind) => {
    wizardBatchKind = null;
    state.newOfferKind = kind;
    state.editingProductIdx = -1;
    state.productDraft = null;
    state.productError = "";
    renderAll();
    $("#p-name")?.focus();
  };
  const openBatch = (kind) => runImportHandler(async () => {
    if (state.editMode && (!state.account?.token || !state.siteId)) {
      toast("Entra con la cuenta de tu tienda para cargar el lote.", "error");
      return;
    }
    if (!state.siteId && !await syncToServer({ createIfMissing: true })) {
      toast("Escribe el nombre de tu tienda antes de cargar publicaciones.", "error");
      return;
    }
    wizardBatchKind = kind;
    renderAll();
    $("#cargar-panel .batch-item input")?.focus();
  });
  const button = (label, kind, many, onclick, id) => h("button", {
    id, type: "button", class: "btn-secondary wizard-catalog-button", onclick,
    "aria-pressed": many ? String(wizardBatchKind === kind) : null,
  }, h("span", { class: "catalog-balls", "aria-hidden": "true" },
    ...Array.from({ length: many ? 5 : 1 }, () => h("i"))), label);
  return h("div", { class: "wizard-catalog-actions", role: "group", "aria-label": "Agregar al catálogo" },
    button("Agregar un Producto", "PRODUCT", false, () => openSingle("product"), "add-product-btn"),
    button("Agregar un Servicio", "SERVICE", false, () => openSingle("service"), "add-service-btn"),
    button("Agregar Productos", "PRODUCT", true, openBatch("PRODUCT"), "add-products-batch-btn"),
    button("Agregar Servicios", "SERVICE", true, openBatch("SERVICE"), "add-services-batch-btn"));
}

function deliverySummary(p) {
  const labels = (p.delivery_options || []).map(value => value === "HOME" ? "A domicilio" : "En persona");
  if (labels.length) return labels.join(" o ");
  return p.shippable === false && normalizeOfferKind(p.kind) === "product" ? "Solo en tienda" : null;
}

function catalogControls() {
  const editing = state.editingProductIdx !== null;
  const batch = !editing && wizardBatchKind ? getCatalogImportWidget(wizardBatchKind) : null;

  return h("div", { class: "catalog-controls" },
    h("div", { class: "step-head" }, h("h1", { tabindex: "-1" }, "Producto/Servicio")),
    !editing ? wizardCatalogButtons() : null,
    editing ? renderProductEditorForm() : null,
    batch ? h("section", { "aria-label": wizardBatchKind === "PRODUCT" ? "Agregar productos" : "Agregar servicios" },
      batch,
      h("button", { type: "button", class: "btn-secondary btn-sm", onclick: () => {
        catalogImportWidgets.delete(wizardBatchKind);
        wizardBatchKind = null;
        renderAll();
      } }, "Cancelar lote")) : null,
  );
}

function renderStep3() {
  const products = state.draft.products || [];
  const editing = state.editingProductIdx !== null;
  return h("div", { class: "step-container" },
    catalogControls(),
    products.length === 0 && !editing && !wizardBatchKind
      ? h("p", { class: "field-help" }, "Tu catálogo todavía está vacío.")
      : h("div", { class: "product-list" },
          ...products.map((p, idx) => {
            const isPaused = p.active === false;
            const confirmingDel = state.pendingDeleteIdx === idx;
            const metaParts = [
              formatMxn(p.price_cents),
              p.category || "General",
              sellerSkus.has(p.sku) ? `SKU · ${sellerSkus.get(p.sku)}` : null,
              isPaused ? "Agotado" : "Disponible",
              deliverySummary(p),
            ].filter(Boolean);
            const rowPhotoInput = h("input", {
              type: "file",
              accept: "image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif",
              hidden: true,
              onchange: async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const url = await handleImageFile(f, "product");
                if (url) {
                  pushUndoSnapshot();
                  state.draft.products[idx].image_url = url;
                  scheduleServerSync();
                  renderAll();
                  toast(`Foto de ${p.name} guardada`);
                }
              },
            });
            return h("div", { class: "product-row" + (isPaused ? " paused" : "") },
              p.image_url
                ? h("div", { class: "photo-mini" }, h("img", { class: "product-thumb", src: p.image_url, alt: p.name }), photoHelp("product"))
                : h("div", { class: "product-thumb", "aria-hidden": "true" }, (p.name || "P").slice(0, 1).toUpperCase()),
              h("div", { class: "product-info" },
                h("strong", {}, p.name),
                h("div", { class: "product-meta" }, metaParts.join(" · ")),
              ),
              rowPhotoInput,
              h("div", { class: "product-btns" },
                h("button", {
                  type: "button",
                  class: "btn-secondary btn-sm",
                  "aria-label": `${p.image_url ? "Cambiar" : "Subir"} foto de ${p.name}`,
                  onclick: () => rowPhotoInput.click(),
                }, p.image_url ? "Cambiar foto" : "Subir foto"),
                h("button", {
                  type: "button",
                  class: "btn-secondary btn-sm",
                  "aria-label": `Editar ${p.name}`,
                  onclick: () => { state.editingProductIdx = idx; state.productError = ""; renderStep(); },
                }, "Editar"),
                h("button", {
                  type: "button",
                  class: "btn-secondary btn-sm",
                  "aria-label": isPaused ? `Activar ${p.name}` : `Marcar agotado ${p.name}`,
                  onclick: () => {
                    pushUndoSnapshot();
                    state.draft.products[idx].active = isPaused;
                    scheduleServerSync();
                    renderAll();
                  },
                }, isPaused ? "Activar" : "Agotado"),
                confirmingDel
                  ? h("button", {
                      type: "button",
                      class: "btn-danger btn-sm",
                      onclick: () => {
                        pushUndoSnapshot();
                        state.draft.products.splice(idx, 1);
                        state.pendingDeleteIdx = null;
                        scheduleServerSync();
                        renderAll();
                        toast("Producto eliminado");
                      },
                    }, "Confirmar")
                  : h("button", {
                      type: "button",
                      class: "btn-danger btn-sm",
                      "aria-label": `Quitar ${p.name}`,
                      onclick: () => { state.pendingDeleteIdx = idx; renderStep(); },
                    }, "Quitar"),
              ),
            );
          }),
        ),
  );
}

/** Consejos prácticos de CoDIA para llenar fichas que venden (tarjeta plegable). */
function renderProductsHelpCard() {
  return h("p", { class: "field-help" },
    "Usa un nombre claro, indica el precio en pesos y muestra lo que incluye cada publicación. Si ya tienes tu catálogo en Excel, también puedes importar un CSV.");
}

function renderEditProducts() {
  const products = state.draft.products || [];
  const editing = state.editingProductIdx !== null;
  return h("div", { class: "step-container edit-panel" },
    catalogControls(),
    !editing && !wizardBatchKind ? h("details", { class: "catalog-more" },
      h("summary", {}, "Consejos y carga por archivo"),
      renderProductsHelpCard(),
      getCatalogImportWidget()) : null,
    products.length === 0 && !editing && !wizardBatchKind
      ? h("p", { class: "field-help" }, "Tu catálogo todavía está vacío.")
      : h("div", { class: "product-list" },
          ...products.map((p, idx) => {
            const isPaused = p.active === false;
            const kind = normalizeOfferKind(p.kind);
            const confirmingDel = state.pendingDeleteIdx === idx;
            const metaParts = [
              formatMxn(p.price_cents),
              p.category || "General",
              sellerSkus.has(p.sku) ? `SKU · ${sellerSkus.get(p.sku)}` : null,
              kind === "service" ? "Servicio" : conditionLabel(p.condition),
              kind === "service" ? null : (Number.isInteger(p.stock_qty) ? `${p.stock_qty} en stock` : "Sin límite de stock"),
              isPaused ? "Agotado" : "Disponible",
              deliverySummary(p),
            ].filter(Boolean);
            return h("div", { class: "product-row" + (isPaused ? " paused" : "") },
              p.image_url
                ? h("div", { class: "photo-mini" }, h("img", { class: "product-thumb", src: p.image_url, alt: p.name }), photoHelp("product"))
                : h("div", { class: "product-thumb", "aria-hidden": "true" }, (p.name || "P").slice(0, 1).toUpperCase()),
              h("div", { class: "product-info" },
                h("strong", {}, p.name),
                h("div", { class: "product-meta" }, metaParts.join(" · ")),
              ),
              h("div", { class: "product-btns" },
                h("button", {
                  type: "button",
                  class: "btn-secondary btn-sm",
                  "aria-label": `Editar ${p.name}`,
                  onclick: () => { state.editingProductIdx = idx; state.productDraft = null; state.productError = ""; renderStep(); },
                }, "Editar"),
                h("button", {
                  type: "button",
                  class: "btn-secondary btn-sm",
                  "aria-label": isPaused ? `Activar ${p.name}` : `Marcar agotado ${p.name}`,
                  onclick: () => {
                    pushUndoSnapshot();
                    state.draft.products[idx].active = isPaused;
                    scheduleServerSync();
                    renderAll();
                  },
                }, isPaused ? "Activar" : "Agotado"),
                confirmingDel
                  ? h("button", {
                      type: "button",
                      class: "btn-danger btn-sm",
                      onclick: () => {
                        pushUndoSnapshot();
                        state.draft.products.splice(idx, 1);
                        state.pendingDeleteIdx = null;
                        scheduleServerSync();
                        renderAll();
                        toast("Ficha eliminada");
                      },
                    }, "Confirmar")
                  : h("button", {
                      type: "button",
                      class: "btn-danger btn-sm",
                      "aria-label": `Quitar ${p.name}`,
                      onclick: () => { state.pendingDeleteIdx = idx; renderStep(); },
                    }, "Quitar"),
              ),
            );
          }),
        ),
  );
}

function renderDemoPayoutCard() {
  const configured = Boolean(state.payoutSummary?.configured);
  return h("div", { class: "card-box", id: "payout-account-box" },
    h("h2", {}, "Cobro de prueba (demo)"),
    h("p", { class: "field-help" }, "Esta demo estática no acepta datos bancarios reales: no pedimos CLABE, titular ni cuentas Pey. Todos los cobros son simulados."),
    h("div", { class: "published-box" },
      h("strong", {}, configured ? "Cuenta de prueba configurada" : "Cuenta de prueba fija"),
      h("p", { class: "field-help" }, `Titular: ${DEMO_PAYOUT.holder} · CLABE sintética ••••${DEMO_PAYOUT.clabeLast4} · ID Pey ${DEMO_PAYOUT.peyAccountId}`),
      h("p", { class: "field-help" }, configured
        ? "Activa en modo prueba en este navegador; sin dinero real."
        : "Presiona «Guardar cuenta de prueba» para activarla en este navegador."),
    ),
    h("div", { class: "upload-actions" },
      h("button", { type: "button", class: "btn-primary", id: "save-payout-btn", onclick: saveDemoPayoutAccount }, configured ? "Actualizar cuenta de prueba" : "Guardar cuenta de prueba"),
    ),
    h("p", { class: "field-help" }, "Ningún dato bancario del visitante se captura, se guarda ni se envía en esta demo."),
  );
}

function renderShopContact() {
  const c = state.draft.contact;
  const form = h("form", { class: "step-container edit-panel", onsubmit: async e => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const save = e.currentTarget.querySelector("button[type=submit]");
    save.disabled = true;
    const wa = cleanWhatsAppDigits(data.get("whatsapp"));
    const parts = splitWhatsAppNumber(wa);
    const before = state.draft.contact;
    state.draft.contact = { ...before, phone: cleanWhatsAppDigits(data.get("phone")),
      email: String(data.get("email")).trim(), whatsapp: parts.local, whatsapp_country: parts.country || WHATSAPP_DEFAULT_COUNTRY };
    try {
      const saved = await syncToServer();
      if (!saved) throw new Error();
      saveLocalState();
      schedulePreview();
      toast("Contacto guardado. Publica los cambios desde Perfil.");
    } catch {
      state.draft.contact = before;
      toast("Revisa los datos de contacto e intenta de nuevo.", "error");
    } finally { save.disabled = false; }
  } });
  form.append(h("div", { class: "step-head" }, h("h1", { tabindex: "-1" }, "Contacto público"),
    h("p", {}, "Solo aparece lo que guardes aquí y publiques. Deja en blanco lo que quieras ocultar.")));
  for (const [key, label, value] of [
    ["phone", "Teléfono del negocio", c.phone], ["email", "Correo del negocio", c.email],
    ["whatsapp", "WhatsApp con lada internacional", whatsappFullNumber(c.whatsapp, c.whatsapp_country)]]) {
    const email = key === "email";
    form.append(h("label", { class: "field" }, label, h("input", { class: "input", name: key,
      value: value || "", type: email ? "email" : "tel", autocomplete: "off",
      maxlength: email ? 120 : 14, pattern: email ? null : "[+]?[0-9]{10,13}",
      title: email ? null : "Escribe de 10 a 13 dígitos sin espacios" })));
  }
  form.append(h("button", { type: "submit", class: "btn-primary" }, "Guardar contacto"),
    h("button", { type: "button", class: "btn-secondary", onclick: () => selectEditSection("perfil") }, "Ir a Perfil para publicar"));
  return form;
}

function renderEditPayment() {
  if (state.config.browser_demo) {
    // Demo estática: sin campos de CLABE/titular/Pey; solo la cuenta ficticia fija.
    return h("div", { class: "step-container edit-panel" },
      h("div", { class: "step-head" },
        h("h1", { tabindex: "-1" }, "Cobro"),
        h("p", {}, "Configura la cuenta destino de CoDi vía Pey. ISyMarket no retiene tu dinero y no realiza cargos desde esta pantalla."),
      ),
      renderDemoPayoutCard(),
    );
  }
  const fixture = state.config.payments_mode === "fixture";
  const summary = state.payoutSummary;
  if (fixture && !state.fixturePayoutPrefilled) {
    state.fixturePayoutPrefilled = true;
    if (!summary?.configured && !state.payoutInput.clabe && !state.payoutInput.peyAccountId) {
      state.payoutInput.clabe = FIXTURE_PAYOUT.clabe;
      state.payoutInput.holderName = FIXTURE_PAYOUT.holder;
    }
  }
  const accountStatus = summary?.codi_status === "ACTIVE"
    ? fixture ? "Lista en modo prueba" : "Activa en Pey"
    : "Pendiente de validación";
  const clabeStatus = validateClabe(state.payoutInput.clabe);
  const hint = h("p", { id: "f-clabe-hint", class: "field-help" },
    !clabeStatus.empty
      ? (clabeStatus.valid ? `CLABE válida (terminación ••••${clabeStatus.last4})` : clabeStatus.error)
      : summary?.configured
        ? `Cuenta guardada: ${summary.clabe_last4 && summary.clabe_last4 !== "••••" ? `CLABE ••••${summary.clabe_last4}` : `Cuenta Pey ${summary.pey_bank_account_id}`}${summary.holder_name ? ` · ${summary.holder_name}` : ""} · ${accountStatus}`
        : fixture
          ? "Modo demostración: puedes usar la cuenta sintética para probar sin dinero real."
          : "Opcional: configura tu cuenta para cobrar con CoDi vía Pey.",
  );

  const clabeInp = h("input", {
    id: "f-clabe",
    class: "input",
    type: "text",
    inputmode: "numeric",
    maxlength: "22",
    autocomplete: "off",
    placeholder: summary?.clabe_last4 && summary.clabe_last4 !== "••••" ? `Guardada ••••${summary.clabe_last4}` : "18 dígitos",
    value: state.payoutInput.clabe,
    oninput: (e) => {
      state.payoutInput.clabe = e.target.value;
      const c = validateClabe(e.target.value);
      hint.textContent = !c.empty ? (c.valid ? `CLABE válida (terminación ••••${c.last4})` : c.error) : "Escribe tu CLABE o usa la cuenta sintética de demostración.";
    },
  });
  const holderInp = h("input", {
    id: "f-holder",
    class: "input",
    maxlength: "120",
    placeholder: "Titular de la cuenta",
    value: state.payoutInput.holderName || summary?.holder_name || "",
    oninput: (e) => { state.payoutInput.holderName = e.target.value; },
  });
  const peyInp = h("input", {
    id: "f-pey-id",
    class: "input",
    maxlength: "64",
    placeholder: summary?.pey_bank_account_id ? "Guardada" : "ID de cuenta Pey (opcional)",
    value: state.payoutInput.peyAccountId,
    oninput: (e) => { state.payoutInput.peyAccountId = e.target.value; },
  });

  const useFixture = () => {
    if (!fixture) return;
    state.payoutInput.clabe = FIXTURE_PAYOUT.clabe;
    state.payoutInput.holderName = FIXTURE_PAYOUT.holder;
    clabeInp.value = FIXTURE_PAYOUT.clabe;
    holderInp.value = FIXTURE_PAYOUT.holder;
    hint.textContent = `${FIXTURE_PAYOUT.label}. Presiona Guardar para usarla en la demostración.`;
  };

  return h("div", { class: "step-container edit-panel" },
    h("div", { class: "step-head" },
      h("h1", { tabindex: "-1" }, "Cobro"),
      h("p", {}, "Configura la cuenta destino de CoDi vía Pey. ISyMarket no retiene tu dinero y no realiza cargos desde esta pantalla."),
    ),
    h("div", { class: "card-box" },
      h("h2", {}, "Cuenta destino del cobro"),
      h("p", { class: "field-help" }, fixture
        ? "Estás en modo demostración (fixture). La cuenta sintética está marcada y no produce operaciones bancarias."
        : "El flujo real conserva tu configuración y validación propias."),
      summary?.configured
        ? h("div", { class: "published-box" },
            h("strong", {}, "Cuenta configurada"),
            h("p", { class: "field-help" }, `Terminación: ${summary.clabe_last4 && summary.clabe_last4 !== "••••" ? `••••${summary.clabe_last4}` : summary.pey_bank_account_id}${summary.holder_name ? ` · ${summary.holder_name}` : ""}`),
          )
        : null,
      h("div", { class: "form-two" },
        h("div", { class: "field" }, h("label", { for: "f-clabe" }, "CLABE interbancaria (18 dígitos)"), clabeInp),
        h("div", { class: "field" }, h("label", { for: "f-holder" }, "Titular (opcional)"), holderInp),
      ),
      h("div", { class: "field" }, h("label", { for: "f-pey-id" }, "ID de tu cuenta Pey (opcional)"), peyInp),
      hint,
      h("div", { class: "upload-actions" },
        fixture ? h("button", { type: "button", class: "btn-secondary", id: "use-fixture-payout-btn", onclick: useFixture }, "Usar cuenta sintética (demo)") : null,
        h("button", { type: "button", class: "btn-primary", id: "save-payout-btn", onclick: savePayoutAccountFromStep4 }, summary?.configured ? "Guardar cambios" : "Guardar"),
        summary?.configured ? h("button", { type: "button", class: "btn-secondary", id: "refresh-payout-btn", onclick: refreshPayoutAccountStatus }, "Verificar estado con Pey") : null,
      ),
      h("p", { class: "field-help" }, "La CLABE completa no se guarda en el navegador; sólo la terminación y el estado que devuelve Pey."),
    ),
  );
}

function renderChecklistItems(check) {
  return [
    h("h2", {}, "Lista antes de publicar (" + check.requiredDone + " de " + check.totalRequired + ")"),
    h("ul", { class: "checklist" }, ...check.items.map(item => h("li", { class: "check-item" },
      h("span", { class: "check-label" }, item.label),
      item.done ? h("span", { class: "check-state ok" }, "Listo")
        : item.required ? h("button", { type: "button", class: "btn-secondary btn-sm", onclick: () => {
          state.step = item.step;
          renderAll();
          window.scrollTo(0, 0);
        } }, "🔒 Completar") : null))),
  ];
}

function deliveryZonesEditor(contact) {
  const zones = contact.delivery_zones ??= [];
  const zoneInputs = zones.map((zone, index) => {
    const bind = (key) => e => {
      zone[key] = e.target.value;
      scheduleServerSync();
    };
    const setType = e => { zone.kind = e.target.value; scheduleServerSync(); renderStep(); };
    return h("fieldset", { class: "card-box" },
      h("legend", {}, "Zona " + (index + 1)),
      h("div", { class: "form-two" },
        h("label", { class: "field" }, "Punto de partida",
          h("select", { class: "input", "aria-label": "Punto de partida", onchange: setType },
            h("option", { value: "address", selected: zone.kind === "address" }, "Dirección o colonia"),
            h("option", { value: "postal", selected: zone.kind === "postal" }, "Código postal"))),
        h("label", { class: "field" }, zone.kind === "postal" ? "CP de 5 dígitos" : "Dirección o colonia",
          h("input", { class: "input", value: zone.center, maxlength: zone.kind === "postal" ? 5 : 100,
            inputmode: zone.kind === "postal" ? "numeric" : "text", oninput: bind("center") })),
        h("label", { class: "field" }, zone.kind === "postal" ? "Radio en km (opcional)" : "Radio en km",
          h("input", { class: "input", type: "number", min: 0.1, step: 0.1, max: 100, value: zone.radius_km, oninput: bind("radius_km") }))),
      h("button", { type: "button", class: "btn-secondary btn-sm", onclick: () => { zones.splice(index, 1); scheduleServerSync(); renderStep(); } }, "Quitar zona"));
  });
  return h("div", { class: "field" },
    h("label", { for: "f-addr" }, "Dirección del negocio"),
    h("input", { id: "f-addr", class: "input", maxlength: 120, value: contact.address,
      oninput: e => { contact.address = e.target.value; scheduleServerSync(); } }),
    h("h3", {}, "Zonas de entrega"),
    ...zoneInputs,
    zones.length < 10 ? h("button", { type: "button", class: "btn-secondary", onclick: () => {
      zones.push({ kind: "postal", center: "", radius_km: "" });
      saveLocalState();
      renderStep();
    } }, "Agregar zona de entrega") : null);
}

function renderStep4() {
  const d = state.draft;
  const check = computePublishChecklist(d);
  const canLivePublish = Boolean(state.account?.token || state.config.dev_signup);

  const tokenInput = h("input", { id: "f-token", class: "input", placeholder: "Pega tu clave de acceso (ism_...)" });

  const publishedCard = state.published && state.publishedUrl
    ? h("div", { class: "published-box", id: "published-card" },
        h("h2", {}, state.config.browser_demo ? "Tu tienda de prueba está lista" : "¡Tu página ya está lista y en línea!"),
        h("p", { class: "field-help" }, state.config.browser_demo
          ? "Esta tienda de prueba se guarda solo en este navegador. El enlace abre aquí; no se puede compartir con otras personas o dispositivos."
          : "Compártela con tus clientes por WhatsApp o imprime este código QR para pegarlo en tu mostrador."),
        h("div", { class: "url-box" }, state.publishedUrl),
        h("div", { class: "qr-wrap" },
          !state.config.browser_demo && (() => {
            const qrHost = h("div", { class: "qr-card", id: "store-qr-code" });
            const svgDoc = new DOMParser().parseFromString(renderQrSvg(state.publishedUrl, { size: 176 }), "image/svg+xml");
            if (svgDoc.documentElement?.nodeName === "svg") qrHost.replaceChildren(svgDoc.documentElement);
            return qrHost;
          })(),
          h("div", { class: "share-actions" },
            !state.config.browser_demo && h("a", { class: "btn-wa", href: buildWhatsAppShareUrl(d.name, state.publishedUrl), target: "_blank", rel: "noopener noreferrer" }, "Compartir por WhatsApp"),
            !state.config.browser_demo && h("button", { type: "button", class: "btn-primary", onclick: () => downloadPrintableQrPoster(d.name, state.publishedUrl) }, "Descargar QR para imprimir"),
            h("a", { class: "btn-secondary", href: state.publishedUrl, target: "_blank", rel: "noopener noreferrer" }, state.config.browser_demo ? "Abrir aquí" : "Abrir mi página"),
            state.codiaWizard && state.siteId ? h("a", { class: "btn-secondary",
              href: "/facil?" + new URLSearchParams({ site: state.siteId, editar: "1", desde: "codia", seccion: "perfil" }),
            }, "Administrar mi tienda") : null,
            state.slug ? h("a", { class: "btn-secondary", href: `/tienda/${state.slug}`, target: "_blank", rel: "noopener noreferrer" }, "Ver checkout CoDi / Pey") : null,
            !state.config.browser_demo && h("button", {
              type: "button",
              class: "btn-secondary",
              onclick: async () => {
                try { await navigator.clipboard.writeText(state.publishedUrl); toast("Enlace copiado"); }
                catch { toast("Copia el enlace de arriba"); }
              },
            }, "Copiar enlace"),
          ),
        ),
      )
    : null;

  return h("div", { class: "step-container" },
    h("div", { class: "step-head" },
      h("h1", { tabindex: "-1" }, "Contacto y publicación"),
    ),

    publishedCard,
    state.publishError ? h("div", { class: "card-box", role: "alert" }, h("strong", {}, state.publishError), h("button", { type: "button", class: "btn-secondary", onclick: publishStoreNow }, "Reintentar")) : null,

    h("div", { class: "card-box" },
      h("h2", {}, "Ubicación y horario"),
      holidayAlertCard(d.contact, { onChange: () => scheduleServerSync() }),
      hoursEditor(d.contact, { inputId: "f-hours", onChange: () => scheduleServerSync() }),
      deliveryZonesEditor(d.contact),
    ),

    (() => {
      if (state.config.browser_demo) return renderDemoPayoutCard();
      const clabeStatus = validateClabe(state.payoutInput.clabe);
      const hintText = !clabeStatus.empty
        ? (clabeStatus.valid ? `CLABE válida (terminación ••••${clabeStatus.last4})` : clabeStatus.error)
        : (state.payoutSummary?.configured
            ? `Cuenta activa en Paso 4: ${state.payoutSummary.clabe_last4 && state.payoutSummary.clabe_last4 !== "••••" ? `CLABE ••••${state.payoutSummary.clabe_last4}` : `Cuenta Pey ${state.payoutSummary.pey_bank_account_id}`}${state.payoutSummary.holder_name ? ` · ${state.payoutSummary.holder_name}` : ""} · ${state.payoutSummary.codi_status === "ACTIVE" ? (state.config.payments_mode === "live" ? "Activa en Pey" : "Lista en modo fixture") : "Pendiente de validación Banxico"}`
            : "Puedes agregar tu CLABE después de publicar.");
      const hintNode = h("p", { id: "f-clabe-hint", class: "field-help" }, hintText);
      return h("div", { class: "card-box", id: "payout-account-box" },
        h("h2", {}, "¿A qué cuenta cae el dinero? (CoDi / Pey · opcional)"),
        h("p", { class: "field-help" }, "ISyMarket no retiene fondos: Pey procesa cada cobro CoDi. Para que caiga en tu propia cuenta, Pey debe autorizarlo y tu cuenta debe estar verificada."),
        h("div", { class: "form-two" },
          h("div", { class: "field" },
            h("label", { for: "f-clabe" }, "CLABE interbancaria (18 dígitos)"),
            h("input", {
              id: "f-clabe",
              class: "input",
              type: "text",
              inputmode: "numeric",
              maxlength: "22",
              autocomplete: "off",
              placeholder: state.payoutSummary?.clabe_last4 && state.payoutSummary.clabe_last4 !== "••••"
                ? `Guardada ••••${state.payoutSummary.clabe_last4}`
                : "Ej. 012180001234567899",
              value: state.payoutInput.clabe,
              oninput: (e) => {
                state.payoutInput.clabe = e.target.value;
                const c = validateClabe(e.target.value);
                hintNode.textContent = !c.empty
                  ? (c.valid ? `CLABE válida (terminación ••••${c.last4})` : c.error)
                  : "Puedes agregar tu CLABE después de publicar.";
                if (c.valid && !c.empty) scheduleServerSync();
              },
            }),
          ),
          h("div", { class: "field" },
            h("label", { for: "f-holder" }, "Titular de la cuenta (opcional)"),
            h("input", {
              id: "f-holder",
              class: "input",
              maxlength: "120",
              placeholder: "Ej. María Pérez",
              value: state.payoutInput.holderName || state.payoutSummary?.holder_name || "",
              oninput: (e) => { state.payoutInput.holderName = e.target.value; },
            }),
          ),
        ),
        h("div", { class: "field" },
          h("label", { for: "f-pey-id" }, "ID de tu cuenta Pey (opcional)"),
          h("input", {
            id: "f-pey-id",
            class: "input",
            maxlength: "64",
            placeholder: state.payoutSummary?.pey_bank_account_id ? "Guardada" : "Ej. 01J… (opcional)",
            value: state.payoutInput.peyAccountId,
            oninput: (e) => { state.payoutInput.peyAccountId = e.target.value; },
          }),
        ),
        hintNode,
        h("div", { class: "upload-actions" },
          h("button", { type: "button", class: "btn-secondary", id: "save-payout-btn", onclick: savePayoutAccountFromStep4 }, state.payoutSummary?.configured ? "Actualizar cuenta destino" : "Guardar cuenta destino"),
          state.payoutSummary?.configured ? h("button", { type: "button", class: "btn-secondary", id: "refresh-payout-btn", onclick: refreshPayoutAccountStatus }, "Verificar estado con Pey") : null,
        ),
      );
    })(),

    state.publishConfirmOpen ? h("div", { class: "card-box", role: "dialog", "aria-modal": "true", "aria-labelledby": "publish-confirm-title" },
      h("h2", { id: "publish-confirm-title" }, "Confirma la publicación"),
      h("p", {}, state.config.browser_demo
        ? "Esta tienda de prueba se guardará solo en este navegador. No tendrá un enlace público para compartir."
        : "Se hará pública esta información:"),
      h("ul", { class: "publish-confirm-list" },
        h("li", {}, `Negocio: ${d.name || "Sin nombre"}`),
        d.contact.address ? h("li", {}, "Dirección: " + d.contact.address) : null,
        d.contact.delivery_zones?.length ? h("li", {}, "Zonas de entrega: " + d.contact.delivery_zones.length) : null,
        h("li", {}, state.config.browser_demo
          ? "Disponible en esta sesión después de publicar"
          : `URL: ${state.publishedUrl || publishedStoreUrl(slugifyStoreName(d.name || "mi-tienda"))}`),
        h("li", {}, `Cuenta destino CoDi/Pey (privada, 0% custodia): ${!validateClabe(state.payoutInput.clabe).empty && validateClabe(state.payoutInput.clabe).valid ? `CLABE ••••${validateClabe(state.payoutInput.clabe).last4}` : state.payoutSummary?.configured ? (state.payoutSummary.clabe_last4 && state.payoutSummary.clabe_last4 !== "••••" ? `CLABE ••••${state.payoutSummary.clabe_last4}` : `Cuenta Pey ${state.payoutSummary.pey_bank_account_id}`) : "Pendiente (pedidos por WhatsApp)"}`),
      ),
      h("div", { class: "upload-actions" }, h("button", { type: "button", class: "btn-primary", onclick: publishStoreNow }, "Sí, publicar"), h("button", { type: "button", class: "btn-secondary", onclick: () => { state.publishConfirmOpen = false; renderAll(); } }, "Cancelar")),
    ) : null,
    h("div", { class: "card-box", id: "publish-checklist-box" },
      h("div", { id: "publish-checklist-content" }, ...renderChecklistItems(check)),
      h("div", { class: "upload-actions" },
        h("button", {
          type: "button",
          class: "btn-primary",
          id: "publish-now-btn",
          disabled: !check.canPublish || state.publishing,
          onclick: publishStoreNow,
        }, state.publishing ? "Publicando…" : state.published ? "Publicar cambios nuevos" : "Publicar mi página"),
        h("button", { type: "button", class: "btn-secondary", onclick: downloadOfflineHtml }, "Descargar copia HTML"),
      ),
    ),

    (!canLivePublish || state.showTokenConnect)
      ? h("div", { class: "card-box" },
          h("strong", {}, "Publicación en línea con clave de acceso"),
          h("p", { class: "field-help" }, "Este servidor tiene el registro público desactivado. Ya puedes diseñar y descargar tu página completa aquí, o pegar tu clave de acceso si el administrador te dio una."),
          h("div", { class: "input-with-mic" },
            h("label", { for: "f-token", class: "sr-only" }, "Clave de acceso"), tokenInput,
            h("button", {
              type: "button",
              class: "btn-secondary",
              onclick: async () => {
                const tok = tokenInput.value.trim();
                if (!tok) return;
                try {
                  const me = await api("GET", "/v1/me", undefined, tok);
                  const prov = await api("POST", "/v1/providers", { display_name: state.draft.name || me.name || "Mi Negocio", kind: "HUMAN", capabilities: ["commerce"] }, tok);
                  state.account = { handle: me.handle, name: me.name, token: tok, providerId: prov.id };
                  state.showTokenConnect = false;
                  saveLocalState();
                  toast("Cuenta conectada. Ya puedes publicar en línea.");
                  renderAll();
                } catch (err) {
                  toast("Clave inválida: " + err.message);
                }
              },
            }, "Conectar"),
          ),
        )
      : null,
  );
}

function updateChecklistBanner() {
  const check = computePublishChecklist(state.draft);
  $("#publish-checklist-content")?.replaceChildren(...renderChecklistItems(check));
  const topBtn = $("#top-publish-cta");
  if (topBtn) {
    topBtn.textContent = state.editMode ? "Ver mi tienda" : state.published ? "Ver publicada" : "Publicar mi página";
  }
  const pubBtn = $("#publish-now-btn");
  if (pubBtn) pubBtn.disabled = !check.canPublish || state.publishing;
}

let lastRenderedStep = null;

function renderStep() {
  const container = $("#step-container");
  if (!container) return;
  if (state.editMode) {
    const view = state.editSection === "productos"
      ? renderEditProducts()
      : state.editSection === "cobro"
        ? renderEditPayment()
        : state.editSection === "contacto" ? renderShopContact() : renderEditProfile();
    container.replaceChildren(view);
    lastRenderedStep = state.editSection;
    if (state.profileCrop) requestAnimationFrame(applyCropToStage);
    const heading = container.querySelector("h1");
    if (heading) requestAnimationFrame(() => heading.focus({ preventScroll: true }));
    return;
  }
  let view;
  if (state.step === 1) view = renderStep1();
  else if (state.step === 2) view = renderStep2();
  else if (state.step === 3) view = renderStep3();
  else view = renderStep4();
  container.replaceChildren(view);
  if (state.profileCrop) requestAnimationFrame(applyCropToStage);
  const stepChanged = lastRenderedStep !== null && lastRenderedStep !== state.step;
  lastRenderedStep = state.step;
  const heading = container.querySelector("h1");
  if (stepChanged && heading) requestAnimationFrame(() => heading.focus({ preventScroll: true }));
}

function renderChrome() {
  const counter = $("#step-counter");
  const announcer = $("#step-announcer");
  const fill = $("#progress-fill");
  const nav = $("#step-nav");
  const publishEdits = $("#edit-publish-btn");
  // El modo edición tiene su propio cromo compacto (CSS body.edit-mode).
  document.body.classList.toggle("edit-mode", state.editMode);
  if (publishEdits) {
    // El botón «Guardar cambios» vive al final del recorrido de Perfil
    // (pedido de Diego): la barra superior sólo lleva las secciones.
    publishEdits.hidden = true;
    publishEdits.disabled = state.publishing;
    publishEdits.textContent = state.publishing ? "Guardando…" : "Guardar cambios";
  }

  if (state.editMode) {
    const sections = [
      { id: "perfil", label: "Perfil" },
      { id: "productos", label: "Producto/Servicio" },
      ...(state.fromCodia ? [{ id: "contacto", label: "Contacto" }] : []),
      { id: "cobro", label: "Cobros" },
    ];
    if (counter) {
      counter.textContent = "Editar";
      counter.dataset.edit = "1";
    }
    if (announcer) announcer.textContent = sections.map(s => s.label).join(", ");
    if (fill) fill.style.width = "100%";
    if (nav) {
      nav.replaceChildren(...sections.map((s) => h("button", {
        type: "button",
        class: "step-link" + (state.editSection === s.id ? " on" : ""),
        "data-edit-section": s.id,
        "aria-current": state.editSection === s.id ? "page" : null,
      }, h("span", { class: "step-t" }, s.label))));
    }
    const prev = $("#prev-btn");
    const next = $("#next-btn");
    if (prev) prev.hidden = true;
    if (next) next.hidden = true;
    const topBtn = $("#top-publish-cta");
    if (topBtn) topBtn.textContent = state.published ? "Ver mi tienda" : "Preparar tienda";
    const guideBtn = $("#guide-toggle-btn");
    if (guideBtn) guideBtn.hidden = true;
  } else {
    if (state.codiaWizard) {
      const url = new URL(location.href);
      url.searchParams.set("paso", String(state.step));
      if (state.siteId) url.searchParams.set("site", state.siteId);
      if (url.href !== location.href) history.replaceState(null, "", url);
    }
    if (counter) {
      counter.textContent = `Paso ${state.step} de 4`;
      counter.dataset.edit = "";
    }
    if (announcer) announcer.textContent = `Paso ${state.step} de 4`;
    if (fill) fill.style.width = `${state.step * 25}%`;

    for (const b of $$("#step-nav .step-link")) {
      const n = Number(b.dataset.step);
      b.classList.toggle("on", n === state.step);
      b.classList.toggle("done", n < state.step);
      if (n === state.step) b.setAttribute("aria-current", "step");
      else b.removeAttribute("aria-current");
    }

    const prev = $("#prev-btn");
    const next = $("#next-btn");
    if (prev) {
      prev.hidden = state.step <= 1;
      prev.disabled = false;
    }
    if (next) {
      next.hidden = state.step >= 4;
      next.textContent = state.step === 3 && (state.editingProductIdx !== null || wizardBatchKind) ? "🔒 Revisar mi tienda" : ["", "Elegir estilo", "Ir al catálogo", "Revisar mi tienda"][state.step];
    }
    const guideBtn = $("#guide-toggle-btn");
    if (guideBtn) guideBtn.hidden = false;
  }

  const stage = $("#preview-stage");
  if (stage) {
    stage.dataset.vp = state.viewport;
    stage.dataset.theme = state.draft.theme || "editorial-luxury";
  }
  for (const b of $$(".seg-btn")) {
    b.classList.toggle("on", b.dataset.vp === state.viewport);
    b.setAttribute("aria-pressed", b.dataset.vp === state.viewport ? "true" : "false");
  }

  const studioLink = $("#studio-link");
  if (studioLink) {
    const studioBase = "/studio";
    studioLink.href = state.editMode && state.siteId
      ? `${studioBase}?site=${encodeURIComponent(state.siteId)}&desde=facil`
      : studioBase;
    const visual = $("#visual-editor-link");
    if (visual) visual.href = studioLink.href + "&panel=editor";
  }
  updateChecklistBanner();
}

function setGuideOpen(open) {
  if (state.editMode) return;
  state.guideOpen = Boolean(open);
  try {
    localStorage.setItem(FACIL_GUIDE_KEY, state.guideOpen ? "open" : "dismissed");
  } catch {}
  renderGuideOverlay();
  applyGuideSpotlight();
}

function clearGuideSpotlight() {
  for (const el of $$(".guide-spotlight")) el.classList.remove("guide-spotlight");
}

function applyGuideSpotlight() {
  clearGuideSpotlight();
  if (!state.guideOpen || state.editMode) return;
  const info = computeOnboardingTasks(state.draft, {
    presetTouched: state.presetTouched,
    styleTouched: state.styleTouched,
    published: state.published,
  });
  const activeTask = info.tasks.find((t) => t.id === state.guideSelectedTaskId) || info.nextTask;
  if (!activeTask || activeTask.step !== state.step) return;
  const target = $(activeTask.target);
  if (target) target.classList.add("guide-spotlight");
}

function renderGuideOverlay() {
  const host = $("#guide-overlay-host");
  const toggleBtn = $("#guide-toggle-btn");
  if (state.editMode) {
    if (toggleBtn) toggleBtn.hidden = true;
    if (host) host.replaceChildren();
    return;
  }
  const info = computeOnboardingTasks(state.draft, {
    presetTouched: state.presetTouched,
    styleTouched: state.styleTouched,
    published: state.published,
  });

  if (toggleBtn) {
    const progress = `${info.completedCount}/${info.totalCount}`;
    toggleBtn.textContent = state.guideOpen ? `Ocultar guía (${progress})` : `Abrir guía (${progress})`;
    toggleBtn.setAttribute("aria-expanded", state.guideOpen ? "true" : "false");
    toggleBtn.classList.toggle("on", state.guideOpen);
  }
  if (!host) return;
  if (!state.guideOpen) {
    host.replaceChildren();
    clearGuideSpotlight();
    return;
  }

  let activeTask = info.tasks.find((t) => t.id === state.guideSelectedTaskId);
  if (!activeTask || activeTask.done) {
    activeTask = info.nextTask || info.tasks[info.tasks.length - 1];
    state.guideSelectedTaskId = activeTask ? activeTask.id : null;
  }

  const jumpToTask = (task) => {
    if (!canLeaveContact(task.step)) return;
    state.guideSelectedTaskId = task.id;
    if (state.step !== task.step) {
      state.step = task.step;
      renderAll();
    } else {
      renderGuideOverlay();
      applyGuideSpotlight();
    }
    const target = $(task.target);
    if (target) {
      target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
      if (typeof target.focus === "function" && (target.tagName === "INPUT" || target.tagName === "BUTTON")) {
        target.focus({ preventScroll: true });
      }
    }
  };

  const card = h("section", { class: "guide-overlay", id: "getting-started-overlay", "aria-label": "Guía paso a paso para empezar" },
    h("div", { class: "guide-top" },
      h("span", { class: "guide-meta" }, `Guía paso a paso · ${info.completedCount} de ${info.totalCount} tareas listas`),
      h("button", { type: "button", class: "guide-close", onclick: () => setGuideOpen(false) }, "Ocultar"),
    ),
    h("div", { class: "guide-bar", "aria-hidden": "true" },
      h("div", { class: "guide-bar-fill", style: `width:${info.percent}%` }),
    ),
    info.allDone
      ? h("div", { class: "guide-tip-box" },
          h("strong", {}, "¡Excelente! Completaste todos los pasos básicos"),
          h("p", {}, "Tu página ya tiene nombre, diseño, productos y contacto. Puedes publicarla o pedir cambios rápidos al asistente cuando quieras."),
        )
      : h("div", { class: "guide-tip-box" },
          h("strong", {}, `Siguiente paso: ${activeTask.title}`),
          h("p", {}, activeTask.tip),
        ),
    h("ul", { class: "guide-tasks" },
      ...info.tasks.map((t, idx) =>
        h("li", {},
          h("button", {
            type: "button",
            class: "guide-task-btn" + (t.done ? " done" : "") + (!info.allDone && activeTask && t.id === activeTask.id ? " active" : ""),
            onclick: () => jumpToTask(t),
          },
            h("span", { class: "guide-mark", "aria-hidden": "true" }, String(idx + 1)),
            h("span", { class: "guide-task-label" }, t.title),
          ),
        ),
      ),
    ),
    !info.allDone && activeTask
      ? h("div", { class: "guide-actions" },
          h("button", {
            type: "button",
            class: "btn-primary btn-sm",
            onclick: () => jumpToTask(activeTask),
          }, state.step === activeTask.step ? "Señalar dónde escribir" : `Ir al paso ${activeTask.step}`),
          h("button", {
            type: "button",
            class: "btn-secondary btn-sm",
            onclick: () => {
              const curIdx = info.tasks.findIndex((x) => x.id === activeTask.id);
              const next = info.tasks[(curIdx + 1) % info.tasks.length];
              if (next) jumpToTask(next);
            },
          }, "Siguiente consejo"),
        )
      : h("div", { class: "guide-actions" },
          h("button", { type: "button", class: "btn-primary btn-sm", onclick: () => setGuideOpen(false) }, "Cerrar guía"),
        ),
  );

  host.replaceChildren(card);
  applyGuideSpotlight();
}

function renderAll() {
  renderChrome();
  renderGuideOverlay();
  renderStep();
  applyGuideSpotlight();
  schedulePreview();
}

let sellerSkus = new Map();
async function hydrateExistingSite(siteId) {
  if (!siteId || !state.account?.token) return;
  try {
    const path = `/v1/sites/${encodeURIComponent(siteId)}?seller_skus=1`;
    let s;
    try {
      s = await api("GET", path);
    } catch (error) {
      if (!state.codiaAccount || ![401, 403, 404].includes(error.status)) throw error;
      // Solo se adopta la sesión de CoDIA si el servidor confirma esta tienda.
      s = await api("GET", path, undefined, state.codiaAccount.token);
      if (s?.id !== siteId) throw error;
      state.account = state.codiaAccount;
    }
    if (s?.id !== siteId) return false;
    sellerSkus = new Map(Object.entries(s.seller_skus || {}));
    state.siteId = s.id;
    state.slug = s.slug;
    state.published = s.status === "PUBLISHED";
    state.publishedUrl = state.published ? publishedStoreUrl(s.slug) : null;
    const sp = s.spec || {};
    state.publicLinks = Object.fromEntries(["website", "instagram", "facebook", "tiktok"]
      .filter(key => sp.contact?.[key]).map(key => [key, sp.contact[key]]));
    const cover = state.config.browser_demo ? sp.cover_url || "" : "";
    // La dirección se guarda junto con el horario («calle · horario»): se separa
    // sin corromper jamás una dirección que traiga «·» adentro.
    const { address, hours } = splitContactAddress(sp.contact?.address || "");
    // El país del WhatsApp se recupera de la lada ya guardada en el número.
    const waParts = splitWhatsAppNumber(sp.contact?.whatsapp, sp.contact?.whatsapp_country);
    state.draft = {
      ...state.draft,
      name: sp.name || state.draft.name,
      tagline: sp.tagline || state.draft.tagline,
      about: sp.about || state.draft.about,
      theme: sp.theme || state.draft.theme,
      accent: sp.accent || state.draft.accent,
      logo_url: sp.logo_url || state.draft.logo_url,
      cover_art: sp.cover_art || "",
      business_giro: sp.business_giro || "",
      cover_url: cover,
      // El recorte vive en la propia foto guardada (portada = asset hero del documento).
      framing: { logo: defaultPhotoFraming(), cover: defaultPhotoFraming() },
      contact: {
        whatsapp: waParts.local,
        whatsapp_country: waParts.country || WHATSAPP_DEFAULT_COUNTRY,
        address,
        delivery_zones: sp.contact?.delivery_zones || [],
        hours,
        email: sp.contact?.email || "",
        phone: sp.contact?.phone || "",
      },
      faq: Array.isArray(sp.faq) ? sp.faq : [],
      products: Array.isArray(s.products) ? s.products.map((p) => {
        const kind = p.kind === "SERVICE" ? "service" : "product";
        return {
          ...p,
          active: true,
          kind,
          ...(kind === "product" ? {
            stock_qty: p.stock_qty ?? null,
            condition: p.condition === "USED" ? "usado" : "nuevo",
          } : {}),
        };
      }) : [],
    };
    // Portada y promoción publicadas viven en el documento (hero_main), no en el spec.
    const doc = state.config.browser_demo ? null : await api("GET", `/v1/sites/${siteId}/document`).catch(() => null);
    state.customTemplate = Boolean(doc?.document?.template_id);
    const savedPad = doc?.document?.tokens?.["btn-pad"];
    state.draft.buttonSize = Object.keys(BUTTON_SIZE_OPTIONS).find(key => BUTTON_SIZE_OPTIONS[key].pad === savedPad) || "md";
    const hero = profileHeroFromDocument(doc);
    if (hero.coverUrl) state.draft.cover_url = hero.coverUrl;
    if (hero.promo) state.draft.promoBanner = hero.promo;
    // Catálogo del servidor = línea base: si Perfil no toca las fichas, no se reenvían.
    state.productsFingerprint = productsSyncFingerprint(state.draft.products);
    if (state.account?.providerId) {
      const pa = await api("GET", `/v1/providers/${state.account.providerId}/payout-account`).catch(() => null);
      // En la demo estática solo se acepta la cuenta ficticia fija; cualquier otra
      // respuesta (metadatos previos arrastrados) se descarta.
      if (pa?.configured && (!state.config.browser_demo || isDemoPayoutSummary(pa))) state.payoutSummary = pa;
    }
    return true;
  } catch (error) { state.loadError = error; return false; }
}

function selectEditSection(section) {
  // Cambiar de sección descarta el encuadre en curso (sin perder la foto actual).
  if (typeof state.profileCrop?.src === "string" && state.profileCrop.src.startsWith("blob:")) URL.revokeObjectURL(state.profileCrop.src);
  state.profileCrop = null;
  state.editSection = section;
  state.editingProductIdx = null;
  state.productDraft = null;
  state.productError = "";
  state.photoGuideOpen = false;
  state.photoInfoRole = null;
  try {
    const url = new URL(location.href);
    url.searchParams.set("seccion", state.editSection);
    history.replaceState(null, "", url);
  } catch {}
  renderAll();
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const codiaEntry = params.get("desde") === "codia";
  state.codiaWizard = codiaEntry && params.get("editar") !== "1";
  const resumeDraft = loadLocalState(params.get("site"), codiaEntry);
  const requested = STYLE_OPTIONS.find((style) => style.id === params.get("estilo"));
  if (requested && !params.has("site") && !params.has("editar")) {
    if (!resumeDraft && !state.siteId) {
      state.draft.theme = requested.id;
      const plate = params.get("arte");
      if (plate && Object.hasOwn(COVER_ART, plate)) state.draft.cover_art = plate;
      state.styleTouched = true;
    } else {
      toast("Conservamos tu borrador. Puedes cambiar el estilo en el paso 2.");
    }
  }
  const paramStep = Number(params.get("paso"));
  if (paramStep >= 1 && paramStep <= 4) state.step = paramStep;
  const paramSite = params.get("site");
  if (paramSite) state.siteId = paramSite;
  // Palanca de prueba de la alerta de festivos: «hol-hoy=YYYY-MM-DD» finge la
  // fecha de hoy para poder verificar la ventana sin esperar al festivo.
  const holHoy = params.get("hol-hoy") || "";
  if (/^(\d{4})-(\d{2})-(\d{2})$/.test(holHoy)) {
    const [hy, hm, hd] = holHoy.split("-").map(Number);
    const fakeToday = new Date(hy, hm - 1, hd);
    if (!Number.isNaN(fakeToday.getTime())) holidayToday = fakeToday;
  }
  state.editMode = params.get("editar") === "1";
  state.fromCodia = state.editMode && params.get("desde") === "codia";
  document.body.classList.toggle("from-codia", state.fromCodia);
  if (state.editMode) {
    const navigation = $("#edit-navigation");
    const backLink = $("#edit-back");
    if (navigation) navigation.hidden = false;
    if (backLink && paramSite && params.get("desde") === "codia") {
      const returnUrl = new URL("./descubre", import.meta.url);
      returnUrl.searchParams.set("tienda", paramSite);
      backLink.href = returnUrl;
    } else if (backLink && params.get("desde") === "negocio") {
      // Desde «Mi negocio» (la app): se vuelve al panel de la app, nunca a descubre.
      backLink.href = new URL("./", import.meta.url).pathname;
    } else if (backLink) {
      backLink.addEventListener("click", (event) => {
        if (!document.referrer || new URL(document.referrer).origin !== location.origin) return;
        event.preventDefault();
        history.back();
      });
    }
  }
  const paramSection = String(params.get("seccion") || "");
  // Compat: los enlaces existentes (app.js, CoDIA) todavía traen «fotos».
  if (paramSection === "fotos") state.editSection = "perfil";
  else if (state.fromCodia && paramSection === "contacto") state.editSection = "contacto";
  else if (["perfil", "productos", "cobro"].includes(paramSection)) state.editSection = paramSection;
  if (state.editMode) state.guideOpen = false;

  // Getting started overlay: open by default for brand-new users unless dismissed or ?autostart=1 / ?guia=0
  try {
    const savedGuide = localStorage.getItem(FACIL_GUIDE_KEY);
    if (savedGuide === "dismissed") state.guideOpen = false;
    else if (window.matchMedia("(max-width: 980px)").matches && savedGuide !== "open") state.guideOpen = false;
  } catch {}
  if (params.get("autostart") === "1" || params.get("guia") === "0") {
    state.guideOpen = false;
  } else if (params.get("guia") === "1" && !state.editMode) {
    state.guideOpen = true;
  }

  try {
    state.config = await api("GET", "/v1/config", undefined, null);
  } catch {}

  // Privacidad de la demo estática: descarta metadatos bancarios previos (titular,
  // terminación CLABE, ID Pey) que el borrador local haya arrastrado de versiones
  // anteriores y reescribe ya el borrador limpio. Cuentas, tiendas y pedidos se
  // conservan; el simulador guarda lo suyo en su propia clave de localStorage.
  if (state.config.browser_demo && state.payoutSummary && !isDemoPayoutSummary(state.payoutSummary)) {
    state.payoutSummary = null;
    state.payoutInput = { clabe: "", peyAccountId: "", holderName: "" };
    saveLocalState();
  }

  // Pages storefronts are backed by this browser's local demo data, so rebuild
  // any saved URL using the shim route rather than the production /s/ route.
  if (state.config.browser_demo && state.published && state.slug) {
    state.publishedUrl = publishedStoreUrl(state.slug);
  }

  // Modo edición sin ?site=: con la sesión de /entrar se adopta el sitio de ESA
  // cuenta si tiene exactamente uno. Con varios sitios no se adivina (jamás se
  // mezclan dos tiendas): se entra desde la tienda correcta («Mi negocio»).
  if (state.editMode && !state.siteId && state.account?.token) {
    try {
      const mine = await api("GET", "/v1/sites");
      if (Array.isArray(mine) && mine.length === 1 && mine[0]?.id) state.siteId = String(mine[0].id);
    } catch {}
  }
  const localProducts = resumeDraft && state.fromCodia ? state.draft.products : [];
  const loaded = state.siteId && state.account?.token && await hydrateExistingSite(state.siteId);
  if (codiaEntry && paramSite && !loaded) {
    const message = !state.account?.token || [401,403,404].includes(state.loadError?.status)
      ? "Abre Mi negocio con la cuenta que creó esta tienda y selecciona la tienda correcta."
      : "No se pudo cargar la tienda. Reintenta cuando el servidor esté disponible.";
    $("#workspace").replaceChildren(h("section", { class: "step-container", role: "alert" },
      h("p", {}, message), h("a", { class: "btn-primary", href: "/" }, "Mi negocio"),
      h("button", { class: "btn-secondary", onclick: () => location.reload() }, "Reintentar")));
    return;
  }
  if (loaded && localProducts?.length && !state.draft.products.length) {
    if (window.confirm("Hay fichas guardadas solo en este navegador para esta tienda. ¿Quieres recuperarlas en Producto/Servicio para revisarlas antes de publicar?")) {
      state.draft.products = localProducts;
      state.editSection = "productos";
      saveLocalState();
    }
  } else if (loaded) saveLocalState();
  if (!loaded && state.editMode) {
    toast("Abre la edición desde tu tienda para cargar sus datos.");
  }

  previousVisual = visualFields();

  if (state.editMode) {
    const link = $("#studio-link");
    const visual = h("a", { id: "visual-editor-link", class: "text-action" }, "Editor visual");
    $(".meta-info").after(visual);
    link.textContent = "Edita tu página con CoDiA";
    link.className = "btn-secondary top-cta codia-link";
    $("#edit-publish-btn").before(link);
    const openStudio = async (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const target = event.currentTarget.href;
      if (!state.siteId || !state.account?.token) return toast("Abre la edición desde tu tienda para entrar a Studio.");
      if (state.publishing) return toast("Espera a que termine la publicación.");
      if (wizardBatchKind || state.editingProductIdx !== null) return toast("Guarda o cancela la edición del catálogo antes de abrir Studio.");
      if (state.payoutInput.clabe || state.payoutInput.peyAccountId) return toast("Guarda o borra los datos pendientes de Cobro antes de abrir Studio.");
      // Finish pending edits without publishing or rewriting a store just to navigate.
      await syncQueue;
      if (syncTimer !== null || state.syncStatus === "error") {
        await syncToServer({ createIfMissing: false });
      }
      if (state.syncStatus !== "saved" || syncTimer !== null) {
        return toast("Aún hay cambios sin guardar. Vuelve a intentar abrir Studio.");
      }
      saveLocalState();
      location.assign(target);
    };
    link.addEventListener("click", openStudio);
    visual.addEventListener("click", openStudio);
  }

  // Enter the next panel at its heading, even from the bottom of a long form.
  if (!state.editMode && state.step > 1 && computePublishChecklist(state.draft).items.some(
    item => (item.id === "whatsapp" || item.id === "email") && !item.done
  )) state.step = 1;

  const goToStep = (step) => {
    if (!canLeaveContact(step)) return;
    if (step > 3 && wizardBatchKind) {
      toast("Guarda o cancela el lote antes de continuar.");
      return;
    }
    if (step > 3 && state.editingProductIdx !== null) {
      const form = $(".product-form");
      if (form?.reportValidity()) toast("Guarda o cancela la ficha antes de continuar.");
      return;
    }
    state.step = step;
    renderAll();
    $(".step-head h1")?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };

  // Wire navigation events
  $("#step-nav")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest("[data-edit-section]");
    if (editBtn && state.editMode) {
      if (wizardBatchKind || state.editingProductIdx !== null) {
        toast("Guarda o cancela la publicación antes de cambiar de sección.");
        $(".product-form")?.reportValidity();
        return;
      }
      selectEditSection(editBtn.dataset.editSection);
      return;
    }
    const stepBtn = e.target.closest(".step-link");
    if (stepBtn && !state.editMode && stepBtn.dataset.step) {
      goToStep(Number(stepBtn.dataset.step));
    }
  });
  $("#prev-btn")?.addEventListener("click", () => {
    if (!state.editMode && state.step > 1) goToStep(state.step - 1);
  });
  $("#next-btn")?.addEventListener("click", () => {
    if (!state.editMode && state.step < 4) goToStep(state.step + 1);
  });
  $("#top-publish-cta")?.addEventListener("click", () => {
    if (state.editMode) {
      if (!state.published || !state.publishedUrl) {
        if (state.editingProductIdx !== null || wizardBatchKind) return toast("Guarda o cancela la ficha antes de continuar.");
        selectEditSection(state.draft.products.some(p => p.active !== false) ? "perfil" : "productos");
        toast("Tu tienda está en borrador. Agrega tu catálogo y publica desde Perfil.");
        return;
      }
      const target = state.publishedUrl;
      window.open(target, "_blank", "noopener");
      return;
    }
    if (state.published && state.publishedUrl) { window.open(state.publishedUrl, "_blank", "noopener"); return; }
    goToStep(4);
  });
  $("#edit-publish-btn")?.addEventListener("click", publishStoreNow);
  $("#guide-toggle-btn")?.addEventListener("click", () => {
    setGuideOpen(!state.guideOpen);
  });
  $("#undo-btn")?.addEventListener("click", undoLastChange);

  for (const b of $$(".seg-btn")) {
    b.addEventListener("click", () => {
      state.viewport = b.dataset.vp;
      renderChrome();
    });
  }

  $("#mobile-preview-btn")?.addEventListener("click", () => {
    $("#preview-col")?.classList.add("open");
  });
  $("#close-preview-btn")?.addEventListener("click", () => {
    $("#preview-col")?.classList.remove("open");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (state.publishConfirmOpen) { state.publishConfirmOpen = false; renderAll(); }
    else $("#preview-col")?.classList.remove("open");
  });

  renderAll();
  if (state.codiaWizard && state.step === 1) {
    requestAnimationFrame(() => {
      const target = document.querySelector(".business-contact input:invalid") || $("#f-wa");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center", behavior: "instant" });
    });
  }
}

boot();
