// ISyMarket — CoDIA: lógica pura del recorrido conversacional.
// Sin DOM ni red: determinista (mismas respuestas => misma página) y probada con bun.
// El copy vive aquí para que las pruebas vigilen que nunca se meta jerga de trámite
// (palabras prohibidas: categoría, subcategoría, atributo, onboarding, validación,
// conversión, formulario, KYC).
//
// Recorrido (7 turnos): qué ofreces -> eslogan -> nombre -> código postal (zona)
//   -> [pausa amable con voz que avanza sola] -> quiénes son tus clientes
//   -> cómo te pagan hoy -> qué te gustaría lograr primero -> resumen.
// La clasificación por giro NO se pide ni se sugiere durante la conversación:
// CoDIA la organiza al final, en el resumen, siempre marcada como sugerencia
// y con opción de corregir. El giro declarado (las palabras de la persona) es
// la verdad confirmada; nada lo sustituye.

import { CATEGORIES, prohibitedMatch } from "./taxonomy.js";

// ---------- Copy del recorrido ----------

export const WIZARD_ENTRY = {
  again: "Empezar de nuevo",
};

export const WIZARD_QUESTIONS = [
  {
    id: "what",
    title: "¡Cuéntame! ¿Qué producto o servicio ofreces?",
    help: "Con tus palabras. CoDIA te escucha o puedes escribirlo.",
    kind: "what",
    required: true,
  },
  {
    id: "slogan",
    title: "¿Tu negocio ya tiene un eslogan?",
    help: "Si no tiene, lo inventamos juntos o lo dejamos para después.",
    kind: "slogan",
    required: false,
  },
  {
    id: "name",
    title: "¿Cómo se llama tu negocio?",
    help: "Si todavía no tiene nombre, no te apures: te ayudo a bautizarlo.",
    kind: "name",
    magic: "Ponle nombre por mí",
    required: false,
  },
  {
    id: "zone",
    title: "¿Cuál es el código postal de tu negocio?",
    help: "Dímelo con sus cinco dígitos. Con eso sé tu zona.",
    kind: "zone",
    required: true,
  },
  {
    id: "customers",
    title: "¿Quién te compra normalmente?",
    help: "Dímelo con tus palabras o elige una o varias opciones.",
    kind: "customers",
    required: false,
  },
  {
    id: "payments",
    title: "¿Cómo te pagan hoy?",
    help: "Nada se configura aquí. Es dato para tu página.",
    kind: "payments",
    options: [
      { id: "efectivo", label: "Efectivo" },
      { id: "transferencia", label: "Transferencia" },
      { id: "codi", label: "CoDi" },
      { id: "terminal", label: "Terminal" },
      { id: "ninguna", label: "Ninguna de las anteriores" },
    ],
    required: false,
  },
  {
    id: "goals",
    title: "¿Qué te gustaría lograr primero?",
    help: "Lo que más te urge primero; lo demás sale solo.",
    kind: "multi",
    options: [
      { id: "encontrar", label: "Que me encuentren" },
      { id: "profesional", label: "Verse profesional" },
      { id: "pedidos", label: "Recibir pedidos" },
      { id: "ordenar", label: "Ordenar mi catálogo" },
      { id: "vender", label: "Vender más" },
    ],
    required: false,
  },
];

// Cierre del asistente: tras las preguntas NO se muestra ni se habla ningún
// texto de «Ya casi» (se repetía con la pantalla creada); la voz que sí suena
// aquí es el título de la propuesta (PROPOSAL_TITLE, dicha con sayDalia).
export const PROPOSAL_TITLE = "Esta es tu página ideal";
export const PROPOSAL_NOTE = "Nada se publica solo: queda en borrador y la retocamos juntos cuando quieras.";
export const CREATE_CTA = "Crear mi página";
export const CREATE_ACCOUNT_CTA = "Crear mi cuenta";
export const RETRY_CTA = "¿Lo intentamos otra vez?";
export const CREATE_ERROR = "No pude crear tu página ahora. Tus respuestas siguen guardadas.";
export const CREATED_TEXT = "¡Ya Casi! ¡Hay poco por Editar y Muchos clientes esperándote!";
export const EDIT_CTA = "Tienda";
export const EDIT_PROFILE_CTA = "Perfil";
export const EDIT_PRODUCTS_CTA = "Producto/Servicio";
export const EDIT_CHARGES_CTA = "Cobros";
export const CONTACT_HELP = "Tu correo y tu teléfono son para tu cuenta; no se publican en la tienda.";
export const CONTACT_ERROR = "Revisa tu correo y tu teléfono de diez dígitos.";
export const TRANSCRIBE_NOTE = "Verifica que los datos se transcriban conforme lo que tú necesitas.";
export const PROHIBITED_REPLY = "Mmm, eso todavía no lo podemos atender (autos, casas, alquileres…). Cuéntame qué más vendes.";
export const MIN_CHARS_REPLY = "Escríbeme qué ofreces, aunque sea con dos letras.";
export const SUGGESTION_TAG = "Sugerencia de CoDIA";
export const PENDING_CLASSIFICATION = "Clasificación pendiente de revisión";
export const SUGGEST_CHIPS_TITLE = "¿Cuál se parece más a lo tuyo? Toca una o deja tu giro como está.";
export const CP_CONFIRM_HELP = "Tú decides si haces entregas a domicilio";
export const LOCAL_DELIVERY_NOTE = "Si cuentas con quien entregue, puedes activar Entrega local cuando quieras desde Mi negocio. Así los clientes de tu zona podrán recibir sus pedidos.";
export const PEY_COBROS_TITLE = "Cobra con CoDi vía Pey";
export const PEY_COBROS_HELP = "Tus clientes pagan desde la app de su banco. Pey confirma el cobro y el dinero llega a la cuenta de tu negocio.";
export const PAYOUT_PENDING_NOTE = "Tu página arranca sin cuenta de cobro: la habilitas desde Mi negocio cuando quieras.";

// ---------- Utilidades de texto ----------

export function norm(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\sñ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleCaseFirst(value) {
  const s = String(value || "").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}

/** «Las imprentas de mi zona» -> «imprentas de mi zona» (para el eco de CoDIA). */
export function stripLeadingArticle(text) {
  return String(text || "").trim().replace(/^(las?|los?|unos?|unas?|mis|mis)\s+/i, "");
}

// ---------- Turnos reales: ecos de CoDIA ----------

/** Q1. Eco uniforme con el resto del recorrido: «Entendí que ofreces …» + confirmación. */
export function whatEcho(text) {
  return `Entendí que ofreces ${String(text || "").trim()}.`;
}

/** Q2. Eslogan: eco con confirmación. */
export function sloganEcho(text) {
  return `Entendí que tu eslogan es «${String(text || "").trim()}». ¿Así es?`;
}

/** Q3 (zona). Eco del CP confirmado, conservando los ceros iniciales. */
export function zoneEchoCp(cp, municipio, estado) {
  return `Entendí que tu código postal es ${cp} — ${municipio}, ${estado}. ¿Así es?`;
}

/** Q3 (zona). Eco de la alternativa estado + municipio, sin CP. */
export function zoneEchoAlt(municipio, estado) {
  return `Entendí que estás en ${municipio}, ${estado}. ¿Así es?`;
}

/** Q5 (clientes). Eco con confirmación; distingue público actual de público deseado. */
export function customersEcho(text, desired = false) {
  const said = stripLeadingArticle(text);
  return desired
    ? `Entendí que te gustaría llegar a ${said}. ¿Así es?`
    : `Entendí que tus clientes son ${said}. ¿Así es?`;
}

export const DESIRED_QUESTION = "¿A quién te gustaría llegar?";
export const CHANNEL_PREFIX = "¿Quién te compra por ";

/** Canales: por dónde te encuentran no es quién te compra. Si sólo nombran canal, CoDIA repregunta. */const CHANNELS = [
  { re: /\bwhatsapp\b/i, name: "WhatsApp" },
  { re: /\bfacebook\b/i, name: "Facebook" },
  { re: /\binstagram\b/i, name: "Instagram" },
  { re: /\btik\s?tok\b/i, name: "TikTok" },
];

export function channelOnly(text) {
  const t = String(text || "");
  if (!CHANNELS.some((c) => c.re.test(t))) return null;
  const withoutChannels = CHANNELS.reduce((acc, c) => acc.replace(c.re, " "), t);
  const rest = norm(withoutChannels).replace(/\b(whatsapp|facebook|instagram|tik ?tok)\b/g, " ").replace(/\s+/g, " ").trim();
  // Si queda algo sustantivo aparte del canal, no es «sólo canal».
  const words = rest.split(" ").filter((w) => w.length >= 4);
  return words.length === 0 ? CHANNELS.find((c) => c.re.test(t)).name : null;
}

/** «todavía no vendo», «aún no tengo clientes»… -> turno de público deseado. */
export function notSelling(text) {
  return /\b(aun|todavia)\s+no\b|\bno\s+(vendo|tengo\s+(clientes|ventas)|vendo\s+(todavia|aun|nada))\b|\bcero\s+clientes\b|\bempezando\b|\bvoy\s+a\s+empezar\b/i.test(String(text || ""));
}

/** «no sé», «ayúdame», «no tengo idea»… -> CoDIA propone ejemplos.
 *  Sin \b final: tras «é» (no \w en JS) la frontera nunca existe y la frase no matchea. */
export function needsHelp(text) {
  return /\b(no\s*s[eé]|nose|no\s+tengo\s+idea|no\s+s[ée]\s+qu[ée]|ay[uú]dame|dame\s+ejemplos?|sugi[ée]reme|qu[ée]\s+me\s+sugieres)/i.test(String(text || "").trim());
}

/**
 * Dos o tres ejemplos de clientes relacionados con lo que ofrece. Sólo se muestran
 * cuando la persona pide ayuda: apoyan el diálogo, no son una lista inicial.
 */
export function customerExamples(what) {
  const q = norm(what);
  const c = classifyGiro(what);
  const byCategory = {
    abarrotes: ["Los vecinos de la cuadra", "Familias que piden por teléfono", "Gente que pasa de regreso del trabajo"],
    comida: ["Familias del rumbo", "Oficinas que piden para comer", "Vecinos que pasan por encargo"],
    belleza: ["Vecinas que se arreglan cada semana", "Gente que llega por recomendación", "Negocios que piden arreglos para su equipo"],
    moda: ["Personas de tu zona que buscan estilo", "Jóvenes que siguen tu marca", "Vecinos que piden talla aparte"],
    ferreteria: ["Vecinos arreglando su casa", "Albañiles y plomeros de la zona", "Negocios que piden material por encargo"],
    tecnologia: ["Personas con celular dañado", "Estudiantes que necesitan accesorios", "Negocios que piden equipos"],
    mascotas: ["Dueños de perros y gatos", "Vecinos que piden croquetas a domicilio", "Veterinarias de la zona"],
    deportes: ["Equipos del barrio", "Gente que empieza a ejercitar", "Escuelas que piden uniformes"],
    hogar: ["Familias del rumbo", "Vecinos que están mudándose", "Negocios que decoran su local"],
    bebes: ["Papás y mamás primerizos", "Familias que esperan bebé", "Escuelas y guarderías"],
    papeleria: ["Escuelas y oficinas", "Estudiantes de la zona", "Negocios que piden impresos"],
    servicios: ["Casas y vecinos de tu zona", "Negocios que necesitan tu oficio", "Personas que te recomienden"],
  };
  if (/\b(imprent|grafic|impresi|serigra|litograf)/.test(q)) {
    return ["Imprentas de tu zona", "Diseñadores independientes", "Negocios que encargan impresos"];
  }
  if (c?.category && byCategory[c.category.id]) return byCategory[c.category.id];
  return ["Personas de tu zona", "Negocios que necesitan lo tuyo", "Quien ya te compra y quiere volver"];
}

export const CUSTOMER_OPTIONS = [
  { id: "vecinos", label: "Vecinos de mi zona", match: /\b(vecin[oa]s?|barrio|colonia|gente de la zona)\b/ },
  { id: "familias", label: "Familias", match: /\b(familias?|papas|mamas)\b/ },
  { id: "negocios", label: "Otros negocios", match: /\b(negocios?|empresas?|tiendas?|comercios?|imprentas?|restaurantes?)\b/ },
  { id: "escuelas", label: "Escuelas u oficinas", match: /\b(escuelas?|oficinas?|colegios?|universidades?)\b/ },
];

export function parseCustomers(text) {
  const normalized = norm(text);
  return CUSTOMER_OPTIONS.filter(({ match }) => match.test(normalized)).map(({ id }) => id);
}

export function spokenConfirmation(text) {
  const answer = norm(text).trim();
  if (/^(no\b|nop\b|negativo\b|incorrecto\b|para nada\b)|\b(corrige|corregir|corregirlo|corrijo|correccion|cambiarlo|te equivocaste|no es correcto|no es asi|no estoy de acuerdo|no esta bien)\b/.test(answer)) return "no";
  if (/\bpero\b/.test(answer)) return null;
  if (/^(si\b|asi es\b|correcto\b|exacto\b|de acuerdo\b|estoy de acuerdo\b|esta bien\b|afirmativo\b|claro\b|confirmo\b|dale\b|perfecto\b)/.test(answer)) return "yes";
  return null;
}

// ---------- Q6: pagos ----------

/**
 * Entiende respuestas habladas o escritas: «en efectivo y por transferencia» ->
 * ["efectivo", "transferencia"]. «Ninguna de las anteriores» se elige sola
 * (excluye a las demás). Devuelve null cuando no entendió nada.
 */
export function parsePayments(text) {
  const q = norm(text);
  if (!q) return null;
  const picked = [];
  const add = (id) => { if (!picked.includes(id)) picked.push(id); };
  if (/\bninguna\b|\bninguno\b|\bno\s+(me\s+)?pagan\b|\bninguna\s+de\s+las\s+anteriores\b/.test(q)) return ["ninguna"];
  if (/\b(efectivo|billetes?|monedas?|cash)\b/.test(q)) add("efectivo");
  if (/\b(transferencias?|spei|depositos?|clabe)\b/.test(q)) add("transferencia");
  if (/\b(co\s?di|c\s*o\s*d\s*i|codee?|cody)\b/.test(q)) add("codi");
  if (/\b(terminal|tarjetas?|datafono|pos|debito|credito)\b/.test(q)) add("terminal");
  return picked.length ? picked : null;
}

/** Eco de pagos: repite lo que entendió, combinando métodos reales. */
export function paymentsEcho(ids) {
  const spoken = {
    efectivo: "en efectivo",
    transferencia: "por transferencia",
    codi: "con CoDi",
    terminal: "con terminal",
    ninguna: "que hoy ninguna de esas formas aplica",
    todavia: "que casi no vendes todavía",
  };
  const list = (Array.isArray(ids) ? ids : []).map((id) => spoken[id]).filter(Boolean);
  if (!list.length) return "";
  if (list.length === 1) return `Entendí que te pagan ${list[0]}. ¿Así es?`;
  const head = list.slice(0, -1).join(", ");
  return `Entendí que te pagan ${head} y ${list[list.length - 1]}. ¿Así es?`;
}

// ---------- Objetivo: opciones por voz, texto o toque ----------

/**
 * Interpreta lo escrito/dictado en la pregunta de objetivo y devuelve los ids de
 * las opciones que correspondan. Las opciones visibles siguen mandando; esto sólo
 * permite contestar hablando o escribiendo sin quitar los chips.
 */
export function parseGoals(text) {
  const q = norm(text);
  if (!q) return [];
  const picked = new Set();
  if (/\b(encontr|busqu|visible|google|maps)/.test(q) || /\b(me conozcan|que me vean)\b/.test(q)) picked.add("encontrar");
  if (/\b(profesional|confianza|serio|imagen|presenta)/.test(q)) picked.add("profesional");
  if (/\b(pedidos?|encargos?|ordenes? de compra|apartar)/.test(q)) picked.add("pedidos");
  if (/\b(ordenar|organizar|catalogo|inventario|menu)/.test(q)) picked.add("ordenar");
  if (/\b(vender|ventas?|crecer|mas clientes)/.test(q)) picked.add("vender");
  return [...picked];
}

// ---------- Zona: código postal ----------

/** Extrae el CP de lo dictado/escrito: exactamente cinco dígitos; conserva ceros iniciales.
 *  El dictado a veces parte el número («0600 0», «06 000»): se unen los grupos y se
 *  acepta sólo si el resultado son cinco dígitos exactos; nada se rellena ni se recorta. */
export function parseCp(text) {
  const t = String(text || "").replace(/[.,;:!?]/g, " ");
  const m = t.match(/(?<!\d)(\d{5})(?!\d)/);
  if (m) return m[1];
  const collapsed = t.replace(/\s+/g, "");
  if (/^\d{5}$/.test(collapsed)) return collapsed;
  return null;
}

export function isValidCp(cp) {
  return /^\d{5}$/.test(String(cp || ""));
}

// ---------- Contacto del alta demo (correo y teléfono) ----------
//
// Sólo se usan para validar el formulario del alta en la demo: no se publican en la
// tienda ni disparan envíos. El teléfono es nacional: prefijo fijo México +52 y
// exactamente diez dígitos (nueve u once dejan la acción deshabilitada).

export function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || "").trim());
}

/** Dígitos nacionales: acepta «+52 55 1234 5678» y devuelve «5512345678». */
export function phoneDigits(value) {
  let d = String(value || "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("52")) d = d.slice(2);
  return d;
}

export function validPhoneMx(value) {
  return phoneDigits(value).length === 10;
}

/** Texto de zona para el resumen. Sin dirección exacta: zona = municipio/estado (+ CP). */
export function zoneDisplay(zone) {
  if (!zone) return "";
  const parts = [];
  if (zone.municipio) parts.push(zone.municipio);
  if (zone.estado) parts.push(zone.estado);
  const base = parts.join(", ");
  return zone.cp ? `${base} · CP ${zone.cp}` : base;
}

// ---------- Clasificación por giro (sólo en el resumen) ----------
//
// «Productos y servicios para las artes gráficas» NUNCA sale como Papelería/«Arte y
// manualidades»: esa coincidencia era débil (la palabra «arte»). Aquí sólo cuentan
// coincidencias claras: el giro exacto contra etiquetas, subetiquetas y ejemplos
// revisados de la taxonomía, o una palabra distintiva (5+ letras) bien anclada.
// Distinguir exacta de cercana: «Arte y manualidades» no es una identificación
// exacta de «Artes gráficas»; si no hay categoría adecuada, se declara el giro,
// queda «Clasificación pendiente de revisión» y se registra en la cola del equipo.

const STOPWORDS = new Set([
  "sin", "con", "para", "por", "del", "los", "las", "una", "unos", "unas", "que",
  "mas", "muy", "ante", "bajo", "entre", "sobre", "contra", "desde", "hasta", "via",
  "vendo", "vendemos", "ofrezco", "ofrezco", "hago", "mi", "negocio", "servicios", "productos",
  "todo", "tipo", "clase", "cosa", "cosas",
]);

/**
 * Clasifica el giro declarado.
 *  - { exact: true,  category, subcategory }  coincidencia clara y directa
 *  - { exact: false, category, subcategory }  coincidencia cercana (sólo sugerencia)
 *  - null                                     sin coincidencia clara: giro declarado
 *    se conserva y la clasificación queda pendiente de revisión.
 */
export function classifyGiro(text) {
  const q = norm(text);
  if (!q) return null;

  // 1) Coincidencia exacta: el giro completo es una etiqueta, subetiqueta o ejemplo revisado.
  for (const category of CATEGORIES) {
    if (q === norm(category.label)) return { exact: true, category, subcategory: null };
    for (const sub of category.subcategories) {
      if (q === norm(sub.label)) return { exact: true, category, subcategory: sub };
    }
    for (const example of category.examples || []) {
      if (q === norm(example)) return { exact: true, category, subcategory: null };
    }
  }

  // 1b) Una sola palabra que ES la identidad del estante o subestante (>=6 letras):
  //     «abarrotes», «papelería», «ferretería» son coincidencias exactas. Palabras
  //     cortas y ambiguas («arte», «ropa») no clasifican solas.
  if (!q.includes(" ")) {
    for (const category of CATEGORIES) {
      const labelWords = norm(category.label).split(" ");
      if (labelWords.includes(q) && q.length >= 6) return { exact: true, category, subcategory: null };
      for (const sub of category.subcategories) {
        if (norm(sub.label).split(" ").includes(q) && q.length >= 6) return { exact: true, category, subcategory: sub };
      }
    }
  }

  // 2) Coincidencia cercana: una palabra distintiva (>=5 letras, sin stopwords) del giro
  //    aparece en la etiqueta, subetiqueta o ejemplos revisados del estante. Palabras
  //    cortas y ambiguas («arte» dentro de «artes gráficas») ya no disparan estantes.
  let best = null;
  for (const category of CATEGORIES) {
    let score = 0;
    let sub = null;
    // Subetiquetas: la palabra distintiva vive en la subetiqueta.
    for (const candidate of category.subcategories) {
      const words = norm(candidate.label).split(" ");
      for (const w of q.split(" ")) {
        if (w.length >= 5 && !STOPWORDS.has(w) && words.includes(w) && w.length > score) {
          score = w.length;
          sub = candidate;
        }
      }
    }
    // Etiqueta + ejemplos revisados.
    const hayWords = norm(`${category.label} ${(category.examples || []).join(" ")}`).split(" ");
    for (const w of new Set(q.split(" "))) {
      if (w.length < 5 || STOPWORDS.has(w)) continue;
      if (hayWords.includes(w) && w.length > score) { score = w.length; sub = null; }
    }
    // Frase de ejemplo completa dentro del giro («tacos al pastor» completo).
    for (const example of category.examples || []) {
      const t = norm(example);
      if (t.length >= 8 && q.includes(t) && t.length + 2 > score) { score = t.length + 2; sub = null; }
    }
    if (score <= 0) continue;
    if (!best || score > best.score) best = { category, subcategory: sub, score };
  }
  if (!best) return null;
  return { exact: false, category: best.category, subcategory: best.subcategory };
}

// Referencias sugeridas para el resumen. Se muestran sin aplicarlas a la tienda.
const STORE_IDEAS = {
  antojitos: { template: "Fuego & Mesa", products: ["Orden de tacos", "Quesadillas", "Agua fresca"] },
  cafe: { template: "Bruma / Café", products: ["Café de la casa", "Pan dulce", "Bebida fría"] },
  despensa: { template: "La Esquina", products: ["Arroz", "Frijol", "Aceite"] },
};

/** Etiqueta legible de una clasificación: «Papelería, arte y regalos · Arte y manualidades». */
export function classificationLabel(resolved) {
  if (!resolved?.category) return "";
  return `${resolved.category.label}${resolved.subcategory ? ` · ${resolved.subcategory.label}` : ""}`;
}

/**
 * Eslogan que CoDIA puede proponer (si la persona lo pide). Determinista, sin
 * promesas falsas: describe lo que la persona declaró, nada de entregas ni cobros.
 */
export function sloganProposal(what) {
  const w = String(what || "").trim();
  if (!w) return UNIFORM_TAGLINE;
  const q = norm(w);
  const options = [
    `${titleCaseFirst(w)}, con trato directo y sin vueltas`,
    `Lo que necesitas de ${w.toLowerCase()}, a un mensaje de distancia`,
    `${titleCaseFirst(w)}: bien hecho, bien pedido`,
  ];
  return options[hashSeed(q) % options.length];
}

// ---------- Nombres con semilla (deterministas) ----------

const SHORT_WORD = {
  abarrotes: "Abarrotes",
  comida: "Antojitos",
  hogar: "Hogar",
  belleza: "Belleza",
  moda: "Moda",
  bebes: "Bebés",
  ferreteria: "Ferretería",
  papeleria: "Papelería",
  tecnologia: "Tecnología",
  mascotas: "Mascotas",
  deportes: "Deportes",
  servicios: "Servicios",
};

const NAME_BANKS = {
  abarrotes: ["La Esquina de Siempre", "Miscelánea Doña Lupe", "Abarrotes El Surtido", "La Tiendita de la Colonia", "Súper Casa Chica"],
  comida: ["El Buen Sabor", "La Cocina del Barrio", "El Comal de la Esquina", "Sazón de Casa", "Los Antojos de Hoy"],
  hogar: ["Casa Bonita", "El Rincón del Hogar", "Todo pa' tu Casa", "Hogar y Punto"],
  belleza: ["El Toque Fino", "Estética Mi Estilo", "Guapa Siempre", "Belleza de Barrio"],
  moda: ["El Clóset del Barrio", "Boutique la Tuya", "Vístete Feliz", "Moda que Abraza"],
  bebes: ["Mundo de Bebé", "Peques Felices", "Todo pa' mi Bebé", "Jugueticos"],
  ferreteria: ["La Ferretería Amiga", "El Tornillo Justo", "Ferretería del Barrio", "Todo para tu Obra"],
  papeleria: ["Papelería la Letra", "Arte y Detalles", "El Cuaderno Feliz", "Regalos con Cariño"],
  tecnologia: ["TecniCelular", "El Accesorio Justo", "Repara Fácil", "Tecno Amiga"],
  mascotas: ["Patitas Felices", "El Mundo de mi Perro", "Huellitas", "Petquería"],
  deportes: ["Sports del Barrio", "En Movimiento", "Todo Deporte", "La Cancha"],
  servicios: ["Servicio a la Mano", "El Oficio Confiable", "Manos a tu Casa", "Trabajo Bien Hecho"],
};

const GENERIC_NAMES = ["Mi Negocio de Confianza", "Negocio en Serio", "La Tienda de la Esquina", "El Punto de Venta"];

function hashSeed(text) {
  let h = 2166136261;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    a = (a ^ (a >>> 15)) | 0;
    let t = Math.imul(a ^ (a >>> 7), 61 | a);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tres propuestas de nombre, siempre iguales para las mismas respuestas. */
export function nameProposals(answers) {
  const resolved = classifyGiro(answers?.what || "");
  const bank = (resolved && NAME_BANKS[resolved.category.id]) || GENERIC_NAMES;
  const rng = mulberry32(hashSeed(`${answers?.what || ""}|${answers?.name || ""}|${answers?.zone ? zoneDisplay(answers.zone) : answers?.place || ""}`));
  const out = [];
  const place = titleCaseFirst(String(answers?.place || answers?.zone?.municipio || "").trim()).slice(0, 24);
  const word = resolved ? SHORT_WORD[resolved.category.id] : null;
  if (word && place) out.push(`${word} ${place}`);
  const shuffled = bank.slice().sort(() => rng() - 0.5);
  for (const n of shuffled) {
    if (out.length >= 3) break;
    if (!out.includes(n)) out.push(n);
  }
  for (const n of GENERIC_NAMES) {
    if (out.length >= 3) break;
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

// ---------- La página ideal ----------

/** Presentación uniforme de ISyMarket para tiendas nuevas: el comerciante no elige estilo aquí. */
export const UNIFORM_THEME = "clean-commerce";
export const UNIFORM_ACCENT = "#0d5c50";
export const UNIFORM_TAGLINE = "Lo tuyo, bien presentado";

function optionLabel(questionId, optionId) {
  const q = WIZARD_QUESTIONS.find((x) => x.id === questionId);
  const opt = q?.options?.find((o) => o.id === optionId);
  return opt?.label || "";
}

function labelsOf(questionId, ids) {
  return (Array.isArray(ids) ? ids : []).map((id) => optionLabel(questionId, id)).filter(Boolean);
}

function faqFor(answers) {
  // FAQs informativas, sólo de lo que la persona confirmó. La entrega NO se asume:
  // su control vive en Mi negocio («Entrega local», opt-in del comerciante).
  const out = [];
  const payments = Array.isArray(answers?.payments) ? answers.payments : [];
  if (payments.includes("efectivo")) out.push({ q: "¿Puedo pagar en efectivo?", a: "Sí, pagas al recibir tu pedido." });
  if (payments.includes("transferencia") || payments.includes("codi")) out.push({ q: "¿Aceptan transferencia o CoDi?", a: "Sí; al confirmar tu pedido te pasamos los datos." });
  if (payments.includes("todavia")) out.push({ q: "¿Cómo hago mi primer pedido?", a: "Toca el botón de WhatsApp y lo apartamos contigo." });
  return out.slice(0, 6);
}

function aboutFor(answers) {
  const bits = [];
  const what = String(answers?.what || "").trim();
  if (what) bits.push(titleCaseFirst(what));
  const zone = zoneDisplay(answers?.zone);
  if (zone) bits.push(`Estamos en ${zone}.`);
  else if (answers?.place) bits.push(`Estamos en ${titleCaseFirst(answers.place)}.`);
  const customersText = String(answers?.customersText || "").trim();
  if (customersText) {
    bits.push(answers?.customersDesired ? `Nos gustaría llegar a ${stripLeadingArticle(customersText)}.` : `Nuestros clientes: ${stripLeadingArticle(customersText)}.`);
  } else {
    const customers = Array.isArray(answers?.customers) ? answers.customers : [];
    if (customers.includes("vecinos")) bits.push("Los vecinos del barrio nos respaldan.");
    else if (customers.includes("nuevos")) bits.push("Y siempre llegan clientes nuevos por la página.");
    else if (customers.includes("whatsapp")) bits.push("Los pedidos por WhatsApp son pan de cada día.");
  }
  return bits.join(" ").slice(0, 800);
}

/**
 * Construye la propuesta determinista: borrador compatible con el Modo Fácil
 * más el resumen «tu página ideal».
 *
 * override:       { categoryId, subcategoryId } corregido por la persona en el resumen.
 * queueDecision:  decisión del equipo para el giro declarado (cola de giros), si existe.
 *
 * El giro declarado SIEMPRE manda; la clasificación sólo aparece como sugerencia.
 * Sin productos inventados: el catálogo arranca vacío y se llena en el editor.
 */
export function buildProposal(answers, override = null, queueDecision = null) {
  const what = String(answers?.what || "").trim();
  let resolved = null;
  if (override?.categoryId) {
    const category = CATEGORIES.find((c) => c.id === override.categoryId) || null;
    if (category) {
      const subcategory = override.subcategoryId ? category.subcategories.find((s) => s.id === override.subcategoryId) || null : null;
      resolved = { category, subcategory };
    }
  } else if (queueDecision?.categoryId) {
    const category = CATEGORIES.find((c) => c.id === queueDecision.categoryId) || null;
    if (category) {
      const subcategory = queueDecision.subcategoryId ? category.subcategories.find((s) => s.id === queueDecision.subcategoryId) || null : null;
      resolved = { category, subcategory };
    }
  } else {
    resolved = classifyGiro(what);
  }

  const slogan = String(answers?.sloganText || "").trim();
  const name = String(answers?.name || "").trim().slice(0, 80) || nameProposals(answers)[0] || "Mi Negocio";
  const draft = {
    presetId: resolved?.category?.presetId || resolved?.category?.id || "generico",
    name,
    // Eslogan: el de la persona manda; si CoDIA lo propuso, la UI lo marca; si no hay, uno neutro.
    tagline: slogan || UNIFORM_TAGLINE,
    about: aboutFor(answers),
    theme: UNIFORM_THEME,
    accent: UNIFORM_ACCENT,
    buttonSize: "md",
    // Sin promesas de entrega: la cobertura se activa después, en Mi negocio.
    promoBanner: "",
    logo_url: "",
    cover_url: "",
    contact: {
      whatsapp: "",
      address: answers?.zone ? zoneDisplay(answers.zone) : String(answers?.place || "").slice(0, 180),
      hours: "",
      email: "",
    },
    faq: faqFor(answers),
    // Catálogo vacío: nada de productos ni precios de plantilla. Los productos
    // existentes de una tienda que se retoma no pasan por aquí (los conserva el Modo Fácil).
    products: [],
  };

  const payments = labelsOf("payments", answers?.payments);
  const ideas = STORE_IDEAS[resolved?.subcategory?.id] || STORE_IDEAS[resolved?.category?.id] || null;
  const suggestion = resolved ? { categoryId: resolved.category.id, subcategoryId: resolved.subcategory?.id ?? null, label: classificationLabel(resolved), exact: Boolean(resolved.exact) } : null;
  const summary = [
    { k: "Tu página se llama", v: name },
    { k: "Eslogan", v: slogan || "—", note: answers?.sloganSource === "codia" && slogan ? SUGGESTION_TAG : "" },
    { k: "Lo tuyo es", v: what || "Me lo cuentas dentro, con calma" },
    {
      k: "Giro en ISyMarket",
      v: suggestion ? suggestion.label : PENDING_CLASSIFICATION,
      note: suggestion ? SUGGESTION_TAG : "",
      pending: !suggestion,
    },
    {
      k: "Ubicación",
      v: answers?.zone ? zoneDisplay(answers.zone) : String(answers?.place || "").trim(),
      help: CP_CONFIRM_HELP,
      entregaLocal: LOCAL_DELIVERY_NOTE,
    },
    {
      k: "Cobras",
      v: PEY_COBROS_TITLE,
      help: PEY_COBROS_HELP,
      lines: payments.length ? payments.map((p) => `Hoy usas: ${p}`) : [],
      payoutNote: PAYOUT_PENDING_NOTE,
    },
  ];
  return { draft, summary, category: resolved?.category || null, subcategory: resolved?.subcategory || null, suggestion, ideas };
}

// ---------- Migración de borradores antiguos ----------
//
// El recorrido viejo tenía ids [what, name, place, customers, payments, goals, focus].
// El nuevo es [what, slogan, name, zone, customers, payments, goals]. El progreso
// guardado se mapea POR IDENTIFICADOR DE PREGUNTA (nunca por índice crudo) para que
// un borrador antiguo no se salte respuestas; un qIndex viejo de «focus» (la pregunta
// retirada) retoma la última pregunta válida o el resumen conservando respuestas.

export const LEGACY_QUESTION_IDS = ["what", "name", "place", "customers", "payments", "goals", "focus"];

export function newAnswers() {
  return {
    what: "",
    sloganText: "",
    sloganSource: "", // "user" | "codia" | ""
    name: "",
    // Legado (borradores antiguos): se conservan tal cual, no se reasignan.
    place: "",
    delivery: "",
    customers: [],
    focus: "",
    // Nuevo.
    zone: null, // { cp, municipio, estado } | { cp: "", municipio, estado }
    customersText: "",
    customersDesired: false,
    payments: [],
    goals: [],
    goalsNote: "", // objetivo dictado/escrito que no corresponde a una opción
  };
}

/** Mapea un qIndex del recorrido viejo al índice de la misma pregunta en el nuevo.
 *  Por identificador de pregunta (nunca por índice crudo): «place» vive ahora en
 *  «zone», «focus» se retiró y retoma la última pregunta válida. */
const MIGRATE_MAP = { what: "what", name: "name", place: "zone", customers: "customers", payments: "payments", goals: "goals", focus: "goals" };

export function migrateQIndex(oldIndex) {
  const i = Math.max(0, Math.min(Number(oldIndex) || 0, LEGACY_QUESTION_IDS.length - 1));
  const target = MIGRATE_MAP[LEGACY_QUESTION_IDS[i]] || "what";
  const idx = WIZARD_QUESTIONS.findIndex((q) => q.id === target);
  return idx >= 0 ? idx : 0;
}

/**
 * Normaliza respuestas guardadas (de cualquier época) a la forma actual.
 * - payments: «todavia» se conserva con su significado original (casi no vendía);
 *   el nuevo valor «ninguna» NO equivale a eso.
 * - customers antiguos (ids tocados en chips) se conservan; el texto libre nuevo
 *   vive en customersText.
 * - place/delivery viejos se conservan como dato, sin convertirlos en promesa de entrega.
 */
export function migrateAnswers(raw) {
  const a = newAnswers();
  if (!raw || typeof raw !== "object") return a;
  for (const key of ["what", "name", "place", "delivery", "focus"]) {
    if (typeof raw[key] === "string") a[key] = raw[key];
  }
  if (typeof raw.sloganText === "string") a.sloganText = raw.sloganText;
  if (raw.sloganSource === "user" || raw.sloganSource === "codia") a.sloganSource = raw.sloganSource;
  if (raw.zone && typeof raw.zone === "object") {
    const z = { cp: isValidCp(raw.zone.cp) ? raw.zone.cp : "", municipio: String(raw.zone.municipio || "").slice(0, 60), estado: String(raw.zone.estado || "").slice(0, 60) };
    if (z.municipio || z.cp) a.zone = z;
  }
  if (typeof raw.customersText === "string") a.customersText = raw.customersText;
  a.customersDesired = Boolean(raw.customersDesired);
  if (Array.isArray(raw.customers)) a.customers = raw.customers.filter((x) => typeof x === "string");
  if (Array.isArray(raw.payments)) a.payments = raw.payments.filter((x) => typeof x === "string");
  if (Array.isArray(raw.goals)) a.goals = raw.goals.filter((x) => typeof x === "string");
  if (typeof raw.goalsNote === "string") a.goalsNote = raw.goalsNote;
  return a;
}

/** ¿Todo listo para mostrar el resumen aunque el qIndex apuntara a la pregunta retirada? */
export function readyForSummary(answers) {
  return Boolean(String(answers?.what || "").trim());
}

// ---------- Validación por pregunta ----------

export function validateQuestion(q, answers, resolvedWhat, showChoices) {
  if (q.id === "what") {
    const text = String(answers.what || "").trim();
    if (text.length < 2) return { ok: false, error: MIN_CHARS_REPLY };
    if (prohibitedMatch(text)) return { ok: false, error: PROHIBITED_REPLY };
    // Sin sugerencias de giro durante la conversación: el turno sigue con la respuesta tal cual.
    return { ok: true };
  }
  if (q.id === "zone") {
    if (!answers.zone) return { ok: false, error: "Confirma tu código postal o elige tu estado y municipio." };
    return { ok: true };
  }
  return { ok: true };
}

/** Guion hablado de la pregunta fija: lo que CoDIA dice en voz alta.
 * La ayuda visible (`q.help`) no se dicta ya: se lee en pantalla mientras
 * CoDIA pregunta; el botón «volver a escuchar» repite este guion. */
export function questionSpeech(q, answers) {
  // Bienvenida fluida: la pregunta, sin dictar la ayuda que ya está en pantalla.
  if (q.id === "what") return "Cuéntame, ¿qué producto o servicio ofreces?";
  // Pagos: las mismas cinco opciones, en forma conversacional (sin «formas reales»).
  if (q.id === "payments") {
    return "¿Cómo te pagan hoy? ¿En efectivo, por transferencia, con CoDi o con terminal? También puedes decir ninguna de las anteriores.";
  }
  const say = [q.title];
  if (q.id === "slogan") say.push("Si no tiene, no te apures: lo inventamos juntos o lo dejamos para después.");
  if (q.id === "name") say.push("Si todavía no tiene nombre, te ayudo a bautizarlo.");
  if (q.id === "zone") say.push("Dímelo con sus cinco dígitos; si no lo sabes, te ayudo.");
  if (q.id === "customers") say.push("Por ejemplo, vecinos, familias u otros negocios. Dímelo con tus palabras o elige una opción.");
  if (q.id === "goals") say.push(`Puedes elegir varias: ${q.options.map((o) => o.label).join(", ")}.`);
  return say.filter(Boolean).join(" ");
}

// ---------- Alta idempotente (B1) ----------
//
// Un alta puede cortarse a la mitad (timeout, red del celular). El reintento NO debe crear una
// segunda cuenta ni una segunda tienda: el intento se guarda paso por paso y cada POST lleva un
// Idempotency-Key derivado del intento, así el servidor devuelve lo mismo aunque la respuesta
// anterior se haya perdido en el camino. /v1/users no es idempotente: por eso la usuaria se
// guarda en el intento en cuanto existe y nunca se vuelve a crear.

/** Hash corto y estable (djb2) para que la llave cambie si cambia el contenido enviado. */
export function shortHash(value) {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Intento nuevo. `id` debe ser aleatorio y válido como Idempotency-Key ([A-Za-z0-9_.:-]). */
export function newCreateAttempt(id) {
  return { v: 1, id: String(id), user: null, account: null, slug: null, siteId: null, productsKey: null, patched: false, giroRequested: false };
}

/**
 * Corre (o retoma) un alta. Cada paso ya hecho se salta; cada POST lleva su llave.
 * deps: {
 *   api(method, path, body, token, idempotencyKey) -> json   (lanza si !ok)
 *   save(attempt)                       persiste el intento tras cada paso
 *   existingAccount                     cuenta previa del navegador o null
 *   signup                              si se pueden crear cuentas (dev_signup)
 *   createUser() -> { handle, name, token }
 *   provider: { display_name, kind, capabilities }
 *   makeSlug() -> string
 *   spec                                cuerpo de /v1/sites sin provider_id ni slug
 *   products                            lista para /v1/sites/:id/products
 *   patch(siteId, token)                ajustes opcionales del documento (errores se ignoran)
 *   giroRequest?                        { giro } clasificación pendiente que se registra al crear
 * }
 */
export async function runCreateAttempt(attempt, deps) {
  const save = () => deps.save(attempt);
  if (!attempt.account && deps.existingAccount) { attempt.account = deps.existingAccount; save(); }
  if (!attempt.account) {
    if (!deps.signup) return { siteId: null, slug: null, account: null };
    if (!attempt.user) { attempt.user = await deps.createUser(); save(); }
    const prov = await deps.api("POST", "/v1/providers", deps.provider, attempt.user.token, `${attempt.id}.provider`);
    attempt.account = { ...attempt.user, providerId: prov.id };
    save();
  }
  const account = attempt.account;
  if (!attempt.slug) { attempt.slug = deps.makeSlug(); save(); }
  if (!attempt.siteId) {
    const created = await deps.api("POST", "/v1/sites", { provider_id: account.providerId, slug: attempt.slug, ...deps.spec }, account.token, `${attempt.id}.site`);
    attempt.siteId = created.id;
    attempt.slug = created.slug || attempt.slug;
    save();
  }
  const products = deps.products || [];
  const productsKey = `${attempt.id}.products.${shortHash(products)}`;
  if (products.length && attempt.productsKey !== productsKey) {
    await deps.api("POST", `/v1/sites/${attempt.siteId}/products`, { products }, account.token, productsKey);
    attempt.productsKey = productsKey;
    save();
  }
  if (!attempt.patched && deps.patch) {
    try { await deps.patch(attempt.siteId, account.token); attempt.patched = true; save(); } catch {}
  }
  // Cola de giros: si la clasificación quedó pendiente, se registra asociada a la tienda
  // (una sola vez por intento). Un fallo aquí no rompe la creación de la página.
  if (!attempt.giroRequested && deps.giroRequest?.giro && attempt.siteId) {
    try {
      await deps.api("POST", `/v1/sites/${attempt.siteId}/giro-request`, { giro: deps.giroRequest.giro }, account.token, `${attempt.id}.giro`);
      attempt.giroRequested = true;
      save();
    } catch {}
  }
  return { siteId: attempt.siteId, slug: attempt.slug, account };
}
