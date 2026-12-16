import { describe, expect, test } from "bun:test";
import { harness } from "./helpers";
import {
  CROP_ZOOM_MAX,
  clampCropPan,
  clampCropZoom,
  cropDisplayMetrics,
  fitPhoto,
  cropSourceRect,
  cropZoomAbout,
  productsSyncFingerprint,
  profileHeroFromDocument,
  splitContactAddress,
  clampPhotoFraming,
  conditionLabel,
  defaultPhotoFraming,
  FIXTURE_PAYOUT,
  isHeicFile,
  normalizeOfferKind,
  parseStockAmount,
  validateClabe,
} from "../src/web/facil_logic.js";
import { convertHeicToJpeg, isHeicUpload } from "../src/commerce/image_convert";
import { servePublicFile, setProducts } from "../src/commerce/sites";
import { upsertMerchantOffer } from "../src/commerce/catalog_engine";
import { authenticate } from "../src/core/auth";
import { canonical, sha256Hex } from "../src/core/util";

// A 32×32 solid-color image encoded with libheif. Native HEIC codecs are optional on CI.
const HEIC_SAMPLE = "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAX1tZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABoQABAAAAAAAAABwAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA/WlwcnAAAADdaXBjbwAAAHZodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5uAhoMCAAAAMDIAAAAwAhYgABAAZEAcFzwIkAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAoY2xhcAAAACAAAAABAAAAIAAAAAH////gAAAAAv///+AAAAACAAAAEHBpeGkAAAAAAwgICAAAABhpcG1hAAAAAAAAAAEAAQWBAgMFhAAAACRtZGF0AAAAGCgBrxOA+BDhp//7EqK/XNX/YwK/OikM+A==";

describe("Editor posterior: lógica pura de fichas y fotos", () => {
  test("producto y servicio se normalizan; stock vacío significa sin límite", () => {
    expect(normalizeOfferKind("service")).toBe("service");
    expect(normalizeOfferKind("product")).toBe("product");
    expect(normalizeOfferKind(undefined)).toBe("product");
    expect(parseStockAmount("")).toEqual({ ok: true, amount: null, error: null });
    expect(parseStockAmount("0")).toEqual({ ok: true, amount: 0, error: null });
    expect(parseStockAmount("12")).toEqual({ ok: true, amount: 12, error: null });
    expect(parseStockAmount("1.5").ok).toBe(false);
    expect(parseStockAmount("-1").ok).toBe(false);
    expect(conditionLabel("usado")).toBe("Usado");
    expect(conditionLabel(undefined)).toBe("Nuevo");
  });

  test("encuadre se limita a zoom 1–2.5 y posición 0–100", () => {
    expect(clampPhotoFraming({ zoom: 99, x: -4, y: 140 })).toEqual({ zoom: 2.5, x: 0, y: 100 });
    expect(clampPhotoFraming({ zoom: "1.25", x: "40", y: "60" })).toEqual({ zoom: 1.25, x: 40, y: 60 });
    expect(clampPhotoFraming(null)).toEqual(defaultPhotoFraming());
  });

  test("HEIC se detecta por tipo o extensión; la cuenta fixture es una CLABE válida", () => {
    expect(isHeicFile({ name: "foto.HEIC", type: "" })).toBe(true);
    expect(isHeicFile({ name: "foto.bin", type: "image/heif" })).toBe(true);
    expect(isHeicFile({ name: "foto.jpg", type: "image/jpeg" })).toBe(false);
    expect(validateClabe(FIXTURE_PAYOUT.clabe).valid).toBe(true);
  });

  test("recorte: el zoom se limita a 1–" + CROP_ZOOM_MAX + " y el arrastre nunca destapa el marco", () => {
    expect(clampCropZoom(99)).toBe(CROP_ZOOM_MAX);
    expect(clampCropZoom("1.5")).toBe(1.5);
    expect(clampCropZoom("basura")).toBe(1);
    expect(clampCropZoom(undefined)).toBe(1);
    // Marco 320×180, foto cuadrada 160×160: cover da escala 2 exacta;
    // el ancho llena el marco justo (sin arrastre horizontal) pero la
    // altura sobresale 70 px por lado.
    const g0 = { frameW: 320, frameH: 180, imgW: 160, imgH: 160, zoom: 1 };
    expect(clampCropPan({ ...g0, tx: 500, ty: -9 })).toEqual({ tx: 0, ty: -9 });
    expect(clampCropPan({ ...g0, ty: -999 })).toEqual({ tx: 0, ty: -70 });
    // Con zoom 2 la foto sobresale 160 px de lado a lado y 230 en vertical.
    expect(clampCropPan({ ...g0, zoom: 2, tx: 999, ty: -999 })).toEqual({ tx: 160, ty: -230 });
  });

  test("recorte: el rectángulo de origen es exactamente lo que se ve dentro del marco", () => {
    // Foto con la misma proporción del marco, cover centrado: recorte = foto completa.
    const full = { frameW: 320, frameH: 180, imgW: 640, imgH: 360, zoom: 1 };
    expect(cropSourceRect(full)).toEqual({ x: 0, y: 0, w: 640, h: 360 });
    // El recorte siempre conserva la proporción del marco (sin deformar).
    const r = cropSourceRect({ frameW: 320, frameH: 180, imgW: 160, imgH: 160, zoom: 2, tx: 40, ty: 0 });
    expect(Math.abs(r.w / r.h - 320 / 180)).toBeLessThan(1e-9);
    expect(r.w + r.x).toBeLessThanOrEqual(160);
    expect(r.h + r.y).toBeLessThanOrEqual(160);
  });

  test("recorte: el zoom conserva el punto de la foto que está en el centro del marco", () => {
    const g = { frameW: 320, frameH: 180, imgW: 640, imgH: 360, zoom: 1 };
    const next = cropZoomAbout(g, 2);
    expect(next).toEqual({ zoom: 2, tx: 0, ty: 0 });
    // El punto central visible no cambia: píxel original (320, 90) sigue en el centro.
    const m0 = cropDisplayMetrics({ ...g, zoom: 1, tx: 0, ty: 0 });
    const m1 = cropDisplayMetrics({ ...g, zoom: next.zoom, tx: next.tx, ty: next.ty });
    expect((160 - m0.left) / m0.scale).toBe((160 - m1.left) / m1.scale);
    expect((90 - m0.top) / m0.scale).toBe((90 - m1.top) / m1.scale);
  });

  test("Perfil: la dirección combinada se separa solo si el segundo trozo parece horario", () => {
    expect(splitContactAddress("Av. Juárez 12 · Lun a Sáb, 9 am a 7 pm")).toEqual({
      address: "Av. Juárez 12",
      hours: "Lun a Sáb, 9 am a 7 pm",
    });
    // «Col. Centro» no es horario: la dirección con «·» interna no se corrompe.
    expect(splitContactAddress("Calle 5 · Col. Centro")).toEqual({ address: "Calle 5 · Col. Centro", hours: "" });
    expect(splitContactAddress("")).toEqual({ address: "", hours: "" });
  });

  test("Perfil: portada y promoción se leen del nodo hero_main del DocumentIR", () => {
    expect(profileHeroFromDocument({
      root: { id: "page", children: [
        { id: "hero_main", props: { image_url: "/media/portada.jpg", eyebrow: "2×1 en cafés de olla" } },
      ] },
    })).toEqual({ coverUrl: "/media/portada.jpg", promo: "2×1 en cafés de olla" });
    // El eyebrow por defecto de la plantilla no cuenta como promoción del dueño.
    expect(profileHeroFromDocument({
      root: { id: "hero_main", props: { image_url: "/media/p2.jpg", eyebrow: "Pedidos en línea · Pago directo con CoDi" } },
    })).toEqual({ coverUrl: "/media/p2.jpg", promo: "" });
    expect(profileHeroFromDocument(null)).toEqual({ coverUrl: "", promo: "" });
  });

  test("Perfil F1: profileHeroFromDocument lee el contrato real del servidor ({document:{root}})", () => {
    // GET /v1/sites/:id/document (getSiteDocument) devuelve {…, document:{root}, revision};
    // antes del fix la función recorría doc?.root y la portada publicada nunca hidrataba.
    expect(profileHeroFromDocument({
      document: { root: { id: "page", children: [
        { id: "hero_main", props: { image_url: "/media/portada_srv.jpg", eyebrow: "2×1 en cafés de olla" } },
      ] } },
      revision: 3,
    })).toEqual({ coverUrl: "/media/portada_srv.jpg", promo: "2×1 en cafés de olla" });
    // Sin document ni root (404/null de red) no explota y no inventa portada.
    expect(profileHeroFromDocument({})).toEqual({ coverUrl: "", promo: "" });
    expect(profileHeroFromDocument({ document: null, revision: 1 })).toEqual({ coverUrl: "", promo: "" });
    // El DocumentIR desnodo {root} sigue funcionando (otros call-sites/tests).
    expect(profileHeroFromDocument({
      root: { id: "hero_main", props: { image_url: "/media/p3.jpg", eyebrow: "Promo directa" } },
    })).toEqual({ coverUrl: "/media/p3.jpg", promo: "Promo directa" });
  });

  test("Perfil: la huella del catálogo solo cambia si cambia un producto real", () => {
    const products = [{
      sku: "CAFE", name: "Café de olla", price_cents: 5000, category: "Bebidas",
      description: "Recién molido", shippable: true, image_url: "/m/cafe.jpg",
      kind: "product", stock_qty: 3, condition: "nuevo", variants: [{ label: "Tamaño", options: ["Ch", "Gd"] }],
    }];
    const f1 = productsSyncFingerprint(products);
    // Re-hidratar sin tocar el catálogo produce la misma huella.
    expect(productsSyncFingerprint(JSON.parse(JSON.stringify(products)))).toBe(f1);
    const edited = JSON.parse(JSON.stringify(products));
    edited[0].image_url = "/m/otra.jpg";
    expect(productsSyncFingerprint(edited)).not.toBe(f1);
    const stock = JSON.parse(JSON.stringify(products));
    stock[0].stock_qty = 9;
    expect(productsSyncFingerprint(stock)).not.toBe(f1);
    // Inactivos y sin precio no se envían: no alteran la huella.
    expect(productsSyncFingerprint([{ ...products[0], active: false }])).toBe(productsSyncFingerprint([]));
    expect(productsSyncFingerprint([{ sku: "X", name: "Regalo", price_cents: 0 }])).toBe(productsSyncFingerprint([]));
    expect(productsSyncFingerprint(undefined)).toBe(productsSyncFingerprint([]));
  });
});

describe("Editor posterior: persistencia de stock/condición en el servidor", () => {
  test("setProducts guarda y devuelve kind, stock_qty y condition; el servicio no lleva stock", async () => {
    const h = harness();
    const u = await h.user("edit_" + Math.random().toString(36).slice(2, 8));
    const prov = await u.call("POST", "/v1/providers", { display_name: "Editor", kind: "HUMAN", capabilities: ["commerce"] });
    const site = await u.call("POST", "/v1/sites", { provider_id: prov.json.id, slug: "editor-" + Math.random().toString(36).slice(2, 7), name: "Editor" });
    const id = site.json.id;
    const set = await u.call("POST", `/v1/sites/${id}/products`, {
      products: [
        { sku: "PLAYERA", name: "Playera", price_cents: 19900, kind: "PRODUCT", stock_qty: 7, condition: "USED" },
        { sku: "REPARACION", name: "Reparación", price_cents: 25000, kind: "SERVICE" },
      ],
    });
    expect(set.status).toBe(201);
    const got = await u.call("GET", `/v1/sites/${id}`);
    const bySku = Object.fromEntries(got.json.products.map((p: any) => [p.sku, p]));
    expect(bySku.PLAYERA.kind).toBeUndefined();
    expect(bySku.PLAYERA.stock_qty).toBe(7);
    expect(bySku.PLAYERA.condition).toBe("USED");
    expect(bySku.REPARACION.kind).toBe("SERVICE");
    expect(bySku.REPARACION.stock_qty).toBeUndefined();
    expect(bySku.REPARACION.condition).toBeUndefined();
    h.db.close();
  });

  test("el inventario ya rastreado en merchant_offers manda: el editor no lo duplica ni lo reemplaza", async () => {
    const h = harness();
    const u = await h.user("inv_" + Math.random().toString(36).slice(2, 8));
    const prov = await u.call("POST", "/v1/providers", { display_name: "Inventario", kind: "HUMAN", capabilities: ["commerce"] });
    const site = await u.call("POST", "/v1/sites", { provider_id: prov.json.id, slug: "inv-" + Math.random().toString(36).slice(2, 7), name: "Inventario" });
    const id = site.json.id;
    // Inventario existente en el servidor (otra sesión / terminal): 40 piezas rastreadas.
    const p = authenticate(h.db, "Bearer " + u.token);
    await upsertMerchantOffer(h.db, p, id, { sku: "PLAYERA", name: "Playera", price_cents: 19900, track_inventory: true, stock_qty: 40 });

    // El editor guarda su ficha con stock=7 y condición=usado.
    const set = await u.call("POST", `/v1/sites/${id}/products`, {
      products: [{ sku: "PLAYERA", name: "Playera edición", price_cents: 19900, stock_qty: 7, condition: "USED" }],
    });
    expect(set.status).toBe(201);
    const got = await u.call("GET", `/v1/sites/${id}`);
    const prod = got.json.products.find((x: any) => x.sku === "PLAYERA");
    expect(prod.stock_qty).toBe(40); // inventario del servidor, no el 7 del editor
    expect(prod.condition).toBe("USED");
    const offer = h.db.query("SELECT stock_qty, track_inventory, available FROM merchant_offers WHERE site_id = ? AND sku = 'PLAYERA'").get(id) as any;
    expect(Number(offer.stock_qty)).toBe(40);
    expect(Number(offer.track_inventory)).toBe(1);
    expect(Number(offer.available)).toBe(1);
    expect(h.db.query("SELECT count(*) AS n FROM merchant_offers WHERE site_id = ? AND sku = 'PLAYERA'").get(id)).toEqual({ n: 1 });

    // Actualización parcial (sin stock ni condición) conserva metadatos e inventario.
    await setProducts(h.db, p, id, { products: [{ sku: "PLAYERA", name: "Playera edición 2", price_cents: 21900 }] });
    const got2 = await u.call("GET", `/v1/sites/${id}`);
    const prod2 = got2.json.products.find((x: any) => x.sku === "PLAYERA");
    expect(prod2.name).toBe("Playera edición 2");
    expect(prod2.stock_qty).toBe(40);
    expect(prod2.condition).toBe("USED");
    h.db.close();
  });
});
describe("Editor posterior: carga HEIC y vitrinas publicadas", () => {
  test("una foto HEIC se sube convertida a JPEG por la API de medios", async () => {
    const heic = Uint8Array.from(Buffer.from(HEIC_SAMPLE, "base64"));
    expect(isHeicUpload(heic, "image/heic", "foto.heic")).toBe(true);
    const jpeg = await convertHeicToJpeg(heic);
    expect(Array.from(jpeg.slice(0, 3))).toEqual([255, 216, 255]);

    const h = harness();
    const u = await h.user("heic_" + Math.random().toString(36).slice(2, 8));
    const prov = await u.call("POST", "/v1/providers", { display_name: "HEIC", kind: "HUMAN", capabilities: ["commerce"] });
    const site = await u.call("POST", "/v1/sites", { provider_id: prov.json.id, slug: "heic-" + Math.random().toString(36).slice(2, 7), name: "HEIC" });
    const res = await u.call("POST", `/v1/sites/${site.json.id}/media`, {
      data_base64: Buffer.from(heic).toString("base64"),
      filename: "foto.heic",
      mime: "image/heic",
      role: "logo",
    });
    expect(res.status).toBe(201);
    expect(res.json.mime).toBe("image/jpeg");
    expect(res.json.url).toMatch(/^\/media\/med_[0-9a-z]{26}\.jpg$/);
    h.db.close();
  });

  test("una vitrina publicada sin enlace recibe «Comprar en ISyMarket» al servirse, sin cambiar el snapshot", async () => {
    const h = harness();
    const u = await h.user("pub_" + Math.random().toString(36).slice(2, 8));
    const prov = await u.call("POST", "/v1/providers", { display_name: "Publicada", kind: "HUMAN", capabilities: ["commerce"] });
    const slug = "vieja-" + Math.random().toString(36).slice(2, 7);
    const site = await u.call("POST", "/v1/sites", { provider_id: prov.json.id, slug, name: "Vieja" });
    const id = site.json.id;
    const versionId = "ver_" + crypto.randomUUID().replaceAll("-", "").slice(0, 26);
    const oldHtml = `<!doctype html><html><head><style>:root{--color-accent:#b45309}.ism-nav a{color:#111}</style></head><body><header class="ism-header"><div class="ism-brand">Vieja</div><nav class="ism-nav" aria-label="Principal"><a href="#productos">Productos</a><a href="#contacto">Contacto</a><a class="ism-btn" href="/tienda/${slug}">Hacer pedido</a></nav></header><main>Contenido intacto</main></body></html>`;
    const bytes = new TextEncoder().encode(oldHtml);
    const now = new Date().toISOString();
    h.db.query("INSERT INTO site_versions (id, site_id, n, spec, products, build_sha256, build_ms, created_by, created_at) VALUES (?,?,1,?,?,?,0,?,?)")
      .run(versionId, id, canonical({ name: "Vieja" }), canonical([]), sha256Hex(bytes), u.id, now);
    h.db.query("INSERT INTO site_version_files (version_id, path, mime, content, sha256) VALUES (?,?,?,?,?)")
      .run(versionId, "index.html", "text/html; charset=utf-8", bytes, sha256Hex(bytes));
    h.db.query("UPDATE sites SET status = 'PUBLISHED', published_version_id = ? WHERE id = ?").run(versionId, id);

    const first = servePublicFile(h.db, slug, "index.html")!;
    const html = await first.text();
    expect(html).toContain(`href="/tienda/${slug}"`);
    expect(html).toContain("Comprar en ISyMarket");
    expect(html).toContain("Contenido intacto");
    expect(html).toContain("Hacer pedido");
    expect((html.match(/Comprar en ISyMarket/g) || []).length).toBe(1);

    const second = await servePublicFile(h.db, slug, "index.html")!.text();
    expect((second.match(/Comprar en ISyMarket/g) || []).length).toBe(1);
    // El snapshot publicado sigue sin el enlace inyectado.
    const stored = h.db.query("SELECT content FROM site_version_files WHERE version_id = ? AND path = 'index.html'").get(versionId) as { content: Uint8Array };
    expect(new TextDecoder().decode(stored.content)).not.toContain("Comprar en ISyMarket");
    h.db.close();
  });
});

test("Foto completa centra las cuatro esquinas sin distorsión en portada y catálogo", () => {
  for (const [fw, fh, iw, ih] of [[1600, 900, 360, 820], [320, 320, 3000, 450], [440, 440, 1200, 1200]] as const) {
    const m = fitPhoto(fw, fh, iw, ih);
    expect(m.left).toBeGreaterThanOrEqual(-1e-8);
    expect(m.top).toBeGreaterThanOrEqual(-1e-8);
    expect(m.dispW + m.left * 2).toBeCloseTo(fw);
    expect(m.dispH + m.top * 2).toBeCloseTo(fh);
    expect(m.dispW / m.dispH).toBeCloseTo(iw / ih);
    expect(Math.max(m.dispW / fw, m.dispH / fh)).toBeCloseTo(1);
  }
});

test("el lote mantiene privado el SKU y publica descripción y preferencias por separado", async () => {
  const h = harness();
  try {
    const u = await h.user("lote_privado");
    const other = await h.user("otra_tienda");
    const prov = await u.call("POST", "/v1/providers", { display_name: "Pan", kind: "HUMAN", capabilities: ["commerce"] });
    const slug = "pan-lote";
    const site = await u.call("POST", "/v1/sites", { provider_id: prov.json.id, slug, name: "Pan Sol" });
    const base = `/v1/sites/${site.json.id}`;
    const products = [
      { sku: "LOTE-A", name: "Pan", price_cents: 4500, description: "Con nueces", seller_sku: "PRIV-872", delivery_options: ["HOME", "MEET"] },
      { sku: "LOTE-B", name: "Clase", price_cents: 5000, kind: "SERVICE", delivery_options: ["MEET"] },
    ];
    const invalid = await u.call("POST", base + "/products/batch", { products: [products[0], { ...products[1], seller_sku: "a".repeat(65) }] });
    expect(invalid.status).toBeGreaterThanOrEqual(400);
    const saved = await u.call("POST", base + "/products/batch", { products });
    expect(saved.status).toBe(201);
    expect(JSON.stringify(saved.json)).not.toContain("PRIV-872");
    const visible = (await u.call("GET", base)).json.products;
    expect(visible[0]).toMatchObject({ description: "Con nueces", delivery_options: ["HOME", "MEET"] });
    expect(visible[1].delivery_options).toEqual(["MEET"]);
    expect(JSON.stringify(visible)).not.toContain("PRIV-872");
    expect((await u.call("POST", base + "/products", { products: visible })).status).toBe(201);
    const privatePath = base + "?seller_skus=1";
    expect((await u.call("GET", privatePath)).json.seller_skus).toEqual({ "LOTE-A": "PRIV-872" });
    expect((await other.call("GET", privatePath)).status).toBe(404);
    expect((await h.anon.call("GET", privatePath)).status).toBe(401);

    // Fixture de versión para ejercer la lectura pública también sin sandbox Linux.
    const version = "ver_" + crypto.randomUUID().replaceAll("-", "").slice(0, 26);
    h.db.query("INSERT INTO site_versions (id, site_id, n, spec, products, build_sha256, build_ms, created_by, created_at) VALUES (?,?,1,?,?,?,0,?,?)")
      .run(version, site.json.id, canonical({ name: "Pan Sol" }), canonical(visible), sha256Hex("test"), u.id, new Date().toISOString());
    h.db.query("UPDATE sites SET status = 'PUBLISHED', published_version_id = ? WHERE id = ?").run(version, site.json.id);
    const store = await h.anon.call("GET", "/v1/public/stores/" + slug);
    expect(store.status).toBe(200);
    expect(store.json.products[0].description).toBe("Con nueces");
    expect(JSON.stringify(store.json)).not.toContain("PRIV-872");
  } finally { h.db.close(); }
});
