import { CATEGORIES } from "./taxonomy.js";
// «Cargar varios» en el catálogo. El formulario de publicaciones agrega un lote
// sin reemplazar el catálogo. La importación CSV conserva la revisión y confirmación
// de las filas que ya usaban las personas que importan desde una hoja.
//
// Auditoría de doCommit (2026-12-12), todos cubiertos:
//  · UNA idempotency_key por previsualización (previewed.key): si el servidor ya guardó pero
//    la verificación falló (red), el reintento repite la respuesta del servidor en vez de
//    duplicar la importación (commitCsvImport es idempotente por (key, site_id)).
//  · `revisado` inmutable { csv, r, key }: el commit SIEMPRE manda el CSV revisado; si el
//    textarea cambió, se invalida antes de abrir el diálogo — nada sale sin revisar.
//  · `confirmando` + phase: nunca dos diálogos ni dos commits a la vez.
//  · El GET «before» vive dentro del try: si falla, phase vuelve a «ready» y se reintenta.
//  · `gen` (generación de contenido) descarta respuestas viejas: ninguna preview o lectura
//    lenta puede pisar el CSV nuevo ni su estado en pantalla.
//  · La verificación es consciente de `replayed` (reintento): el delta de productos sólo se
//    exige cuando el servidor no estaba repitiendo la respuesta.

import { PHOTO_ACCEPT, PHOTO_MAX_BYTES } from "./product_photo.js";
import { suggestCatalogListing } from "./catalog_suggestions.js";

const BATCH_LIMIT = 10;
const PHOTO_LIMIT = 10;

export const TEMPLATE_FILENAME = "isymarket-plantilla-catalogo.csv";

/** Plantilla CSV UTF-8, una fila por producto. Encabezados que el servidor ya reconoce
 *  (sku/nombre/precio/costo/codigo_barras/existencia/categoria/descripcion/unidad).
 *  El ejemplo 3 lleva GTIN con ceros iniciales y opcionales vacíos; la descripción con
 *  coma va entrecomillada. */
export function buildImportTemplateCsv() {
  return [
    "sku,nombre,precio,costo,codigo_barras,existencia,categoria,descripcion,unidad",
    "CONCHA,Concha de coco,16.00,8.00,,30,Pan dulce,\"Concha grande de coco, recién horneada.\",pza",
    "REF-600,Refresco original 600 ml,18.50,12.00,7501031311309,24,Bebidas,Refresco original,pza",
    "QUESO-500,Queso Oaxaca 500 g,95.00,,0012345678905,,Lácteos,Queso Oaxaca ahumado,",
  ].join("\n");
}

/** Excel necesita el BOM UTF-8 para no romper acentos/ñ al abrir un CSV. */
export const withUtf8Bom = (text) => "\uFEFF" + String(text ?? "");

/** Al leer un archivo: quita el BOM UTF-8 (rompería el encabezado «sku») y acepta el
 *  separador «;» de los Excel en español: sólo se convierte a «,» cuando no hay comas
 *  ni comillas (si las hay, el CSV de comas ya es válido: los errores van por fila). */
export function normalizeUploadedCsv(raw) {
  if (typeof raw !== "string") return "";
  let t = raw;
  while (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  if (t.length && !t.includes(",") && !t.includes('"') && t.includes(";")) t = t.split(";").join(",");
  return t;
}

/** Divide las filas válidas de la previsualización en nuevas y actualizadas según
 *  las claves que ya viven en el catálogo. */
export function splitPreviewRows(validPreview, knownSkus) {
  const known = knownSkus instanceof Set ? knownSkus : new Set(knownSkus || []);
  const has = (o) => known.has(String(o.sku || "").toUpperCase());
  const rows = Array.isArray(validPreview) ? validPreview : [];
  return {
    rows: rows.map((o) => ({ ...o, isNew: !has(o) })),
    nuevos: rows.filter((o) => !has(o)).length,
    actualizados: rows.length - rows.filter((o) => !has(o)).length,
  };
}

/** Cuenta aproximada de renglones (incluye encabezado), sólo para el estado
 *  «archivo cargado»; el número que manda es el del servidor. */
export const countCsvRows = (csv) => (csv ? csv.split(/\r\n|\r|\n/).filter((l) => l.trim()).length : 0);

// ------------------------------------------------- compat con el formato viejo --
//
// El importador VIEJO (retirado de app.js) era un textarea de plecas: una línea por
// producto «CLAVE | nombre | precio | categoría | imagen https» (los campos, menos la
// clave, opcionales; sin clave se derivaba del nombre). Para que quien lo usaba no
// quede varado, el ÚNICO camino CSV acepta también esas líneas: al previsualizar se
// detectan (líneas con «|» y SIN comas ni comillas — si trae coma, es CSV y se respeta)
// y se convierten al CSV del servidor. Los campos de la imagen NO se inventan como
// columna: /catalog/import no trae imagen (commitCsvImport escribe image_url ''), así
// que se cuentan (imagenes) y la UI lo dice; la foto se sube por producto.

/** Alias de encabezados, en el MISMO orden que acepta el servidor (evaluateCsvRows):
 *  la conversión aterriza los campos en las columnas que el servidor va a leer. */
const PIPE_FIELD_ALIASES = [
  ["sku", ["sku", "clave", "codigo"], "sku"],
  ["name", ["nombre", "name", "producto"], "nombre"],
  ["price", ["precio", "price", "price_mxn"], "precio"],
  ["category", ["categoria", "category"], "categoria"],
];

/** ¿Línea de la lista vieja? Trae «|» y ni coma ni comilla (con coma o comilla es CSV
 *  y se respeta tal cual). Vacía no cuenta. */
export function isPipeLine(line) {
  const l = String(line ?? "");
  return !!l.trim() && l.includes("|") && !l.includes(",") && !l.includes('"');
}

/** Clave derivada del nombre, igual que el editor de app.js (slugify → MAYÚSCULAS → 32). */
const pipeSkuFromName = (name) =>
  String(name || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 40).toUpperCase().slice(0, 32);

/** Parte una línea CSV respetando comillas (para leer el encabezado mezclado). */
function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

/** ¿Parece un renglón de encabezados? Algún campo con nombre conocido del servidor. */
function looksLikeHeader(cells) {
  const low = cells.map((c) => c.toLowerCase());
  return PIPE_FIELD_ALIASES.some(([, aliases]) => aliases.some((a) => low.includes(a))) ||
    low.some((c) => ["cost", "costo", "gtin", "ean", "upc", "barcode", "codigo_barras", "stock_qty", "stock", "existencia", "inventario", "unidad", "stock_unit", "descripcion", "description", "iva_bps"].includes(c));
}

/** Acepta lo que se pegue: CSV (se respeta tal cual) y/o líneas viejas con plecas.
 *  Devuelve { csv, convertidas, imagenes }:
 *   · csv: texto listo para el servidor (idéntico a la entrada si no había plecas);
 *   · convertidas: cuántas líneas de plecas se convirtieron;
 *   · imagenes: cuántas traían imagen (el CSV del servidor no la guarda: se avisa).
 *  Con plecas mezcladas en un CSV con encabezado, cada campo aterriza en la columna
 *  que el servidor lee para ese dato; si falta alguna columna (sku/nombre/precio/
 *  categoría) se agrega al final, sin tocar las filas CSV existentes. */
export function normalizeImportText(raw) {
  let text = String(raw ?? "");
  while (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter((l) => l !== "");
  if (!lines.some(isPipeLine)) return { csv: text, convertidas: 0, imagenes: 0 };

  // Encabezado real del CSV mezclado: primera línea con comas que se reconozca.
  const headerIdx = lines.findIndex((l) => !isPipeLine(l) && l.includes(",") && looksLikeHeader(splitCsvLine(l)));

  let headerCells;
  let headerLine;
  if (headerIdx >= 0) {
    headerCells = splitCsvLine(lines[headerIdx]);
    // Columnas que hagan falta para las plecas: se agregan AL FINAL (las filas CSV
    // ya escritas no cambian; el servidor lee las que existan y las ausentes van "").
    for (const [key, aliases, label] of PIPE_FIELD_ALIASES) {
      if (!aliases.some((a) => headerCells.map((c) => c.toLowerCase()).includes(a))) headerCells.push(label);
    }
    headerLine = headerCells.join(","); // puede traer columnas nuevas; nombres simples
  } else {
    headerCells = ["sku", "nombre", "precio", "categoria"];
    headerLine = headerCells.join(",");
  }

  // Índice de columna por campo, con el mismo orden de alias que el servidor.
  const low = headerCells.map((c) => c.toLowerCase());
  const col = (aliases) => {
    for (const a of aliases) {
      const i = low.indexOf(a);
      if (i >= 0) return i;
    }
    return -1;
  };

  let imagenes = 0;
  const out = [headerLine];
  lines.forEach((line, i) => {
    if (i === headerIdx) return; // ya va primero
    if (!isPipeLine(line)) { out.push(line); return; } // CSV: tal cual
    const f = line.split("|").map((x) => (x || "").trim());
    if ((f[4] ?? "") !== "") imagenes++;
    const name = f[1] ?? "";
    const row = new Array(headerCells.length).fill("");
    const put = (idx, v) => { if (idx >= 0) row[idx] = v; };
    put(col(["sku", "clave", "codigo"]), (f[0] ?? "") || pipeSkuFromName(name));
    put(col(["nombre", "name", "producto"]), name);
    put(col(["precio", "price", "price_mxn"]), f[2] ?? "");
    put(col(["categoria", "category"]), f[3] ?? "");
    out.push(row.map(csvCell).join(","));
  });

  const convertidas = lines.filter(isPipeLine).length;
  return { csv: out.join("\n"), convertidas, imagenes };
}


/** Traduce los mensajes crudos del validador (inglés, técnicos) a una frase sencilla
 *  en español. Devuelve { msg, tech }: msg es lo que ve el usuario; si no hay regla,
 *  msg es null y la UI muestra el texto genérico guardando `tech` bajo «detalle».
 *  Los patrones corresponden a parseMoneyToCents / evaluateCsvRows / validateOfferInput /
 *  validateGtin / siteText en src/commerce/catalog_engine.ts y sitegen.ts. */
const CSV_ERROR_RULES = [
  [/^price is missing$/i, "Falta el precio."],
  [/^price must be a non-negative MXN amount/i, "Escribe el precio en pesos con hasta dos decimales (ej. 18.50)."],
  [/^price overflow$/i, "El precio es demasiado grande."],
  [/^cost must be a non-negative MXN amount/i, "Escribe el costo en pesos con hasta dos decimales (ej. 12.00)."],
  [/^cost overflow$/i, "El costo es demasiado grande."],
  [/^sku is missing$/i, "Falta la clave (sku): escribe la primera columna."],
  [/^duplicate sku .* in csv$/i, "Esa clave está repetida en el archivo: déjala una sola vez."],
  [/^stock_qty must be a non-negative integer$/i, "La existencia debe ser un número entero (ej. 24), sin decimales."],
  [/\.sku: 1-32 of /i, "La clave admite sólo letras y números, guion (-) y guion bajo (_); hasta 32 caracteres."],
  [/\.name must be a string/i, "Escribe el nombre como texto."],
  [/\.name must be 1-80 characters/i, "Falta el nombre, o es muy largo (máximo 80)."],
  [/\.name must not contain /i, "El nombre trae un texto no permitido."],
  [/\.description must be 0-600 characters/i, "La descripción es muy larga (máximo 600)."],
  [/\.category must be 0-40 characters/i, "La categoría es muy larga (máximo 40)."],
  [/\.stock_unit must be 1-16 characters/i, "El nombre de la unidad es muy largo (máximo 16)."],
  [/gtin must be a string \(to preserve leading zeros\)/i, "El código de barras debe llevar sólo dígitos (en Excel, deja la celda como Texto)."],
  [/gtin must contain digits only/i, "El código de barras debe llevar sólo dígitos (en Excel, deja la celda como Texto)."],
  [/gtin must be 8, 12, 13 or 14 digits/i, "El código de barras debe tener 8, 12, 13 o 14 dígitos."],
  [/gtin checksum is invalid/i, "El código de barras no es válido: revisa los dígitos."],
  [/price_cents must be an integer 1\.\./i, "El precio debe ir de $0.01 a $100,000.00."],
  [/cost_cents must be an integer 1\.\./i, "El costo debe ir de $0.01 a $100,000.00."],
  [/tax_rate_bps must be an integer 0\.\.10000/i, "El IVA (iva_bps) debe ser un número entre 0 y 10000."],
  [/^csv text is required$/i, "Pega el contenido o elige un archivo antes de continuar."],
  [/^csv exceeds 1 MB limit$/i, "El archivo pasa de 1 MB: divídelo en partes más pequeñas."],
  [/^csv must include a header row/i, "Falta el renglón de encabezados (sku, nombre, precio…)."],
  [/^csv exceeds \d+ data rows$/i, "Divide tu archivo en lotes de hasta 10 publicaciones."],
  [/^idempotency_key is required$/i, "La confirmación no llegó completa: inténtalo de nuevo."],
];

export function explainCsvError(raw) {
  const tech = String(raw ?? "");
  for (const [re, msg] of CSV_ERROR_RULES) if (re.test(tech)) return { msg, tech };
  return { msg: null, tech };
}

// ---------------------------------------------------------------- UI ----------

/** Inyecta el CSS del bloque una sola vez (archivo nuevo; no toca index.html ni app.css). */
function ensureCss() {
  if (document.getElementById("ism-carga-css")) return;
  const link = document.createElement("link");
  link.id = "ism-carga-css";
  link.rel = "stylesheet";
  link.href = new URL("./catalog_import.css", import.meta.url).href;
  document.head.append(link);
}

/** Descarga la plantilla como CSV UTF-8 con BOM (Excel la abre con acentos y ñ intactos). */
function downloadTemplate(h) {
  const blob = new Blob([withUtf8Bom(buildImportTemplateCsv())], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const a = h("a", { href: url, download: TEMPLATE_FILENAME });
    document.body.append(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}

const deliveryChoices = [
  ["HOME", "A domicilio", "M3 10 12 3l9 7v11h-6v-7H9v7H3Z"],
  ["MEET", "En persona", "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z"],
];

function batchDelivery(h, row) {
  return h("fieldset", { class: "batch-delivery" }, h("legend", {}, "Preferencias de entrega"),
    ...deliveryChoices.map(([value, label, path]) => {
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("aria-hidden", "true");
      const line = document.createElementNS(icon.namespaceURI, "path");
      line.setAttribute("d", path);
      icon.append(line);
      return h("button", { type: "button", "aria-pressed": String(row.delivery.has(value)), onclick: e => {
        if (row.delivery.has(value)) row.delivery.delete(value);
        else row.delivery.add(value);
        e.currentTarget.setAttribute("aria-pressed", String(row.delivery.has(value)));
      } }, icon, label);
    }));
}

function quickCatalogBatch({ siteId, privateSku, photoHelp, prepareFile, dirtyCount, prepareBatch, reload, api, h, fill, uploadPhoto, confirmDialog, fmtMoney, aiConfigured, toast, fixedKind, editPhoto }) {
  const freshRow = () => ({ sku: `LOTE-${crypto.randomUUID().slice(0, 18).toUpperCase()}`, name: "", price: "",
    category: "", stock: "", description: "", sellerSku: "", delivery: new Set(), kind: fixedKind ?? "PRODUCT", files: [] });
  const rows = [freshRow()];
  let expanded = rows[0];
  const group = `lote-${siteId}-${crypto.randomUUID()}`;
  const uploads = new WeakMap();
  const thumbnails = new WeakMap();
  async function thumbnail(file) {
    try {
      const bitmap = await createImageBitmap(file, { resizeWidth: 96 });
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 48;
      const scale = Math.min(48 / bitmap.width, 48 / bitmap.height);
      const w = bitmap.width * scale, height = bitmap.height * scale;
      canvas.getContext("2d").drawImage(bitmap, (48 - w) / 2, (48 - height) / 2, w, height);
      bitmap.close();
      return canvas.toDataURL("image/png");
    } catch { return ""; }
  }
  let attempt = null;
  let running = false;
  const status = h("p", { class: "meta", role: "status", "aria-live": "polite" });
  const list = h("div", { class: "batch-list" });
  const add = h("button", { type: "button", class: "ghost", onclick: () => {
    if (rows.length >= BATCH_LIMIT) return;
    expanded = freshRow();
    rows.push(expanded);
    paint();
    list.lastElementChild?.querySelector("input")?.focus();
  } }, "Agregar otra publicación");
  const fields = h("fieldset", { class: "batch-fields" }, list, add);
  const save = h("button", { type: "button", class: fixedKind ? "btn-secondary" : "primary", onclick: () => saveBatch(false) }, "Revisar lote");
  const advance = fixedKind ? h("button", { type: "button", class: "btn-primary", onclick: () => saveBatch(true) }, "Guardar") : null;

  function field(row, key, label, tag = "input", attrs = {}) {
    const input = h(tag, { class: "input", ...attrs, value: row[key], oninput: (ev) => { row[key] = ev.target.value; } });
    if (tag === "textarea") input.value = row[key];
    return [h("label", { class: "batch-label" }, label, input), input];
  }

  function paint() {
    fill(list, ...rows.map((row, i) => {
      const [name, nameInput] = field(row, "name", fixedKind ? "🔒 Nombre" : "Nombre", "input", { maxlength: 80, autocomplete: "off" });
      const [price] = field(row, "price", fixedKind ? "🔒 Precio en pesos" : "Precio en pesos", "input", { inputmode: "decimal" });
      const shelves = [...CATEGORIES.map(c => c.label), "Otra"];
      const categoryInput = fixedKind ? h("select", { class: "input", required: true,
        onchange: e => { row.category = e.target.value; row.categoryChosen = true; } },
        h("option", { value: "", selected: !row.category }, "Selecciona una categoría"),
        ...shelves.map(label => h("option", { value: label, selected: row.category === label }, label)))
        : field(row, "category", "Categoría", "input", { maxlength: 40 })[1];
      const category = h("label", { class: "batch-label" }, fixedKind ? "🔒 Categoría" : "Categoría", categoryInput);
      const stock = fixedKind === "PRODUCT" ? field(row, "stock", "🔒 Stock disponible", "input",
        { inputmode: "numeric", type: "number", min: 0, step: 1, required: true })[0] : null;
      const [description] = field(row, "description", "Descripción", "textarea", { maxlength: 240, rows: 2, placeholder: "¿Qué incluye?" });
      const sellerSku = privateSku ? field(row, "sellerSku", "SKU (opcional) · Solo tú", "input",
        { maxlength: 64, placeholder: "Ej. CAM-042", autocomplete: "off", spellcheck: "false" })[0] : null;
      const kind = h("select", { onchange: (ev) => { row.kind = ev.target.value; } },
        h("option", { value: "PRODUCT", selected: row.kind === "PRODUCT" }, "Producto"),
        h("option", { value: "SERVICE", selected: row.kind === "SERVICE" }, "Servicio"));
      const photoList = h("ul", { class: "batch-photo-list" });
      const count = h("span");
      const picker = h("input", { type: "file", multiple: true, "aria-label": "Agregar fotos", accept: PHOTO_ACCEPT, onchange: async (ev) => {
        const selected = Array.from(ev.target.files || []);
        ev.target.value = "";
        if (selected.some(file => !file.size || (!prepareFile && file.size > PHOTO_MAX_BYTES))) {
          status.textContent = "Cada foto debe pesar hasta 5 MB y contener una imagen.";
          return;
        }
        if (row.files.length + selected.length > PHOTO_LIMIT) {
          status.textContent = "Puedes guardar hasta 10 fotos por publicación.";
          return;
        }
        if (prepareFile && selected.some(file => file.size > PHOTO_MAX_BYTES)) {
          if (running) return;
          running = fields.disabled = save.disabled = true;
          if (advance) advance.disabled = true;
          status.textContent = "Ajustando fotos…";
          try {
            for (const [i, file] of selected.entries()) selected[i] = await prepareFile(file);
          } catch (err) {
            status.textContent = err.message;
            return;
          } finally {
            running = fields.disabled = save.disabled = false;
            if (advance) advance.disabled = false;
          }
        }
        row.files.push(...selected);
        status.textContent = "";
        photos();
      } });
      function photos() {
        count.textContent = `Fotos (${row.files.length}/${PHOTO_LIMIT})`;
        picker.disabled = row.files.length === PHOTO_LIMIT;
        fill(photoList, ...row.files.map((file, n) => {
          const photo = h("img", { alt: "", hidden: true, width: 48, height: 48 });
          if (!thumbnails.has(file)) thumbnails.set(file, thumbnail(file));
          thumbnails.get(file).then(url => {
            if (url && photo.isConnected) { photo.src = url; photo.hidden = false; }
          });
          return h("li", {},
            h("span", { class: "batch-photo-name" }, photo, photoHelp?.("product", n + 1) ?? null, n === 0 ? `Portada · ${file.name}` : file.name),
            editPhoto ? h("button", { type: "button", class: "ghost", onclick: () => editPhoto(file, updated => {
              const index = row.files.indexOf(file);
              if (index < 0) return;
              row.files[index] = updated;
              photos();
            }) }, "Editar encuadre") : null,
            h("button", { type: "button", class: "ghost", "aria-label": `Quitar ${file.name}`,
              onclick: () => { row.files.splice(n, 1); photos(); picker.focus(); } }, "Quitar"));
        }));
      }
      photos();
      const advice = h("div", { class: "batch-advice", role: "status", "aria-live": "polite" });
      const help = h("button", { type: "button", class: "ghost", onclick: async () => {
        const suggestion = suggestCatalogListing({ ...row, photoCount: row.files.length });
        fill(advice,
          h("p", {}, suggestion.title && suggestion.title !== row.name
            ? h("button", { type: "button", class: "ghost", onclick: () => { row.name = suggestion.title; nameInput.value = row.name; } }, `Usar nombre «${suggestion.title}»`)
            : "Nombre: escribe qué vendes y un detalle que lo distinga."),
          h("p", {}, suggestion.category && suggestion.category !== row.category
            ? h("button", { type: "button", class: "ghost", onclick: () => { row.category = fixedKind && !shelves.includes(suggestion.category) ? "Otra" : suggestion.category; categoryInput.value = row.category; } }, `Usar categoría «${suggestion.category}»`)
            : "Categoría: elige la que usaría tu cliente para encontrarlo."),
          h("p", {}, "Descripción: cuenta qué incluye. Añade el tamaño, material o duración si aplica."),
          h("p", {}, "Precio: escribe el importe final en pesos. Si hay variantes, aclara qué incluye este precio."),
          h("p", {}, suggestion.tip || "Fotos: usa una portada clara y muestra detalles desde otro ángulo."));
        if (!row.name.trim() || !aiConfigured?.()) return;
        help.disabled = true;
        help.setAttribute("aria-busy", "true");
        try {
          const input = JSON.stringify({ nombre: row.name, tipo: row.kind, descripción: row.description.slice(0, 100), categoría: row.category,
            precio: row.price, numeroDeFotos: row.files.length });
          const result = await api("POST", "/v1/assistant/converse", {
            message: `Da sugerencias breves de edición para nombre, descripción, categoría, precio y fotos de esta publicación. Conserva los datos reales y no supongas qué se ve en las fotos. Datos: ${input}`,
          });
          if (result.engine === "gemini" && result.reply && advice.isConnected) {
            advice.append(h("p", {}, result.reply));
          }
        } catch { /* Las sugerencias locales permanecen disponibles. */ }
        finally { help.disabled = false; help.removeAttribute("aria-busy"); }
      } }, "Ayuda de CoDIA");
      const caption = () => row.name.trim() || `Publicación ${i + 1}`;
      const summary = h("summary", {}, caption());
      nameInput.addEventListener("input", () => {
        summary.textContent = caption();
        if (!fixedKind || row.categoryChosen || row.name.trim().length < 2) return;
        const suggestion = suggestCatalogListing(row);
        row.category = shelves.includes(suggestion.category) ? suggestion.category : "Otra";
        categoryInput.value = row.category;
      });
      const item = h("fieldset", { class: "batch-item", "aria-label": `Publicación ${i + 1}` },
        name, fixedKind ? null : h("label", { class: "batch-label" }, "Tipo", kind), price, category, stock, sellerSku, description, batchDelivery(h, row),
        h("div", { class: "batch-label" },
          h("div", { class: "photo-caption" }, count, photoHelp?.("product") ?? null), picker), photoList, help, advice,
        rows.length > 1 ? h("button", { type: "button", class: "ghost", onclick: () => {
          rows.splice(i, 1);
          const at = Math.min(i, rows.length - 1);
          expanded = rows[at];
          paint();
          list.children[at]?.querySelector("input")?.focus();
        } }, "Quitar publicación") : null);
      return h("details", { name: group, open: row === expanded, class: "batch-card", ontoggle: (ev) => {
        if (ev.target.open) expanded = row;
      } }, summary, item);
    }));
    add.disabled = rows.length >= BATCH_LIMIT;
  }

  function priceCents(value) {
    const text = value.trim().replace(",", ".");
    return /^\d{1,6}(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : 0;
  }

  async function saveBatch(direct) {
    if (running) return;
    if (dirtyCount()) {
      status.textContent = "Guarda o cierra los cambios pendientes en el catálogo antes de cargar el lote.";
      return;
    }
    running = true;
    fields.disabled = save.disabled = true;
    if (advance) advance.disabled = true;
    try {
      if (!attempt) {
        const invalid = rows.findIndex(row => row.name.trim().length < 2 || priceCents(row.price) < 1 ||
          priceCents(row.price) > 10_000_000 || (fixedKind && !row.category) ||
          (fixedKind === "PRODUCT" && (!/^[0-9]+$/.test(row.stock) || !Number.isSafeInteger(Number(row.stock)))));
        if (invalid >= 0) {
          status.textContent = `Revisa la publicación ${invalid + 1}. Completa los campos con candado.`;
          fields.disabled = false;
          const card = list.children[invalid];
          if (card) card.open = true;
          card?.querySelector("input")?.focus();
          return;
        }
        const accepted = direct || await confirmDialog({
          title: "Guardar publicaciones",
          body: h("span", { class: "batch-review" }, ...rows.map(row => h("span", {}, `${row.name} · ${fmtMoney(priceCents(row.price))} · ${row.files.length} fotos` + deliveryChoices.filter(([key]) => row.delivery.has(key)).map(([, label]) => " · " + label).join("")))),
          confirm: "Guardar en el catálogo",
        });
        if (!accepted) return;
        status.textContent = "Preparando el catálogo…";
        await prepareBatch?.();
        const products = [];
        for (const [i, row] of rows.entries()) {
          const images = [];
          for (const [n, file] of row.files.entries()) {
            status.textContent = `Publicación ${i + 1} de ${rows.length}, foto ${n + 1} de ${row.files.length}…`;
            if (!uploads.has(file)) uploads.set(file, await uploadPhoto(file));
            images.push(uploads.get(file));
          }
          products.push({ sku: row.sku, name: row.name.trim(), price_cents: priceCents(row.price), kind: row.kind, shippable: row.kind !== "SERVICE",
            ...(fixedKind === "PRODUCT" ? { stock_qty: Number(row.stock), condition: "NEW" } : {}),
            ...(row.sellerSku.trim() ? { seller_sku: row.sellerSku.trim() } : {}),
            delivery_options: [...row.delivery],
            description: row.description.trim(), category: row.category.trim(), image_url: images[0] ?? "", image_urls: images });
        }
        attempt = { products, direct, key: `lote-${crypto.randomUUID()}` };
      }
      status.textContent = "Guardando el lote…";
      const result = await api("POST", `/v1/sites/${siteId}/products/batch`, { products: attempt.products }, attempt.key);
      if (!attempt.products.every(p => result?.products?.some(saved => saved.sku === p.sku))) throw new Error("No pude confirmar que se guardaran todas las publicaciones.");
      const count = attempt.products.length;
      const next = attempt.direct;
      attempt = null;
      expanded = freshRow();
      rows.splice(0, rows.length, expanded);
      paint();
      status.textContent = `${count} ${count === 1 ? "publicación guardada" : "publicaciones guardadas"} en el catálogo.`;
      toast(status.textContent);
      await reload(next);
    } catch (err) {
      if (err?.status >= 400 && err.status < 500 && err.code !== "IDEMPOTENCY_IN_PROGRESS") attempt = null;
      status.textContent = err?.message || "La carga se interrumpió. Intenta de nuevo.";
    } finally {
      running = false;
      save.disabled = Boolean(attempt?.direct);
      if (advance) {
        advance.disabled = Boolean(attempt && !attempt.direct);
        advance.textContent = attempt?.direct ? "Reintentar guardado" : "Guardar";
      }
      fields.disabled = Boolean(attempt);
      save.textContent = attempt && !attempt.direct ? "Reintentar guardado" : "Revisar lote";
    }
  }

  paint();
  return h("div", { class: "batch-catalog" }, h("p", { class: "meta" },
    `Agrega hasta 10 ${fixedKind === "SERVICE" ? "servicios" : fixedKind === "PRODUCT" ? "productos" : "productos o servicios"}, con hasta 10 fotos por publicación.`),
    fields, save, advance, status);
}

export function catalogImportBlock(deps) {
  const { siteId, existingSkus, dirtyCount, reload, api, h, fill, icon, toast, run, confirmDialog, fmtMoney } = deps;
  ensureCss();

  // Estado del bloque:
  //  · phase: «idle» → «ready» (previsualizado) → «busy» (confirmado, en vuelo) → «done».
  //  · revisado: { csv, r, key } — la previsualización VIGENTE; csv y key son inmutables.
  //    csv = texto exacto que el usuario revisó; key = idempotencia de esta previsualización:
  //    todos los reintentos de la misma confirmación la reutilizan (nunca duplican).
  //  · gen: avanza con cada cambio de contenido o acción nueva; una respuesta cuyo gen
  //    quedó atrás se descarta: no pisa el CSV nuevo ni su previsualización.
  let phase = "idle";
  let revisado = null;
  let confirmando = false;
  let gen = 0;

  const csvBox = h("textarea", {
    rows: 5, "aria-label": "CSV de catálogo",
    placeholder: "sku,nombre,precio,costo,codigo_barras,existencia,categoria,descripcion,unidad\nREF-600,Refresco original 600 ml,18.50,12.00,7501031311309,24,Bebidas,Refresco original,pza",
    spellcheck: "false",
  });
  const fileOut = h("p", { class: "meta", style: "margin:0", role: "status" });
  const previewOut = h("div", { class: "cargar-prev", role: "status", "aria-live": "polite" });

  const invalidate = (why) => {
    revisado = null;
    if (phase !== "busy") phase = "idle";
    fill(previewOut, h("div", { class: "notice stale" }, icon("alert"), h("span", {}, why)));
  };
  csvBox.addEventListener("input", () => {
    gen++; // el contenido cambió: cualquier respuesta en vuelo quedó vieja
    if (revisado && phase !== "busy") invalidate("Cambiaste los datos: la previsualización ya no vale.");
  });

  let fileInput = null;
  const readFile = run(async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite recargar el mismo archivo
    if (!file) return;
    const myGen = ++gen; // invalida previews anteriores en vuelo
    const text = await file.text();
    if (myGen !== gen) return; // el usuario ya cambió el contenido mientras se leía
    if (text.length > 1_000_000) { toast("El archivo pasa de 1 MB: divídelo en partes", "error"); return; }
    csvBox.value = normalizeUploadedCsv(text);
    fill(fileOut, `${file.name} · ${Math.max(0, countCsvRows(csvBox.value) - 1)} filas de productos.`);
    invalidate("Archivo cargado: previsualiza antes de confirmar.");
  });
  fileInput = h("input", { type: "file", class: "sr", accept: ".csv,text/csv,text/plain", "aria-label": "Elegir archivo CSV con el catálogo", onchange: readFile });

  const csvPanel = h("details", { class: "cargar-panel" },
    h("summary", {}, "Usar un archivo CSV"),
    h("p", { class: "meta", style: "margin:0" }, "Una fila por producto. Nada se guarda hasta que confirmes."),
    h("label", { class: "cargar-file" }, icon("doc"), h("span", {}, "Elegir archivo CSV (teléfono o PC)"), fileInput),
    h("label", { class: "cargar-paste" }, h("span", { class: "eyebrow" }, "…o pégalo aquí"), csvBox),
    fileOut,
    h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: run(doPreview) }, icon("eye"), "Previsualizar")),
    previewOut,
    h("details", { class: "cargar-help" }, h("summary", {}, "¿Cómo hago la carga?"),
      h("ol", {},
        h("li", {}, h("b", {}, "Descarga la plantilla"), ", ábrela en Excel o Sheets y llena una fila por producto; sku y precio son obligatorios."),
        h("li", {}, "Guarda como CSV UTF-8, elige el archivo aquí o pega el texto; no borres los encabezados."),
        h("li", {}, "¿Tenías la lista vieja con plecas (", h("b", {}, "CLAVE | nombre | precio | categoría"), ")? Pégala igual: la convierto a CSV al previsualizar. Las fotos van por producto («Foto con IA»), no en el CSV."),
        h("li", {}, h("b", {}, "Previsualizar"), " te dice qué es nuevo o actualización, y los errores por fila."),
        h("li", {}, h("b", {}, "Confirmar"), " guarda y verifica lo que quedó en tu catálogo; las filas con error no se importan."),
        h("li", {}, "Claves y códigos de barras ", h("b", {}, "conservan los ceros iniciales"), " (en Excel, esas celdas como Texto)."))),
    h("p", { class: "meta", style: "margin:0" }, "Se validan precios, existencia y códigos de barras; nada se inventa."));

  const panel = h("div", { class: "cargar-panel", hidden: !deps.fixedKind, id: "cargar-panel" },
    deps.uploadPhoto ? quickCatalogBatch(deps) : null, deps.fixedKind ? null : csvPanel);
  if (!deps.uploadPhoto) csvPanel.open = true;
  const toggle = h("button", {
    type: "button", class: "primary compact", "aria-expanded": "false", "aria-controls": "cargar-panel",
    onclick: () => { const open = panel.hidden; panel.hidden = !open; toggle.setAttribute("aria-expanded", String(open)); if (open) (panel.querySelector(".batch-item input") || panel.querySelector("summary"))?.focus(); },
  }, icon("box"), "Cargar varios");

  const tplBtn = h("button", { type: "button", class: "ghost", onclick: () => { downloadTemplate(h); toast("Plantilla descargada (CSV UTF-8, compatible con Excel)"); } }, icon("doc"), "Plantilla");

  async function doPreview() {
    const csv = csvBox.value;
    if (!csv.trim()) { toast("Elige un archivo CSV o pega el texto primero", "error"); csvBox.focus(); return; }
    const myGen = ++gen; // invalida cualquier preview o lectura anterior en vuelo
    // Compat con la lista vieja de plecas: se convierte a CSV ANTES de mandar, así el
    // usuario revisa y confirma exactamente lo que viaja al servidor. El pegado se
    // actualiza en el textarea (asignación programática: no dispara «input», no
    // invalida nada) y revisado.csv sigue siendo el mismo texto que csvBox.value.
    const norm = normalizeImportText(csv);
    if (norm.convertidas) {
      csvBox.value = norm.csv;
      fill(fileOut, norm.imagenes
        ? `${norm.convertidas} ${norm.convertidas === 1 ? "línea" : "líneas"} de la lista vieja convertidas a CSV. La imagen no se puede importar así: sube la foto por producto con «Foto con IA».`
        : `${norm.convertidas} ${norm.convertidas === 1 ? "línea" : "líneas"} de la lista vieja convertidas a CSV; revisa la previsualización.`);
    }
    let r;
    try {
      r = await api("POST", `/v1/sites/${siteId}/catalog/import/preview`, { csv: norm.csv });
    } catch (err) {
      if (myGen !== gen) return; // ya hay una acción más reciente
      const x = explainCsvError(err?.message ?? err);
      if (x.msg) { toast(x.msg, "error"); return; }
      throw err; // run() enseña el error original
    }
    if (myGen !== gen) return; // respuesta vieja: el contenido ya cambió
    if (r.total_rows > BATCH_LIMIT) {
      invalidate("Divide tu archivo en lotes de hasta 10 publicaciones.");
      return;
    }
    revisado = { csv: norm.csv, r, key: "ui-" + crypto.randomUUID() }; // key: UNA por previsualización
    phase = "ready";
    renderPreview(r);
  }

  function renderPreview(r) {
    const { rows, nuevos, actualizados } = splitPreviewRows(r.valid_preview, existingSkus());
    const sampled = rows.length < r.valid_count;
    const kids = [
      h("div", { class: "notice" },
        h("span", {}, `${r.valid_count} ${r.valid_count === 1 ? "fila lista" : "filas listas"} · ${r.exception_count} ${r.exception_count === 1 ? "con error" : "con errores"} · ${r.total_rows} en total.`),
        sampled
          ? h("span", { class: "meta" }, ` Muestro las primeras ${rows.length}: ${nuevos} ${nuevos === 1 ? "nuevo" : "nuevos"} y ${actualizados} ${actualizados === 1 ? "actualizado" : "actualizados"} en la muestra.`)
          : h("span", {}, ` ${nuevos} ${nuevos === 1 ? "nuevo" : "nuevos"} · ${actualizados} ${actualizados === 1 ? "actualizado" : "actualizados"}.`)),
    ];
    if (rows.length) {
      kids.push(h("ol", { class: "cargar-rows" }, rows.map((o) => h("li", {},
        h("span", { class: `badge ${o.isNew ? "badge-new" : "badge-upd"}` }, o.isNew ? "nuevo" : "actualiza"),
        h("b", {}, o.name || o.sku),
        h("span", { class: "money" }, fmtMoney(o.price_cents)),
        o.gtin ? h("span", { class: "meta" }, `código ${o.gtin}`) : null))));
    }
    if (r.exception_count) {
      // Errores por fila, en español sencillo y con su fila; el texto crudo del sistema
      // queda oculto bajo «detalle», sólo para lo que no sabemos explicar.
      const explained = (r.exceptions || []).map((ex) => ({ ex, x: explainCsvError(ex.error) }));
      const desconocidos = explained.filter((e) => !e.x.msg);
      kids.push(h("details", { class: "cargar-err", open: "" },
        h("summary", {}, `Filas con error (${r.exception_count}) — no se importan`),
        h("ul", { class: "cargar-err-list" }, explained.map(({ ex, x }) => h("li", {},
          h("b", {}, `Fila ${ex.row}${ex.sku ? ` · ${ex.sku}` : ""}: `),
          h("span", {}, x.msg ?? "Esta fila tiene un error que no reconozco: quítala o corrígela.")))),
        desconocidos.length ? h("details", { class: "cargar-err-tech" }, h("summary", {}, "Detalle del sistema"),
          h("ul", {}, desconocidos.map(({ ex }) => h("li", {}, h("code", {}, `Fila ${ex.row}: ${ex.x.tech}`))))) : null));
    }
    kids.push(r.valid_count > 0
      ? h("button", { type: "button", class: "primary", onclick: run(doCommit) }, icon("check"), `Confirmar e importar ${r.valid_count} ${r.valid_count === 1 ? "fila" : "filas"}`)
      : h("p", { class: "meta", style: "margin:0" }, "Corrige los errores y vuelve a previsualizar; todavía no hay nada que importar."));
    fill(previewOut, kids);
  }

  async function doCommit() {
    if (!revisado || phase !== "ready") { if (!revisado) toast("Previsualiza antes de confirmar", "error"); return; }
    if (confirmando) return; // nunca dos diálogos
    if (csvBox.value !== revisado.csv) { invalidate("Cambiaste los datos: vuelve a previsualizarlos antes de confirmar."); return; }
    if (dirtyCount() > 0) { toast("Guarda o descarta primero los cambios del editor", "error"); return; }

    const obj = revisado; // copia inmutable durante TODO el commit
    const myGen = gen;
    const r = obj.r;
    const { nuevos, actualizados } = splitPreviewRows(r.valid_preview, existingSkus());

    confirmando = true;
    let ok = false;
    try {
      ok = await confirmDialog({
        title: `¿Importar ${r.valid_count} ${r.valid_count === 1 ? "producto" : "productos"}?`,
        body: `Se agregarán ${nuevos} ${nuevos === 1 ? "nuevo" : "nuevos"} y se actualizarán ${actualizados}.${r.exception_count ? ` Las ${r.exception_count} ${r.exception_count === 1 ? "fila con error se queda" : "filas con error se quedan"} fuera.` : ""} Al final verificaré lo que quedó en tu catálogo.`,
        confirm: `Importar ${r.valid_count} ${r.valid_count === 1 ? "fila" : "filas"}`,
      });
    } finally {
      confirmando = false;
    }
    if (!ok) return; // rechazo: no pasó nada, la previsualización sigue vigente
    if (revisado !== obj) return; // invalidaron durante el diálogo: nada sin revisar

    phase = "busy";
    try {
      // «before» dentro del try: si este GET falla, el catch devuelve phase a «ready» y el
      // reintento reusa la misma key (el servidor aún no guardó nada por esta confirmación).
      const before = await api("GET", `/v1/sites/${siteId}`);
      const c = await api("POST", `/v1/sites/${siteId}/catalog/import/commit`, {
        csv: obj.csv, // el CSV inmutable que el usuario revisó
        idempotency_key: obj.key, // la MISMA key en cada reintento de esta previsualización
        allow_partial: true,
      });
      // Verificación real contra el borrador que lee el editor; nunca éxito de boca.
      // Es POR RENGLÓN: cada sku de la previsualización debe estar en el catálogo con el
      // nombre y precio que el usuario revisó. (El delta de productos contra c.created NO
      // sirve: c.created cuenta OFERTAS nuevas, y un producto que ya existía del editor
      // no cambia el total de productos aunque su oferta sea nueva — el e2e de carga-qa
      // destapó ese falso negativo.)
      const after = await api("GET", `/v1/sites/${siteId}`);
      const bySku = new Map((after.products || []).map((p) => [String(p.sku).toUpperCase(), p]));
      const filas = r.valid_preview || [];
      const missing = filas
        .filter((o) => { const p = bySku.get(String(o.sku || "").toUpperCase()); return !p || p.price_cents !== o.price_cents || p.name !== o.name; })
        .map((o) => o.sku || "?");
      // Con el «before» también vigilamos la invariante de la importación: JAMÁS borra
      // lo que ya tenías. Todo producto previo (activo) debe seguir en el catálogo.
      const eliminados = (before.products || [])
        .map((p) => String(p.sku || "").toUpperCase())
        .filter((s) => s && !bySku.has(s));
      const verified = !missing.length && !eliminados.length;

      revisado = null;
      phase = "done";
      // El resumen habla en PRODUCTOS (mismos números que la previsualización y el
      // diálogo: 1 nuevo · 1 actualizado), no en ofertas del servidor.
      const resumen = c.replayed
        ? `Reintento sin duplicar: esa importación ya estaba aplicada en tu catálogo; nada se duplicó.`
        : `Importación verificada: ${nuevos} ${nuevos === 1 ? "nuevo" : "nuevos"} y ${actualizados} ${actualizados === 1 ? "actualizado" : "actualizados"} ya están en tu catálogo${filas.length < r.valid_count ? ` (verifiqué las primeras ${filas.length})` : ""}.`;
      if (myGen === gen) fill(previewOut, h("div", { class: verified ? "notice ok" : "notice" }, icon(verified ? "check" : "alert"), h("span", {},
        verified ? resumen : `No pude confirmar${missing.length ? `: ${missing.join(", ")} ${missing.length === 1 ? "no aparece" : "no aparecen"} en tu catálogo` : ""}${eliminados.length ? `${missing.length ? " y" : ":"} ${eliminados.join(", ")} ${eliminados.length === 1 ? "desapareció" : "desaparecieron"}` : ""}${!missing.length && !eliminados.length ? " que todo quedó" : ""} (el servidor reportó ${c.created} y ${c.updated}). Revisa tu lista y vuelve a previsualizar lo que falte.`)));
      toast(verified ? resumen : "La importación quedó incompleta: revisa tu catálogo", verified ? undefined : "error");
      if (verified) reload(); // re-render con los datos realmente persistidos
    } catch (err) {
      // Falló el GET before, el commit o la verificación: la previsualización SIGUE vigente
      // y la key es la misma → el reintento no duplica (el servidor repite su respuesta).
      if (revisado === obj) phase = "ready";
      throw err; // run() lo convierte en toast
    }
  }

  return h("div", { class: "cargar" },
    deps.fixedKind ? null : h("div", { class: "cargar-bar" }, toggle, tplBtn),
    panel);
}
