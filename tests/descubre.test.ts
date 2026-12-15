import { describe, expect, test } from "bun:test";
import {
  CREATE_CTA,
  DESIRED_QUESTION,
  MIN_CHARS_REPLY,
  PENDING_CLASSIFICATION,
  PEY_COBROS_HELP,
  PEY_COBROS_TITLE,
  PROHIBITED_REPLY,
  PROPOSAL_NOTE,
  PROPOSAL_TITLE,
  SUGGESTION_TAG,
  TRANSCRIBE_NOTE,
  UNIFORM_ACCENT,
  UNIFORM_THEME,
  WIZARD_QUESTIONS,
  buildProposal,
  channelOnly,
  classifyGiro,
  classificationLabel,
  customersEcho,
  customerExamples,
  migrateAnswers,
  migrateQIndex,
  nameProposals,
  newAnswers,
  notSelling,
  needsHelp,
  parseCp,
  parseGoals,
  parsePayments,
  paymentsEcho,
  phoneDigits,
  questionSpeech,
  readyForSummary,
  sloganEcho,
  sloganProposal,
  validEmail,
  validPhoneMx,
  validateQuestion,
  whatEcho,
  zoneDisplay,
  zoneEchoAlt,
  zoneEchoCp,
} from "../src/web/descubre_logic.js";
import type { WizardAnswers } from "../src/web/descubre_logic.js";
import { MAX_LISTING_PRICE_CENTS } from "../src/commerce/taxonomy";

// Recorrido Expografic: giro declarado «artes gráficas» (sin categoría clara).
const artA: WizardAnswers = {
  what: "Productos y servicios para las artes gráficas",
  sloganText: "Impresos con acabado de calidad",
  sloganSource: "user",
  name: "Expografic",
  zone: { cp: "06000", municipio: "Cuauhtémoc", estado: "Ciudad de México" },
  customersText: "Las imprentas de mi zona y diseñadores independientes",
  customersDesired: false,
  payments: ["efectivo", "transferencia"],
  goals: ["encontrar", "profesional"],
};

const tacosA: WizardAnswers = {
  what: "vendo tacos al pastor",
  name: "",
  zone: { cp: "", municipio: "Cuauhtémoc", estado: "Ciudad de México" },
  customersText: "Los vecinos",
  customersDesired: false,
  payments: ["efectivo", "codi"],
  goals: ["pedidos"],
};

// Todo el copy visible del asistente: preguntas, pausa y cierre.
const allWizardCopy = () =>
  [
    JSON.stringify(WIZARD_QUESTIONS),
    PROPOSAL_TITLE,
    PROPOSAL_NOTE,
    CREATE_CTA,
    MIN_CHARS_REPLY,
    PROHIBITED_REPLY,
    TRANSCRIBE_NOTE,
    PEY_COBROS_TITLE,
    PEY_COBROS_HELP,
    PENDING_CLASSIFICATION,
    SUGGESTION_TAG,
    DESIRED_QUESTION,
    ...nameProposals({ what: "vendo tacos al pastor" }),
  ].join("  ");

describe("recorrido de CoDIA (7 preguntas)", () => {
  test("siete preguntas en el orden acordado", () => {
    expect(WIZARD_QUESTIONS).toHaveLength(7);
    expect(WIZARD_QUESTIONS.map((q) => q.id)).toEqual(["what", "slogan", "name", "zone", "customers", "payments", "goals"]);
    expect(WIZARD_QUESTIONS[0]!.title).toBe("¡Cuéntame! ¿Qué producto o servicio ofreces?");
    expect(WIZARD_QUESTIONS[3]!.title).toBe("¿Cuál es el código postal de tu negocio?");
    expect(WIZARD_QUESTIONS[4]!.title).toBe("¿Quién te compra normalmente?");
    expect(WIZARD_QUESTIONS[5]!.title).toBe("¿Cómo te pagan hoy?");
    expect(WIZARD_QUESTIONS[6]!.title).toBe("¿Qué te gustaría lograr primero?");
  });

  test("la pregunta retirada (vender o transportar) ya no existe", () => {
    expect(WIZARD_QUESTIONS.some((q) => q.id === "focus")).toBe(false);
    expect(WIZARD_QUESTIONS.some((q) => String(q.title).includes("transportar"))).toBe(false);
  });

  test("cero jerga de trámite en el copy", () => {
    const copy = allWizardCopy().toLowerCase();
    for (const banned of ["categoría", "subcategoría", "atributo", "onboarding", "validación", "conversión", "formulario", "kyc"]) {
      expect(copy.includes(banned)).toBe(false);
    }
  });

  test("CoDIA lee cada pregunta igual que la muestra (voz = pantalla)", () => {
    // El guion hablado y la pantalla dicen la misma pregunta: se comparan las
    // palabras (minúsculas, sin puntuación) porque la voz articula con comas
    // donde la pantalla usa ¡! o mayúsculas (p. ej. la bienvenida de q-what).
    const words = (t: string) => String(t).toLowerCase().replace(/[¡!¿?.,;:]/g, " ").replace(/\s+/g, " ").trim();
    for (const q of WIZARD_QUESTIONS) {
      expect(words(questionSpeech(q)).startsWith(words(q.title))).toBe(true);
    }
    // La de pagos nombra las cinco opciones, incluida la nueva.
    const pay = questionSpeech(WIZARD_QUESTIONS.find((q) => q.id === "payments")!);
    const flat = pay.toLowerCase();
    expect(flat).toContain("efectivo");
    expect(flat).toContain("transferencia");
    expect(flat).toContain("codi");
    expect(flat).toContain("terminal");
    expect(flat).toContain("ninguna de las anteriores");
  });

  test(" migración: un qIndex antiguo de 6 (pregunta retirada) retoma la última válida", () => {
    expect(migrateQIndex(6)).toBe(6); // goals es la última pregunta válida
    expect(migrateQIndex(0)).toBe(0);
    expect(migrateQIndex(1)).toBe(2); // name
    expect(migrateQIndex(2)).toBe(3); // place -> zone
    expect(migrateQIndex(3)).toBe(4); // customers
    expect(migrateQIndex(4)).toBe(5); // payments
    expect(migrateQIndex(5)).toBe(6); // goals
  });

  test("migración: respuestas antiguas se conservan y no se reasignan", () => {
    const old = { what: "vendo tacos", name: "Tacos Lupe", place: "Colonia Doctores", delivery: "ambas", customers: ["vecinos"], payments: ["todavia"], goals: ["vender"], focus: "vender" };
    const a = migrateAnswers(old);
    expect(a.what).toBe("vendo tacos");
    expect(a.place).toBe("Colonia Doctores"); // dato legado intacto
    expect(a.delivery).toBe("ambas");
    expect(a.customers).toEqual(["vecinos"]);
    expect(a.payments).toEqual(["todavia"]); // su significado original se conserva
    expect(a.focus).toBe("vender");
    expect(a.zone).toBeNull();
  });
});

describe("turnos reales: ecos de CoDIA", () => {
  test("el eco de la primera pregunta conserva lo que dijo el comerciante", () => {
    expect(whatEcho("Productos y servicios para las artes gráficas")).toBe(
      "Entendí que ofreces Productos y servicios para las artes gráficas.",
    );
  });

  test("el eslogan se confirma con eco y edita antes de seguir", () => {
    expect(sloganEcho("Impresos con acabado de calidad")).toBe("Entendí que tu eslogan es «Impresos con acabado de calidad». ¿Así es?");
  });

  test("clientes: eco sin artículo inicial y variante de público deseado", () => {
    expect(customersEcho("Las imprentas de mi zona y diseñadores independientes")).toBe(
      "Entendí que tus clientes son imprentas de mi zona y diseñadores independientes. ¿Así es?",
    );
    expect(customersEcho("las cocinas de los restaurantes", true)).toBe(
      "Entendí que te gustaría llegar a cocinas de los restaurantes. ¿Así es?",
    );
  });

  test("aún no vende -> pregunta de público deseado; no sé -> ejemplos del giro", () => {
    expect(notSelling("Aún no vendo, estoy empezando")).toBe(true);
    expect(notSelling("vendo tacos")).toBe(false);
    expect(needsHelp("no sé")).toBe(true);
    expect(needsHelp("dame ejemplos")).toBe(true);
    expect(needsHelp("las imprentas")).toBe(false);
    const ex = customerExamples("Productos y servicios para las artes gráficas");
    expect(ex).toEqual(["Imprentas de tu zona", "Diseñadores independientes", "Negocios que encargan impresos"]);
  });

  test("WhatsApp y Facebook son canales, no clientes: CoDIA aclara quién compra ahí", () => {
    expect(channelOnly("por WhatsApp")).toBe("WhatsApp");
    expect(channelOnly("Facebook e Instagram")).toBe("Facebook");
    expect(channelOnly("WhatsApp y vecinos")).toBeNull();
    expect(channelOnly("las imprentas")).toBeNull();
  });

  test("pagos: entiende voz combinada y repite lo entendido", () => {
    expect(parsePayments("en efectivo y por transferencia")).toEqual(["efectivo", "transferencia"]);
    expect(parsePayments("con CoDi")).toEqual(["codi"]);
    expect(parsePayments("terminal con tarjeta")).toEqual(["terminal"]);
    expect(parsePayments("ninguna de las anteriores")).toEqual(["ninguna"]);
    expect(parsePayments("me pagan con billetes")).toEqual(["efectivo"]);
    expect(parsePayments("xyz de invento")).toBeNull();
    expect(paymentsEcho(["efectivo", "transferencia"])).toBe("Entendí que te pagan en efectivo y por transferencia. ¿Así es?");
    expect(paymentsEcho(["efectivo"])).toBe("Entendí que te pagan en efectivo. ¿Así es?");
  });

  test("objetivo: se puede escribir o dictar lo que se quiere lograr", () => {
    expect(parseGoals("que me encuentren en Google")).toEqual(["encontrar"]);
    expect(parseGoals("recibir pedidos")).toEqual(["pedidos"]);
    expect(parseGoals("ordenar mi catálogo")).toEqual(["ordenar"]);
    expect(parseGoals("vender más")).toEqual(["vender"]);
    expect(parseGoals("quiero vender más y ordenar mi catálogo")).toEqual(["ordenar", "vender"]);
    expect(parseGoals("xyz de invento")).toEqual([]);
  });

  test("«ninguna» no equivale a casi no vender; «todavia» viejo conserva su sentido", () => {
    // Nuevo valor: sólo dice que hoy no usa esos métodos.
    const nueva = buildProposal({ ...tacosA, payments: ["ninguna"] });
    expect(nueva.summary.find((r) => r.k === "Cobras")?.v).toBe(PEY_COBROS_TITLE);
    // Legado: el FAQ del primer pedido se mantiene para «todavia».
    const vieja = buildProposal({ ...tacosA, payments: ["todavia"] });
    expect(vieja.draft.faq.some((f) => f.q === "¿Cómo hago mi primer pedido?")).toBe(true);
  });
});

describe("zona: código postal", () => {
  test("cinco dígitos con ceros iniciales, sin inventar", () => {
    expect(parseCp("06000")).toBe("06000");
    expect(parseCp("cp 06000")).toBe("06000");
    expect(parseCp("mi cp es 06000, cuauhtémoc")).toBe("06000");
    expect(parseCp("6000")).toBeNull(); // le faltó un dígito: se pide de nuevo, no se rellena
    expect(parseCp("0600 0")).toBe("06000"); // dictado separado
    expect(parseCp("hola")).toBeNull();
  });

  test("zona confirmada se muestra como municipio y estado, nunca dirección exacta", () => {
    expect(zoneDisplay({ cp: "06000", municipio: "Cuauhtémoc", estado: "Ciudad de México" })).toBe("Cuauhtémoc, Ciudad de México · CP 06000");
    expect(zoneDisplay({ cp: "", municipio: "Coyoacán", estado: "Ciudad de México" })).toBe("Coyoacán, Ciudad de México");
  });

  test("ecos de zona: con CP y por alternativa", () => {
    expect(zoneEchoCp("06000", "Cuauhtémoc", "Ciudad de México")).toBe("Entendí que tu código postal es 06000 — Cuauhtémoc, Ciudad de México. ¿Así es?");
    expect(zoneEchoAlt("Coyoacán", "Ciudad de México")).toBe("Entendí que estás en Coyoacán, Ciudad de México. ¿Así es?");
  });

  test("la pregunta de zona exige zona confirmada antes de avanzar", () => {
    const q = WIZARD_QUESTIONS.find((x) => x.id === "zone")!;
    const sinZona = validateQuestion(q, newAnswers(), null, false);
    expect(sinZona.ok).toBe(false);
    const conZona = validateQuestion(q, { ...newAnswers(), zone: { cp: "06000", municipio: "Cuauhtémoc", estado: "Ciudad de México" } }, null, false);
    expect(conZona.ok).toBe(true);
  });
});

describe("clasificación por giro: sólo en el resumen", () => {
  test("«artes gráficas» NUNCA se convierte en Papelería/Arte y manualidades", () => {
    const c = classifyGiro("Productos y servicios para las artes gráficas");
    expect(c).toBeNull(); // sin coincidencia clara: giro declarado se conserva
    const p = buildProposal(artA);
    expect(p.summary.find((r) => r.k === "Lo tuyo es")?.v).toBe("Productos y servicios para las artes gráficas");
    expect(p.summary.find((r) => r.k === "Giro en ISyMarket")?.v).toBe(PENDING_CLASSIFICATION);
    expect(p.suggestion).toBeNull();
  });

  test("coincidencia clara exacta vs cercana", () => {
    const exacta = classifyGiro("abarrotes");
    expect(exacta?.exact).toBe(true);
    expect(exacta?.category.id).toBe("abarrotes");
    const propuesta = buildProposal({ ...tacosA, what: "vendo tacos" });
    expect(propuesta.ideas?.template).toBe("Fuego & Mesa");
    expect(propuesta.ideas?.products).toContain("Orden de tacos");
    expect(propuesta.draft.products).toEqual([]);
    const cercana = classifyGiro("vendo tacos al pastor");
    expect(cercana?.category.id).toBe("comida");
    expect(cercana?.subcategory?.id).toBe("antojitos");
    // «arte» a secas ya no dispara Papelería (la coincidencia débil que fallaba).
    expect(classifyGiro("arte y algo más")).toBeNull();
  });

  test("la sugerencia sólo vive en el resumen, marcada y corregible", () => {
    const p = buildProposal({ ...tacosA });
    const row = p.summary.find((r) => r.k === "Giro en ISyMarket");
    expect(row?.note).toBe(SUGGESTION_TAG);
    expect(row?.v).toBe("Comida y bebidas · Antojitos y tacos");
    // Corrección de la persona en el resumen: el override manda.
    const corregida = buildProposal(tacosA, { categoryId: "abarrotes", subcategoryId: "despensa" });
    expect(corregida.summary.find((r) => r.k === "Giro en ISyMarket")?.v).toContain("Abarrotes");
  });

  test("decisión del equipo en cola se reutiliza para el mismo giro", () => {
    const p = buildProposal(artA, null, { categoryId: "servicios", subcategoryId: "diseno" });
    expect(p.summary.find((r) => r.k === "Giro en ISyMarket")?.v).toContain("Diseño y marketing");
  });

  test("validación de la primera pregunta sin sugerencias en pantalla", () => {
    const q = WIZARD_QUESTIONS.find((x) => x.id === "what")!;
    const poco = validateQuestion(q, { ...newAnswers(), what: "v" }, null, false);
    expect(poco.ok).toBe(false);
    const prohibido = validateQuestion(q, { ...newAnswers(), what: "vendo una casa en la playa" }, null, false);
    expect(prohibido.error).toBe(PROHIBITED_REPLY);
    // Texto no reconocido: NO muestra chips (eso pasó al resumen).
    const libre = validateQuestion(q, { ...newAnswers(), what: "xyz de invento" }, null, false);
    expect(libre.ok).toBe(true);
  });
});

describe("resumen nuevo: lo que se ve y lo que se retiró", () => {
  test("filas visibles: nombre, eslogan, giro, ubicación y cobros", () => {
    const p = buildProposal(artA);
    const ks = p.summary.map((r) => r.k);
    expect(ks).toEqual(["Tu página se llama", "Eslogan", "Lo tuyo es", "Giro en ISyMarket", "Ubicación", "Cobras"]);
  });

  test("filas retiradas: Se ve, Empieza con, Lo primero y Prioridad ya no salen", () => {
    const p = buildProposal(artA);
    const ks = p.summary.map((r) => r.k);
    for (const gone of ["Se ve", "Empieza con", "Lo primero", "Prioridad"]) expect(ks.includes(gone)).toBe(false);
  });

  test("cobros destaca CoDi vía Pey y los métodos de hoy son informativos", () => {
    const p = buildProposal(artA);
    const cobras = p.summary.find((r) => r.k === "Cobras")!;
    expect(cobras.v).toBe(PEY_COBROS_TITLE);
    expect(cobras.help).toContain("Pey confirma el cobro");
    expect(cobras.lines?.join(" ")).toContain("Efectivo");
    expect(cobras.payoutNote).toBeTruthy();
  });

  test("ubicación con aviso de entregas y nota de Entrega local (opt-in posterior)", () => {
    const p = buildProposal(artA);
    const ubic = p.summary.find((r) => r.k === "Ubicación")!;
    expect(ubic.v).toContain("Cuauhtémoc");
    expect(ubic.help).toBe("Tú decides si haces entregas a domicilio");
    expect(ubic.entregaLocal).toContain("Entrega local");
    expect(ubic.entregaLocal).toContain("Mi negocio");
  });

  test("eslogan: el de la persona manda; el de CoDIA se marca como sugerencia", () => {
    const p = buildProposal(artA);
    expect(p.draft.tagline).toBe("Impresos con acabado de calidad");
    expect(p.summary.find((r) => r.k === "Eslogan")?.note ?? "").toBe("");
    const sugerido = buildProposal({ ...artA, sloganText: sloganProposal(artA.what || ""), sloganSource: "codia" });
    expect(sugerido.summary.find((r) => r.k === "Eslogan")?.note).toBe(SUGGESTION_TAG);
  });

  test("sin productos ni precios inventados: catálogo vacío honesto", () => {
    const p = buildProposal(artA);
    expect(p.draft.products).toEqual([]);
    expect(p.draft.promoBanner).toBe(""); // ninguna promesa de entrega
    expect(p.draft.theme).toBe(UNIFORM_THEME);
    expect(p.draft.accent).toBe(UNIFORM_ACCENT);
    expect(p.draft.faq.length).toBeLessThanOrEqual(6);
    expect(p.draft.contact.address).toContain("Cuauhtémoc");
  });

  test("la propuesta es determinista: mismas respuestas, misma página", () => {
    const one = buildProposal(artA);
    const two = buildProposal(artA);
    expect(JSON.stringify(one.draft)).toBe(JSON.stringify(two.draft));
    expect(JSON.stringify(one.summary)).toBe(JSON.stringify(two.summary));
  });

  test("el borrador entra directo al Modo Fácil sin inventar horarios ni teléfonos", () => {
    const { draft } = buildProposal(tacosA);
    expect(draft.name).toBeTruthy();
    expect(draft.tagline).toBeTruthy();
    expect(draft.contact).toEqual({ whatsapp: "", address: "Cuauhtémoc, Ciudad de México", hours: "", email: "" });
    for (const p of draft.products) { // si algún día hay productos, respetan el tope
      expect(p.price_cents).toBeLessThanOrEqual(MAX_LISTING_PRICE_CENTS);
    }
    expect(draft.faq.length).toBeGreaterThanOrEqual(0);
    for (const f of draft.faq) {
      expect(f.q.trim()).toBeTruthy();
      expect(f.a.trim()).toBeTruthy();
    }
  });

  test("borradores viejos: todo contestado llega al resumen conservando respuestas", () => {
    expect(readyForSummary({ ...newAnswers(), what: "vendo tacos" })).toBe(true);
    expect(readyForSummary({ ...newAnswers() })).toBe(false);
    const viejo = buildProposal(migrateAnswers({ what: "vendo tacos", place: "Colonia Doctores", customers: ["vecinos"], payments: ["todavia"] }));
    expect(viejo.summary.find((r) => r.k === "Ubicación")?.v).toBe("Colonia Doctores");
  });
});

describe("nombres propuestos", () => {
  test("tres nombres distintos y estables para las mismas respuestas", () => {
    const a = { what: "vendo tacos al pastor", zone: { cp: "", municipio: "Cuauhtémoc", estado: "Ciudad de México" } };
    const first = nameProposals(a);
    expect(first).toHaveLength(3);
    expect(new Set(first).size).toBe(3);
    expect(first).toEqual(nameProposals(a));
  });

  test("giro sin clasificación clara usa nombres genéricos (no prestados de otro estante)", () => {
    const nombres = nameProposals({ what: "Productos y servicios para las artes gráficas" });
    expect(nombres).toHaveLength(3);
    expect(nombres.every((n) => typeof n === "string" && n.length > 0)).toBe(true);
  });
});

describe("contacto del alta demo", () => {
  test("correo con formato válido; se rechazan vacíos y sin dominio", () => {
    expect(validEmail("ana@negocio.mx")).toBe(true);
    expect(validEmail(" ana+tienda@correo.com ")).toBe(true);
    expect(validEmail("ana@negocio")).toBe(false);
    expect(validEmail("ana negocio@correo.mx")).toBe(false);
    expect(validEmail("")).toBe(false);
  });

  test("teléfono México +52: exactamente diez dígitos nacionales", () => {
    expect(phoneDigits("+52 55 1234 5678")).toBe("5512345678");
    expect(phoneDigits("5512345678")).toBe("5512345678");
    expect(validPhoneMx("55 1234 5678")).toBe(true);
    expect(validPhoneMx("551234567")).toBe(false); // nueve
    expect(validPhoneMx("55123456789")).toBe(false); // once
    expect(validPhoneMx("+52 55 1234 5678")).toBe(true);
    expect(validPhoneMx("")).toBe(false);
  });
});
