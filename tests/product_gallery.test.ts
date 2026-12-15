// Galería por producto (image_urls) + subcategoría + entrega acordable (HOME|MEET):
// validación en validateProducts, persistencia en setProducts (propiedad de las
// fotos, re-anclaje de portada para payloads legacy, compatibilidad hacia atrás)
// y render de la vitrina publicada. Los metadatos son informativos: nunca tocan
// carrito, envío ni cobro.
import { describe, expect, test } from "bun:test";
import { harness } from "./helpers";
import { validateProducts } from "../src/commerce/sites";
import { compileDocumentToHtml, migrateSpecToDocument } from "../src/commerce/document";
import { type ProductRow, type SiteSpec } from "../src/commerce/sitegen";

const PNG = () => Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

async function uploadPhoto(h: ReturnType<typeof harness>, token: string, siteId: string) {
  const form = new FormData();
  form.set("file", new File([PNG()], "pixel.png", { type: "image/png" }));
  const res = await h.app(
    new Request(`http://t/v1/sites/${siteId}/media`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as { url: string };
}

async function merchantSite(h: ReturnType<typeof harness>, tag: string) {
  const u = await h.user("gal_" + Math.random().toString(36).slice(2, 8));
  const prov = await u.call("POST", "/v1/providers", { display_name: tag, kind: "HUMAN", capabilities: ["commerce"] });
  const site = await u.call("POST", "/v1/sites", { provider_id: prov.json.id, slug: (tag + "-" + Math.random().toString(36).slice(2, 7)).toLowerCase(), name: tag });
  expect(site.status).toBe(201);
  return { u, id: site.json.id as string };
}

async function getProducts(u: ReturnType<typeof harness>["anon"], id: string) {
  const got = await u.call("GET", `/v1/sites/${id}`);
  expect(got.status).toBe(200);
  return (got.json.products as any[]).sort((a, b) => a.sku.localeCompare(b.sku));
}

test("El lote agrega hasta diez publicaciones sin reemplazar ni duplicar el catálogo", async () => {
  const h = harness();
  try {
    const { u, id } = await merchantSite(h, "Lote");
    const path = `/v1/sites/${id}/products`;
    const existing = { sku: "VIGENTE", name: "Vigente", price_cents: 1500 };
    expect((await u.call("POST", path, { products: [existing] })).status).toBe(201);
    const batch = Array.from({ length: 10 }, (_, i) => ({
      sku: `LOTE-${i}`, name: `Publicación ${i}`, price_cents: 2000,
      image_url: `https://files.example.test/${i}-0.jpg`,
      image_urls: Array.from({ length: 10 }, (_, n) => `https://files.example.test/${i}-${n}.jpg`),
    }));
    expect((await u.call("POST", path + "/batch", { products: [...batch, { ...batch[0], sku: "EXTRA" }] })).status).toBe(400);
    const headers = { "idempotency-key": "lote-galeria-prueba" };
    for (let i = 0; i < 2; i++) {
      expect((await u.call("POST", path + "/batch", { products: batch }, headers)).status).toBe(201);
    }
    expect((await u.call("POST", path + "/batch", { products: [{ ...existing, name: "No reemplazar" }] })).status).toBe(400);
    const saved = await getProducts(u, id);
    expect(saved).toHaveLength(11);
    expect(saved.find(p => p.sku === existing.sku).name).toBe(existing.name);
    expect(saved.find(p => p.sku === "LOTE-0").image_urls).toEqual(batch[0]!.image_urls);
  } finally {
    h.app.close();
    h.db.close();
  }
});

describe("Galería por producto: validación de image_urls, subcategory y delivery_options", () => {
  const base = { sku: "CAF-1", name: "Café de olla", price_cents: 8500, image_url: "https://files.example.test/cafe.jpg" };

  test("máximo 10 fotos, portada primero en [0], duplicados y vacíos fuera", () => {
    const row = validateProducts([{
      ...base,
      image_urls: [base.image_url, "https://files.example.test/2.jpg", "https://files.example.test/2.jpg", "", null],
    }])[0]!;
    expect(row.image_urls).toEqual([base.image_url, "https://files.example.test/2.jpg"]);
    expect(() => validateProducts([{
      ...base,
      image_urls: Array.from({ length: 11 }, (_, i) => `https://files.example.test/${i}.jpg`),
    }])).toThrow("at most 10 photos");
    expect(() => validateProducts([{ ...base, image_urls: ["https://files.example.test/2.jpg", base.image_url] }]))
      .toThrow("must equal image_url");
    expect(() => validateProducts([{ ...base, image_urls: [] }])).toThrow("as its first element");
    expect(() => validateProducts([{ ...base, image_urls: "https://files.example.test/x.jpg" } as any]))
      .toThrow("must be a list of URLs");
  });

  test("sin portada no hay galería; con portada la galería es obligatoria sólo si viene explícita", () => {
    // Portada vacía y sin image_urls: producto legacy válido, sin galería.
    const row = validateProducts([{ ...base, image_url: "" }])[0]!;
    expect(row.image_url).toBe("");
    // Portada vacía pero con image_urls explícita: incoherente, se rechaza.
    expect(() => validateProducts([{ ...base, image_url: "", image_urls: ["https://files.example.test/2.jpg"] }]))
      .toThrow("must equal image_url");
  });

  test("delivery_options: sólo HOME | MEET, sin duplicados, deduplicadas en orden", () => {
    const row = validateProducts([{ ...base, delivery_options: ["HOME", "MEET", "HOME"] }])[0]!;
    expect(row.delivery_options).toEqual(["HOME", "MEET"]);
    expect(() => validateProducts([{ ...base, delivery_options: ["HOME", "PICKUP"] }])).toThrow("only HOME or MEET");
    expect(() => validateProducts([{ ...base, delivery_options: "HOME" } as any])).toThrow("must be a list with");
  });

  test("subcategory: máximo 40, null limpia, los payloads legacy la omiten sin daño", () => {
    expect(() => validateProducts([{ ...base, subcategory: "T".repeat(41) }])).toThrow("0-40 characters");
    const cleared = validateProducts([{ ...base, image_url: "", subcategory: null, delivery_options: [] }])[0]!;
    expect(cleared.subcategory).toBe("");
    expect(cleared.delivery_options).toEqual([]);
    // Con la bandera de edición parcial, los campos omitidos se marcan «conservar».
    const preserved = validateProducts([{ ...base }], true)[0]!;
    expect(preserved.image_urls).toBeUndefined();
    expect(preserved.subcategory).toBeUndefined();
    expect(preserved.delivery_options).toBeUndefined();
  });
});

describe("Galería por producto: persistencia, propiedad y payloads legacy en el servidor", () => {
  test("setProducts guarda galería/subcategoría/entrega y las lee igual tras cada recarga", async () => {
    const h = harness();
    const { u, id } = await merchantSite(h, "cafeteria");
    const cover = await uploadPhoto(h, u.token!, id);
    const extra = await uploadPhoto(h, u.token!, id);

    const set = await u.call("POST", `/v1/sites/${id}/products`, {
      products: [{
        sku: "CAF-1", name: "Café de olla", price_cents: 8500, category: "Café",
        image_url: cover.url, image_urls: [cover.url, extra.url],
        subcategory: "Tostado claro", delivery_options: ["HOME", "MEET", "HOME"],
      }],
    });
    expect(set.status).toBe(201);

    // Lo persistido en la fila es exactamente lo validado (portada primero, HOME/MEET sin duplicados).
    const row = h.db.query("SELECT image_urls, subcategory, delivery_options FROM site_products WHERE site_id = ? AND sku = 'CAF-1'").get(id) as any;
    expect(JSON.parse(row.image_urls)).toEqual([cover.url, extra.url]);
    expect(row.subcategory).toBe("Tostado claro");
    expect(JSON.parse(row.delivery_options)).toEqual(["HOME", "MEET"]);

    // Dos lecturas seguidas (recargas) devuelven lo mismo.
    for (let i = 0; i < 2; i++) {
      const [p] = await getProducts(u, id);
      expect(p.image_urls).toEqual([cover.url, extra.url]);
      expect(p.subcategory).toBe("Tostado claro");
      expect(p.delivery_options).toEqual(["HOME", "MEET"]);
    }
    h.db.close();
  });

  test("payload legacy sin campos nuevos conserva galería/subcategoría/entrega; el que cambia portada re-ancla", async () => {
    const h = harness();
    const { u, id } = await merchantSite(h, "Legacy");
    const cover = await uploadPhoto(h, u.token!, id);
    const extra = await uploadPhoto(h, u.token!, id);
    const seed = await u.call("POST", `/v1/sites/${id}/products`, {
      products: [{
        sku: "CAF-1", name: "Café de olla", price_cents: 8500, category: "Café",
        image_url: cover.url, image_urls: [cover.url, extra.url],
        subcategory: "Tostado claro", delivery_options: ["MEET"],
      }],
    });
    expect(seed.status).toBe(201);

    // Edición legacy (sólo nombre/precio, misma portada, sin image_urls): todo conservado.
    const keep = await u.call("POST", `/v1/sites/${id}/products`, {
      products: [{ sku: "CAF-1", name: "Café de olla 500 ml", price_cents: 9500, image_url: cover.url }],
    });
    expect(keep.status).toBe(201);
    let [p] = await getProducts(u, id);
    expect(p.name).toBe("Café de olla 500 ml");
    expect(p.image_urls).toEqual([cover.url, extra.url]);
    expect(p.subcategory).toBe("Tostado claro");
    expect(p.delivery_options).toEqual(["MEET"]);

    // Edición legacy que cambia la portada: la nueva portada encabeza la galería y la vieja sigue.
    const recouple = await u.call("POST", `/v1/sites/${id}/products`, {
      products: [{ sku: "CAF-1", name: "Café de olla 500 ml", price_cents: 9500, image_url: extra.url }],
    });
    expect(recouple.status).toBe(201);
    [p] = await getProducts(u, id);
    expect(p.image_urls).toEqual([extra.url, cover.url]);

    // Limpieza explícita: portada vacía + galería vacía + metadatos nulos.
    const clear = await u.call("POST", `/v1/sites/${id}/products`, {
      products: [{ sku: "CAF-1", name: "Café de olla", price_cents: 8500, image_url: "", image_urls: [], subcategory: null, delivery_options: [] }],
    });
    expect(clear.status).toBe(201);
    [p] = await getProducts(u, id);
    expect("image_urls" in p).toBe(false);
    expect("subcategory" in p).toBe(false);
    expect("delivery_options" in p).toBe(false);
    h.db.close();
  });

  test("una foto de OTRO sitio nunca es una galería válida y el save falla cerrado (sin escritura parcial)", async () => {
    const h = harness();
    const mine = await merchantSite(h, "mia");
    const other = await merchantSite(h, "ajena");
    const cover = await uploadPhoto(h, mine.u.token!, mine.id);
    const foreign = await uploadPhoto(h, other.u.token!, other.id);

    const seed = await mine.u.call("POST", `/v1/sites/${mine.id}/products`, {
      products: [{ sku: "CAF-1", name: "Café de olla", price_cents: 8500, image_url: cover.url }],
    });
    expect(seed.status).toBe(201);

    const bad = await mine.u.call("POST", `/v1/sites/${mine.id}/products`, {
      products: [{ sku: "CAF-1", name: "Café de olla", price_cents: 8500, image_url: cover.url, image_urls: [cover.url, foreign.url] }],
    });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.json)).toContain("must be a photo uploaded to this site");

    // La transacción falló cerrada: el catálogo anterior sigue intacto y activo.
    const [p] = await getProducts(mine.u, mine.id);
    expect(p.name).toBe("Café de olla");
    expect("image_urls" in p).toBe(false);
    h.db.close();
  });

  test("las fotos https remotas de la galería se aceptan igual que la portada remota", async () => {
    const h = harness();
    const { u, id } = await merchantSite(h, "Remota");
    const set = await u.call("POST", `/v1/sites/${id}/products`, {
      products: [{
        sku: "CAF-1", name: "Café de olla", price_cents: 8500, image_url: "https://files.example.test/cafe.jpg",
        image_urls: ["https://files.example.test/cafe.jpg", "https://files.example.test/2.webp"],
      }],
    });
    expect(set.status).toBe(201);
    const [p] = await getProducts(u, id);
    expect(p.image_urls).toEqual(["https://files.example.test/cafe.jpg", "https://files.example.test/2.webp"]);
    h.db.close();
  });
});

describe("Galería por producto: vitrina publicada estática", () => {
  test("product_grid muestra subcategoría y entrega; una fila legacy sale exactamente igual que antes", () => {
    const spec: SiteSpec = {
      name: "Cafetería", tagline: "Café de especialidad", about: "", theme: "clean-commerce", accent: "#145853",
      contact: { phone: "", whatsapp: "", address: "", email: "" }, faq: [],
    };
    const rows = validateProducts([
      {
        sku: "CAF-1", name: "Café de olla", category: "Café", description: "Recién molido", price_cents: 8500,
        subcategory: "Tostado claro", delivery_options: ["HOME", "MEET"],
      },
      { sku: "CONCHA", name: "Concha", description: "", price_cents: 1200, category: "" },
    ]);
    const html = compileDocumentToHtml(migrateSpecToDocument(spec), spec, rows as unknown as ProductRow[], "/tienda/galeria-local");
    expect(html).toContain("Café · Tostado claro");
    expect(html).toContain("Entrega: a domicilio o en persona");
    // La fila sin metadatos nuevos conserva su línea de categoría por defecto y ningún chip de entrega.
    expect(html).toContain(">General<");
    expect((html.match(/Entrega: /g) ?? []).length).toBe(1);
  });
});
