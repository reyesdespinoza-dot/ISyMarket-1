// ISyMarket store page: /tienda/<slug> and /pedido/<order id>.
// Every server value is inserted as text or a validated attribute; no innerHTML anywhere.
// The buyer is on a phone and the merchant is not technical: states are never faked.

const $ = (s) => document.querySelector(s);
const main = $("#shop");
const directoryHref = new URL("./#comprar", import.meta.url).href;
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
const icon = (name) => h("span", { class: "i i-" + name, "aria-hidden": "true" });
const mxn = (c) => (c / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " MXN";
/** Hackatón §9: radio de «De vecinito» en texto legible (metros o kilómetros). */
const vecinitoRadiusKm = (cat) => { const m = Number(cat.vecinito?.radius_m) || 0; return m >= 1000 ? `${(m / 1000).toLocaleString("es-MX")} km a la redonda` : `${m} m a la redonda`; };
const folio = (id) => String(id || "").slice(-8).toUpperCase();

let toastTimer = null;
function toast(msg, error = false) {
  const t = $("#toast");
  if (!t) return;
  if (toastTimer) clearTimeout(toastTimer);
  t.replaceChildren(...(error ? [icon("alert"), document.createTextNode(" " + msg)] : [document.createTextNode(msg)]));
  t.classList.toggle("error", error);
  t.classList.add("show");
  toastTimer = setTimeout(() => { t.classList.remove("show"); t.classList.remove("error"); }, 5000);
}
function tokenFor(id) { try { return localStorage.getItem("ism.order." + id) || ""; } catch { return ""; } }
function saveToken(id, token) { try { localStorage.setItem("ism.order." + id, token); } catch {} }

async function api(method, path, body, orderId) {
  const headers = { "content-type": "application/json" };
  const token = orderId ? tokenFor(orderId) : "";
  if (token) headers["x-order-token"] = token;
  const r = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j.error?.message || r.statusText || "No se pudo completar la solicitud");
    err.status = r.status;
    err.code = j.error?.code;
    throw err;
  }
  return j;
}
const safe = (fn) => async (e) => { e?.preventDefault?.(); try { await fn(e); } catch (err) { if (!err?.silent) toast(err?.message || "No se pudo completar la acción.", true); } };
const setBusy = (button, busy) => { button.disabled = busy; button.setAttribute("aria-busy", busy ? "true" : "false"); };
const validSiteUrl = (value) => { if (!value) return ""; try { const u = new URL(value, location.href); return ["http:", "https:"].includes(u.protocol) ? u.toString() : ""; } catch { return ""; } };
const catalogMediaSrc = path => globalThis.isymarketDemoMediaUrl?.(path) ?? path;
const validRemoteImage = (value) => typeof value === "string" && /^(\/media\/|https?:\/\/)/.test(value) ? catalogMediaSrc(value) : "";
/** Video del producto: sólo /media/ propio con el patrón exacto <id>.mp4|.webm; una URL externa jamás pasa. */
const validLocalVideo = (value) => typeof value === "string" && /^\/media\/med_[A-Za-z0-9_-]{8,40}\.(mp4|webm)$/.test(value) ? catalogMediaSrc(value) : "";
const validQrImage = (value) => typeof value === "string" && /^(\/media\/|https?:\/\/|data:image\/(png|webp|svg\+xml);base64,[A-Za-z0-9+/=]+)$/.test(value) ? value : "";

/* ---------- Galería de fotos del producto: accesible, amplia, sin afectar carrito ni video ----------
   p.image_urls: array ordenado de hasta 10 fotos cuya PRIMERA es p.image_url (compatibilidad
   con el modelo previo: sin image_urls se conserva la foto única y su fallback «.ph»).
   Cada URL pasa validRemoteImage sin excepciones: la galería nunca debilita la validación. */
const productPhotos = (p) => {
  const first = validRemoteImage(p.image_url);
  const extras = Array.isArray(p.image_urls) ? p.image_urls : [];
  const srcs = first ? [first, ...extras] : [...extras];
  const seen = new Set();
  const out = [];
  for (const url of srcs) {
    const src = validRemoteImage(url);
    if (src && !seen.has(src)) { seen.add(src); out.push(src); }
    if (out.length === 10) break;
  }
  return out;
};
function openPhotoGallery(photos, name, opener) {
  const n = Array.isArray(photos) ? photos.length : 0;
  if (!n) return;
  let i = 0;
  const big = h("img", { class: "gallery-img", alt: name, referrerpolicy: "no-referrer" });
  const count = h("span", { class: "gallery-count", "aria-live": "polite" });
  const prev = h("button", { type: "button", class: "gallery-prev", "aria-label": "Foto anterior", onclick: () => show(i - 1) }, "‹");
  const next = h("button", { type: "button", class: "gallery-next", "aria-label": "Foto siguiente", onclick: () => show(i + 1) }, "›");
  const close = h("button", { type: "button", class: "gallery-close", "aria-label": "Cerrar galería de fotos", onclick: () => dlg.close() }, "✕");
  const thumbs = n > 1 ? h("div", { class: "gallery-thumbs" }, ...photos.map((src, j) =>
    h("button", { type: "button", class: "gallery-thumb", "aria-label": `Ver foto ${j + 1} de ${n}`, onclick: () => show(j) },
      h("img", { src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })))) : null;
  const thumbBtns = thumbs ? [...thumbs.children] : [];
  const stage = h("div", { class: "gallery-stage" }, big, n > 1 ? prev : null, n > 1 ? next : null);
  const dlg = h("dialog", { class: "gallery", "aria-label": `Fotos de ${name}` },
    h("div", { class: "gallery-head" }, count, close), stage, thumbs);
  const show = (idx) => {
    i = Math.max(0, Math.min(n - 1, idx));
    big.src = photos[i];
    big.alt = `${name}, foto ${i + 1} de ${n}`;
    count.textContent = `${i + 1} de ${n}`;
    if (n > 1) { prev.disabled = i === 0; next.disabled = i === n - 1; }
    thumbBtns.forEach((b, j) => b.setAttribute("aria-current", j === i ? "true" : "false"));
  };
  // Flechas ← → navegan; Escape cierra (cancel nativo del dialog modal).
  dlg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); show(i - 1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); show(i + 1); }
  });
  // Swipe horizontal sobre la foto (≈40 px); el desplazamiento vertical sigue siendo del usuario.
  let swipeX = null;
  stage.addEventListener("pointerdown", (e) => { swipeX = e.clientX; });
  stage.addEventListener("pointerup", (e) => {
    if (swipeX == null) return;
    const dx = e.clientX - swipeX; swipeX = null;
    if (dx <= -40) show(i + 1); else if (dx >= 40) show(i - 1);
  });
  // Cierre claro: botón ✕, Esc y clic en el backdrop; el foco vuelve a la imagen que abrió.
  dlg.addEventListener("close", () => { dlg.remove(); opener?.focus?.(); });
  show(0);
  document.body.appendChild(dlg);
  dlg.showModal(); // modal nativo: foco atrapado y fondo inerte; sin tocar carrito ni video.
  close.focus();
}

let config = { payments_mode: "off" };
const PROMISE = "Pagas desde tu banco y Pey confirma el pago. ISyMarket no recibe ni guarda tu dinero.";
/** Cobro simulado (modo fixture, demo estática de Pages): ninguna promesa de pago bancario
 *  real; el texto deja claro que ningún banco cobra ni mueve dinero. */
const PROMISE_SIM = "Modo prueba: el cobro se simula aquí. Ningún banco cobra ni mueve dinero real.";
const promiseText = (order) => {
  const live = order?.payment ? order.payment.live === true : config.payments_mode !== "fixture";
  return live ? PROMISE : PROMISE_SIM;
};

/* ---------- borrador del carrito (por negocio) ------------------------------------------
   Volver de /pedido a /tienda para corregir debe encontrar la selección intacta: productos,
   cantidades, variante y chesco. Guardar o restaurar el borrador NUNCA crea un pedido ni un
   cobro: eso sigue siendo exclusivo del botón «Pedir y pagar». El borrador se limpia cuando
   el pedido ya no está abierto (pagado o cancelado): un pedido confirmado no se re-edita. */
const cartDraftKey = (slug) => "ism.cart." + slug;
const lastOrderKey = (slug) => "ism.lastOrder." + slug;
function loadCartDraft(slug) {
  try {
    const d = JSON.parse(localStorage.getItem(cartDraftKey(slug)) || "null");
    return d && typeof d === "object" ? d : null;
  } catch { return null; }
}
function saveCartDraft(slug, d) { try { localStorage.setItem(cartDraftKey(slug), JSON.stringify(d)); } catch {} }
function clearCartDraft(slug) {
  try { localStorage.removeItem(cartDraftKey(slug)); } catch {}
  try { sessionStorage.removeItem(lastOrderKey(slug)); } catch {}
}

/* ---------- corrección del pedido pendiente de esta pestaña --------------------------------
   La demo estática de Pages corre sin servidor: el pedido vive en este navegador. Al volver
   del resumen para corregir el carrito, «Pedir y pagar» actualiza ESE mismo pedido en lugar
   de crear otro. sólo aplica al pedido de esta misma sesión (pestaña) cuyo token vive en
   este navegador, que sigue abierto y SIN ningún cobro iniciado. Pedidos pagados,
   cancelados, ajenos (otra tienda u otro navegador) o con un cobro ya generado nunca se
   editan: en esos casos se conserva el flujo de siempre y se crea un pedido nuevo. */
const isPagesDemo = typeof window.isymarketDemoStoreUrl === "function";
const openOrderInThisSession = async (slug) => {
  let id = "";
  try { id = sessionStorage.getItem(lastOrderKey(slug)) || ""; } catch { return null; }
  if (!id || !tokenFor(id)) return null;
  let o = null;
  try { o = await api("GET", `/v1/orders/${encodeURIComponent(id)}`, null, id); } catch { return null; }
  if (!o || o.store?.slug !== slug || o.status !== "OPEN") return null;
  return o;
};
const orderEditableInThisSession = async (slug) => {
  if (!isPagesDemo) return null;
  const o = await openOrderInThisSession(slug);
  if (!o || o.payment || (o.payments || []).length || (o.paid_cents || 0) > 0) return null;
  return o.id;
};

/* ---------- shared chrome ---------------------------------------------------------------- */

function setBack(href, label, iconName) {
  const a = $("#back-link");
  if (!a) return;
  const menu = $("#menu-link");
  if (menu) menu.hidden = href === "/"; // «Atrás» ya lleva a la portada: no duplicar el menú
  if (!href) { a.hidden = true; if (menu) menu.hidden = false; return; }
  a.hidden = false;
  a.href = href;
  a.title = label;
  const i = a.querySelector(".i");
  if (i) i.className = "i i-" + iconName;
  const l = $("#back-label");
  if (l) l.textContent = label;
}


function setTitle(el, text) {
  const a = $("#site-link");
  if (!a) return;
  a.textContent = text;
  if (el) a.href = el; else a.removeAttribute("href");
}

function applyMode() {
  const b = $("#mode-banner");
  if (!b) return;
  if (config.payments_mode === "fixture") {
    b.hidden = false;
    b.className = "";
    b.textContent = "Modo prueba: este pago es simulado";
  } else if (config.payments_mode === "off") {
    b.hidden = false;
    b.className = "off";
    b.textContent = "Los cobros están desactivados en esta tienda";
  } else {
    b.hidden = true;
    b.textContent = "";
  }
}

/* ---------- states: never a blank page, never a fake success ----------------------------- */

function stateView({ heading, body, hint, actions = [] }) {
  return h("div", { class: "state-block" },
    h("h2", {}, heading),
    ...body.map((p) => h("p", {}, p)),
    hint ? h("p", { class: "state-hint" }, hint) : null,
    actions.length ? h("div", { class: "state-actions" }, ...actions) : null);
}

function notFoundState() {
  document.title = "Página no encontrada · ISyMarket";
  setTitle(null, "Tienda");
  setBack(null);
  const sub = $("#shop-sub");
  if (sub) sub.textContent = "Esta dirección no abre ninguna tienda.";
  main.replaceChildren(stateView({
    heading: "Página no encontrada",
    body: [
      "Este enlace no corresponde a una tienda publicada. Puede estar mal escrito, o el negocio todavía no la publicó.",
    ],
    hint: "Si el enlace te lo mandó un negocio, pídele que te comparta el suyo de nuevo.",
    actions: [
      h("a", { class: "btn primary", href: "/" }, "Ir a ISyMarket"),
      h("button", { type: "button", class: "ghost", onclick: () => location.reload() }, "Volver a intentar"),
    ],
  }));
  finish();
}

function errorState(isOrder) {
  main.replaceChildren(stateView({
    heading: isOrder ? "No pudimos consultar tu pedido" : "No pudimos cargar la tienda",
    body: ["Revisa tu conexión y vuelve a intentar. Si el problema sigue, avísale al negocio."],
    actions: [h("button", { type: "button", class: "primary", onclick: () => location.reload() }, "Reintentar")],
  }));
  finish();
}

function finish() { main.setAttribute("aria-busy", "false"); }

function orderSkeleton() {
  return h("div", { "aria-hidden": "true" },
    h("p", { class: "skel sk-pill" }),
    h("div", { class: "pay-facts sk-block" },
      h("span", { class: "skel line" }),
      h("span", { class: "skel line big" }),
      h("span", { class: "skel line sm" })),
    h("div", { class: "skel lines-sk" }),
    h("span", { class: "skel sk-cta wide" }));
}

/* ---------- store ----------------------------------------------------------------------- */

function variantKey(sku, variant) {
  if (!variant || !Object.keys(variant).length) return sku;
  return sku + "::" + JSON.stringify(Object.entries(variant).sort(([a], [b]) => a < b ? -1 : 1));
}
function formatVariant(variant) { return variant && Object.keys(variant).length ? Object.entries(variant).map(([k, v]) => `${k}: ${v}`).join(", ") : ""; }
function fieldError(input, message, id) {
  let error = document.getElementById(id);
  if (!error) { error = h("p", { id, class: "field-error" }); input.insertAdjacentElement("afterend", error); }
  error.textContent = message;
  input.classList.add("is-invalid"); input.setAttribute("aria-invalid", "true"); input.setAttribute("aria-describedby", id);
}
function clearFieldError(input, id) {
  input.classList.remove("is-invalid"); input.removeAttribute("aria-invalid"); input.removeAttribute("aria-describedby");
  document.getElementById(id)?.remove();
}

// Pages has no separate /s/<slug> document for browser-created stores.
async function addStoreCover({ storefront, name }) {
  const title = $(".shop-title"), sub = $("#shop-sub");
  if (!title || !sub) return;
  const theme = ["technical-dark", "editorial-luxury"].includes(storefront.theme) ? storefront.theme : "clean-commerce";
  const custom = storefront.cover_url || "";
  const src = /^data:image\/(?:png|jpe?g|webp);base64,/i.test(custom) ? custom : validRemoteImage(custom);
  const { paperPrint, marketCoverUrl } = await import("./escaparate.js");
  const cover = h("div", { class: "shop-cover", "data-theme": theme });
  title.before(cover);
  cover.append(h("div", { class: "shop-copy" }, title, sub),
    h("img", { alt: "", referrerpolicy: "no-referrer", src: src || marketCoverUrl(storefront.cover_art) || "data:image/svg+xml;charset=utf-8," + encodeURIComponent(paperPrint(theme, name, storefront.cover_art)) }));
}

function shopContact(contact) {
  if (!contact) return null;
  const links = [];
  const phone = /^\+?\d{10,13}$/;
  if (phone.test(contact.phone)) links.push(h("a", { href: "tel:" + contact.phone }, contact.phone));
  if (phone.test(contact.whatsapp)) {
    const digits = contact.whatsapp.replace(/^\+/, "");
    links.push(h("a", { href: "https://wa.me/" + (digits.length === 10 ? "52" : "") + digits, rel: "noopener noreferrer" }, "WhatsApp"));
  }
  if (contact.email && /^[^\s@]+@[^\s@]+$/.test(contact.email)) {
    links.push(h("a", { href: "mailto:" + encodeURIComponent(contact.email).replace("%40", "@") }, contact.email));
  }
  if (contact.address) links.push(h("span", {}, contact.address));
  return links.length ? h("section", { class: "shop-links", id: "contacto" }, h("strong", {}, "Contacto"), ...links) : null;
}

async function sellerAccess(slug, host) {
  if (isPagesDemo) return;
  try {
    const handle = localStorage.getItem("ism.current");
    const token = (handle && JSON.parse(localStorage.getItem("ism.accounts") || "{}")[handle]?.token)
      || JSON.parse(localStorage.getItem("ism.studio.v1") || "null")?.account?.token;
    if (!token) return;
    const response = await fetch("/v1/sites", { headers: { authorization: "Bearer " + token }, cache: "no-store" });
    if (!response.ok) return;
    const site = (await response.json()).find(s => s.slug === slug);
    if (!site || !host.isConnected) return;
    const edit = (section, label) => h("a", {
      href: "/facil?" + new URLSearchParams({ site: site.id, editar: "1", desde: "codia", seccion: section })
    }, label);
    host.append(h("nav", { class: "shop-links", "aria-label": "Administrar mi tienda" },
      h("strong", {}, "Mi tienda"), edit("productos", "Productos y servicios"),
      edit("contacto", "Contacto público"), edit("cobro", "Cobros"), edit("perfil", "Editar y publicar"),
      h("a", { href: "/#pedidos/" + encodeURIComponent(site.id) }, "Caja y pedidos")));
  } catch { /* La compra pública funciona también sin sesión. */ }
}

async function store(slug) {
  const cat = await api("GET", `/v1/public/stores/${encodeURIComponent(slug)}`);
  const products = cat.products || [];
  const siteUrl = validSiteUrl(cat.site_url);
  document.title = cat.name + " · Pedido";
  setTitle(siteUrl || null, cat.name);
  setBack(directoryHref, "Atrás", "back");
  const sub = $("#shop-sub");
  if (sub) sub.textContent = cat.tagline || "Haz tu pedido y paga con CoDi";
  // Portada y avatar de la versión publicada (nunca del borrador): la portada como
  // banda ancha y el logo encima; sin fotos no se dibuja nada inventado.
  const brand = $("#shop-brand");
  if (brand) {
    const logo = validRemoteImage(cat.logo_url);
    const cover = validRemoteImage(cat.cover_url);
    const kids = [];
    if (cover) kids.push(h("img", { class: "shop-cover", src: cover, alt: "", referrerpolicy: "no-referrer" }));
    if (logo) kids.push(h("img", { class: "shop-avatar" + (cover ? " over" : " solo"), src: logo, alt: "", referrerpolicy: "no-referrer" }));
    brand.replaceChildren(...kids);
    brand.classList.toggle("overhang", Boolean(cover) && Boolean(logo));
    brand.hidden = kids.length === 0;
  }
  if (cat.storefront && !cat.cover_url) addStoreCover(cat).catch(() => {});

  const want = new URLSearchParams(location.search).get("sku");
  const cart = new Map();
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const defaultVariant = (p) => { if (!p.variants?.length) return undefined; const v = {}; for (const g of p.variants) v[g.label] = g.options[0]; return v; };

  // Restaurar el borrador de este negocio: sólo lo que sigue en el catálogo, cantidades
  // válidas y variantes vigentes; los precios siempre son los actuales, nunca los guardados.
  const preview = isPagesDemo && cat.catalog_preview;
  const draft = preview ? null : loadCartDraft(slug);
  if (draft && Array.isArray(draft.items)) {
    for (const it of draft.items) {
      const p = bySku.get(String(it?.sku || ""));
      const qty = Math.floor(Number(it?.qty));
      if (!p || !Number.isFinite(qty) || qty < 1) continue;
      let variant = defaultVariant(p);
      if (it.variant && typeof it.variant === "object" && p.variants?.length) {
        const v = {};
        for (const g of p.variants) { const val = String(it.variant[g.label] ?? ""); if (g.options.includes(val)) v[g.label] = val; }
        variant = Object.keys(v).length ? v : variant;
      }
      cart.set(variantKey(p.sku, variant), { sku: p.sku, product: p, qty: Math.min(99, qty), ...(variant ? { variant: { ...variant } } : {}) });
    }
  }
  if (want && bySku.has(want)) { const p = bySku.get(want); const v = defaultVariant(p); const k = variantKey(p.sku, v); const cur = cart.get(k); cart.set(k, { sku: p.sku, product: p, qty: Math.min(99, (cur?.qty || 0) + 1), ...(v ? { variant: { ...v } } : {}) }); }
  const shipping = cat.shipping || null;
  let deliveryMode = shipping?.delivery_enabled && draft?.delivery?.mode === "DELIVERY" ? "DELIVERY" : "PICKUP";

  const addrInput = h("input", { type: "text", placeholder: "Calle, número, colonia y referencias", maxlength: "240", autocomplete: "street-address", id: "delivery-address" });
  const deliveryWarn = h("p", { class: "delivery-note", hidden: true });
  const pickupBtn = h("button", { type: "button", "aria-pressed": "true" }, "Recoger en tienda");
  const deliveryBtn = h("button", { type: "button", "aria-pressed": "false" }, "Envío a domicilio");
  const addrWrap = h("div", { hidden: true }, h("label", { for: "delivery-address" }, "Dirección de entrega"), addrInput);
  const subLine = h("small", {});
  const total = h("strong", {}, mxn(0));
  const go = h("button", { class: "primary", disabled: true, type: "button" }, "Pedir y pagar");

  // ---------- Hackatón §10 «¿Para el chesco?» — gratificación voluntaria ----------
  // ◉ «¡Sí, para el chesco!» (sin importe al elegirlo) + «¿Cuánto?» con placeholder
  // translúcido y MXN a la derecha · ○ «Sin gratificación». Numérico ≥ 0, hasta 2
  // decimales, sin mínimos, sin sugerencias, sin precarga; vacío = 0; total en vivo.
  const tipField = h("input", { id: "tip-amount", class: "tip-amount", type: "text", inputmode: "decimal", placeholder: "¿Cuánto?", "aria-label": "Cantidad para el chesco en pesos", maxlength: "9", disabled: true });
  const tipYes = h("input", { type: "radio", name: "chesco", id: "chesco-yes" });
  const tipNo = h("input", { type: "radio", name: "chesco", id: "chesco-no", checked: true });
  const tipHowWrap = h("div", { class: "tip-how", hidden: true }, h("label", { for: "tip-amount" }, "¿Cuánto?"), h("div", { class: "tip-affix" }, tipField, h("span", { class: "tip-mxn", "aria-hidden": "true" }, "MXN")));
  const chesco = h("fieldset", { class: "chesco" },
    h("legend", {}, "¿Para el chesco? (opcional)"),
    h("label", { class: "tip-opt" }, tipYes, h("span", {}, "¡Sí, para el chesco!")),
    tipHowWrap,
    h("label", { class: "tip-opt" }, tipNo, h("span", {}, "Sin gratificación")));
  const tipCentsNow = () => {
    if (!tipYes.checked) return 0;
    const raw = tipField.value.trim().replace(",", ".");
    if (raw === "") return 0; // vacío = 0
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(raw)) return NaN; // ≥ 0, hasta 2 decimales
    return Math.round(Number(raw) * 100);
  };
  const tipOk = () => { const c = tipCentsNow(); return Number.isInteger(c) && c >= 0; };
  // Borrador al día tras cada cambio del comprador (carrito, chesco, entrega).
  const saveDraftNow = () => {
    const d = {
      items: [...cart.values()].map((it) => ({ sku: it.sku, qty: it.qty, ...(it.variant ? { variant: { ...it.variant } } : {}) })),
      tip: { enabled: tipYes.checked, cents: tipOk() ? tipCentsNow() : 0 },
      savedAt: Date.now(),
    };
    if (shipping?.delivery_enabled) d.delivery = { mode: deliveryMode, address: addrInput.value.slice(0, 240) };
    saveCartDraft(slug, d);
  };
  tipYes.addEventListener("change", () => { if (tipYes.checked) { tipHowWrap.hidden = false; tipField.disabled = false; tipField.focus(); } saveDraftNow(); refresh(); });
  tipNo.addEventListener("change", () => { if (tipNo.checked) { tipHowWrap.hidden = true; tipField.disabled = true; } saveDraftNow(); refresh(); });

  const deliveryLabel = (shipCents) => {
    if (!shipping?.delivery_enabled || deliveryMode !== "DELIVERY") return "Recoger en tienda";
    return shipCents ? `Envío ${mxn(shipCents)}` : "Envío gratis";
  };
  const refresh = () => {
    let subtotal = 0, count = 0, hasNonShippable = false;
    for (const item of cart.values()) { subtotal += item.qty * item.product.price_cents; count += item.qty; if (item.product.shippable === false) hasNonShippable = true; }
    if (shipping?.delivery_enabled) {
      if (hasNonShippable && deliveryMode === "DELIVERY") deliveryMode = "PICKUP";
      deliveryBtn.disabled = hasNonShippable;
      pickupBtn.setAttribute("aria-pressed", String(deliveryMode === "PICKUP")); deliveryBtn.setAttribute("aria-pressed", String(deliveryMode === "DELIVERY"));
      addrWrap.hidden = deliveryMode !== "DELIVERY";
      deliveryWarn.hidden = !(hasNonShippable || shipping.notes);
      deliveryWarn.textContent = hasNonShippable ? "Tu carrito incluye productos que solo se recogen en tienda." : (shipping.notes || "");
    }
    const shipCents = shipping?.delivery_enabled && deliveryMode === "DELIVERY" && subtotal > 0 ? (shipping.free_over_cents != null && subtotal >= shipping.free_over_cents ? 0 : (shipping.flat_fee_cents || 0)) : 0;
    // §10: total en vivo — el chesco se suma al vuelo; vacío cuenta como 0.
    const tip = tipCentsNow();
    total.textContent = mxn(subtotal + shipCents + (Number.isInteger(tip) ? tip : 0));
    subLine.textContent = count
      ? `${count} artículo${count === 1 ? "" : "s"} · ${deliveryLabel(shipCents)}`
      : "Elige un producto del catálogo para pagar.";
    go.disabled = subtotal === 0 || !tipOk();
  };
  tipField.addEventListener("input", () => { saveDraftNow(); refresh(); });
  addrInput.addEventListener("input", saveDraftNow);
  pickupBtn.addEventListener("click", () => { deliveryMode = "PICKUP"; saveDraftNow(); refresh(); });
  deliveryBtn.addEventListener("click", () => { if (!deliveryBtn.disabled) { deliveryMode = "DELIVERY"; saveDraftNow(); refresh(); } });

  const rows = products.map((p) => {
    const restored = [...cart.values()].find((it) => it.sku === p.sku);
    const selected = restored?.variant ? { ...restored.variant } : defaultVariant(p);
    const currentKey = () => variantKey(p.sku, selected);
    const out = h("output", {}, String(cart.get(currentKey())?.qty || 0));
    const sync = () => { const qty = cart.get(currentKey())?.qty || 0; out.textContent = String(qty); minus.disabled = qty <= 0; plus.disabled = qty >= 99; };
    const set = (d) => { const k = currentKey(), cur = cart.get(k)?.qty || 0, n = Math.max(0, Math.min(99, cur + d)); if (n) cart.set(k, { sku: p.sku, product: p, qty: n, ...(selected ? { variant: { ...selected } } : {}) }); else cart.delete(k); sync(); refresh(); saveDraftNow(); };
    // Foto(s) del producto: al tocar la imagen se abre la galería (dialog). El recuento
    // discreto sólo aparece cuando hay más de una foto; sin imágenes válidas, el
    // placeholder «.ph» se conserva tal cual. Precio y controles del carrito: intactos.
    const photos = productPhotos(p);
    const img = photos.length
      ? h("button", { type: "button", class: "prod-photo", "aria-haspopup": "dialog", "aria-label": `Ver ${photos.length > 1 ? photos.length + " fotos" : "la foto"} de ${p.name}`, onclick: (e) => openPhotoGallery(photos, p.name, e.currentTarget) },
          h("img", { src: photos[0], alt: "", loading: "lazy", referrerpolicy: "no-referrer" }),
          photos.length > 1 ? h("span", { class: "prod-photo-count", "aria-hidden": "true" }, String(photos.length)) : null)
      : h("div", { class: "ph", "aria-hidden": "true" }, p.name.slice(0, 1));
    const meta = [h("b", {}, p.name), p.description || p.category ? h("small", {}, p.description || p.category) : null, h("span", {}, mxn(p.price_cents))];
    if (p.shippable === false && !(p.kind === "SERVICE" && p.delivery_options?.length)) meta.push(h("span", { class: "badge-pickup" }, "Solo en tienda"));
    // Subcategoría informativa (máx. 40) y formas de entrega acordables (HOME | MEET),
    // ambas defensivas si el catálogo viene de datos viejos: nunca afectan carrito ni cobro.
    const subcat = typeof p.subcategory === "string" ? p.subcategory.trim().slice(0, 40) : "";
    if (subcat) meta.push(h("span", { class: "badge-meta" }, subcat));
    const delivery = Array.isArray(p.delivery_options) ? [...new Set(p.delivery_options.filter((d) => d === "HOME" || d === "MEET"))] : [];
    if (delivery.length) meta.push(h("span", { class: "badge-meta" }, "Entrega: " + delivery.map((d) => (d === "HOME" ? "a domicilio" : "en persona")).join(" o ")));
    // Video público del producto: desplegable compacto «Ver video», controles nativos, sin autoplay.
    const videoUrl = validLocalVideo(p.video_url);
    if (videoUrl) {
      const videoAttrs = { src: videoUrl, controls: true, playsinline: true, preload: "metadata", "aria-label": "Video de " + p.name, title: "Video de " + p.name };
      const posterUrl = validRemoteImage(p.image_url);
      if (posterUrl) videoAttrs.poster = posterUrl;
      meta.push(h("details", { class: "prod-video" },
        h("summary", {}, "Ver video"),
        h("video", videoAttrs),
        p.description ? h("small", { class: "prod-video-desc" }, p.description) : null));
    }
    if (preview) return h("div", { class: "prod" }, img, h("div", { class: "meta" }, ...meta));
    if (p.variants?.length) meta.push(h("div", { class: "variants" }, ...p.variants.map((g) => {
      const sel = h("select", { "aria-label": `${p.name}, ${g.label}`, onchange: (e) => { selected[g.label] = e.target.value; sync(); refresh(); saveDraftNow(); } }, ...g.options.map((opt) => h("option", { value: opt }, opt)));
      if (selected[g.label] && g.options.includes(selected[g.label])) sel.value = selected[g.label];
      return h("label", {}, g.label, sel);
    })));
    const minus = h("button", { type: "button", class: "icon-only", onclick: () => set(-1), "aria-label": "Quitar " + p.name }, icon("minus"));
    const plus = h("button", { type: "button", class: "icon-only", onclick: () => set(1), "aria-label": "Agregar " + p.name }, icon("plus"));
    sync();
    return h("div", { class: "prod" }, img, h("div", { class: "meta" }, ...meta), h("div", { class: "qty" }, minus, out, plus));
  });

  go.addEventListener("click", safe(async () => {
    const items = [...cart.values()].map((it) => ({ sku: it.sku, qty: it.qty, ...(it.variant ? { variant: it.variant } : {}) }));
    const payload = { items };
    // §10: propina voluntaria — vacío = 0, hasta 2 decimales, ≥ 0.
    if (!tipOk()) { fieldError(tipField, "Escribe el chesco con hasta 2 decimales, por ejemplo 15.50", "tip-amount-error"); tipField.focus(); return; }
    clearFieldError(tipField, "tip-amount-error");
    payload.tip_cents = tipCentsNow();
    if (shipping?.delivery_enabled && deliveryMode === "DELIVERY") {
      const addr = addrInput.value.trim();
      if (addr.length < 5) { fieldError(addrInput, "Escribe una dirección de al menos 5 caracteres.", "delivery-address-error"); addrInput.focus(); return; }
      clearFieldError(addrInput, "delivery-address-error"); payload.delivery = { mode: "DELIVERY", address: addr };
    } else if (shipping?.delivery_enabled) payload.delivery = { mode: "PICKUP" };
    setBusy(go, true);
    try {
      // Corrección desde un resumen pendiente: si el pedido abierto de esta sesión es
      // editable (propio, de esta tienda y sin cobro iniciado), «Pedir y pagar» actualiza
      // ese mismo pedido con la selección nueva y el importe recalculado por la demo:
      // nunca queda un duplicado. En cualquier otro caso se crea un pedido nuevo, como
      // siempre; el borrador del carrito se conserva en ambos caminos.
      const fixable = await orderEditableInThisSession(slug);
      let r;
      if (fixable) r = await api("PUT", `/v1/orders/${encodeURIComponent(fixable)}`, payload, fixable);
      else {
        r = await api("POST", `/v1/public/stores/${encodeURIComponent(slug)}/orders`, payload);
        saveToken(r.order.id, r.order_token);
        try { sessionStorage.setItem(lastOrderKey(slug), r.order.id); } catch {}
      }
      location.assign("/pedido/" + encodeURIComponent(r.order.id));
    } finally { setBusy(go, false); }
  }));

  const owner = h("div", { class: "shop-owner" });
  const contact = shopContact(cat.contact);
  const sections = [owner];
  if (products.length) {
    sections.push(h("section", { "aria-label": "Catálogo" }, ...rows));
  } else {
    sections.push(stateView({
      heading: "Aún no hay productos o servicios para pedir",
      body: [`${cat.name} aún no cargó su catálogo aquí.`],
      hint: contact ? "Consulta el contacto de la tienda." : "Vuelve más tarde o explora otras tiendas.",
      actions: [h("a", { class: "btn", href: directoryHref }, "Comprar en ISyMarket")],
    }));
  }
  if (contact) sections.push(contact);
  if (preview) {
    document.title = cat.name + " · Vista previa";
    main.replaceChildren(h("p", { class: "notice notice-info" }, "Vista previa · Versión " + preview + ". Vuelve al editor para publicarla."), ...sections);
    finish();
    return;
  }
  if (shipping?.delivery_enabled) sections.push(h("div", { class: "delivery-box" }, h("strong", {}, "Entrega"), h("div", { class: "delivery-modes" }, pickupBtn, deliveryBtn), deliveryWarn, addrWrap));
  // §9: badge «De vecinito» cuando el comerciante activó su disponibilidad de proximidad.
  if (cat.vecinito?.enabled) sections.push(h("div", { class: "vecinito-box" },
    h("strong", {}, "De vecinito 🏘️"),
    h("span", { class: "badge-vecinito" }, "De vecinito"),
    h("p", { class: "delivery-note" }, `Cobertura: ${vecinitoRadiusKm(cat)} · Capacidad: ${cat.vecinito.capacity} pedidos al mismo tiempo · Tiempo prometido: ${cat.vecinito.prep_minutes} minutos${cat.vecinito.hours ? ` · Horario: ${cat.vecinito.hours}` : ""}`),
    h("p", { class: "delivery-note" }, "Sin cargo obligatorio por pedirle a tu vecino. Si quieres, le dejas un chesco abajo; es voluntario y no cambia tu lugar en la fila.")));
  // Pulido móvil (§10): la tarjeta de gratificación va en el flujo, ANTES de la barra
  // fija. El resumen pegajoso queda compacto (total + pedir) y a 320×640 no tape el
  // catálogo; el chesco sigue siendo voluntario y por defecto en cero.
  if (products.length) {
    sections.push(chesco);
    sections.push(h("div", { class: "cart" }, h("div", { class: "cart-summary" }, h("span", { class: "cart-label" }, "Total"), total), go, subLine));
  }
  // Restaurar chesco y dirección del borrador (tras crear los controles, antes del primer refresh).
  if (draft?.tip?.enabled) {
    tipYes.checked = true;
    tipNo.checked = false;
    tipHowWrap.hidden = false;
    tipField.disabled = false;
    const c = Math.round(Number(draft.tip.cents));
    if (Number.isInteger(c) && c > 0 && c <= 9999999) tipField.value = c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2);
  }
  if (shipping?.delivery_enabled && typeof draft?.delivery?.address === "string") addrInput.value = draft.delivery.address.slice(0, 240);
  if (config?.linq_mode === "live") {
    const contact = h("div");
    sections.push(contact);
    api("GET", `/v1/public/stores/${encodeURIComponent(slug)}/imessage`).then(info => {
      if (!info.available || !/^\+[1-9]\d{9,14}$/.test(info.number)) return;
      contact.append(h("a", { class: "primary", href: `sms:${info.number}&body=${encodeURIComponent(info.text)}` }, "Pedir por iMessage"),
        h("p", {}, `Envía «${info.text}» al ${info.number} desde Mensajes.`));
    }).catch(() => {}); // El canal es opcional, el carrito funciona sin él.
  }
  // Si ya existe un QR, regresar al catálogo no debe dejar al comprador sin acceso al folio.
  const pending = await openOrderInThisSession(slug);
  if (pending?.payment) {
    const id = encodeURIComponent(pending.id);
    const href = isPagesDemo ? "./tienda.html?order=" + id : "/pedido/" + id;
    sections.unshift(h("a", { class: "notice notice-info", href },
      "Volver al pedido " + folio(pending.id) + " · " + mxn(pending.total_cents)));
  }
  main.replaceChildren(...sections);
  void sellerAccess(slug, owner);
  refresh();
  finish();
}

/* ---------- order ----------------------------------------------------------------------- */

let pollTimer = null, pollDelay = 3000, pollStopped = false, pollTick = 0, currentOrderId = "", currentStatus = "", currentHasOpenPayment = false;
let payBlocker = null;
let displayedNegotiation = "";
function negotiationState(order) {
  const proposal = order.negotiation;
  return JSON.stringify([order.negotiation_required, proposal?.status, proposal?.prep_minutes, proposal?.expires_at]);
}
function stopPolling() { pollStopped = true; if (pollTimer) clearTimeout(pollTimer); pollTimer = null; }
function expiryText(expiresAt) {
  const time = Date.parse(expiresAt || "");
  if (!Number.isFinite(time)) return null;
  return { time, label: () => { const left = Math.max(0, time - Date.now()); return left ? `Vence en ${String(Math.floor(left / 60000)).padStart(2, "0")}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}` : "El código venció"; } };
}
function schedulePoll() {
  if (pollStopped || document.hidden || !currentOrderId) return;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (document.hidden || pollStopped) return;
    try {
      pollTick += 1;
      let next;
      // Auto-reconcile with pey (GET /transaction/codi/qr/{id} via /refresh) every 2nd tick (~6s) when a payment is open
      if (currentHasOpenPayment && pollTick % 2 === 0) {
        try { next = await api("POST", `/v1/orders/${encodeURIComponent(currentOrderId)}/refresh`, {}, currentOrderId); }
        catch { next = await api("GET", `/v1/orders/${encodeURIComponent(currentOrderId)}`, null, currentOrderId); }
      } else {
        next = await api("GET", `/v1/orders/${encodeURIComponent(currentOrderId)}`, null, currentOrderId);
      }
      pollDelay = 3000;
      const p = next.payment;
      currentHasOpenPayment = Boolean(next.status === "OPEN" && p && ["REQUESTED", "AWAITING_BANK", "UNKNOWN", "CREATING"].includes(p.status));
      if (next.status !== currentStatus || negotiationState(next) !== displayedNegotiation) await orderPage(currentOrderId, next);
      else { updateOrderLive(next); schedulePoll(); }
    } catch { pollDelay = Math.min(10000, pollDelay + 2000); schedulePoll(); }
  }, pollDelay);
}
function orderStatusText(order) {
  if (order.status === "PAID") {
    return order.payment?.live ? "Pagado · confirmado por Pey" : "Pago simulado · modo prueba";
  }
  return ({ OPEN: "Pendiente de pago", CANCELLED: "Cancelado" }[order.status] || order.status);
}

function updateOrderLive(o) {
  const pill = $("#order-status");
  if (pill) { pill.className = "status-pill " + o.status; pill.textContent = orderStatusText(o); }
  const expiry = $("#qr-expiry");
  if (expiry) {
    const e = expiryText(o.payment?.expires_at);
    expiry.textContent = e ? e.label() : "Sin fecha de vencimiento";
    const frame = document.querySelector(".qr-frame");
    if (frame && e && e.time <= Date.now()) {
      document.querySelector(".qr-steps")?.remove();
      frame.replaceWith(h("p", { class: "notice notice-warn" }, icon("alert"), h("div", {}, h("b", {}, "¿Se pasó el tiempo?"), " Este código ya venció. Generamos otro para el mismo pedido.")));
    }
  }
}
document.addEventListener("visibilitychange", () => { if (document.hidden) { if (pollTimer) clearTimeout(pollTimer); pollTimer = null; } else if (currentStatus === "OPEN") schedulePoll(); });

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) cur = test;
    else { if (cur) lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

async function renderReceiptPng(order, receiptData) {
  const simulated = order.payment?.live !== true;
  const pagesDemo = receiptData?.verified_by === "browser_simulation";
  const scale = 2;
  const width = 420;
  const pad = 28;
  const inner = width - pad * 2;
  const settlement = order.payment?.settlement || {};
  const paidAt = settlement.verified_at || order.updated_at || new Date().toISOString();
  const dateStr = new Date(paidAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });
  // Recibo simulado (demo / fixture: live !== true): sin mención de Pey; producción igual.
  const methodLabel = simulated ? (settlement.payment_method === "CARD" ? "Tarjeta · prueba" : "CoDi · prueba") : settlement.payment_method === "CARD" ? "Tarjeta (pey)" : order.payment?.method === "LINK" ? "CoDi por enlace (pey)" : "CoDi directo (pey)";
  const txId = settlement.transaction_id || receiptData?.receipt?.pey?.transaction_id || "—";
  const hash = String(receiptData?.receipt_sha256 || receiptData?.sha256 || "").slice(0, 16);
  const rows = (order.items || []).map((it) => {
    const v = formatVariant(it.variant);
    return { left: `${it.qty} × ${it.name}${v ? ` (${v})` : ""}`, right: mxn(it.line_cents) };
  });
  if (order.delivery?.mode === "DELIVERY") rows.push({ left: "Envío a domicilio", right: order.shipping_cents ? mxn(order.shipping_cents) : "Gratis" });

  const probe = document.createElement("canvas").getContext("2d");
  probe.font = "400 13px Inter, system-ui, sans-serif";
  const measured = rows.map((r) => ({ ...r, lines: wrapCanvasText(probe, r.left, inner - 92) }));
  const rowsHeight = measured.reduce((acc, r) => acc + r.lines.length * 18 + 10, 0);
  const height = 276 + rowsHeight + 118;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "#0b1220";
  ctx.fillRect(0, 0, width, 98);
  ctx.fillStyle = "#34d399";
  ctx.font = "600 11px Inter, system-ui, sans-serif";
  ctx.fillText(simulated ? "COMPROBANTE DE PAGO SIMULADO" : "COMPROBANTE DE PAGO VERIFICADO", pad, 34);
  ctx.fillStyle = "#ffffff";
  ctx.font = "700 22px Inter, system-ui, sans-serif";
  ctx.fillText(String(order.store?.name || "ISyMarket").slice(0, 28), pad, 64);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "400 12px Inter, system-ui, sans-serif";
  ctx.fillText(`Folio ${folio(order.id)} · ${dateStr}`, pad, 84);

  let y = 122;
  ctx.fillStyle = "#ecfdf5";
  ctx.fillRect(pad, y - 16, inner, 34);
  ctx.strokeStyle = "#047857";
  ctx.fillStyle = "#047857";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(pad + 12, y + 3); ctx.lineTo(pad + 16, y + 7); ctx.lineTo(pad + 23, y - 3); ctx.stroke();
  ctx.font = "600 12px Inter, system-ui, sans-serif";
  ctx.fillText(simulated ? "Modo prueba · sin movimiento de dinero" : "Pago confirmado por Pey · directo al comercio", pad + 30, y + 5);

  y += 42;
  ctx.fillStyle = "#64748b";
  ctx.font = "500 11px Inter, system-ui, sans-serif";
  ctx.fillText("MÉTODO", pad, y);
  ctx.fillText(simulated ? "TRANSACCIÓN DE PRUEBA" : "TRANSACCIÓN PEY", pad + 170, y);
  y += 18;
  ctx.fillStyle = "#0f172a";
  ctx.font = "600 13px Inter, system-ui, sans-serif";
  ctx.fillText(methodLabel, pad, y);
  ctx.fillText(String(txId).slice(0, 24), pad + 170, y);

  y += 20;
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(width - pad, y); ctx.stroke();

  y += 22;
  ctx.fillStyle = "#64748b";
  ctx.font = "600 11px Inter, system-ui, sans-serif";
  ctx.fillText("DETALLE DEL PEDIDO", pad, y);
  y += 20;
  for (const r of measured) {
    ctx.fillStyle = "#1e293b";
    ctx.font = "400 13px Inter, system-ui, sans-serif";
    r.lines.forEach((line, idx) => ctx.fillText(line, pad, y + idx * 18));
    ctx.font = "600 13px Inter, system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(r.right, width - pad, y);
    ctx.textAlign = "left";
    y += r.lines.length * 18 + 10;
  }

  y += 4;
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(width - pad, y); ctx.stroke();

  // Hackatón §10: el chesco aparece como línea propia cuando el cliente dejó gratificación.
  if (order.tip_cents > 0) {
    y += 22;
    ctx.fillStyle = "#0f172a";
    ctx.font = "600 14px Inter, system-ui, sans-serif";
    ctx.fillText("Chesco 😊", pad, y);
    ctx.textAlign = "right";
    ctx.fillText(mxn(order.tip_cents), width - pad, y);
    ctx.textAlign = "left";
  }

  y += 28;
  ctx.fillStyle = "#0f172a";
  ctx.font = "700 16px Inter, system-ui, sans-serif";
  ctx.fillText(simulated ? "Total simulado" : "Total pagado", pad, y);
  ctx.textAlign = "right";
  ctx.font = "700 20px Inter, system-ui, sans-serif";
  ctx.fillText(mxn(order.total_cents), width - pad, y);
  ctx.textAlign = "left";

  y += 34;
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, y - 14, width, height - (y - 14));
  ctx.fillStyle = "#64748b";
  ctx.font = "400 11px Inter, system-ui, sans-serif";
  ctx.fillText(pagesDemo ? "Recibo de prueba · simulación de Pages" : hash ? `Verificación SHA-256: ${hash}…` : "Emitido con ISyMarket · CoDi / Pey", pad, y + 8);
  ctx.fillText("0% custodia · ISyMarket no retiene el dinero", pad, y + 26);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo generar el comprobante"))), "image/png");
  });
}

function receiptShareText(order, receiptData) {
  const s = order.payment?.settlement || {};
  const hash = String(receiptData?.receipt_sha256 || receiptData?.sha256 || "").slice(0, 12);
  const items = (order.items || []).map((it) => `- ${it.qty} × ${it.name} (${mxn(it.line_cents)})`).join("\n");
  return [
    `${order.payment?.live ? "Comprobante de pago" : "Comprobante de pago simulado"} · ${order.store?.name || "ISyMarket"}`,
    order.payment?.live ? "" : "Modo prueba · sin movimiento de dinero",
    receiptData?.verified_by === "browser_simulation" ? "Recibo de prueba · simulación de Pages" : "",
    `Folio: ${folio(order.id)}`,
    `Total: ${mxn(order.total_cents)} (${s.payment_method === "CARD" ? "Tarjeta" : order.payment?.live ? "CoDi / Pey" : "CoDi · pago simulado"})`,
    order.tip_cents > 0 ? `Chesco 😊: ${mxn(order.tip_cents)}` : "",
    s.transaction_id ? `${order.payment?.live ? "Transacción pey" : "Transacción de prueba"}: ${s.transaction_id}` : "",
    hash ? `SHA-256: ${hash}…` : "",
    items ? `\nDetalle:\n${items}` : "",
  ].filter(Boolean).join("\n");
}

function payBlockerCopy(blocker) {
  if (blocker?.code === "LINK_LIMITED" || blocker?.code === "LINK_PAUSED") {
    return { title: "Pago por enlace en pausa.", detail: "Puedes pagar con CoDi desde la app de tu banco." };
  }
  if (blocker?.code === "PAYOUT_NOT_ELIGIBLE") {
    return {
      title: "Esta tienda todavía no puede recibir pagos con CoDi.",
      detail: "El negocio aún no registró su cuenta bancaria (CLABE) en ISyMarket. Puedes pagar en el mostrador o pedirle al negocio que la registre.",
    };
  }
  if (blocker?.code === "NEGOTIATION_REQUIRED") {
    return {
      title: "Primero acuerda el tiempo de preparación.",
      detail: "Esta tienda cobra sólo cuando tú aceptas el tiempo que te proponga. Espera su propuesta aquí: nadie cobra nada antes.",
    };
  }
  if (blocker?.code === "PROPOSAL_EXPIRED") {
    return { title: "La propuesta de tiempo venció.", detail: "Pídele al negocio que te proponga de nuevo el tiempo de preparación." };
  }
  return { title: "No se pudo iniciar el pago.", detail: "Vuelve a intentarlo en un momento o paga en el mostrador." };
}

async function orderPage(id, latest) {
  stopPolling(); currentOrderId = id; pollStopped = false; pollTick = 0;
  if (!tokenFor(id)) {
    main.replaceChildren(stateView({
      heading: "Este pedido se abrió en otro dispositivo",
      body: ["Por seguridad, un pedido solo se puede pagar y ver desde el navegador donde se creó."],
      hint: "Si quieres pagarlo, vuelve a la tienda y haz un pedido nuevo.",
      actions: [h("a", { class: "btn", href: "/" }, "Ir a ISyMarket")],
    }));
    finish();
    return;
  }
  const o = latest ?? await api("GET", `/v1/orders/${encodeURIComponent(id)}`, null, id);
  displayedNegotiation = negotiationState(o);
  currentStatus = o.status;
  currentHasOpenPayment = Boolean(o.status === "OPEN" && o.payment && ["REQUESTED", "AWAITING_BANK", "UNKNOWN", "CREATING"].includes(o.payment.status));
  // Un pedido pagado o cancelado no se re-edita: al volver a la tienda el carrito empieza
  // limpio y nada vuelve a presentar ese pedido como borrador. Si el QR sigue abierto el
  // borrador se conserva, pero navegar no reactiva cobro alguno.
  if (o.status !== "OPEN") clearCartDraft(o.store.slug);

  document.title = o.store.name + " · Pedido";
  setTitle(`/s/${encodeURIComponent(o.store.slug)}/`, o.store.name);
  setBack(`/tienda/${encodeURIComponent(o.store.slug)}`, "Atrás", "back");
  const sub = $("#shop-sub");
  if (sub) sub.replaceChildren(h("span", {}, "Pedido ", h("span", { class: "folio" }, folio(o.id))));

  const itemRows = o.items.map((it) => { const v = formatVariant(it.variant); return h("tr", {}, h("td", {}, `${it.qty} × ${it.name}${v ? ` (${v})` : ""}`), h("td", {}, mxn(it.line_cents))); });
  if (o.delivery?.mode === "DELIVERY") itemRows.push(h("tr", {}, h("td", {}, "Envío a domicilio"), h("td", {}, o.shipping_cents ? mxn(o.shipping_cents) : "Gratis")));
  const lines = h("table", { class: "lines" },
    h("caption", { class: "sr" }, "Resumen del pedido"),
    h("thead", { class: "sr" }, h("tr", {}, h("th", { scope: "col" }, "Producto"), h("th", { scope: "col" }, "Importe"))),
    h("tbody", {}, ...itemRows,
      o.tip_cents > 0 ? h("tr", { class: "tip-row" }, h("td", {}, "Chesco 😊"), h("td", {}, mxn(o.tip_cents))) : null,
      h("tr", {}, h("td", {}, h("b", {}, "Total")), h("td", {}, h("b", {}, mxn(o.total_cents))))));

  const pill = h("span", { id: "order-status", class: "status-pill " + o.status, "aria-live": "polite" }, orderStatusText(o));
  const parts = [h("p", {}, pill)];

  if (o.delivery?.mode === "DELIVERY" && o.delivery.address) parts.push(h("p", { class: "delivery-note" }, `Entrega en: ${o.delivery.address}`));
  else if (o.delivery?.mode === "PICKUP" && o.delivery.pickup_address) parts.push(h("p", { class: "delivery-note" }, `Recoger en tienda: ${o.delivery.pickup_address}`));

  parts.push(lines);

  const payNow = Boolean(o.payment && ["REQUESTED", "AWAITING_BANK", "UNKNOWN", "CREATING"].includes(o.payment.status));
  if (o.status === "OPEN" && !payNow) {
    parts.push(h("div", { class: "pay-facts" },
      h("p", { class: "pay-store" }, "Le estás pagando a ", h("strong", {}, o.store.name)),
      h("p", { class: "pay-amount" }, mxn(o.total_cents)),
      h("p", { class: "pay-where" }, promiseText(o))));
  }

  if (o.status === "PAID") {
    const s = o.payment?.settlement;
    const method = s?.payment_method === "CARD" ? "con tarjeta" : "con CoDi";
    const verification = o.payment?.live ? `Pago ${method} verificado por Pey. Transacción ` : `Pago simulado ${method}. Folio de prueba `;
    parts.push(h("p", { class: "settle" }, verification, h("span", { class: "folio" }, s?.transaction_id || "sin registrar"), "."));
    const slug = (o.store?.slug || "tienda").replace(/[^a-z0-9-]/gi, "");
    const file = `comprobante-${slug}-${folio(o.id)}.png`;
    const getReceipt = () => api("GET", `/v1/orders/${encodeURIComponent(id)}/receipt`, null, id).catch(() => null);
    const dlPng = h("button", {
      type: "button", class: "primary",
      onclick: safe(async (e) => {
        const button = e.currentTarget;
        setBusy(button, true);
        try {
          const r = await getReceipt();
          const blob = await renderReceiptPng(o, r);
          const url = URL.createObjectURL(blob);
          const a = h("a", { href: url, download: file });
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          toast("Comprobante PNG descargado");
        } finally { setBusy(button, false); }
      }),
    }, "Descargar comprobante (PNG)");
    const shareWa = h("button", {
      type: "button",
      onclick: safe(async (e) => {
        const button = e.currentTarget;
        setBusy(button, true);
        try {
          const r = await getReceipt();
          const text = receiptShareText(o, r);
          const blob = await renderReceiptPng(o, r);
          const f = new File([blob], file, { type: "image/png" });
          if (navigator.canShare && navigator.canShare({ files: [f] })) {
            await navigator.share({ files: [f], title: `Comprobante ${o.store.name}`, text });
          } else {
            const url = URL.createObjectURL(blob);
            const a = h("a", { href: url, download: file });
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
            toast("Comprobante descargado y listo para enviar por WhatsApp");
          }
        } finally { setBusy(button, false); }
      }),
    }, "Compartir por WhatsApp");
    const dlJson = h("button", {
      type: "button", class: "ghost",
      onclick: safe(async (e) => {
        const button = e.currentTarget;
        setBusy(button, true);
        try {
          const r = await api("GET", `/v1/orders/${encodeURIComponent(id)}/receipt`, null, id);
          const receipt = r?.verified_by === "browser_simulation" ? { ...r, label: "Recibo de prueba · simulación de Pages" } : r;
          const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = h("a", { href: url, download: `recibo-${id}.json` });
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
        } finally { setBusy(button, false); }
      }),
    }, (config.browser_demo || config.payments_mode === "fixture") ? "Recibo de prueba (JSON)" : "Recibo verificable (JSON)");
    parts.push(h("div", { class: "receipt-actions" }, dlPng, shareWa, dlJson));
  } else if (o.status === "OPEN") {
    const p = o.payment, open = p && ["REQUESTED", "AWAITING_BANK", "UNKNOWN", "CREATING"].includes(p.status);
    // Hackatón §6: acuerdo de tiempo ANTES del pago. PROPOSED -> el cliente responde aquí;
    // requerida sin propuesta -> espera a que el negocio mande su tiempo. Aceptar NO es pagar.
    const neg = o.negotiation;
    const answer = (accept) => safe(async (e) => {
      const button = e.currentTarget;
      setBusy(button, true);
      try {
        const updated = await api("POST", `/v1/orders/${encodeURIComponent(id)}/answer`, { accept }, id);
        payBlocker = null;
        await orderPage(id, updated);
      } finally { setBusy(button, false); }
    });
    if (neg && neg.status === "PROPOSED") {
      parts.push(h("div", { class: "notice notice-info" }, icon("clock"), h("div", {}, h("b", {}, `El negocio dice: «listo en ${neg.prep_minutes} minutos».`), " ¿Te esperas? Aceptar no cobra nada: el pago lo autorizas tú después, si quieres.")));
      parts.push(h("div", { class: "pay-choices" },
        h("button", { type: "button", class: "choice choice-on", onclick: answer(true) }, icon("check"), h("span", { class: "choice-text" }, h("span", { class: "choice-title" }, `Sí, me espero ${neg.prep_minutes} minutos`), h("span", { class: "choice-desc" }, "Después eliges cómo pagar"))),
        h("button", { type: "button", class: "choice", onclick: answer(false) }, icon("x"), h("span", { class: "choice-text" }, h("span", { class: "choice-title" }, "No, gracias"), h("span", { class: "choice-desc" }, "El pedido se cancela y nadie paga nada")))));
    } else if (neg && neg.status === "EXPIRED") {
      parts.push(h("div", { class: "notice notice-warn" }, icon("clock"), h("div", {}, h("b", {}, "La propuesta de tiempo venció."), " Pídele al negocio que te proponga de nuevo el tiempo; sin propuesta aceptada no hay cobro.")));
    } else if (o.negotiation_required && (!neg || neg.status !== "ACCEPTED") && !open) {
      parts.push(h("div", { class: "notice notice-info" }, icon("clock"), h("div", {}, h("b", {}, "Pide. Acuerda. Paga. Recoge."), " El negocio te va a proponer el tiempo de preparación de tu pedido. Cuando lo mande, aparece aquí para que aceptes o rechaces. Nadie cobra nada antes de que tú aceptes.")));
    }
    const waitingForAgreement = neg?.status === "PROPOSED" || (o.negotiation_required && neg?.status !== "ACCEPTED");
    if (!open && !waitingForAgreement) {
      const linkBlocker = config.new_links_paused ? { code: "LINK_PAUSED" } : payBlocker;
      const linkUnavailable = ["LINK_LIMITED", "LINK_PAUSED"].includes(linkBlocker?.code);
      if (linkUnavailable) {
        const copy = payBlockerCopy(linkBlocker);
        parts.push(h("div", { class: "notice notice-info" }, icon("clock"), h("div", {}, h("b", {}, copy.title), " ", copy.detail)));
      }
      if (payBlocker && !["LINK_LIMITED", "LINK_PAUSED"].includes(payBlocker.code)) {
        const copy = payBlockerCopy(payBlocker);
        parts.push(h("div", { class: "notice notice-warn" }, icon("alert"), h("div", {}, h("b", {}, copy.title), " ", copy.detail)));
        parts.push(h("div", { class: "pay-choices" }, h("button", { type: "button", class: "choice choice-retry", onclick: () => { payBlocker = null; orderPage(id).catch((err) => toast(err?.message || "No se pudo recargar el pedido.", true)); } }, h("span", { class: "choice-text" }, h("span", { class: "choice-title" }, "Intentar de nuevo"), h("span", { class: "choice-desc" }, "Volver a cargar las formas de pago")))));
      } else if (config.payments_mode === "off") {
        parts.push(h("div", { class: "notice notice-info" }, icon("alert"), h("div", {}, h("b", {}, "Los cobros con CoDi no están activos."), " Este pedido quedó registrado, pero no se puede cobrar desde aquí.")));
      } else {
        const withPayment = (button, fn) => {
          button.addEventListener("click", safe(async (e) => {
            const btn = e.currentTarget;
            setBusy(btn, true);
            try {
              await fn();
              payBlocker = null;
              await orderPage(id);
            } catch (err) {
              payBlocker = { code: err?.code, message: err?.message };
              await orderPage(id).catch(() => {});
              err.silent = true;
              throw err;
            } finally { setBusy(btn, false); }
          }));
          return button;
        };
        // Demo estática: ningún banco interviene y no se abre ningún sitio de pago real.
        // Los textos de producción se conservan íntegros fuera de la demo.
        const demoPay = config.browser_demo === true || config.payments_mode === "fixture";
        const qr = withPayment(h("button", { type: "button", class: "choice choice-on" }, icon("qr"), h("span", { class: "choice-text" }, h("span", { class: "choice-title" }, "Pagar con CoDi"), h("span", { class: "choice-desc" }, demoPay ? "Cobro de prueba: se simula aquí, sin banco." : "Desde la app de tu banco, sin instalar nada"))), () => api("POST", `/v1/orders/${encodeURIComponent(id)}/pay`, { method: "QR" }, id));
        const link = withPayment(h("button", { type: "button", class: "choice" }, icon("card"), h("span", { class: "choice-text" }, h("span", { class: "choice-title" }, config.browser_demo === true ? "Pagar con tarjeta" : "Pagar por enlace"), h("span", { class: "choice-desc" }, demoPay ? "Cobro de prueba: no se abre el sitio de Pey. Se simula aquí." : "Revisa en Pey las formas de pago y el total con posibles comisiones"))), async () => { await api("POST", `/v1/orders/${encodeURIComponent(id)}/pay`, { method: "LINK" }, id); });
        parts.push(h("div", { class: "pay-choices" }, qr, linkUnavailable ? null : link));
      }
    } else if (open) {
      const expiry = expiryText(p.expires_at);
      const dead = !expiry || expiry.time <= Date.now();
      // Pey puede devolver el PNG en base64 sin el prefijo de URL de datos.
      const qrSrc = typeof p.qr_image === "string" && /^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(p.qr_image)
        ? "data:image/png;base64," + p.qr_image : p.qr_image;
      if (p.method === "QR" && validQrImage(qrSrc) && !dead) {
        const simulatedQr = p.live !== true;
        parts.push(h("div", { class: "qr-block" },
          h("p", { class: "qr-store" }, `CoDi · ${o.store.name}`),
          h("p", { class: "qr-amount" }, mxn(o.total_cents)),
          h("div", { class: "qr-frame" }, h("img", { class: "qr", src: qrSrc, alt: `Código QR CoDi de ${o.store.name} por ${mxn(o.total_cents)}` })),
          h("p", { id: "qr-expiry", class: "qr-expiry", "aria-live": "polite" }, expiry ? expiry.label() : "Sin fecha de vencimiento"),
          simulatedQr ? h("p", { class: "qr-state" }, "No escanees este QR. Pulsa «Simular pago» para continuar la prueba. Ningún banco realizará un cobro.") : h("ol", { class: "qr-steps", "aria-label": "Cómo pagar" },
            h("li", {}, "Abre la app de tu banco."),
            h("li", {}, "Busca CoDi y escanea este código."),
            h("li", {}, "Confirma el pago. Aquí lo verás confirmado.")),
          h("p", { class: "qr-state" }, simulatedQr ? "Este QR es sólo una imagen de prueba." : "No necesitas cuenta en ISyMarket. Revisamos el pago con Pey cada pocos segundos; no cierres esta página.")));
      }
      if (p.method === "QR" && dead) {
        parts.push(h("div", { class: "notice notice-warn" }, icon("alert"), h("div", {}, h("b", {}, "¿Se pasó el tiempo?"), " Este código ya venció y ningún banco puede cobrarlo. Generamos otro para el mismo pedido.")));
        parts.push(h("button", { type: "button", class: "primary", onclick: safe(async (e) => { const button = e.currentTarget; setBusy(button, true); try { await api("POST", `/v1/orders/${encodeURIComponent(id)}/pay`, { method: "QR" }, id); await orderPage(id); } finally { setBusy(button, false); } }) }, "Generar un código nuevo"));
      }
      if (p.method === "PN") parts.push(h("p", {}, "Te mandamos una solicitud de cobro CoDi a tu celular. Ábrela en la app de tu banco y apruébala."), h("p", { class: "qr-where" }, promiseText(o)));
      if (p.method === "LINK") {
        if (/^https:\/\//.test(p.link_url || "")) parts.push(h("p", {}, h("a", { class: "btn primary", href: p.link_url, rel: "noopener" }, "Abrir enlace de Pey")));
        else parts.push(h("p", { class: "qr-state" }, "Link de pago en modo prueba: ", p.link_url || "sin link"));
        parts.push(h("p", { class: "qr-where" }, promiseText(o)));
      }
      if (!p.live) {
        parts.push(h("div", { class: "notice notice-warn" }, icon("alert"), h("div", {}, h("b", {}, "Modo prueba."), " Este pago es simulado: ningún banco cobra de verdad.")));
        parts.push(h("button", { type: "button", onclick: safe(async (e) => { const button = e.currentTarget; setBusy(button, true); try { await api("POST", `/v1/dev/fixture/orders/${encodeURIComponent(id)}/pay`, {}, id); await orderPage(id); } finally { setBusy(button, false); } }) }, "Simular pago (modo prueba)"));
      }
      parts.push(h("button", { type: "button", class: "ghost", onclick: safe(async (e) => { const button = e.currentTarget; setBusy(button, true); try { await api("POST", `/v1/orders/${encodeURIComponent(id)}/refresh`, {}, id); await orderPage(id); } finally { setBusy(button, false); } }) }, p.live ? "Ya pagué: verificar con Pey" : "Actualizar estado de prueba"));
    }
  } else if (o.status === "CANCELLED") {
    parts.push(h("div", { class: "notice notice-info" }, icon("alert"), h("div", {}, h("b", {}, "Este pedido se canceló."), " No se cobró nada. Puedes hacer un pedido nuevo cuando quieras.")));
    parts.push(h("div", { class: "state-actions" }, h("a", { class: "btn", href: `/tienda/${encodeURIComponent(o.store.slug)}` }, "Volver a la tienda")));
  }

  main.replaceChildren(...parts);
  finish();
  if (o.status === "OPEN") schedulePoll(); else stopPolling();
}

/* ---------- boot ------------------------------------------------------------------------ */

let isOrderPage = false;
(async () => {
  const m = location.pathname.match(/^\/(tienda|pedido)\/([A-Za-z0-9_-]+)$/);
  isOrderPage = m?.[1] === "pedido";
  if (!m) { notFoundState(); return; }
  if (isOrderPage) {
    const incoming = new URLSearchParams(location.hash.slice(1)).get("t");
    if (incoming && /^ord_tok_[A-Za-z0-9_-]{32}$/.test(incoming)) {
      saveToken(m[2], incoming);
      history.replaceState(null, "", location.pathname + location.search);
    }
    main.replaceChildren(orderSkeleton());
    // Respaldo interno hasta conocer la tienda del pedido: la portada. orderPage la
    // sustituye por /tienda/<slug> en cuanto el pedido carga.
    setBack("/", "Atrás", "back");
  } else {
    setBack(directoryHref, "Atrás", "back");
  }
  try { config = await api("GET", "/v1/config"); } catch {}
  applyMode();
  // En las dos demostraciones el pie de la tienda tampoco promete Pey ni
  // banca real. Fuera de la demo (integración real) el texto de tienda.html queda íntegro.
  if (config.browser_demo === true || config.payments_mode === "fixture") {
    const foot = document.querySelector(".shop-foot p");
    if (foot) foot.textContent = "Demo de ISyMarket: los cobros se simulan aquí. Ningún banco cobra ni mueve dinero.";
  }
  try {
    if (isOrderPage) await orderPage(m[2]); else await store(m[2]);
  } catch (err) {
    if (err?.status === 404) notFoundState();
    else errorState(isOrderPage);
  }
})();
