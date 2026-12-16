import { describe, expect, test } from "bun:test";
import {
  applyProposedActionsToDraft,
  BUSINESS_PRESETS,
  BUTTON_SIZE_OPTIONS,
  buildWhatsAppShareUrl,
  cleanWhatsAppDigits,
  computeOnboardingTasks,
  computePublishChecklist,
  encodeQrMatrix,
  formatMxn,
  generateSku,
  getPresetById,
  parseOpenFoodFactsProduct,
  parsePriceToCents,
  parseStockAmount,
  parseVariantsLine,
  parseBusinessHours,
  emptyBusinessHours,
  formatBusinessHours,
  mergeContactAddress,
  daysInMonth,
  MONTHS_SHORT,
  WEEKDAY_LABELS,
  splitContactAddress,
  renderLocalPreviewHtml,
  renderQrSvg,
  slugifyStoreName,
  splitWhatsAppNumber,
  suggestProfileCrop,
  cropDisplayMetrics,
  validateClabe,
  whatsappCountry,
  whatsappFullNumber,
  WHATSAPP_COUNTRIES,
  WHATSAPP_DEFAULT_COUNTRY,
} from "../src/web/facil_logic.js";

describe("Modo Fácil pure logic", () => {
  test("slugifyStoreName normalizes accents, symbols, and avoids reserved slugs", () => {
    expect(slugifyStoreName("Tacos Doña Lupe!")).toBe("tacos-dona-lupe");
    expect(slugifyStoreName("Café & Pan Ñoño", "ab12")).toBe("cafe-pan-nono-ab12");
    expect(slugifyStoreName("tienda")).not.toBe("tienda");
    expect(slugifyStoreName("studio")).not.toBe("studio");
    expect(slugifyStoreName("a")).toMatch(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/);
  });

  test("parsePriceToCents parses MXN formats and returns Spanish errors on invalid input", () => {
    expect(parsePriceToCents("120")).toEqual({ ok: true, cents: 12000, error: null });
    expect(parsePriceToCents("$ 1,250.50 MXN")).toEqual({ ok: true, cents: 125050, error: null });
    expect(parsePriceToCents("0").ok).toBe(false);
    expect(parsePriceToCents("-50").ok).toBe(false);
    expect(parsePriceToCents("gratis").ok).toBe(false);
    expect(parsePriceToCents("999999").ok).toBe(false);
    expect(formatMxn(12000)).toBe("120.00 MXN");
    expect(formatMxn(12050)).toBe("120.50 MXN");
  });

  test("generateSku produces unique valid SKUs and parseVariantsLine extracts options", () => {
    const s1 = generateSku("Taco al Pastor", 0, []);
    const s2 = generateSku("Taco al Pastor", 0, [s1]);
    expect(s1).toBe("TACO-AL-PASTOR-1");
    expect(s2).toBe("TACO-AL-PASTOR-2");
    expect(parseVariantsLine("Chico, Mediano, Grande", "Tamaño")).toEqual([
      { label: "Tamaño", options: ["Chico", "Mediano", "Grande"] },
    ]);
    expect(parseVariantsLine("Solo uno")).toEqual([]);
  });

  test("computePublishChecklist accurately reports readiness and WhatsApp links", () => {
    const incomplete = computePublishChecklist({ name: "Panadería Sol", products: [], contact: {} });
    expect(incomplete.canPublish).toBe(false);
    expect(incomplete.requiredDone).toBe(1);
    expect(incomplete.totalRequired).toBe(4);

    const ready = computePublishChecklist({
      name: "Panadería Sol",
      tagline: "Pan de masa madre",
      products: [{ name: "Concha", price_cents: 2500, active: true }],
      contact: { whatsapp: "5512345678", email: "pan@example.org" },
    });
    expect(ready.canPublish).toBe(true);
    expect(ready.requiredDone).toBe(4);
    expect(cleanWhatsAppDigits("+52 55-1234-5678")).toBe("525512345678");
    expect(buildWhatsAppShareUrl("Panadería Sol", "https://example.com/s/pan-sol/")).toContain("https://wa.me/?text=");
  });

  test("presets and style options use valid server THEMES and escape XSS safely", async () => {
    const { THEMES } = await import("../src/commerce/sitegen");
    const { STYLE_OPTIONS } = await import("../src/web/facil_logic.js");
    const validThemes = new Set<string>(THEMES);
    for (const s of STYLE_OPTIONS) expect(validThemes.has(s.id)).toBe(true);
    for (const p of BUSINESS_PRESETS) expect(validThemes.has(p.defaultTheme)).toBe(true);
    expect(BUSINESS_PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(getPresetById("comida").sampleProducts.length).toBe(3);
    const html = renderLocalPreviewHtml({
      name: 'Tienda <script>alert("xss")</script>',
      tagline: "Sabores reales",
      theme: "editorial-luxury",
      accent: "red;background:url(x)",
      buttonSize: "lg",
      promoBanner: 'Promo <img src=x onerror=alert(2)>',
      products: [{ name: "<img onerror=alert(1)>", price_cents: 9900, active: true }],
      contact: { whatsapp: "5512345678" },
    });
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img onerror");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(2)&gt;");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('data-btn-size="lg"');
    expect(html).toContain("promo-strip");
    expect(html).toContain("#0f766e"); // invalid accent falls back safely
  });

  test("computeOnboardingTasks tracks all 5 guided steps and active target accurately", () => {
    const empty = computeOnboardingTasks({ name: "", products: [], contact: {} }, { published: false, styleTouched: false });
    expect(empty.totalCount).toBe(5);
    expect(empty.completedCount).toBe(0);
    expect(empty.percent).toBe(0);
    expect(empty.nextTask?.id).toBe("name");
    expect(empty.nextTask?.target).toBe("#f-name");

    const mid = computeOnboardingTasks(
      { name: "Panadería La Espiga", products: [{ name: "Concha", price_cents: 2500, active: true }], contact: {} },
      { published: false, styleTouched: true },
    );
    expect(mid.completedCount).toBe(4);
    expect(mid.percent).toBe(80);
    expect(mid.nextTask?.id).toBe("publish");
    expect(mid.nextTask?.step).toBe(4);

    const allDone = computeOnboardingTasks(
      { name: "Panadería La Espiga", products: [{ name: "Concha", price_cents: 2500, active: true }], contact: { whatsapp: "5512345678" } },
      { published: true, styleTouched: true },
    );
    expect(allDone.completedCount).toBe(5);
    expect(allDone.percent).toBe(100);
    expect(allDone.allDone).toBe(true);
    expect(allDone.nextTask).toBeNull();
  });

  test("applyProposedActionsToDraft applies visual, button size, promo, and catalog updates immutably", () => {
    expect(Object.keys(BUTTON_SIZE_OPTIONS)).toEqual(["sm", "md", "lg"]);
    const base = {
      name: "Café Sol",
      tagline: "Café de origen",
      theme: "editorial-luxury",
      accent: "#0f766e",
      buttonSize: "md",
      promoBanner: "",
      contact: { whatsapp: "5512345678", hours: "Lun-Sáb 9:00-18:00" },
      products: [{ sku: "HORCHATA-1", name: "Agua de horchata", price_cents: 3500, category: "Bebidas", active: true }],
    };
    const res = applyProposedActionsToDraft(base, [
      { type: "set_accent", hex: "#1d4ed8", label: "Azul confiable", summary: "Cambiar color a azul" },
      { type: "set_button_size", size: "lg", label: "Grande", summary: "Hacer botones grandes" },
      { type: "set_promo", text: "15% este fin de semana", summary: "Mostrar promo" },
      { type: "add_product", name: "Café americano", price_cents: 4500, category: "Bebidas", description: "Recién molido", summary: "Agregar café" },
      { type: "set_product_availability", match: "horchata", active: false, summary: "Pausar horchata" },
    ]);
    // Base draft was not mutated
    expect(base.accent).toBe("#0f766e");
    expect(base.products.length).toBe(1);
    expect(base.products[0]?.active).toBe(true);
    // New draft reflects all 5 changes
    expect(res.applied.length).toBe(5);
    expect(res.nextDraft.accent).toBe("#1d4ed8");
    expect(res.nextDraft.buttonSize).toBe("lg");
    expect(res.nextDraft.promoBanner).toBe("15% este fin de semana");
    expect(res.nextDraft.products.length).toBe(2);
    expect(res.nextDraft.products[0]?.active).toBe(false);
    expect(res.nextDraft.products[1]?.name).toBe("Café americano");
    expect(res.nextDraft.products[1]?.price_cents).toBe(4500);
    expect(res.docTokens["btn-font-size"]).toBe("1.08rem");
  });

  test("QR encoder generates a valid matrix with finder patterns and crisp SVG", () => {
    const grid = encodeQrMatrix("https://isymarket.example/s/cafe-selva/");
    const n = grid.length;
    expect(n).toBeGreaterThanOrEqual(21);
    // Top-left finder pattern outer border & center 3x3
    expect(grid[0]?.[0]).toBe(1);
    expect(grid[0]?.[6]).toBe(1);
    expect(grid[6]?.[0]).toBe(1);
    expect(grid[3]?.[3]).toBe(1);
    expect(grid[1]?.[1]).toBe(0);
    // Top-right & bottom-left finder centers
    expect(grid[3]?.[n - 4]).toBe(1);
    expect(grid[n - 4]?.[3]).toBe(1);

    const svg = renderQrSvg("https://isymarket.example/s/cafe-selva/");
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg).toContain('role="img"');
    expect(svg).toContain("<path d=");
  });

  test("validateClabe allows empty optional field, validates Banxico check digit, and rejects bad digits", () => {
    expect(validateClabe("").empty).toBe(true);
    expect(validateClabe("").valid).toBe(true);
    const ok = validateClabe("0121 8000 1234 5678 99");
    expect(ok).toEqual({ empty: false, valid: true, normalized: "012180001234567899", last4: "7899", error: "" });
    expect(validateClabe("012180001234567890").valid).toBe(false);
    expect(validateClabe("01218000").valid).toBe(false);
    expect(validateClabe("01218000abc").valid).toBe(false);
  });

  test("abarrotes preset exists and parseOpenFoodFactsProduct normalizes API payloads safely", () => {
    const abarrotes = getPresetById("abarrotes");
    expect(abarrotes.id).toBe("abarrotes");
    expect(abarrotes.sampleProducts.length).toBeGreaterThanOrEqual(3);

    const parsed = parseOpenFoodFactsProduct({
      code: "7501055300075",
      product_name_es: "Leche entera",
      brands: "Lala, Grupo Lala",
      quantity: "1 L",
      categories: "es:Lácteos, Bebidas",
      image_front_small_url: "https://images.openfoodfacts.org/images/products/750/105/530/0075/front_es.jpg",
    });
    expect(parsed).toEqual({
      name: "Leche entera Lala 1 L",
      category: "Lácteos",
      description: "Marca: Lala · Presentación: 1 L",
      image_url: "https://images.openfoodfacts.org/images/products/750/105/530/0075/front_es.jpg",
      barcode: "7501055300075",
    });
    // Rejects non-https image URLs and empty names
    expect(parseOpenFoodFactsProduct({ product_name: "Pan", image_url: "javascript:alert(1)" })?.image_url).toBe("");
    expect(parseOpenFoodFactsProduct({ brands: "SinNombre" })).toBeNull();
  });

  test("WhatsApp con lada y país: número completo y país por defecto", () => {
    expect(WHATSAPP_DEFAULT_COUNTRY).toBe("mx");
    expect(whatsappCountry("mx").cc).toBe("52");
    expect(whatsappCountry("no-existe").id).toBe("mx");
    expect(WHATSAPP_COUNTRIES.some((c) => c.id === "us" && c.cc === "1")).toBe(true);
    expect(WHATSAPP_COUNTRIES.every((c) => c.example && c.cc)).toBe(true);

    // Datos viejos sin país: 10 dígitos se entienden de México; largos van tal cual.
    expect(whatsappFullNumber("55 1234 5678", "")).toBe("525512345678");
    expect(whatsappFullNumber("5215512345678", "")).toBe("5215512345678");
    expect(whatsappFullNumber("12345", "")).toBe("");

    // Con país: la lada se antepone salvo que ya venga.
    expect(whatsappFullNumber("55 1234 5678", "mx")).toBe("525512345678");
    expect(whatsappFullNumber("415 555 2671", "us")).toBe("14155552671");
    expect(whatsappFullNumber("52 1234 5678", "mx")).toBe("525212345678");
    expect(whatsappFullNumber("14155552671", "us")).toBe("14155552671");
    expect(whatsappFullNumber("2234 5678", "gt")).toBe("50222345678");
    expect(whatsappFullNumber("612 345 678", "es")).toBe("34612345678");
    // Número corto no creíble: vacío.
    expect(whatsappFullNumber("123456", "mx")).toBe("");

    // La vista previa arma wa.me con el número completo según el país.
    const htmlUs = renderLocalPreviewHtml({ name: "Deli NY", contact: { whatsapp: "415 555 2671", whatsapp_country: "us" }, products: [{ name: "Bagel", price_cents: 8000, active: true }] });
    expect(htmlUs).toContain("https://wa.me/14155552671");
    const htmlLegacy = renderLocalPreviewHtml({ name: "Tacos Lupe", contact: { whatsapp: "5512345678" }, products: [{ name: "Taco", price_cents: 1500, active: true }] });
    expect(htmlLegacy).toContain("https://wa.me/525512345678");
    const htmlGt = renderLocalPreviewHtml({ name: "Café Antigua", contact: { whatsapp: "22345678", whatsapp_country: "gt" }, products: [{ name: "Café", price_cents: 2000, active: true }] });
    expect(htmlGt).toContain("https://wa.me/50222345678");

    // Se requiere correo y una longitud válida para el país elegido.
    const gtCheck = computePublishChecklist({ name: "Café Antigua", tagline: "Café de altura", products: [{ name: "Café", price_cents: 2000, active: true }], contact: { whatsapp: "22345678", whatsapp_country: "gt", email: "pan@example.org" } });
    expect(gtCheck.canPublish).toBe(true);
    const gtNoCountry = computePublishChecklist({ name: "Café Antigua", tagline: "Café de altura", products: [{ name: "Café", price_cents: 2000, active: true }], contact: { whatsapp: "22345678" } });
    expect(gtNoCountry.canPublish).toBe(false);
  });

  test("splitWhatsAppNumber recupera país y número local para editar", () => {
    // Número a 10 dígitos sin país jamás se toca (antes se entendían de México).
    expect(splitWhatsAppNumber("5512345678", "")).toEqual({ country: "", local: "5512345678" });
    // Completo con lada: separa país y local.
    expect(splitWhatsAppNumber("525512345678", "")).toEqual({ country: "mx", local: "5512345678" });
    expect(splitWhatsAppNumber("14155552671", "")).toEqual({ country: "us", local: "4155552671" });
    expect(splitWhatsAppNumber("50222345678", "")).toEqual({ country: "gt", local: "22345678" });
    expect(splitWhatsAppNumber("5255512345678", "mx")).toEqual({ country: "mx", local: "55512345678" });
    // Sin coincidencia creíble queda tal cual (99 no es lada de la lista).
    expect(splitWhatsAppNumber("99999999999", "")).toEqual({ country: "", local: "99999999999" });
    // Un número que sí parece de otro país se recupera: 1 + 10 dígitos = EE. UU.
    expect(splitWhatsAppNumber("12345678901", "")).toEqual({ country: "us", local: "2345678901" });
  });

  test("suggestProfileCrop centra el sujeto de CoDIA en el marco del recorte", () => {
    // Marco cuadrado, foto cuadrada, sujeto 200×200 en (100,100): el zoom ideal
    // (3.8×) se topa en 3 → capped, pero el centro del sujeto cae en el centro.
    const s = suggestProfileCrop({ frameW: 400, frameH: 400, imgW: 1000, imgH: 1000, bounds: { x: 100, y: 100, w: 200, h: 200 } });
    expect(s.capped).toBe(true);
    expect(s.zoom).toBe(3);
    const m = cropDisplayMetrics({ frameW: 400, frameH: 400, imgW: 1000, imgH: 1000, zoom: s.zoom, tx: s.tx, ty: s.ty });
    expect(m.left + 200 * m.scale).toBeCloseTo(200, 0);
    expect(m.top + 200 * m.scale).toBeCloseTo(200, 0);

    // Portada panorámica: el sujeto (1000×800 en una foto 4000×1500) queda
    // completo con margen y centrado sin tocar el tope de zoom.
    const cover = suggestProfileCrop({ frameW: 800, frameH: 300, imgW: 4000, imgH: 1500, bounds: { x: 1500, y: 350, w: 1000, h: 800 } });
    expect(cover.fitsFully).toBe(true);
    expect(cover.capped).toBe(false);
    expect(cover.snapped).toBe(false);
    const mc = cropDisplayMetrics({ frameW: 800, frameH: 300, imgW: 4000, imgH: 1500, zoom: cover.zoom, tx: cover.tx, ty: cover.ty });
    expect(mc.left + 2000 * mc.scale).toBeCloseTo(400, 0);
    expect(mc.top + 750 * mc.scale).toBeCloseTo(150, 0);

    // Sujeto descentrado: el encuadre lo busca; nada del marco queda descubierto.
    const off = suggestProfileCrop({ frameW: 400, frameH: 400, imgW: 1000, imgH: 1000, bounds: { x: 600, y: 200, w: 160, h: 160 }, margin: 0.1 });
    const mo = cropDisplayMetrics({ frameW: 400, frameH: 400, imgW: 1000, imgH: 1000, zoom: off.zoom, tx: off.tx, ty: off.ty });
    expect(mo.left + 680 * mo.scale).toBeCloseTo(200, 0);
    expect(mo.top + 280 * mo.scale).toBeCloseTo(200, 0);

    // Sujeto grande y centrado que ya llena el marco a zoom 1: el encuadre por
    // omisión basta (snapped) y no se recomienda acercar más.
    const plain = suggestProfileCrop({ frameW: 400, frameH: 400, imgW: 1000, imgH: 1000, bounds: { x: 120, y: 120, w: 760, h: 760 } });
    expect(plain.zoom).toBe(1);
    expect(plain.snapped).toBe(true);

    // Sin sujeto (o medidas inválidas): encuadre por omisión, nunca tira.
    expect(suggestProfileCrop({ frameW: 400, frameH: 400, imgW: 800, imgH: 600, bounds: null })).toEqual({ zoom: 1, tx: 0, ty: 0, fitsFully: true, capped: false, snapped: true });
    expect(suggestProfileCrop({ frameW: 0, frameH: 0, imgW: 0, imgH: 0, bounds: { x: 1, y: 1, w: 10, h: 10 } }).zoom).toBe(1);
  });
});

describe("Horario por días (tipo Google My Business)", () => {
  test("parseBusinessHours traduce el texto común a un plan por días", () => {
    const lunSab = parseBusinessHours("Lun a Sáb, 9:00 a 19:00")!;
    expect(lunSab).not.toBeNull();
    expect(lunSab.days.filter((d) => d.status === "hours")).toHaveLength(6);
    expect(lunSab.days[0]).toMatchObject({ status: "hours", open: "09:00", close: "19:00" });
    expect(lunSab.days[6]!.status).toBe("closed");
    expect(lunSab.special).toEqual([]);

    const always = parseBusinessHours("Abierto 24 horas")!;
    expect(always.days.every((d) => d.status === "24h")).toBe(true);

    // Dos tramos el mismo día (comida) y coloquial sin ceros «9 a 19».
    const split = parseBusinessHours("Lun 9:00 a 14:00 y 16:00 a 20:00")!;
    expect(split.days[0]).toMatchObject({ status: "hours", open: "09:00", close: "14:00", open2: "16:00", close2: "20:00" });
    expect(split.days[1]!.status).toBe("closed");
    expect(parseBusinessHours("Lun a Sáb 9 a 19")!.days[0]!.open).toBe("09:00");
    expect(parseBusinessHours("Lun a Sáb 9 am a 7 pm")!.days[0]!.close).toBe("19:00");

    // Texto libre que no sigue la gramática: null => la UI lo muestra legado, igual.
    expect(parseBusinessHours("Solo con cita previa")).toBeNull();
    expect(parseBusinessHours("")).toBeNull();
    // Fecha especial con dos tramos: no se recorta a lo bruto => mejor legado.
    expect(parseBusinessHours("Lun a Dom 9:00 a 19:00; 25 dic 9:00 a 13:00 y 16:00 a 20:00")).toBeNull();
  });

  test("fechas especiales se capturan y el texto canónico hace ida y vuelta", () => {
    const plan = parseBusinessHours("Lun a Dom 9:00 a 19:00; 25 dic cerrado, 1 may 8:00 a 14:00")!;
    expect(plan.special).toEqual([
      { month: 5, day: 1, status: "hours", open: "08:00", close: "14:00" },
      { month: 12, day: 25, status: "closed" },
    ]);
    const canonical = formatBusinessHours(plan);
    expect(canonical).toBe("Lun a Dom 9:00 a 19:00; 1 may 8:00 a 14:00, 25 dic cerrado");
    expect(parseBusinessHours(canonical)).toEqual(plan);
    expect(formatBusinessHours(emptyBusinessHours())).toBe("Lun a Dom 9:00 a 19:00");
    expect(formatBusinessHours({ days: [{ status: "closed" }, null, {}, { status: "closed" }, { status: "closed" }, { status: "closed" }, { status: "closed" }], special: [] })).toBe("Cerrado");
    expect(daysInMonth(2)).toBe(29);
    expect(daysInMonth(13)).toBe(0);
    expect(daysInMonth("4")).toBe(30);
  });

  test("mergeContactAddress respeta el tope real del servidor (160) sin cortar cláusulas a medias", () => {
    expect(mergeContactAddress("Calle 10", "Lun a Sáb 9:00 a 19:00")).toBe("Calle 10 · Lun a Sáb 9:00 a 19:00");
    // La dirección manda: si no cabe ni una cláusula completa de horario, se omite el horario.
    expect(mergeContactAddress("A".repeat(155), "Lun a Sáb 9:00 a 19:00")).toBe("A".repeat(155));
    // Si no cabe todo, se recorta a la última cláusula completa (nunca a medias).
    const trimmed = mergeContactAddress("B".repeat(118), "Lun a Sáb 9:00 a 19:00, Dom 10:00 a 12:00");
    expect(trimmed).toBe("B".repeat(118) + " · Lun a Sáb 9:00 a 19:00");
    expect(trimmed.length).toBeLessThanOrEqual(160);
    // Horario sin dirección y vacío: casos de la tienda mínima.
    expect(mergeContactAddress("", "Cerrado")).toBe("Cerrado");
    expect(mergeContactAddress("", "")).toBe("");
  });

  test("splitContactAddress reconoce un horario guardado sin dirección y no secuestra direcciones", () => {
    expect(splitContactAddress("Lun a Sáb, 9:00 a 19:00")).toEqual({ address: "", hours: "Lun a Sáb, 9:00 a 19:00" });
    expect(splitContactAddress("Abierto 24 horas")).toEqual({ address: "", hours: "Abierto 24 horas" });
    expect(splitContactAddress("Calle 5 · Col. Centro")).toEqual({ address: "Calle 5 · Col. Centro", hours: "" });
    expect(splitContactAddress("Av. 9 a 15, Col. Centro")).toEqual({ address: "Av. 9 a 15, Col. Centro", hours: "" });
    expect(splitContactAddress("Av. Juárez 12 · Lun a Sáb, 9 am a 7 pm")).toEqual({ address: "Av. Juárez 12", hours: "Lun a Sáb, 9 am a 7 pm" });
  });
});


test("Las zonas admiten CP solo o un punto con radio", async () => {
  const { validDeliveryZones } = await import("../src/web/facil_logic.js");
  const { validateSpec } = await import("../src/commerce/sitegen");
  const zones = validDeliveryZones([
    { kind: "postal", center: "06720", radius_km: "" },
    { kind: "address", center: "Colonia Centro", radius_km: "3.5" },
    { kind: "address", center: "Colonia Norte", radius_km: "" },
    { kind: "postal", center: "0672", radius_km: 2 },
  ]);
  expect(zones).toEqual([
    { kind: "postal", center: "06720" },
    { kind: "address", center: "Colonia Centro", radius_km: 3.5 },
  ]);
  expect(validateSpec({ name: "Mi tienda", contact: { delivery_zones: zones } }).contact.delivery_zones).toEqual(zones);
});
