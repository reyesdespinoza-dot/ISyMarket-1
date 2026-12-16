/**
 * ISyMarket Modo Fácil — pure domain logic (zero DOM dependencies).
 * Shared between /facil (browser) and automated unit tests.
 */

import { paperPrint, storefrontCss } from "./escaparate.js";

export const RESERVED_SLUGS = new Set([
  "tienda", "studio", "facil", "api", "v1", "s", "preview", "media", "pedido", "mcp", "admin", "login", "app", "www",
]);

export const STYLE_OPTIONS = [
  {
    id: "clean-commerce",
    label: "Limpio y claro",
    desc: "Fondo blanco luminoso, ideal para cualquier negocio.",
    bg: "#ffffff",
    surface: "#f8fafc",
    text: "#0f172a",
  },
  {
    id: "editorial-luxury",
    label: "Cálido artesanal",
    desc: "Tonos crema acogedores, perfecto para comida, pan o café.",
    bg: "#faf7f2",
    surface: "#ffffff",
    text: "#271c15",
  },
  {
    id: "technical-dark",
    label: "Oscuro elegante",
    desc: "Fondo oscuro con alto contraste para moda, diseño o tecnología.",
    bg: "#111318",
    surface: "#1a1e26",
    text: "#f1f5f9",
  },
];

export const COLOR_PALETTES = [
  { id: "esmeralda", label: "Verde botánico", hex: "#0f766e" },
  { id: "terracota", label: "Terracota cálida", hex: "#b45309" },
  { id: "carmesi", label: "Rojo antojo", hex: "#b91c1c" },
  { id: "cobalto", label: "Azul confiable", hex: "#1d4ed8" },
  { id: "ciruela", label: "Vino elegante", hex: "#7e22ce" },
  { id: "carbon", label: "Carbón clásico", hex: "#18181b" },
];

export const BUTTON_SIZE_OPTIONS = {
  sm: { label: "Compactos", pad: "7px 14px", fontSize: "0.84rem", radius: "8px", smPad: "5px 10px", smFontSize: "0.78rem" },
  md: { label: "Medianos", pad: "10px 18px", fontSize: "0.92rem", radius: "10px", smPad: "7px 12px", smFontSize: "0.82rem" },
  lg: { label: "Grandes", pad: "15px 28px", fontSize: "1.08rem", radius: "14px", smPad: "10px 18px", smFontSize: "0.94rem" },
};

export const BUSINESS_PRESETS = [
  {
    id: "abarrotes",
    title: "Abarrotes y tiendita",
    examples: "Miscelánea, cremería, bebidas, botanas, despensa",
    defaultTheme: "clean-commerce",
    defaultAccent: "#0d5c50",
    tagline: "Tu despensa diaria con entrega rápida y cobro CoDi sin comisión",
    about: "Surtido fresco de abarrotes, lácteos, bebidas y básicos del hogar. Haz tu pedido desde tu celular para recoger sin fila o recibir cerca de tu casa.",
    faq: [
      { q: "¿Puedo pagar con CoDi al pedir?", a: "Sí, pagas directo a nuestra cuenta bancaria con QR CoDi sin comisiones." },
      { q: "¿Tienen entrega a domicilio?", a: "Sí, entregamos en la colonia o puedes pasar directo al mostrador." },
    ],
    sampleProducts: [
      { name: "Leche entera 1L", price_cents: 2900, category: "Lácteos", description: "Leche entera pasteurizada de 1 litro.", variants: [], shippable: true },
      { name: "Huevo blanco (12 piezas)", price_cents: 4800, category: "Despensa", description: "Cartera fresca de 12 huevos seleccionados.", variants: [], shippable: true },
      { name: "Refresco familiar 2L", price_cents: 3800, category: "Bebidas", description: "Botella familiar bien fría.", variants: [{ label: "Sabor", options: ["Cola", "Naranja", "Limón"] }], shippable: true },
      { name: "Pan de caja blanco grande", price_cents: 4600, category: "Panadería", description: "Empaque familiar suave para sándwiches.", variants: [], shippable: true },
    ],
  },
  {
    id: "comida",
    title: "Comida y bebidas",
    examples: "Taquería, cafetería, antojitos, cocina económica",
    defaultTheme: "editorial-luxury",
    defaultAccent: "#b45309",
    tagline: "Preparado al momento con ingredientes frescos todos los días",
    about: "Cocinamos con sazón de casa y porciones generosas. Haz tu pedido en línea para recoger en mostrador o recibir cerca de nuestra zona.",
    faq: [
      { q: "¿Hacen envíos a domicilio?", a: "Sí, entregamos en la zona y también puedes pasar a recoger sin fila." },
      { q: "¿Cómo puedo pagar?", a: "Puedes pagar al entregar o con CoDi directo a nuestra cuenta." },
    ],
    sampleProducts: [
      { name: "Orden de 4 tacos al pastor", price_cents: 8500, category: "Platillos", description: "Con piña, cilantro, cebolla y salsa de la casa.", variants: [{ label: "Salsa", options: ["Verde", "Roja", "Sin picante"] }], shippable: true },
      { name: "Quesadilla especial con queso", price_cents: 4500, category: "Antojitos", description: "Tortilla hecha a mano al comal.", variants: [], shippable: true },
      { name: "Agua fresca de horchata 1L", price_cents: 5500, category: "Bebidas", description: "Recién preparada con canela natural.", variants: [], shippable: false },
    ],
  },
  {
    id: "panaderia",
    title: "Panadería y postres",
    examples: "Pasteles, pan artesanal, galletas, repostería",
    defaultTheme: "editorial-luxury",
    defaultAccent: "#b45309",
    tagline: "Recién horneado cada mañana con ingredientes naturales",
    about: "Horneamos en pequeños lotes para que siempre recibas pan suave y postres frescos para compartir.",
    faq: [
      { q: "¿Con cuánta anticipación pido un pastel?", a: "Para pasteles completos recomendamos pedir con 24 horas de anticipación." },
      { q: "¿Dónde se recoge?", a: "En nuestro mostrador o coordinamos entrega por WhatsApp." },
    ],
    sampleProducts: [
      { name: "Caja de 6 conchas artesanales", price_cents: 15000, category: "Pan dulce", description: "Vainilla, chocolate y matcha recién salidas del horno.", variants: [], shippable: true },
      { name: "Rol de canela glaseado", price_cents: 5800, category: "Pan dulce", description: "Suave, con betún de queso crema.", variants: [], shippable: true },
      { name: "Pastel de tres leches (8 rebanadas)", price_cents: 42000, category: "Pasteles", description: "Decorado con fruta fresca de temporada.", variants: [{ label: "Relleno", options: ["Durazno", "Fresa", "Nuez"] }], shippable: false },
    ],
  },
  {
    id: "ropa",
    title: "Ropa y accesorios",
    examples: "Boutique, calzado, playeras, bolsas, joyería",
    defaultTheme: "clean-commerce",
    defaultAccent: "#18181b",
    tagline: "Prendas cómodas y bien hechas para tu día a día",
    about: "Seleccionamos piezas duraderas con cortes favorecedores y atención directa para ayudarte a elegir tu talla.",
    faq: [
      { q: "¿Tienen cambios de talla?", a: "Sí, tienes 7 días para cambio de talla presentando tu comprobante." },
      { q: "¿Hacen envíos a todo México?", a: "Sí, enviamos por paquetería con número de guía." },
    ],
    sampleProducts: [
      { name: "Playera de algodón pesado", price_cents: 32000, category: "Básicos", description: "100% algodón suave que no se deforma al lavar.", variants: [{ label: "Talla", options: ["CH", "M", "G", "XG"] }], shippable: true },
      { name: "Bolsa tote de lona gruesa", price_cents: 29000, category: "Accesorios", description: "Ideal para diario, con bolsillo interior.", variants: [], shippable: true },
      { name: "Sudadera cuello redondo", price_cents: 65000, category: "Abrigo", description: "Interior afelpado muy suave.", variants: [{ label: "Talla", options: ["CH", "M", "G"] }], shippable: true },
    ],
  },
  {
    id: "belleza",
    title: "Belleza y cuidado",
    examples: "Estética, barbería, uñas, jabones, cosmética",
    defaultTheme: "clean-commerce",
    defaultAccent: "#0f766e",
    tagline: "Cuidado personal con trato cercano y productos confiables",
    about: "Te atendemos con cita o te enviamos nuestros productos de cuidado diario hechos con ingredientes suaves.",
    faq: [
      { q: "¿Necesito cita previa?", a: "Recomendamos apartar tu horario por WhatsApp para atenderte sin espera." },
      { q: "¿Aceptan transferencia o CoDi?", a: "Sí, puedes pagar en el local o directo por CoDi." },
    ],
    sampleProducts: [
      { name: "Corte y peinado personalizado", price_cents: 28000, category: "Servicios", description: "Incluye lavado y asesoría según tu tipo de cabello.", variants: [], shippable: false },
      { name: "Jabón artesanal de avena y miel", price_cents: 9500, category: "Cuidado", description: "Suave para piel sensible, 100g.", variants: [], shippable: true },
      { name: "Gelish en manos", price_cents: 24000, category: "Uñas", description: "Limpieza de cutícula y color de larga duración.", variants: [], shippable: false },
    ],
  },
  {
    id: "regalos",
    title: "Flores, regalos y artesanía",
    examples: "Florería, velas, cerámica, detalles personalizados",
    defaultTheme: "editorial-luxury",
    defaultAccent: "#7e22ce",
    tagline: "Detalles hechos con cariño para momentos especiales",
    about: "Armamos cada pedido a mano y podemos incluir tarjeta con dedicatoria personalizada sin costo extra.",
    faq: [
      { q: "¿Puedo incluir un mensaje de regalo?", a: "Claro, al hacer tu pedido escríbenos tu dedicatoria por WhatsApp." },
      { q: "¿Entregan el mismo día?", a: "En pedidos confirmados antes de las 2:00 pm entregamos hoy mismo." },
    ],
    sampleProducts: [
      { name: "Ramo de temporada con tarjeta", price_cents: 45000, category: "Flores", description: "Flores frescas del día envueltas en papel kraft.", variants: [{ label: "Tamaño", options: ["Clásico", "Grande"] }], shippable: true },
      { name: "Vela aromática de soya (200g)", price_cents: 22000, category: "Hogar", description: "Aroma vainilla y madera, duración de 40 horas.", variants: [], shippable: true },
      { name: "Taza de cerámica pintada a mano", price_cents: 19500, category: "Artesanía", description: "Pieza única apta para bebidas calientes.", variants: [], shippable: true },
    ],
  },
  {
    id: "servicios",
    title: "Servicios y oficios",
    examples: "Reparaciones, clases, mantenimiento, diseño, consultoría",
    defaultTheme: "clean-commerce",
    defaultAccent: "#1d4ed8",
    tagline: "Trabajo puntual, honesto y con garantía clara",
    about: "Atendemos hogares y negocios locales con presupuestos transparentes desde el primer contacto.",
    faq: [
      { q: "¿Cómo agendo un servicio?", a: "Elige el paquete que necesitas o escríbenos directo por WhatsApp." },
      { q: "¿Dan garantía?", a: "Todos nuestros servicios incluyen garantía por escrito." },
    ],
    sampleProducts: [
      { name: "Visita de diagnóstico y cotización", price_cents: 25000, category: "Diagnóstico", description: "Revisión completa en sitio; se descuenta si realizas el servicio.", variants: [], shippable: false },
      { name: "Mantenimiento preventivo completo", price_cents: 75000, category: "Mantenimiento", description: "Limpieza, ajuste y pruebas de funcionamiento.", variants: [], shippable: false },
      { name: "Sesión de asesoría (1 hora)", price_cents: 45000, category: "Asesoría", description: "Presencial o por videollamada.", variants: [], shippable: false },
    ],
  },
];

export function getPresetById(id) {
  return BUSINESS_PRESETS.find((p) => p.id === id) || BUSINESS_PRESETS[0];
}

/**
 * Turns a merchant's business name into a valid ISyMarket slug (3-40 chars, lowercase, digits, hyphens).
 */
export function slugifyStoreName(name, fallbackSuffix = "") {
  const cleaned = String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");

  let slug = cleaned.slice(0, 34).replace(/-+$/g, "");
  if (slug.length < 3 || RESERVED_SLUGS.has(slug)) {
    const base = slug && !RESERVED_SLUGS.has(slug) ? slug : "mi-tienda";
    slug = `${base}-${fallbackSuffix || "mx"}`.replace(/-{2,}/g, "-").slice(0, 40);
  }
  if (fallbackSuffix && slug.length <= 33 && !slug.endsWith(`-${fallbackSuffix}`)) {
    slug = `${slug}-${fallbackSuffix}`;
  }
  slug = slug.replace(/^-+|-+$/g, "");
  if (slug.length < 3) slug = "mi-tienda-mx";
  if (slug.length > 40) slug = slug.slice(0, 40).replace(/-+$/g, "");
  return slug;
}

/**
 * Parses a human-entered MXN price ("$120", "120.50", "1,250") into integer centavos.
 */
export function parsePriceToCents(raw) {
  if (raw === null || raw === undefined) {
    return { ok: false, cents: 0, error: "Escribe un precio en pesos." };
  }
  const str = String(raw).trim().replace(/[$\s,]/g, "").replace(/mxn$/i, "");
  if (!str) {
    return { ok: false, cents: 0, error: "Escribe un precio en pesos." };
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(str)) {
    return { ok: false, cents: 0, error: "Usa solo números, por ejemplo 120 o 120.50." };
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, cents: 0, error: "El precio debe ser mayor a $0." };
  }
  const cents = Math.round(num * 100);
  if (cents > 5_000_000) {
    return { ok: false, cents: 0, error: "El precio máximo por producto es 50,000.00 MXN." };
  }
  return { ok: true, cents, error: null };
}

export function formatMxn(cents) {
  // Hackatón: precios siempre «120.00 MXN» — dos decimales, sin símbolo.
  const n = Number(cents || 0) / 100;
  return n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " MXN";
}

/**
 * Generates an invisible, server-valid SKU from a product name so beginners never see "SKU".
 */
export function generateSku(name, index = 0, existingSkus = []) {
  const used = new Set(existingSkus.map((s) => String(s).toUpperCase()));
  const base = String(name || "")
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 14) || "PROD";
  let candidate = `${base}-${index + 1}`;
  let n = index + 2;
  while (used.has(candidate)) {
    candidate = `${base}-${n++}`;
  }
  return candidate.slice(0, 24);
}

/**
 * Converts a plain comma-separated list ("Chico, Mediano, Grande") into a ProductVariantGroup[].
 */
export function parseVariantsLine(text, label = "Opciones") {
  const opts = String(text || "")
    .split(/[,/\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (opts.length < 2) return [];
  const unique = [...new Set(opts)];
  if (unique.length < 2) return [];
  return [{ label: String(label || "Opciones").trim().slice(0, 32) || "Opciones", options: unique }];
}

export function cleanWhatsAppDigits(raw) {
  return String(raw || "").replace(/[^\d]/g, "").slice(0, 15);
}

/* ---------- WhatsApp con lada y país ---------- */

/** Países con lada para pedir por WhatsApp. México primero: es el predeterminado. */
export const EMAIL_DOMAINS = ["gmail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "live.com", "outlook.es", "hotmail.es"];

export const WHATSAPP_COUNTRIES = [
  { id: "mx", label: "México", cc: "52", localLens: [10, 11], example: "55 1234 5678" },
  { id: "us", label: "Estados Unidos / Canadá", cc: "1", localLens: [10], example: "415 555 2671" },
  { id: "gt", label: "Guatemala", cc: "502", localLens: [8], example: "2234 5678" },
  { id: "co", label: "Colombia", cc: "57", localLens: [10], example: "301 234 5678" },
  { id: "ar", label: "Argentina", cc: "54", localLens: [10, 11], example: "11 2345 6789" },
  { id: "cl", label: "Chile", cc: "56", localLens: [9], example: "9 1234 5678" },
  { id: "pe", label: "Perú", cc: "51", localLens: [9], example: "987 654 321" },
  { id: "es", label: "España", cc: "34", localLens: [9], example: "612 345 678" },
  { id: "br", label: "Brasil", cc: "55", localLens: [10, 11], example: "11 91234 5678" },
];

export const WHATSAPP_DEFAULT_COUNTRY = "mx";

/** Datos del país elegido; si llega un id desconocido, México (el predeterminado). */
export function whatsappCountry(id) {
  const hit = WHATSAPP_COUNTRIES.find((c) => c.id === id);
  return hit || WHATSAPP_COUNTRIES[0];
}

/**
 * Número completo (con lada) para wa.me, según el país elegido:
 * - Sin país guardado (datos viejos): 10 dígitos se entienden de México;
 *   más largos ya incluyen la lada y se respetan tal cual.
 * - Con país: si ya empieza con la lada se respeta; si no, se antepone.
 * Devuelve "" si no queda un número creíble (entre 10 y 15 dígitos).
 */
export function whatsappFullNumber(raw, countryId) {
  const wa = cleanWhatsAppDigits(raw || "");
  if (!wa) return "";
  if (!countryId) {
    if (wa.length < 10) return "";
    return wa.length === 10 ? "52" + wa : wa;
  }
  const country = whatsappCountry(countryId);
  if (wa.startsWith(country.cc) && !country.localLens.includes(wa.length)) return wa;
  const full = country.cc + wa;
  return full.length >= 10 && full.length <= 15 ? full : "";
}

/**
 * Parte un número ya guardado (con lada) en país + número local para editar.
 * Con lada conocida y longitud creíble deriva el país; jamás toca un número
 * a 10 dígitos sin país (antes se entendían de México).
 */
export function splitWhatsAppNumber(raw, countryId) {
  const full = cleanWhatsAppDigits(raw || "");
  if (countryId) {
    const country = whatsappCountry(countryId);
    if (full.startsWith(country.cc)) return { country: country.id, local: full.slice(country.cc.length) };
    return { country: country.id, local: full };
  }
  if (full.length > 10) {
    const hit = WHATSAPP_COUNTRIES
      .filter((c) => full.startsWith(c.cc) && c.localLens.includes(full.length - c.cc.length))
      .sort((a, b) => b.cc.length - a.cc.length)[0];
    if (hit) return { country: hit.id, local: full.slice(hit.cc.length) };
  }
  return { country: "", local: full };
}

/* ---------- Edición posterior: productos, fotos y cobro ---------- */

export const PRODUCT_CONDITIONS = [
  { id: "nuevo", label: "Nuevo" },
  { id: "usado", label: "Usado" },
];

/** Un servicio no lleva stock ni condición; un producto sí. */
export function normalizeOfferKind(kind) {
  return kind === "service" ? "service" : "product";
}

export function conditionLabel(id) {
  return PRODUCT_CONDITIONS.find((c) => c.id === id)?.label || "Nuevo";
}

/** Acepta vacío ("sin límite") o un entero de 0 a 999999. */
export function parseStockAmount(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return { ok: true, amount: null, error: null };
  if (!/^\d{1,6}$/.test(value)) {
    return { ok: false, amount: null, error: "El stock debe ser un número entero de 0 o más." };
  }
  return { ok: true, amount: Number(value), error: null };
}

export function isHeicFile(fileLike) {
  const name = String(fileLike?.name || "");
  const type = String(fileLike?.type || "").toLowerCase();
  return type === "image/heic" || type === "image/heif" || /\.(heic|heif)$/i.test(name);
}

/** Encuadre de foto: zoom 1–2.5 y centro visible 0–100 % en ambos ejes. */
export function clampPhotoFraming(value) {
  const number = (raw, fallback) => {
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    zoom: Math.min(2.5, Math.max(1, number(value?.zoom, 1))),
    x: Math.min(100, Math.max(0, number(value?.x, 50))),
    y: Math.min(100, Math.max(0, number(value?.y, 50))),
  };
}

export function defaultPhotoFraming() {
  return { zoom: 1, x: 50, y: 50 };
}

/* ---------- Perfil de la tienda: recorte real de portada y foto de perfil ----------
 * Perfil sustituye a la vieja pestaña «Fotos»: ninguna barra técnica; el recorte se
 * mueve con el dedo / mouse y lo que se ve en pantalla es el recorte que se guarda
 * (misma proporción del marco, sin deformar). Todo es puro y testeable sin DOM.
 * -------------------------------------------------------------------------------- */

/** Zoom del recorte: 1 = la foto cubre el marco; 3 = se ve mucho detalle. */
export const CROP_ZOOM_MAX = 3;

export function clampCropZoom(raw) {
  const n = Number(raw);
  return Math.min(CROP_ZOOM_MAX, Math.max(1, Number.isFinite(n) ? n : 1));
}

/** Escala «cover»: la foto llena el marco sin deformarse. */
export function cropCoverScale(frameW, frameH, imgW, imgH) {
  if (!(frameW > 0) || !(frameH > 0) || !(imgW > 0) || !(imgH > 0)) return 1;
  return Math.max(frameW / imgW, frameH / imgH);
}

/** Límite del arrastre: nunca se destapa el marco (siempre hay foto en todo el marco). */
export function clampCropPan({ frameW, frameH, imgW, imgH, zoom = 1, tx = 0, ty = 0 }) {
  const s = cropCoverScale(frameW, frameH, imgW, imgH) * clampCropZoom(zoom);
  const maxX = Math.max(0, (imgW * s - frameW) / 2);
  const maxY = Math.max(0, (imgH * s - frameH) / 2);
  const num = (v) => (Number.isFinite(v) ? v : 0);
  return {
    tx: Math.min(maxX, Math.max(-maxX, num(tx))),
    ty: Math.min(maxY, Math.max(-maxY, num(ty))),
  };
}

/** Geometría de la foto dentro del marco (píxeles de pantalla). */
// Una sola geometría para la vista y el archivo final, sin perder bordes.
export function fitPhoto(frameW, frameH, imgW, imgH) {
  const scale = Math.min(frameW / imgW, frameH / imgH);
  const dispW = imgW * scale, dispH = imgH * scale;
  return { dispW, dispH, left: (frameW - dispW) / 2, top: (frameH - dispH) / 2 };
}

export function cropDisplayMetrics({ frameW, frameH, imgW, imgH, zoom = 1, tx = 0, ty = 0 }) {
  const z = clampCropZoom(zoom);
  const p = clampCropPan({ frameW, frameH, imgW, imgH, zoom: z, tx, ty });
  const scale = cropCoverScale(frameW, frameH, imgW, imgH) * z;
  const dispW = imgW * scale;
  const dispH = imgH * scale;
  return {
    scale,
    dispW,
    dispH,
    left: (frameW - dispW) / 2 + p.tx,
    top: (frameH - dispH) / 2 + p.ty,
    tx: p.tx,
    ty: p.ty,
  };
}

/** Cambia el zoom conservando el punto de la foto que está en el centro del marco. */
export function cropZoomAbout({ frameW, frameH, imgW, imgH, zoom = 1, tx = 0, ty = 0 }, nextZoom) {
  const z0 = clampCropZoom(zoom);
  const z1 = clampCropZoom(nextZoom);
  if (!(frameW > 0) || !(frameH > 0) || !(imgW > 0) || !(imgH > 0)) return { zoom: z1, tx: 0, ty: 0 };
  const m0 = cropDisplayMetrics({ frameW, frameH, imgW, imgH, zoom: z0, tx, ty });
  // Punto de la foto (píxeles originales) que hoy cae en el centro del marco.
  const ix = (frameW / 2 - m0.left) / m0.scale;
  const iy = (frameH / 2 - m0.top) / m0.scale;
  const scale1 = cropCoverScale(frameW, frameH, imgW, imgH) * z1;
  const dispW = imgW * scale1;
  const dispH = imgH * scale1;
  const left = frameW / 2 - ix * scale1;
  const top = frameH / 2 - iy * scale1;
  const p = clampCropPan({
    frameW, frameH, imgW, imgH,
    zoom: z1,
    tx: left - (frameW - dispW) / 2,
    ty: top - (frameH - dispH) / 2,
  });
  return { zoom: z1, tx: p.tx, ty: p.ty };
}

/** Recorte de origen (píxeles de la foto) idéntico a lo que se ve en el marco. */
export function cropSourceRect({ frameW, frameH, imgW, imgH, zoom = 1, tx = 0, ty = 0 }) {
  const m = cropDisplayMetrics({ frameW, frameH, imgW, imgH, zoom, tx, ty });
  const x = Math.max(0, Math.min(imgW, -m.left / m.scale));
  const y = Math.max(0, Math.min(imgH, -m.top / m.scale));
  return {
    x,
    y,
    w: Math.max(1, Math.min(imgW - x, frameW / m.scale)),
    h: Math.max(1, Math.min(imgH - y, frameH / m.scale)),
  };
}

/**
 * Encuadre sugerido por CoDIA para el recorte del perfil/portada: dado el sujeto
 * (`bounds` en píxeles de la foto original, de planAssistFromResponse), centra
 * el marco en él con margen y con el zoom justo para que quede completo (o el
 * máximo permitido si es muy pequeño). Misma convención zoom/tx/ty del encuadre
 * manual, así que el comerciante puede seguir ajustándolo a mano. Puro y testeable.
 */
export function suggestProfileCrop({ frameW, frameH, imgW, imgH, bounds, margin = 0.12 }) {
  const fw = Number(frameW) || 0;
  const fh = Number(frameH) || 0;
  const iw = Number(imgW) || 0;
  const ih = Number(imgH) || 0;
  const fallback = { zoom: 1, tx: 0, ty: 0, fitsFully: true, capped: false, snapped: true };
  if (!(fw > 0 && fh > 0 && iw > 0 && ih > 0) || !bounds || !(Number(bounds.w) > 0) || !(Number(bounds.h) > 0)) return fallback;
  const m = Math.min(0.4, Math.max(0.02, Number(margin) > 0 ? Number(margin) : 0.12));
  const k = 1 - 2 * m;
  const bx = Math.max(0, Number(bounds.x) || 0);
  const by = Math.max(0, Number(bounds.y) || 0);
  const bw = Number(bounds.w);
  const bh = Number(bounds.h);
  const cover = cropCoverScale(fw, fh, iw, ih);
  // Zoom ideal: el sujeto (con margen a cada lado) toca el marco en su eje más apretado.
  const raw = Math.min((fw * k) / (bw * cover), (fh * k) / (bh * cover));
  const fitsFully = raw >= 1;               // a zoom 1 cabe completo con margen…
  const zoom = clampCropZoom(raw);
  const capped = raw > CROP_ZOOM_MAX;       // …pero era tan pequeño que el zoom se topó
  const scale = cover * zoom;
  const dispW = iw * scale;
  const dispH = ih * scale;
  // El centro del sujeto cae en el centro del marco; clampCropPan respeta los bordes.
  const tx = fw / 2 - (bx + bw / 2) * scale - (fw - dispW) / 2;
  const ty = fh / 2 - (by + bh / 2) * scale - (fh - dispH) / 2;
  const p = clampCropPan({ frameW: fw, frameH: fh, imgW: iw, imgH: ih, zoom, tx, ty });
  const snapped = zoom === 1 && p.tx === 0 && p.ty === 0;
  return { zoom, tx: p.tx, ty: p.ty, fitsFully, capped, snapped };
}

const HOURS_LIKE_RE = /(\d{1,2}\s*[:.]\s*\d{2}|\d{1,2}\s*(a\.?\s*m\.?|p\.?\s*m\.?)\b|\bhorario\b|\blun|\bmar\b|\bmi[eé]|\bjue|\bvie|\bs[áa]b|\bdom|\b24\s*hrs)/i;

/**
 * El SiteSpec guarda dirección y horario como un solo texto («calle · horario»).
 * Al hidratar el editor se separan; si el segundo trozo no parece un horario, todo
 * se queda en la dirección (nunca se corrompe una dirección con «·» adentro).
 */
export function splitContactAddress(merged) {
  const raw = String(merged || "");
  const sep = raw.indexOf(" · ");
  if (sep < 0) {
    // Sin « · » puede ser (a) solo dirección, o (b) un horario que se guardó
    // sin dirección. La gramática estricta del horario (parseBusinessHours)
    // decide, para no secuestrar direcciones con «Calle Domingo» o similares.
    if (parseBusinessHours(raw)) return { address: "", hours: raw.trim() };
    return { address: raw, hours: "" };
  }
  const head = raw.slice(0, sep).trim();
  const tail = raw.slice(sep + 3).trim();
  // El segundo trozo es horario si parece horario (RE difusa) o si cumple la
  // gramática estricta («Cerrado», «24 horas»). El primero no debe serlo.
  if (tail && !HOURS_LIKE_RE.test(head) && (HOURS_LIKE_RE.test(tail) || parseBusinessHours(tail))) {
    return { address: head, hours: tail };
  }
  return { address: raw, hours: "" };
}

/* ---------- Horario del negocio (editor por días, tipo Google My Business) ---------- */

export const WEEKDAY_LABELS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
export const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const DAY_TO_IDX = {
  lun: 0, lunes: 0, mar: 1, martes: 1, mie: 2, miercoles: 2, jue: 3, jueves: 3,
  vie: 4, viernes: 4, sab: 5, sabado: 5, sabados: 5, dom: 6, domingo: 6, domingos: 6,
};
const MONTH_TO_IDX = {
  ene: 1, enero: 1, feb: 2, febrero: 2, mar: 3, marzo: 3, abr: 4, abril: 4, may: 5, mayo: 5,
  jun: 6, junio: 6, jul: 7, julio: 7, ago: 8, agosto: 8, sep: 9, sept: 9, septiembre: 9,
  oct: 10, octubre: 10, nov: 11, noviembre: 11, dic: 12, diciembre: 12,
};

const deaccent = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const segmentOk = (a, b) => Boolean(a && b) && (a < b || b === "24:00");

const CLOCK = "(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?";
const BETWEEN = "\\s*(?:a|a\\s+las|-)\\s*";
const RANGE2_RE = new RegExp(`^${CLOCK}${BETWEEN}${CLOCK}\\s+y\\s+${CLOCK}${BETWEEN}${CLOCK}$`, "i");
const RANGE1_RE = new RegExp(`^${CLOCK}${BETWEEN}${CLOCK}$`, "i");

function clockFrom(hRaw, mRaw, apRaw) {
  let h = parseInt(hRaw, 10);
  const min = mRaw ? parseInt(mRaw, 10) : 0;
  if (!Number.isFinite(h) || h < 0 || h > 24 || min < 0 || min > 59) return null;
  if (h === 24 && min !== 0) return null;
  const ap = apRaw ? apRaw.replace(/\./g, "").trim().toLowerCase() : "";
  if (ap === "am") { if (h < 1 || h > 12) return null; if (h === 12) h = 0; }
  else if (ap === "pm") { if (h < 1 || h > 12) return null; if (h < 12) h += 12; }
  return String(h).padStart(2, "0") + ":" + String(min).padStart(2, "0");
}

/** «9:00 a 19:00», «7-19», «9 am a 7 pm», «9:00 a 14:00 y 16:00 a 20:00» → plan | null */
function parseTimeAction(raw) {
  const s = String(raw).trim().replace(/\s+(hrs?|horas)$/i, "").trim();
  let m = RANGE2_RE.exec(s);
  if (m) {
    const open = clockFrom(m[1], m[2], m[3]);
    const close = clockFrom(m[4], m[5], m[6]);
    const open2 = clockFrom(m[7], m[8], m[9]);
    const close2 = clockFrom(m[10], m[11], m[12]);
    if (!segmentOk(open, close) || !segmentOk(open2, close2) || close > open2) return null;
    return { status: "hours", open, close, open2, close2 };
  }
  m = RANGE1_RE.exec(s);
  if (!m) return null;
  const open = clockFrom(m[1], m[2], m[3]);
  let close = clockFrom(m[4], m[5], m[6]);
  if (!open || !close) return null;
  if (!m[3] && !m[6] && close <= open && close !== "24:00") {
    // Coloquial «9 a 7»: sin am/pm, un cierre que queda atrás es de la tarde.
    let ch = parseInt(close.slice(0, 2), 10);
    if (ch > 12) return null; // «18 a 10» nocturno: no se adivina cruce de medianoche
    close = String(ch === 12 ? 24 : ch + 12).padStart(2, "0") + close.slice(2);
  }
  return segmentOk(open, close) ? { status: "hours", open, close } : null;
}

/** «Lun», «Sáb y Dom», «Lun a Dom», «lun-dom», «domingo» → índices 0..6 (lun=0) | null */
function parseDayList(raw) {
  let s = deaccent(raw).trim().replace(/\s+/g, " ");
  if (!s) return null;
  let m = /^(.+?)\s*-\s*(.+)$/.exec(s);
  if (m) s = `${m[1]} a ${m[2]}`;
  m = /^(.+?)\s+(a|y)\s+(.+)$/.exec(s);
  if (m) {
    const a = DAY_TO_IDX[m[1].trim()];
    const b = DAY_TO_IDX[m[3].trim()];
    if (a === undefined || b === undefined) return null;
    if (m[2] === "y") return [a, b];
    if (b < a) return null; // rangos invertidos (cruce de semana) no se adivinan
    const out = [];
    for (let i = a; i <= b; i++) out.push(i);
    return out;
  }
  const single = DAY_TO_IDX[s];
  return single === undefined ? null : [single];
}

function parseActionOnly(raw) {
  const s = deaccent(raw).trim();
  if (!s) return null;
  if (/^cerrad[oa]s?$/.test(s)) return { status: "closed" };
  if (/^(abierto\s+)?24\s*(hrs?|horas)?$/.test(s)) return { status: "24h" };
  return parseTimeAction(s);
}

function daysFromPrefix(prefix) {
  const trimmed = prefix.trim();
  if (!trimmed) return ALL_DAYS;
  return parseDayList(trimmed);
}

/** Una cláusula: «[días ]acción», «9:00 a 19:00», «25 dic cerrado»… */
function parseHoursClause(raw) {
  const s = deaccent(raw).trim().replace(/\s+/g, " ");
  if (!s) return null;
  // Fecha especial: «25 dic cerrado» / «1 may 9:00 a 14:00». Si el mes no cuadra
  // («9 am a 7 pm», «24 hrs»), sigue como cláusula de días/horas.
  const md = /^(\d{1,2})\s+([a-z]+)\s*,?\s*(.*)$/.exec(s);
  if (md && MONTH_TO_IDX[md[2]] !== undefined) {
    const month = MONTH_TO_IDX[md[2]];
    const day = parseInt(md[1], 10);
    if (day < 1 || day > DAYS_IN_MONTH[month - 1]) return null;
    const action = parseActionOnly(md[3]);
    return action ? { special: { month, day }, action } : null;
  }
  // Acción con horas: los días son el prefijo hasta el primer dígito.
  const di = s.search(/\d/);
  if (di >= 0) {
    const action = parseActionOnly(s.slice(di));
    if (!action) return null;
    const prefix = s.slice(0, di).replace(/[\s,]+$/, "")
      .replace(/^(?:abierto|abiertos)\b\s*/i, "")
      .replace(/^de\b\s*/i, "")
      .trim();
    const days = daysFromPrefix(prefix);
    return days ? { days, action } : null;
  }
  // Sin dígitos: «[días ]cerrado» / «[abierto ]24 horas»
  let m = /^(.*?)[\s,]*(cerrad[oa]s?)$/.exec(s);
  if (m) {
    const days = daysFromPrefix(m[1]);
    return days ? { days, action: { status: "closed" } } : null;
  }
  m = /^(.*?)[\s,]*((?:abierto\s+)?24\s*(?:hrs?|horas))$/.exec(s);
  if (m) {
    const days = daysFromPrefix(m[1]);
    return days ? { days, action: { status: "24h" } } : null;
  }
  return null;
}

/**
 * Texto de horario → plan estructurado del editor. Devuelve null con texto que
 * no sigue la gramática (legado libre): el editor lo muestra tal cual, sin
 * perder nada. Los días que el texto no menciona quedan cerrados.
 */
export function parseBusinessHours(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  const days = [null, null, null, null, null, null, null];
  const special = [];
  const clauses = [];
  for (const seg of raw.split(/\s*;\s*/)) {
    const frags = seg.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
    for (let i = 0; i < frags.length; i++) {
      const alone = parseHoursClause(frags[i]);
      if (!alone) {
        // Legado «Lun a Sáb, 9:00 a 19:00»: la coma partió la cláusula y solo
        // junta si ambas mitades no tienen sentido por separado.
        const daysOnly = parseDayList(frags[i]);
        const joined = daysOnly && i + 1 < frags.length ? parseHoursClause(`${frags[i]} ${frags[i + 1]}`) : null;
        if (!joined) return null;
        clauses.push(joined);
        i++;
        continue;
      }
      clauses.push(alone);
    }
  }
  if (!clauses.length) return null;
  for (const c of clauses) {
    if (c.special) {
      if (c.action.status === "hours") {
        if (c.action.open2 || !segmentOk(c.action.open, c.action.close)) return null;
        // Fecha con dos tramos: se conserva como texto legado, no se recorta.
      }
      const sp = { month: c.special.month, day: c.special.day, status: c.action.status };
      if (c.action.status === "hours") { sp.open = c.action.open; sp.close = c.action.close; }
      const at = special.findIndex((x) => x.month === sp.month && x.day === sp.day);
      if (at >= 0) special.splice(at, 1);
      special.push(sp);
    } else {
      const entry = c.action.status === "hours"
        ? { status: "hours", open: c.action.open, close: c.action.close, open2: c.action.open2 || "", close2: c.action.close2 || "" }
        : { status: c.action.status, open: "", close: "", open2: "", close2: "" };
      if (!c.days.every((idx) => idx >= 0 && idx <= 6)) return null;
      for (const idx of c.days) days[idx] = { ...entry };
    }
  }
  special.sort((a, b) => a.month - b.month || a.day - b.day);
  return {
    days: days.map((d) => d || { status: "closed", open: "", close: "", open2: "", close2: "" }),
    special,
  };
}

/** Plan por omisión del editor: todos los días de 9:00 a 19:00. */
export function emptyBusinessHours() {
  return {
    days: Array.from({ length: 7 }, () => ({ status: "hours", open: "09:00", close: "19:00", open2: "", close2: "" })),
    special: [],
  };
}

function normalizeDayEntry(d) {
  const ok = (t) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || "")) || String(t) === "24:00") ? String(t) : "";
  const status = d?.status === "closed" || d?.status === "24h" ? d.status : "hours";
  const entry = { status, open: ok(d?.open), close: ok(d?.close), open2: ok(d?.open2), close2: ok(d?.close2) };
  if (status === "hours" && !segmentOk(entry.open, entry.close)) {
    return { status: "closed", open: "", close: "", open2: "", close2: "" };
  }
  if (status === "hours" && entry.open2 && (!segmentOk(entry.open2, entry.close2) || entry.close > entry.open2)) {
    entry.open2 = "";
    entry.close2 = "";
  }
  return entry;
}

function clockLabel(t) {
  const [h, m] = String(t).split(":");
  return `${parseInt(h, 10)}:${m}`;
}
const segmentLabel = (a, b) => `${clockLabel(a)} a ${clockLabel(b)}`;
const dayKey = (d) => `${d.status}|${d.open}|${d.close}|${d.open2}|${d.close2}`;

function dayActionLabel(d) {
  if (d.status === "closed") return "cerrado";
  if (d.status === "24h") return "24 horas";
  return d.open2 ? `${segmentLabel(d.open, d.close)} y ${segmentLabel(d.open2, d.close2)}` : segmentLabel(d.open, d.close);
}

function normalizeSpecialList(list) {
  if (!Array.isArray(list)) return [];
  const byDate = new Map();
  for (const sp of list) {
    const month = parseInt(sp?.month, 10);
    const day = parseInt(sp?.day, 10);
    if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= DAYS_IN_MONTH[month - 1])) continue;
    if (sp.status === "closed" || sp.status === "24h") {
      byDate.set(`${month}-${day}`, { month, day, status: sp.status });
    } else if (sp.status === "hours" && segmentOk(sp.open, sp.close)) {
      byDate.set(`${month}-${day}`, { month, day, status: "hours", open: sp.open, close: sp.close });
    }
  }
  return [...byDate.values()].sort((a, b) => a.month - b.month || a.day - b.day);
}

function specialClauseLabel(sp) {
  const date = `${sp.day} ${MONTHS_SHORT[sp.month - 1]}`;
  if (sp.status === "closed") return `${date} cerrado`;
  if (sp.status === "24h") return `${date} 24 horas`;
  return `${date} ${segmentLabel(sp.open, sp.close)}`;
}

/** Días válidos del mes (1-12); 0 si el mes no existe. */
export function daysInMonth(month) {
  const m = parseInt(month, 10);
  return m >= 1 && m <= 12 ? DAYS_IN_MONTH[m - 1] : 0;
}

/** Serializa el plan del editor al texto canónico que se guarda y publica. */
export function formatBusinessHours(schedule) {
  const daysIn = Array.isArray(schedule?.days) ? schedule.days : null;
  if (!daysIn) return "";
  const days = [];
  for (let i = 0; i < 7; i++) days.push(normalizeDayEntry(daysIn[i]));
  const special = normalizeSpecialList(schedule?.special);
  const closedAll = days.every((d) => d.status === "closed");
  if (closedAll && !special.length) return "Cerrado";
  const parts = [];
  let i = 0;
  while (i < 7) {
    const start = i;
    while (i + 1 < 7 && dayKey(days[i + 1]) === dayKey(days[i])) i++;
    const end = i;
    const len = end - start + 1;
    const label = len === 1
      ? WEEKDAY_LABELS[start]
      : len === 2
        ? `${WEEKDAY_LABELS[start]} y ${WEEKDAY_LABELS[end]}`
        : `${WEEKDAY_LABELS[start]} a ${WEEKDAY_LABELS[end]}`;
    parts.push(`${label} ${dayActionLabel(days[start])}`);
    i++;
  }
  let out = closedAll ? "Cerrado" : parts.join(", ");
  if (special.length) out += (out ? "; " : "") + special.map(specialClauseLabel).join(", ");
  return out;
}

function trimHoursToClause(hours, budget) {
  if (hours.length <= budget) return hours;
  let best = "";
  const re = /[,;]/g;
  let m;
  while ((m = re.exec(hours))) {
    const cand = hours.slice(0, m.index).trim();
    if (cand && cand.length <= budget) best = cand;
    if (cand.length > budget) break;
  }
  return best;
}

/**
 * Fusión «dirección · horario» respetando el contrato del servidor (160
 * caracteres en contact.address). Si no cabe todo, la dirección tiene prioridad
 * y el horario se recorta a su última cláusula completa; si no cabe ninguna,
 * el horario se omite (nunca se recorta a medias una cláusula).
 */
export function mergeContactAddress(address, hours, limit = 160) {
  const a = String(address ?? "").trim();
  const hs = String(hours ?? "").trim();
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 160;
  if (!a && !hs) return "";
  const sep = " · ";
  if (!hs) return a.slice(0, cap);
  if (!a) return hs.length <= cap ? hs : trimHoursToClause(hs, cap) || hs.slice(0, cap);
  if (a.length + sep.length + hs.length <= cap) return a + sep + hs;
  const bar = cap - a.length - sep.length;
  if (bar < 8) return a.slice(0, cap);
  const trimmed = trimHoursToClause(hs, bar);
  return trimmed ? a + sep + trimmed : a.slice(0, cap);
}

const HERO_DEFAULT_EYEBROW = "Pedidos en línea · Pago directo con CoDi";

/** Lee portada y promoción publicadas del DocumentIR (nodo hero_main). */
export function profileHeroFromDocument(doc) {
  const out = { coverUrl: "", promo: "" };
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.id === "hero_main" && node.props) {
      out.coverUrl = typeof node.props.image_url === "string" ? node.props.image_url : "";
      const eyebrow = typeof node.props.eyebrow === "string" ? node.props.eyebrow.trim() : "";
      out.promo = eyebrow && eyebrow !== HERO_DEFAULT_EYEBROW ? eyebrow : "";
      return;
    }
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child);
  };
  // El contrato real del servidor: GET /v1/sites/:id/document devuelve
  // {…, document: {root…}} (getSiteDocument envuelve; studio.js usa .document?.root).
  // Se tolera también el DocumentIR desnudo {root} para no romper otros call-sites.
  visit(doc?.document?.root ?? doc?.root);
  return out;
}

/**
 * Huella del catálogo: si no cambia entre pasadas, /facil NO reenvía la lista de
 * productos al servidor (un cambio solo de Perfil jamás reescribe fotos, vídeos
 * ni fichas editadas en otra pantalla).
 */
export function productsSyncFingerprint(products) {
  const list = Array.isArray(products) ? products : [];
  return JSON.stringify(list
    .filter((p) => p && p.active !== false && Number(p.price_cents) > 0)
    .map((p) => [
      String(p.sku || ""),
      String(p.name || ""),
      Number(p.price_cents) || 0,
      String(p.category || ""),
      String(p.description || ""),
      p.shippable !== false,
      String(p.image_url || ""),
      Array.isArray(p.image_urls) ? p.image_urls : [],
      normalizeOfferKind(p.kind) === "service" ? "SERVICE" : "PRODUCT",
      Number.isInteger(p.stock_qty) ? Number(p.stock_qty) : null,
      p.condition === "usado" ? "usado" : "nuevo",
      Array.isArray(p.variants) ? p.variants : null,
    ]));
}

/**
 * Cuenta sintética inequívoca para el modo fixture. Nunca se usa en modo live:
 * el flujo real conserva su CLABE y validación propias.
 */
export const FIXTURE_PAYOUT = Object.freeze({
  clabe: "012180123456789016",
  holder: "Cuenta de prueba ISyMarket",
  label: "Cuenta sintética de demostración · sin operaciones bancarias",
});

export function buildWhatsAppShareUrl(storeName, storeUrl) {
  const msg = `¡Hola! Ya puedes ver mi catálogo y hacer tu pedido en línea en ${storeName || "mi tienda"}: ${storeUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

/**
 * Computes a beginner-friendly pre-publish readiness checklist.
 */
export function validDeliveryZones(zones) {
  if (!Array.isArray(zones)) return [];
  return zones.slice(0, 10).flatMap(zone => {
    const kind = zone?.kind === "postal" ? "postal" : "address";
    const center = String(zone?.center ?? "").trim();
    const noRadius = zone?.radius_km == null || zone.radius_km === "";
    const radius_km = Number(zone?.radius_km);
    const centerOk = kind === "postal" ? /^[0-9]{5}$/.test(center) : center.length >= 2 && center.length <= 100;
    if (!centerOk) return [];
    if (kind === "postal" && noRadius) return [{ kind, center }];
    return Number.isFinite(radius_km) && radius_km >= 0.1 && radius_km <= 100 ? [{ kind, center, radius_km }] : [];
  });
}

export function computePublishChecklist(draft) {
  const c = draft?.contact || {};
  const waOk = whatsappCountry(c.whatsapp_country).localLens.includes(cleanWhatsAppDigits(c.whatsapp).length);
  const emailOk = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(String(c.email || "").trim());
  const nameOk = String(draft?.name || "").trim().length >= 2;
  const taglineOk = String(draft?.tagline || "").trim().length >= 4;
  const activeProducts = Array.isArray(draft?.products)
    ? draft.products.filter((p) => p && p.active !== false && Number(p.price_cents) > 0)
    : [];
  const productsOk = activeProducts.length >= 1;
  const hasPhoto = Boolean(draft?.logo_url || draft?.cover_url || activeProducts.some((p) => p.image_url));

  const items = [
    { id: "name", label: "Nombre de tu negocio", done: nameOk, required: true, step: 1 },
    { id: "whatsapp", label: "WhatsApp con lada", done: waOk, required: true, step: 1 },
    { id: "email", label: "Correo electrónico", done: emailOk, required: true, step: 1 },
    { id: "tagline", label: "Descripción corta de qué vendes", done: taglineOk, required: false, step: 1 },
    { id: "products", label: `Al menos 1 producto o servicio con precio (${activeProducts.length} listo${activeProducts.length === 1 ? "" : "s"})`, done: productsOk, required: true, step: 3 },
    { id: "photo", label: "Al menos 1 foto o logo (recomendado)", done: hasPhoto, required: false, step: 2 },
  ];

  const requiredItems = items.filter((i) => i.required);
  const requiredDone = requiredItems.filter((i) => i.done).length;
  return {
    items,
    requiredDone,
    totalRequired: requiredItems.length,
    canPublish: requiredDone === requiredItems.length,
  };
}

/**
 * Computes step-by-step Getting Started onboarding tasks with tooltip targets & live progress.
 */
export function computeOnboardingTasks(draft, meta = {}) {
  const nameDone = String(draft?.name || "").trim().length >= 2;
  const presetDone = Boolean(meta.presetTouched || nameDone);
  const styleDone = Boolean(meta.styleTouched || draft?.logo_url || draft?.cover_url || draft?.buttonSize === "lg");
  const activeProducts = Array.isArray(draft?.products)
    ? draft.products.filter((p) => p && p.active !== false && Number(p.price_cents) > 0)
    : [];
  const productDone = activeProducts.length >= 1;

  const tasks = [
    {
      id: "name",
      step: 1,
      target: "#f-name",
      title: "Escribe el nombre de tu negocio",
      tip: "Pon el nombre tal como te conocen tus clientes, o presiona “Dictar” para decirlo con tu voz.",
      done: nameDone,
    },
    {
      id: "preset",
      step: 1,
      target: ".preset-grid",
      title: "Elige a qué te dedicas",
      tip: "Al tocar tu giro preparamos textos, preguntas frecuentes y productos de ejemplo listos para editar.",
      done: presetDone,
    },
    {
      id: "style",
      step: 2,
      target: ".color-grid",
      title: "Elige estilo y color de tu tienda",
      tip: "Elige el estilo y el color de los botones.",
      done: styleDone,
    },
    {
      id: "product",
      step: 3,
      target: "#add-product-btn",
      title: "Agrega tu primer producto",
      tip: "Elige cómo agregar tu primera publicación.",
      done: productDone,
    },
    {
      id: "publish",
      step: 4,
      target: "#publish-now-btn",
      title: "Publica tu tienda",
      tip: "Revisa la lista y publica tu página.",
      done: Boolean(meta.published),
    },
  ];

  const completedCount = tasks.filter((t) => t.done).length;
  const nextTask = tasks.find((t) => !t.done) || null;
  return {
    tasks,
    completedCount,
    totalCount: tasks.length,
    percent: Math.round((completedCount / tasks.length) * 100),
    allDone: completedCount === tasks.length,
    nextTask,
  };
}

/**
 * Pure applier for conversational edit proposals onto a Modo Fácil draft.
 * Returns an immutable nextDraft, summaries of applied changes, and DocumentIR CSS tokens.
 */
export function applyProposedActionsToDraft(draft, actions = []) {
  const next = JSON.parse(JSON.stringify(draft || {}));
  next.contact = { whatsapp: "", address: "", hours: "", email: "", ...(next.contact || {}) };
  next.products = Array.isArray(next.products) ? next.products : [];
  const applied = [];

  for (const a of Array.isArray(actions) ? actions : []) {
    if (!a || typeof a !== "object") continue;
    if (a.type === "set_accent" && /^#[0-9a-fA-F]{6}$/.test(String(a.hex || ""))) {
      next.accent = String(a.hex).toLowerCase();
      applied.push(a.summary || `Color actualizado a ${next.accent}`);
    } else if (a.type === "set_theme" && STYLE_OPTIONS.some((s) => s.id === a.theme)) {
      next.theme = a.theme;
      applied.push(a.summary || `Estilo actualizado`);
    } else if (a.type === "set_button_size" && Object.prototype.hasOwnProperty.call(BUTTON_SIZE_OPTIONS, a.size)) {
      next.buttonSize = a.size;
      applied.push(a.summary || `Tamaño de botones actualizado`);
    } else if (a.type === "set_tagline" && typeof a.tagline === "string" && a.tagline.trim().length >= 2) {
      next.tagline = a.tagline.trim().slice(0, 140);
      applied.push(a.summary || "Frase principal actualizada");
    } else if (a.type === "set_hours" && typeof a.hours === "string") {
      next.contact.hours = a.hours.trim().slice(0, 110);
      applied.push(a.summary || "Horario actualizado");
    } else if (a.type === "set_promo" && typeof a.text === "string") {
      next.promoBanner = a.text.trim().slice(0, 120);
      applied.push(a.summary || (next.promoBanner ? "Promoción agregada" : "Promoción quitada"));
    } else if (a.type === "add_product" && typeof a.name === "string" && Number.isInteger(a.price_cents) && a.price_cents >= 100) {
      const existingSkus = next.products.map((p) => p.sku).filter(Boolean);
      next.products.push({
        sku: generateSku(a.name, next.products.length, existingSkus),
        name: a.name.trim().slice(0, 80),
        price_cents: a.price_cents,
        category: String(a.category || "General").trim().slice(0, 40) || "General",
        description: String(a.description || "").trim().slice(0, 200),
        variants: [],
        shippable: true,
        image_url: "",
        active: true,
      });
      applied.push(a.summary || `Producto “${a.name}” agregado`);
    } else if (a.type === "update_product_price" && typeof a.match === "string" && Number.isInteger(a.price_cents) && a.price_cents >= 100) {
      const needle = a.match.trim().toLowerCase();
      const idx = next.products.findIndex((p) => String(p?.name || "").toLowerCase().includes(needle));
      if (idx >= 0) {
        next.products[idx].price_cents = a.price_cents;
        applied.push(a.summary || `Precio de ${next.products[idx].name} actualizado`);
      }
    } else if (a.type === "set_product_availability" && typeof a.match === "string" && typeof a.active === "boolean") {
      const needle = a.match.trim().toLowerCase();
      let matched = 0;
      for (const p of next.products) {
        if (String(p?.name || "").toLowerCase().includes(needle) || String(p?.category || "").toLowerCase().includes(needle)) {
          p.active = a.active;
          matched++;
        }
      }
      if (matched > 0) applied.push(a.summary || `Disponibilidad actualizada (${matched})`);
    }
  }

  const btnSpec = BUTTON_SIZE_OPTIONS[next.buttonSize] || BUTTON_SIZE_OPTIONS.md;
  const docTokens = {
    "btn-pad": btnSpec.pad,
    "btn-font-size": btnSpec.fontSize,
    "btn-radius": btnSpec.radius,
    "btn-sm-pad": btnSpec.smPad,
    "btn-sm-font-size": btnSpec.smFontSize,
  };

  return { nextDraft: next, applied, docTokens };
}

function escHtml(v) {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeCssColor(hex, fallback = "#0f766e") {
  return /^#[0-9a-fA-F]{6}$/.test(String(hex || "").trim()) ? String(hex).trim() : fallback;
}

function safeImgUrl(url) {
  const u = String(url || "").trim();
  if (!u) return "";
  if (u.startsWith("/media/") || /^https?:\/\//i.test(u) || /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(u)) return u;
  return "";
}

/**
 * Renders a deterministic, XSS-safe standalone HTML storefront preview matching ISyMarket's layout.
 * Used for instant zero-latency preview in /facil (even offline or before server sync).
 */
export function renderLocalPreviewHtml(draft, publishedSlug = null) {
  const style = STYLE_OPTIONS.find((s) => s.id === draft?.theme) || STYLE_OPTIONS[0];
  const accent = safeCssColor(draft?.accent, "#0f766e");
  const btnSpec = BUTTON_SIZE_OPTIONS[draft?.buttonSize] || BUTTON_SIZE_OPTIONS.md;
  const promoText = escHtml(String(draft?.promoBanner || "").trim().slice(0, 120));
  const isDark = style.id === "technical-dark";
  const border = isDark ? "rgba(255,255,255,.12)" : "rgba(15,23,42,.1)";
  const muted = isDark ? "#94a3b8" : "#64748b";
  const name = escHtml(draft?.name?.trim() || "Tu negocio");
  const tagline = escHtml(draft?.tagline?.trim() || "Aquí aparecerá la frase principal de tu negocio.");
  const about = escHtml(draft?.about?.trim() || "");
  const logoUrl = safeImgUrl(draft?.logo_url);
  const coverUrl = safeImgUrl(draft?.cover_url);
  const logoFrame = clampPhotoFraming(draft?.framing?.logo);
  const coverFrame = clampPhotoFraming(draft?.framing?.cover);
  const frameCss = (f) => `object-position:${f.x}% ${f.y}%;transform:scale(${f.zoom});transform-origin:${f.x}% ${f.y}%`;
  const wa = whatsappFullNumber(draft?.contact?.whatsapp || "", draft?.contact?.whatsapp_country);
  const orderPath = typeof publishedSlug === "string" && /^[a-z0-9-]+$/.test(publishedSlug) ? "/tienda/" + publishedSlug : "";
  const waHref = wa
    ? `https://wa.me/${wa}?text=${encodeURIComponent(`Hola ${draft?.name || ""}, quiero hacer un pedido.`)}`
    : "#productos";
  const orderLink = sku => {
    const href = orderPath ? orderPath + (sku ? "?sku=" + encodeURIComponent(sku) : "") : waHref;
    return href.startsWith("#") ? 'href="#productos"' : `href="${escHtml(href)}" target="_blank" rel="noopener noreferrer"`;
  };

  const products = (Array.isArray(draft?.products) ? draft.products : []).filter((p) => p && p.active !== false);
  const cards = products.map((p, i) => {
    const img = safeImgUrl(p.image_url);
    const media = img
      ? `<img src="${escHtml(img)}" alt="${escHtml(p.name)}" class="p-img">`
      : `<div class="menu-index" aria-hidden="true">${String(i+1).padStart(2,"0")}</div>`;
    const vars = Array.isArray(p.variants) && p.variants.length
      ? `<div class="chips">${p.variants.map((v) => `<span class="chip">${escHtml(v.label)}: ${escHtml((v.options || []).join(" / "))}</span>`).join("")}</div>`
      : "";
    const pickup = p.shippable === false ? `<div class="chips"><span class="chip dash">Solo en tienda</span></div>` : "";
    return `<article class="card"><div class="card-media">${media}</div><div class="card-body"><div class="cat">${escHtml(p.category || "Producto")}</div><h3>${escHtml(p.name)}</h3>${p.description ? `<p>${escHtml(p.description)}</p>` : ""}${vars}${pickup}<div class="card-foot"><strong>${escHtml(formatMxn(p.price_cents))}</strong><a class="btn-sm" ${orderLink(p.sku)}>Pedir</a></div></div></article>`;
  }).join("\n");

  const faqItems = (Array.isArray(draft?.faq) ? draft.faq : [])
    .filter((f) => f && f.q && f.a)
    .map((f) => `<details class="faq-item"><summary>${escHtml(f.q)}</summary><p>${escHtml(f.a)}</p></details>`)
    .join("\n");

  const contactBits = [
    ...validDeliveryZones(draft?.contact?.delivery_zones).map(zone => "Entrega: " + escHtml((zone.radius_km ? zone.radius_km + " km desde " : "") + (zone.kind === "postal" ? "CP " : "") + zone.center)),
    wa ? `<a href="https://wa.me/${wa}" target="_blank" rel="noopener noreferrer">WhatsApp · ${escHtml(wa)}</a>` : "",
    draft?.contact?.phone ? `<a href="tel:${cleanWhatsAppDigits(draft.contact.phone)}">${escHtml(draft.contact.phone)}</a>` : "",
    draft?.contact?.address ? `Ubicación: ${escHtml(draft.contact.address)}` : "",
    draft?.contact?.hours ? `Horario: ${escHtml(draft.contact.hours)}` : "",
    draft?.contact?.email ? `<a href="mailto:${escHtml(encodeURIComponent(draft.contact.email).replace("%40", "@"))}">${escHtml(draft.contact.email)}</a>` : "",
  ].filter(Boolean);

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name}</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:${style.bg};color:${style.text};font-family:"Inter",system-ui,-apple-system,sans-serif;line-height:1.55;-webkit-font-smoothing:antialiased}
h1,h2,h3{font-family:"Fraunces",Georgia,serif;line-height:1.18;margin:0 0 .45rem}
.promo-strip{background:${accent};color:#fff;text-align:center;padding:8px 14px;font-size:.86rem;font-weight:600;line-height:1.35}
.wrap{max-width:960px;margin:0 auto;padding:18px 18px 44px;display:flex;flex-direction:column;gap:28px}
.head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-bottom:14px;border-bottom:1px solid ${border}}
.brand{display:flex;align-items:center;gap:10px;font-family:"Fraunces",Georgia,serif;font-weight:700;font-size:1.15rem}
.logo{width:38px;height:38px;border-radius:10px;object-fit:cover;overflow:hidden;clip-path:inset(0 round 10px)}
.mark{width:36px;height:36px;border-radius:10px;background:${accent};color:#fff;display:grid;place-items:center;font-weight:700}
.nav{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.nav a{color:${style.text};text-decoration:none;font-size:.9rem;font-weight:500}
.nav a.btn,.btn,.btn-sm{display:inline-flex;align-items:center;justify-content:center;padding:${btnSpec.pad};border-radius:${btnSpec.radius};background:${accent};color:#fff;text-decoration:none;font-weight:600;font-size:${btnSpec.fontSize}}
.btn-sm{padding:${btnSpec.smPad};font-size:${btnSpec.smFontSize}}
.btn-ghost{display:inline-flex;align-items:center;padding:${btnSpec.pad};border-radius:${btnSpec.radius};border:1px solid ${border};color:${style.text};text-decoration:none;font-size:${btnSpec.fontSize};font-weight:500}
.hero{background:${style.surface};border:1px solid ${border};border-radius:18px;padding:30px 24px;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:22px;align-items:center}
.hero h1{font-size:clamp(1.75rem,4vw,2.7rem)}
.lead{color:${muted};font-size:1.02rem;margin:0 0 14px}
.actions{display:flex;gap:10px;flex-wrap:wrap}
.cover{margin:0;border-radius:14px;overflow:hidden}
.cover img{width:100%;aspect-ratio:4/3;object-fit:contain;display:block}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px;margin-top:12px}
.card{background:${style.surface};border:1px solid ${border};border-radius:14px;overflow:hidden;display:flex;flex-direction:column}
.card-media{aspect-ratio:4/3;background:${style.bg};overflow:hidden}
.p-img{width:100%;height:100%;object-fit:contain;display:block}
.p-ph{width:100%;height:100%;display:grid;place-items:center;padding:16px;text-align:center;color:${muted};font-weight:600;font-size:.92rem}
.card-body{padding:14px;display:flex;flex-direction:column;gap:6px;flex:1}
.cat{font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:${muted}}
.card-body p{margin:0;font-size:.88rem;color:${muted}}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
.chip{font-size:.72rem;padding:2px 7px;border-radius:6px;border:1px solid ${border};color:${muted}}
.chip.dash{border-style:dashed}
.card-foot{margin-top:auto;padding-top:10px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.box{background:${style.surface};border:1px solid ${border};border-radius:16px;padding:22px}
.muted{color:${muted}}
.faq-item{border-top:1px solid ${border};padding:10px 0}
.faq-item summary{cursor:pointer;font-weight:600}
.foot{border-top:1px solid ${border};padding-top:16px;font-size:.84rem;color:${muted}}
${storefrontCss(style.id)}
</style>
</head>
<body>
${promoText ? `<div class="promo-strip" data-promo="1">${promoText}</div>` : ""}
<main class="wrap">
  <header class="head">
    <div class="brand">${logoUrl ? `<img class="logo" src="${escHtml(logoUrl)}" alt="${name}" style="${frameCss(logoFrame)}">` : `<span class="mark">${escHtml((draft?.name?.trim() || "T").slice(0, 1).toUpperCase())}</span>`}<span>${name}</span></div>
    <nav class="nav"><a href="/#comprar" target="_blank" rel="noopener noreferrer">Comprar en ISyMarket</a><a href="#productos">Productos</a><a href="#contacto">Contacto</a><a class="btn" data-btn-size="${escHtml(draft?.buttonSize || "md")}" ${orderLink()}>Hacer pedido</a></nav>
  </header>
  <section class="hero" data-shop-hero>
    <div>
      <h1>${name}</h1>
      <p class="lead">${tagline}</p>
      <div class="actions"><a class="btn" data-btn-size="${escHtml(draft?.buttonSize || "md")}" ${orderLink()}>Hacer pedido</a><a class="btn-ghost" href="#productos">Ver productos</a></div>
    </div>
    ${coverUrl ? `<figure class="cover"><img src="${escHtml(coverUrl)}" alt="${name}" style="${frameCss(coverFrame)}"></figure>` : `<figure class="print-cover">${paperPrint(style.id, draft?.name, draft?.cover_art)}</figure>`}
  </section>
  <section id="productos">
    <h2>Productos</h2>
    <p class="muted">Precios en pesos mexicanos (MXN)</p>
    ${products.length ? `<div class="grid">${cards}</div>` : `<div class="box"><p class="muted">Agrega tu primer producto en el Paso 3 y aparecerá aquí al instante.</p></div>`}
  </section>
  ${about ? `<section class="box"><h2>Sobre nosotros</h2><p>${about}</p></section>` : ""}
  ${faqItems ? `<section class="box"><h2>Preguntas frecuentes</h2>${faqItems}</section>` : ""}
  <section id="contacto" class="box">
    <h2>Contacto y entregas</h2>
    ${contactBits.length ? contactBits.map((b) => `<p>${b}</p>`).join("") : `<p class="muted">Consulta el catálogo para ver qué ofrece esta tienda.</p>`}
  </section>
  <footer class="foot">${name} · Hecho con ISyMarket</footer>
</main>
</body>
</html>`;
}

/* ============================================================================
 * Spec-compliant QR Code Generator (ISO/IEC 18004, Versions 1–6, Byte mode, ECC M)
 * Pure JS, zero external network dependencies — produces real scannable SVGs.
 * ============================================================================ */

const QR_VERSIONS_M = [
  // [version, size, dataCodewords, ecCodewordsPerBlock, blocks, alignmentCenters]
  { v: 1, size: 21, dataCW: 16, ecCW: 10, blocks: 1, align: [] },
  { v: 2, size: 25, dataCW: 28, ecCW: 16, blocks: 1, align: [6, 18] },
  { v: 3, size: 29, dataCW: 44, ecCW: 26, blocks: 1, align: [6, 22] },
  { v: 4, size: 33, dataCW: 64, ecCW: 18, blocks: 2, align: [6, 26] },
  { v: 5, size: 37, dataCW: 86, ecCW: 24, blocks: 2, align: [6, 30] },
  { v: 6, size: 41, dataCW: 108, ecCW: 16, blocks: 4, align: [6, 34] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (const b of data) {
    const factor = b ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function computeFormatBits(ecBits, mask) {
  const data = (ecBits << 3) | mask;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  const spec = QR_VERSIONS_M.find((s) => bytes.length + 2 <= s.dataCW) || QR_VERSIONS_M[QR_VERSIONS_M.length - 1];
  const payload = bytes.slice(0, spec.dataCW - 2);

  // Build bit buffer: Byte mode (0100), 8-bit length, payload, terminator, pad bytes
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  const maxBits = spec.dataCW * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    dataBytes.push(v);
  }
  const pads = [0xec, 0x11];
  let pi = 0;
  while (dataBytes.length < spec.dataCW) dataBytes.push(pads[pi++ % 2]);

  // Split into RS blocks & interleave
  const blockLen = Math.floor(spec.dataCW / spec.blocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = dataBytes.slice(b * blockLen, (b + 1) * blockLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, spec.ecCW));
  }
  const codewords = [];
  for (let i = 0; i < blockLen; i++) for (const db of dataBlocks) codewords.push(db[i]);
  for (let i = 0; i < spec.ecCW; i++) for (const eb of ecBlocks) codewords.push(eb[i]);

  // Allocate grid: 0 = light, 1 = dark; isFunc marks reserved function modules
  const n = spec.size;
  const grid = Array.from({ length: n }, () => new Uint8Array(n));
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

  const setMod = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setMod(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setMod(6, i, i % 2 === 0);
    setMod(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setMod(ar + dr, ac + dc, dark);
        }
      }
    }
  }

  // Reserve format info areas + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = n - 8; i < n; i++) {
    isFunc[8][i] = 1;
    isFunc[i][8] = 1;
  }
  setMod(n - 8, 8, true);

  // Place data bits in zigzag columns
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < n; vert++) {
      const r = upward ? n - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
        }
        // Apply mask 0: (r + c) % 2 === 0
        if ((r + c) % 2 === 0) bit ^= 1;
        grid[r][c] = bit;
        bitIdx++;
      }
    }
  }

  // Write format info for ECC Level M (ecBits = 0b00) and Mask 0
  const fmt = computeFormatBits(0b00, 0);
  for (let i = 0; i <= 5; i++) setMod(8, i, ((fmt >> (14 - i)) & 1) === 1);
  setMod(8, 7, ((fmt >> 8) & 1) === 1);
  setMod(8, 8, ((fmt >> 7) & 1) === 1);
  setMod(7, 8, ((fmt >> 6) & 1) === 1);
  for (let i = 9; i < 15; i++) setMod(14 - i, 8, ((fmt >> (14 - i)) & 1) === 1);

  for (let i = 0; i < 8; i++) setMod(n - 1 - i, 8, ((fmt >> (14 - i)) & 1) === 1);
  for (let i = 8; i < 15; i++) setMod(8, n - 15 + i, ((fmt >> (14 - i)) & 1) === 1);

  return grid;
}

export function renderQrSvg(text, { size = 220, fg = "#18181b", bg = "#ffffff", quiet = 4 } = {}) {
  const grid = encodeQrMatrix(text);
  const n = grid.length;
  const total = n + quiet * 2;
  const rects = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c]) {
        rects.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" role="img" aria-label="Código QR de tu tienda" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${escHtml(bg)}"/><path d="${rects.join("")}" fill="${escHtml(fg)}"/></svg>`;
}

const CLABE_WEIGHTS = [3, 7, 1];

/**
 * Validates an optional Mexican 18-digit CLABE (Banxico check-digit algorithm).
 */
export function validateClabe(raw) {
  const digits = String(raw || "").replace(/[\s-]+/g, "").trim();
  if (!digits) {
    return { empty: true, valid: true, normalized: "", last4: "", error: "" };
  }
  if (!/^\d+$/.test(digits)) {
    return { empty: false, valid: false, normalized: digits, last4: "", error: "Usa solo números (18 dígitos)." };
  }
  if (digits.length !== 18) {
    return { empty: false, valid: false, normalized: digits, last4: "", error: `Faltan dígitos: van ${digits.length} de 18.` };
  }
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += (Number(digits[i]) * CLABE_WEIGHTS[i % 3]) % 10;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  if (checkDigit !== Number(digits[17])) {
    return { empty: false, valid: false, normalized: digits, last4: "", error: "El dígito verificador de la CLABE no coincide." };
  }
  return { empty: false, valid: true, normalized: digits, last4: digits.slice(-4), error: "" };
}

/**
 * Normalizes a product record from Open Food Facts API (barcode or search) into ISyMarket product fields.
 */
export function parseOpenFoodFactsProduct(raw) {
  if (!raw || typeof raw !== "object") return null;
  const nameRaw = String(raw.product_name_es || raw.product_name || raw.generic_name_es || raw.generic_name || "").trim();
  const brand = String(raw.brands || "").split(",")[0]?.trim() || "";
  const qty = String(raw.quantity || "").trim();
  if (!nameRaw) return null;
  const fullName = [nameRaw, brand && !nameRaw.toLowerCase().includes(brand.toLowerCase()) ? brand : "", qty && !nameRaw.toLowerCase().includes(qty.toLowerCase()) ? qty : ""]
    .filter(Boolean)
    .join(" ")
    .slice(0, 80);
  const catRaw = String(raw.categories || "").split(",")[0]?.replace(/^[a-z]{2}:/i, "").trim() || "Abarrotes";
  const imgCandidates = [raw.image_front_small_url, raw.image_front_url, raw.image_small_url, raw.image_url];
  const img = imgCandidates.find((u) => typeof u === "string" && /^https:\/\//i.test(u.trim())) || "";
  const desc = [brand ? `Marca: ${brand}` : "", qty ? `Presentación: ${qty}` : ""].filter(Boolean).join(" · ").slice(0, 240);
  return {
    name: fullName,
    category: catRaw.slice(0, 40) || "Abarrotes",
    description: desc,
    image_url: img.trim(),
    barcode: String(raw.code || raw._id || "").replace(/\D+/g, ""),
  };
}

/* ---------- Alertas por fechas especiales (festivos fijos de México) ------
 * Plus pedido por Diego: una semana antes de cada festivo fijo del calendario
 * mexicano, el negocio recibe una alerta en el editor preguntando si atenderá
 * servicio normal, especial o cerrado; un día antes se lo recuerda si no
 * registró cambios. La lógica es pura y determinista: el «hoy» se inyecta
 * para poder probarla con fechas arbitrarias.
 * ---------------------------------------------------------------------- */

/** Festivos fijos (no se mueven a lunes): los que de verdad cambian el
 * servicio de un negocio local. Los movibles (Constitución, Juárez,
 * Revolución) quedan fuera porque su fecha varía cada año. */
export const HOLIDAYS_MX = [
  { month: 1, day: 1, name: "Año Nuevo" },
  { month: 5, day: 1, name: "Día del Trabajo" },
  { month: 9, day: 16, name: "Independencia de México" },
  { month: 11, day: 2, name: "Día de Muertos" },
  { month: 12, day: 24, name: "Nochebuena" },
  { month: 12, day: 25, name: "Navidad" },
  { month: 12, day: 31, name: "Fin de año" },
];

/** Ventana máxima de aviso previo, en días (alerta una semana antes). */
export const HOLIDAY_ALERT_WINDOW_DAYS = 7;

function localMidnight(date) {
  const d = date instanceof Date ? date : new Date(date);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Días que faltan para la próxima ocurrencia del mes/día dado (repite cada
 * año; hoy devuelve 0; ya pasado este año cuenta el siguiente). */
export function holidayDaysUntil(month, day, today = new Date()) {
  if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= daysInMonth(month))) return null;
  const base = localMidnight(today);
  if (Number.isNaN(base.getTime())) return null;
  const year = base.getFullYear();
  let target = new Date(year, month - 1, day);
  if (target < base) target = new Date(year + 1, month - 1, day);
  return Math.round((target - base) / 86_400_000);
}

/** ISO «YYYY-MM-DD» de la ocurrencia que está por venir de un festivo. */
function holidayIso(month, day, today) {
  const base = localMidnight(today);
  const year = base.getFullYear();
  const target = new Date(year, month - 1, day);
  const y = target < base ? year + 1 : year;
  return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Decide qué alerta de festivo mostrar (o ninguna). La respuesta del negocio
 * puede ser: nada (null), alerta de ventana (≤7 días) o recordatorio final
 * (≤1 día, cuando ya dijo «servicio normal» o nunca contestó).
 *
 * - Si ya registró una fecha especial para ese festivo, no se le vuelve a
 *   preguntar (sí hubo cambios).
 * - «Servicio normal» silencia la alerta de ventana; el recordatorio del día
 *   anterior sigue apareciendo salvo que también lo haya cerrado.
 */
export function pickHolidayAlert({
  special = [],
  answeredNormal = [],
  reminderDone = [],
  today = new Date(),
} = {}) {
  const base = localMidnight(today);
  if (Number.isNaN(base.getTime())) return null;
  const normal = new Set(answeredNormal.map((x) => String(x)));
  const done = new Set(reminderDone.map((x) => String(x)));
  const withSpecial = new Set(
    (Array.isArray(special) ? special : [])
      .filter((s) => s && Number(s.month) >= 1 && Number(s.day) >= 1)
      .map((s) => `${Number(s.month)}|${Number(s.day)}`),
  );
  let best = null;
  for (const h of HOLIDAYS_MX) {
    const daysUntil = holidayDaysUntil(h.month, h.day, base);
    if (daysUntil === null || daysUntil < 0 || daysUntil > HOLIDAY_ALERT_WINDOW_DAYS) continue;
    if (withSpecial.has(`${h.month}|${h.day}`)) continue;
    const iso = holidayIso(h.month, h.day, base);
    const isReminder = daysUntil <= 1;
    if (isReminder) {
      if (done.has(iso)) continue;
    } else if (normal.has(iso)) {
      continue;
    }
    if (!best || daysUntil < best.daysUntil) {
      best = {
        month: h.month,
        day: h.day,
        year: Number(iso.slice(0, 4)),
        iso,
        name: h.name,
        daysUntil,
        isReminder,
      };
    }
  }
  return best;
}

/** Etiqueta «24 dic» para mostrar en la alerta. */
export function holidayShortLabel(holiday) {
  if (!holiday) return "";
  return `${holiday.day} ${MONTHS_SHORT[holiday.month - 1]}`;
}

/** Frase amable según cuánto falta: «hoy», «mañana», «en N días». */
export function holidayCountdownText(daysUntil) {
  if (daysUntil === 0) return "hoy";
  if (daysUntil === 1) return "mañana";
  return `en ${daysUntil} días`;
}
