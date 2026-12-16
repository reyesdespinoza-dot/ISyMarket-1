import { requireScope, type Principal } from "../core/auth";
import { appendEvent } from "../core/audit";
import type { DB } from "../core/db";
import { canonical, conflict, forbidden, invalid, MarketError, newId, notFound, nowIso, sha256Hex } from "../core/util";
import { actsForProvider } from "../market/catalog";
import { BuildError, builderSocket, materializeSite } from "./build";
import { HostingError, LocalHosting, type HostingProvider } from "./hosting";
import { buildAppFiles, safeImageUrl, safeVideoUrl, siteText, validateSpec, validSlug, videoMediaRef, type ProductRow, type ProductVariantGroup, type SiteSpec } from "./sitegen";
import { assertVersionAssetsAllowed, validateImageBinary } from "./assets";
import { mediaResponse } from "./product_video";
import { assertNotProhibited } from "./taxonomy";
import { assertSiteMediaCapacityInTx, consumeAiGenerationMediaInTx } from "./ai_generation";
import {
  DOCUMENT_COMPILER_VERSION,
  ASSET_ROLES,
  compileDocumentToHtml,
  type PhotoCredit,
  extractDocumentAssetUrls,
  getSiteDocument,
  migrateSpecToDocument,
  type AssetRole,
  type DocNode,
  type DocumentIR,
} from "./document";
import { buildSiteCsp } from "../core/sanitize";

/*
 Sites: a merchant (a provider) declares a site spec and a product list; ISyMarket materializes
 it with the vendored webbench and serves it under /s/<slug>/. Agents bound to the provider may
 edit drafts and products (site:write); publishing is a human act (site:publish).
*/

export const MAX_PRODUCTS = 200;
export const MAX_PRODUCT_BATCH = 10;

export function orderPathFor(slug: string, publicUrl?: string | null) {
  const base = publicUrl && /^https?:\/\//i.test(publicUrl.trim()) ? publicUrl.trim().replace(/\/$/, "") : "";
  return `${base}/tienda/${slug}`;
}

function loadSite(db: DB, id: string) {
  const s = db.query("SELECT * FROM sites WHERE id = ?").get(id) as Record<string, any> | null;
  if (!s) throw notFound("site not found");
  return s;
}

function requireOwner(db: DB, p: Principal, site: Record<string, any>) {
  requireScope(p, "site:read");
  if (!actsForProvider(db, p, site.provider_id)) throw notFound("site not found");
}

function parseVariants(raw: unknown): ProductVariantGroup[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as ProductVariantGroup[]) : [];
  } catch {
    return [];
  }
}

/** Máximo de fotos en la galería de un producto (la portada cuenta como la primera). */
export const MAX_PRODUCT_PHOTOS = 10;

/** JSON array de strings guardado en una columna TEXT ('[]' o datos corruptos => []). Nunca lanza. */
function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  } catch {
    return [];
  }
}

/** Preferencias de entrega válidas: subconjunto de HOME | MEET, sin duplicados por construcción. */
const parseDeliveryOptions = (raw: unknown): string[] => parseStringArray(raw).filter((d) => d === "HOME" || d === "MEET");

/** Ref de una foto local ya validada por safeImageUrl: /media/<id>.png|.jpg|.webp de este sitio. */
const LOCAL_IMAGE_REF_RE = /^\/media\/(med_[A-Za-z0-9_-]{8,40})\.(png|jpg|webp)$/;

/** Inventario ya rastreado en merchant_offers: es la fuente de verdad y nunca se duplica. */
function trackedStockBySku(db: DB, siteId: string): Map<string, number> {
  const rows = db
    .query<{ sku: string; stock_qty: number }, [string]>("SELECT sku, stock_qty FROM merchant_offers WHERE site_id = ? AND track_inventory = 1")
    .all(siteId);
  return new Map(rows.map((row) => [row.sku, row.stock_qty]));
}

function products(db: DB, siteId: string, onlyActive = true): ProductRow[] {
  const rows = db
    .query(`SELECT sku, name, description, category, price_cents, image_url, video_url, variants, shippable, kind, stock_qty, condition, image_urls, subcategory, delivery_options FROM site_products WHERE site_id = ? ${onlyActive ? "AND active = 1" : ""} ORDER BY position, sku`)
    .all(siteId) as Array<Record<string, any>>;
  const tracked = trackedStockBySku(db, siteId);
  return rows.map((r) => {
    const v = parseVariants(r.variants);
    const out: ProductRow = {
      sku: r.sku,
      name: r.name,
      description: r.description,
      category: r.category,
      price_cents: r.price_cents,
      image_url: r.image_url,
    };
    if (v.length) out.variants = v;
    if (r.video_url) out.video_url = r.video_url;
    if (r.shippable === 0) out.shippable = false;
    // Galería/subcategoría/entrega: sólo cuando hay datos realmente guardados. Una fila vieja
    // (o nunca editada con el nuevo campo) no añade campos a las respuestas previas.
    const gallery = parseStringArray(r.image_urls);
    if (gallery.length) out.image_urls = gallery;
    if (r.subcategory) out.subcategory = r.subcategory;
    const delivery = parseDeliveryOptions(r.delivery_options);
    if (delivery.length) out.delivery_options = delivery;
    if (r.kind === "SERVICE") {
      out.kind = "SERVICE";
    } else {
      if (r.condition === "USED") out.condition = "USED";
      const stock = tracked.get(r.sku) ?? r.stock_qty;
      if (Number.isInteger(stock) && stock >= 0) out.stock_qty = stock;
    }
    return out;
  });
}

export function createSite(db: DB, p: Principal, body: Record<string, unknown>) {
  requireScope(p, "site:write");
  const providerId = typeof body.provider_id === "string" ? body.provider_id : "";
  if (!providerId || !actsForProvider(db, p, providerId)) throw forbidden("you do not act for this provider");
  const slug = validSlug(body.slug);
  const spec = validateSpec(body);
  assertNotProhibited(spec, "site");
  return db.transaction(() => {
    if (db.query("SELECT 1 FROM sites WHERE slug = ?").get(slug)) throw conflict("slug already taken", "SLUG_TAKEN");
    const id = newId("sit");
    const now = nowIso();
    db.query("INSERT INTO sites (id, provider_id, slug, spec, status, created_by, created_at, updated_at) VALUES (?,?,?,?,'DRAFT',?,?,?)").run(id, providerId, slug, canonical(spec), p.userId, now, now);
    appendEvent(db, { actor: p.userId, type: "site.created", entity: "site", entityId: id, data: { slug, provider_id: providerId } });
    return getSite(db, p, id);
  }).immediate();
}

export function updateSite(db: DB, p: Principal, id: string, body: Record<string, unknown>) {
  requireScope(p, "site:write");
  const spec = validateSpec(body);
  assertNotProhibited(spec, "site");
  return db.transaction(() => {
    const s = loadSite(db, id);
    requireOwner(db, p, s);
    db.query("UPDATE sites SET spec = ?, updated_at = ? WHERE id = ?").run(canonical(spec), nowIso(), id);
    appendEvent(db, { actor: p.userId, type: "site.updated", entity: "site", entityId: id });
    return getSite(db, p, id);
  }).immediate();
}

/**
 * Hackatón: opt-in de negociación por tienda. Cuando negotiation_required = 1, los pedidos
 * ONLINE sólo se cobran después de que el comprador aceptó el tiempo de preparación (§6 del brief).
 * No toca el spec (el candado es de cumplimiento, no de contenido).
 */
export function setSiteNegotiation(db: DB, p: Principal, id: string, body: Record<string, unknown>) {
  requireScope(p, "site:write");
  const enabled = body.negotiation_required;
  if (typeof enabled !== "boolean") throw invalid("negotiation_required must be true or false");
  return db.transaction(() => {
    const s = loadSite(db, id);
    requireOwner(db, p, s);
    db.query("UPDATE sites SET negotiation_required = ?, updated_at = ? WHERE id = ?").run(enabled ? 1 : 0, nowIso(), id);
    appendEvent(db, { actor: p.userId, type: "site.negotiation_toggled", entity: "site", entityId: id, data: { negotiation_required: enabled } });
    return { id, negotiation_required: enabled };
  }).immediate();
}

/**
 * Hackatón §9 «De vecinito»: el comerciante declara su disponibilidad de comercio de
 * proximidad — radio de cobertura, horario, capacidad simultánea y tiempo prometido.
 * Opt-in, sin cargo obligatorio: la gratificación (§10) es aparte y voluntaria.
 */
export function setSiteVecinito(db: DB, p: Principal, id: string, body: Record<string, unknown>) {
  requireScope(p, "site:write");
  if (typeof body.vecinito_enabled !== "boolean") throw invalid("vecinito_enabled must be true or false");
  const optNum = (v: unknown, f: string, min: number, max: number): number | null => {
    if (v === null || v === undefined) return null;
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw invalid(`${f} must be an integer ${min}..${max}`);
    return v;
  };
  const enabled = body.vecinito_enabled;
  const radius = optNum(body.vecinito_radius_m, "vecinito_radius_m", 100, 10_000);
  const capacity = optNum(body.vecinito_capacity, "vecinito_capacity", 1, 100);
  const prep = optNum(body.vecinito_prep_minutes, "vecinito_prep_minutes", 10, 240);
  const hours = typeof body.vecinito_hours === "string" ? body.vecinito_hours.trim().slice(0, 120) : "";
  if (enabled && (radius == null || capacity == null || prep == null)) throw invalid("para activar De vecinito define radio (metros), capacidad y minutos");
  return db.transaction(() => {
    const s = loadSite(db, id);
    requireOwner(db, p, s);
    db.query("UPDATE sites SET vecinito_enabled = ?, vecinito_radius_m = ?, vecinito_capacity = ?, vecinito_prep_minutes = ?, vecinito_hours = ?, updated_at = ? WHERE id = ?")
      .run(enabled ? 1 : 0, radius, capacity, prep, hours || null, nowIso(), id);
    appendEvent(db, { actor: p.userId, type: "site.vecinito_configured", entity: "site", entityId: id, data: { vecinito_enabled: enabled, vecinito_radius_m: radius, vecinito_capacity: capacity, vecinito_prep_minutes: prep, vecinito_hours: hours } });
    return { id, vecinito_enabled: enabled, vecinito_radius_m: radius, vecinito_capacity: capacity, vecinito_prep_minutes: prep, vecinito_hours: hours || null };
  }).immediate();
}

/** Validate a merchant (or model-proposed) product list. Throws 400 on the first bad field. */
export function validateProducts(list: unknown, preserveOmittedMetadata = false) {
  if (!Array.isArray(list) || list.length > MAX_PRODUCTS) throw invalid(`products must be a list of at most ${MAX_PRODUCTS}`);
  const seen = new Set<string>();
  return list.map((raw, i) => {
    const o = (raw ?? {}) as Record<string, unknown>;
    const sku = typeof o.sku === "string" ? o.sku.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(sku)) throw invalid(`products[${i}].sku: 1-32 of A-Z a-z 0-9 _ -`);
    if (seen.has(sku)) throw invalid(`duplicate sku ${sku}`);
    seen.add(sku);
    const price = o.price_cents;
    if (typeof price !== "number" || !Number.isInteger(price) || price < 1 || price > 10_000_000) throw invalid(`products[${i}].price_cents must be an integer 1..10000000`);
    const t = (v: unknown, f: string, max: number, min = 0) => siteText(v, `products[${i}].${f}`, max, min);
    const variantsRaw = o.variants ?? [];
    if (!Array.isArray(variantsRaw) || variantsRaw.length > 3) throw invalid(`products[${i}].variants must be a list of at most 3 groups`);
    const seenLabels = new Set<string>();
    const variants: ProductVariantGroup[] = variantsRaw.map((vr, vi) => {
      const vo = (vr ?? {}) as Record<string, unknown>;
      const label = siteText(vo.label, `products[${i}].variants[${vi}].label`, 40, 1);
      if (seenLabels.has(label.toLowerCase())) throw invalid(`products[${i}].variants: duplicate label ${label}`);
      seenLabels.add(label.toLowerCase());
      if (!Array.isArray(vo.options) || vo.options.length < 1 || vo.options.length > 20) {
        throw invalid(`products[${i}].variants[${vi}].options must be a list of 1-20 values`);
      }
      const seenOpts = new Set<string>();
      const options = vo.options.map((opt, oi) => {
        const val = siteText(opt, `products[${i}].variants[${vi}].options[${oi}]`, 40, 1);
        if (seenOpts.has(val.toLowerCase())) throw invalid(`products[${i}].variants[${vi}]: duplicate option ${val}`);
        seenOpts.add(val.toLowerCase());
        return val;
      });
      return { label, options };
    });
    const shippable = o.shippable === undefined ? true : Boolean(o.shippable);
    const kindRaw = o.kind ?? "PRODUCT";
    if (kindRaw !== "PRODUCT" && kindRaw !== "SERVICE") throw invalid(`products[${i}].kind must be PRODUCT or SERVICE`);
    const condRaw = o.condition ?? null;
    if (condRaw !== null && condRaw !== "NEW" && condRaw !== "USED") throw invalid(`products[${i}].condition must be NEW or USED`);
    if (kindRaw === "SERVICE" && condRaw !== null) throw invalid(`products[${i}].condition: a service has no condition (new/used applies only to products)`);
    const kind = kindRaw as "PRODUCT" | "SERVICE";
    const condition = kind === "PRODUCT" && condRaw === "USED" ? "USED" : null;
    let stockQty: number | null = null;
    if (kind === "PRODUCT" && o.stock_qty !== undefined && o.stock_qty !== null && o.stock_qty !== "") {
      if (typeof o.stock_qty !== "number" || !Number.isInteger(o.stock_qty) || o.stock_qty < 0 || o.stock_qty > 999_999) {
        throw invalid(`products[${i}].stock_qty must be null or an integer 0..999999`);
      }
      stockQty = o.stock_qty;
    }
    // Omitted = keep the stored value; null/"" = clear; /media/<id>.mp4|.webm = set.
    // Ownership (same site, matching mime) is checked against site_product_videos in setProducts.
    const videoUrl = safeVideoUrl(o.video_url, `products[${i}].video_url`);
    const name = t(o.name, "name", 80, 1);
    const description = t(o.description, "description", 600);
    const category = t(o.category, "category", 40);
    const coverUrl = safeImageUrl(o.image_url, `products[${i}].image_url`);
    // Galería ordenada: máx. 10 fotos, la portada (image_url) incluida en [0].
    // undefined = omitida (conservar lo guardado); [] / null = sin galería (sólo coherente con portada vacía).
    let gallery: string[] | undefined;
    if (o.image_urls !== undefined) {
      const rawGallery = o.image_urls;
      if (!Array.isArray(rawGallery)) throw invalid(`products[${i}].image_urls must be a list of URLs`);
      if (rawGallery.length > MAX_PRODUCT_PHOTOS) throw invalid(`products[${i}].image_urls: at most ${MAX_PRODUCT_PHOTOS} photos`);
      const seenUrls = new Set<string>();
      gallery = [];
      for (const [gi, gRaw] of rawGallery.entries()) {
        if (gRaw === null || gRaw === undefined || gRaw === "") continue;
        const url = safeImageUrl(gRaw, `products[${i}].image_urls[${gi}]`);
        if (!url || seenUrls.has(url)) continue;
        seenUrls.add(url);
        gallery.push(url);
      }
      if (gallery.length && gallery[0] !== coverUrl) throw invalid(`products[${i}].image_urls[0] must equal image_url (the cover comes first)`);
      if (coverUrl && !gallery.length) throw invalid(`products[${i}].image_urls must include the cover (image_url) as its first element`);
    }
    // Subcategoría opcional (máx. 40). undefined = omitida; null/"" = limpiar.
    const subcategory = o.subcategory === undefined ? undefined : o.subcategory === null ? "" : t(o.subcategory, "subcategory", 40);
    // Preferencias informativas de entrega: subconjunto de HOME | MEET. Nunca afecta el cobro.
    let deliveryOptions: string[] | undefined;
    if (o.delivery_options !== undefined) {
      const rawDelivery = o.delivery_options;
      if (!Array.isArray(rawDelivery)) throw invalid(`products[${i}].delivery_options must be a list with "HOME" and/or "MEET"`);
      const seenOpts = new Set<string>();
      deliveryOptions = [];
      for (const d of rawDelivery) {
        if (d !== "HOME" && d !== "MEET") throw invalid(`products[${i}].delivery_options: only HOME or MEET are allowed`);
        if (!seenOpts.has(d)) {
          seenOpts.add(d);
          deliveryOptions.push(d);
        }
      }
    }
    assertNotProhibited(subcategory ? [name, description, category, subcategory] : [name, description, category], `products[${i}]`);
    return {
      sku,
      name,
      description,
      category,
      price_cents: price,
      image_url: coverUrl,
      image_urls: preserveOmittedMetadata && gallery === undefined ? undefined : gallery ?? [],
      subcategory: preserveOmittedMetadata && o.subcategory === undefined ? undefined : subcategory ?? "",
      delivery_options: preserveOmittedMetadata && o.delivery_options === undefined ? undefined : deliveryOptions ?? [],
      variants,
      shippable,
      kind: preserveOmittedMetadata && o.kind === undefined ? undefined : kind,
      stock_qty: preserveOmittedMetadata && o.stock_qty === undefined ? undefined : stockQty,
      condition: preserveOmittedMetadata && o.condition === undefined ? undefined : condition,
      video_url: preserveOmittedMetadata && o.video_url === undefined ? undefined : (videoUrl ?? null),
    };
  });
}

/** Replace the whole product list (upsert by sku; skus not listed are deactivated, never deleted: orders reference them). */
export function setProducts(db: DB, p: Principal, id: string, body: Record<string, unknown>, adding = false) {
  requireScope(p, "site:write");
  if (adding && (!Array.isArray(body.products) || body.products.length < 1 || body.products.length > MAX_PRODUCT_BATCH)) {
    throw invalid(`Agrega de 1 a ${MAX_PRODUCT_BATCH} publicaciones por lote.`);
  }
  const rows = validateProducts(body.products, true);
  return db.transaction(() => {
    const s = loadSite(db, id);
    requireOwner(db, p, s);
    const now = nowIso();
    const previous = new Map(db.query<
      { sku: string; kind: "PRODUCT" | "SERVICE"; stock_qty: number | null; condition: "USED" | null; video_url: string | null; image_urls: string | null; subcategory: string | null; delivery_options: string | null },
      [string]
    >("SELECT sku, kind, stock_qty, condition, video_url, image_urls, subcategory, delivery_options FROM site_products WHERE site_id = ?").all(id).map((row) => [row.sku, row]));
    const tracked = trackedStockBySku(db, id);
    // site_product_videos (added by the upload session) is the referent for ficha videos. Until it
    // exists, any non-empty video_url fails closed: no external fallback, no silent passthrough.
    const hasVideoTable = Boolean(db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'site_product_videos'").get());
    let position = 0;
    if (adding) {
      const current = db.query<{ count: number; next: number }, [string]>(
        "SELECT COUNT(*) AS count, COALESCE(MAX(position), -1) + 1 AS next FROM site_products WHERE site_id = ? AND active = 1",
      ).get(id)!;
      if (current.count + rows.length > MAX_PRODUCTS) throw invalid(`La tienda admite hasta ${MAX_PRODUCTS} publicaciones.`);
      const hasOffer = db.query("SELECT 1 FROM merchant_offers WHERE site_id = ? AND sku = ?");
      for (const row of rows) {
        if (previous.has(row.sku) || hasOffer.get(id, row.sku)) throw invalid("Una clave ya existe en el catálogo. Vuelve a preparar el lote.");
      }
      position = current.next;
    } else {
      db.query("UPDATE site_products SET active = 0, updated_at = ? WHERE site_id = ?").run(now, id);
    }
    for (const [pos, r] of rows.entries()) {
      const old = previous.get(r.sku);
      const kind = r.kind ?? old?.kind ?? "PRODUCT";
      // Inventario rastreado existente manda: el editor nunca lo reemplaza ni lo duplica.
      const trackedStock = tracked.get(r.sku);
      const stock = kind === "SERVICE"
        ? null
        : trackedStock !== undefined
          ? trackedStock
          : r.stock_qty === undefined
            ? old?.stock_qty ?? null
            : r.stock_qty;
      const condition = kind === "SERVICE" ? null : r.condition === undefined ? old?.condition ?? null : r.condition;
      const videoUrl = r.video_url === undefined ? old?.video_url ?? null : r.video_url;
      // Galería/subcategoría/entrega («Mi negocio» por producto). Omitidas en el payload = conservar
      // lo guardado (garantía para payloads legacy con sólo image_url); un payload legacy que SÍ cambia
      // la portada re-ancla la galería a la nueva portada conservando las demás fotos; portada vacía
      // (o fila sin galería) = sin galería. Con image_urls explícita, validateProducts ya fijó [0] = portada.
      const storedGallery = parseStringArray(old?.image_urls);
      const gallery = r.image_urls !== undefined
        ? r.image_urls
        : r.image_url && storedGallery.length
          ? storedGallery[0] === r.image_url
            ? storedGallery
            : [r.image_url, ...storedGallery.filter((u) => u !== r.image_url)].slice(0, MAX_PRODUCT_PHOTOS)
          : [];
      const subcategory = r.subcategory !== undefined ? r.subcategory : old?.subcategory ?? "";
      const delivery = r.delivery_options !== undefined ? r.delivery_options : parseDeliveryOptions(old?.delivery_options);
      // Cada foto /media/ debe ser de ESTE sitio (misma propiedad que el video): existir en site_media,
      // pertenecer al sitio y que su extensión case con el mime real. Nada de rutas ajenas ni ids muertos.
      for (const [gi, url] of gallery.entries()) {
        const m = LOCAL_IMAGE_REF_RE.exec(url);
        if (!m) continue; // https remotas: igual que la portada
        const img = db.query("SELECT mime FROM site_media WHERE id = ? AND site_id = ?").get(m[1]!, id) as { mime: string } | null;
        if (!img || MIME_TO_EXT[img.mime] !== m[2]) throw invalid(`products[${pos}] (${r.sku}): image_urls[${gi}] must be a photo uploaded to this site`);
      }
      if (videoUrl) {
        const ref = videoMediaRef(videoUrl);
        // The video must exist in site_product_videos, belong to this site, and match its extension
        // (mime video/mp4|video/webm). Never an external URL; never another store's media.
        if (!hasVideoTable || !ref) throw invalid(`products[${pos}] (${r.sku}): video_url must be a video uploaded to this site`);
        const vm = db.query("SELECT id, site_id, mime FROM site_product_videos WHERE id = ?").get(ref.id) as { id: string; site_id: string; mime: string } | null;
        if (!vm || vm.site_id !== id || vm.mime !== `video/${ref.ext}`) throw invalid(`products[${pos}] (${r.sku}): video_url must be a video uploaded to this site`);
      }
      db.query(
        `INSERT INTO site_products (id, site_id, sku, name, description, category, price_cents, image_url, image_urls, subcategory, delivery_options, variants, shippable, kind, stock_qty, condition, video_url, active, position, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)
         ON CONFLICT (site_id, sku) DO UPDATE SET name = excluded.name, description = excluded.description, category = excluded.category,
           price_cents = excluded.price_cents, image_url = excluded.image_url, image_urls = excluded.image_urls, subcategory = excluded.subcategory,
           delivery_options = excluded.delivery_options, variants = excluded.variants, shippable = excluded.shippable,
           kind = excluded.kind, stock_qty = excluded.stock_qty, condition = excluded.condition, video_url = excluded.video_url,
           active = 1, position = excluded.position, updated_at = excluded.updated_at`,
      ).run(newId("prd"), id, r.sku, r.name, r.description, r.category, r.price_cents, r.image_url, JSON.stringify(gallery), subcategory, JSON.stringify(delivery), JSON.stringify(r.variants), r.shippable ? 1 : 0, kind, stock, condition, videoUrl, position + pos, now, now);
      if (adding) {
        const ref = (body.products as Record<string, unknown>[])[pos]?.seller_sku;
        if (ref !== undefined && ref !== "") {
          if (p.kind !== "human" || typeof ref !== "string" || !ref.trim() || ref.trim().length > 64 || /[\x00-\x1f]/.test(ref)) {
            throw invalid("SKU privado inválido. Usa hasta 64 caracteres.");
          }
          db.query("INSERT INTO seller_product_refs (site_id, sku, seller_sku) VALUES (?, ?, ?)").run(id, r.sku, ref.trim());
        }
      }
      // Keep existing merchant_offers synchronized bidirectionally without wiping inventory or COGS history.
      db.query(
        `UPDATE merchant_offers SET name = ?, description = ?, category = ?, price_cents = ?, image_url = ?, available = 1, revision = revision + 1, updated_at = ?
         WHERE site_id = ? AND sku = ?`,
      ).run(r.name, r.description, r.category, r.price_cents, r.image_url, now, id, r.sku);
    }
    const activeSkus = adding ? null : new Set(rows.map((r) => r.sku));
    const existingOffers = db.query("SELECT id, sku FROM merchant_offers WHERE site_id = ? AND available = 1").all(id) as Array<{ id: string; sku: string }>;
    for (const o of existingOffers) {
      if (activeSkus && !activeSkus.has(o.sku)) {
        db.query("UPDATE merchant_offers SET available = 0, revision = revision + 1, updated_at = ? WHERE id = ?").run(now, o.id);
      }
    }
    appendEvent(db, { actor: p.userId, type: "site.products_set", entity: "site", entityId: id, data: { count: rows.length } });
    // Detect unintended reuse of a single photo (e.g. store interior/hero) across multiple SKUs
    const warnings: string[] = [];
    const imgCounts = new Map<string, string[]>();
    for (const r of rows) {
      if (r.image_url) {
        const list = imgCounts.get(r.image_url) ?? [];
        list.push(r.sku);
        imgCounts.set(r.image_url, list);
      }
    }
    for (const [url, skus] of imgCounts) {
      if (skus.length >= 2) {
        warnings.push(`Misma imagen (${url}) asignada a ${skus.length} productos (${skus.join(", ")}); considera asignar fotos individuales por SKU o dejar marcador temporal.`);
      }
      const m = /^\/media\/(med_[0-9a-z]{26})\./.exec(url);
      if (m) {
        const mr = db.query("SELECT role FROM site_media WHERE id = ? AND site_id = ?").get(m[1]!, id) as { role: string } | null;
        if (mr && (mr.role === "hero" || mr.role === "lifestyle" || mr.role === "logo")) {
          warnings.push(`La imagen ${url} tiene rol '${mr.role}', no 'product' (asignada a ${skus.join(", ")}).`);
        }
      }
    }
    return { site_id: id, products: products(db, id), ...(warnings.length ? { warnings } : {}) };
  }).immediate();
}

const MIME_TO_EXT: Record<string, "png" | "jpg" | "webp"> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** Upload a merchant-owned photo (PNG/JPEG/WebP, magic-byte checked, max 5MB) bound to this site. */
export function uploadSiteMedia(
  db: DB,
  p: Principal,
  siteId: string,
  input: { bytes: Uint8Array; filename?: string; declaredMime?: string; role?: string },
  options: { aiGenerationLeaseId?: string } = {},
) {
  requireScope(p, "site:write");
  const s = loadSite(db, siteId);
  requireOwner(db, p, s);
  const info = validateImageBinary(input.bytes, input.declaredMime);
  const ext = MIME_TO_EXT[info.mime];
  if (!ext) throw invalid("only PNG, JPEG or WebP images are supported");
  const role: AssetRole = input.role && (ASSET_ROLES as readonly string[]).includes(input.role) ? (input.role as AssetRole) : "product";
  const cleanName = siteText(input.filename ?? `foto.${ext}`, "filename", 120) || `foto.${ext}`;
  return db.transaction(() => {
    const id = newId("med");
    const now = nowIso();
    if (options.aiGenerationLeaseId) {
      consumeAiGenerationMediaInTx(db, p, siteId, options.aiGenerationLeaseId, id, info.bytes);
    }
    assertSiteMediaCapacityInTx(db, p, siteId, info.bytes);
    db.query(
      `INSERT INTO site_media (id, site_id, filename, role, mime, bytes, sha256, content, uploaded_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, siteId, cleanName, role, info.mime, info.bytes, info.sha256, input.bytes, p.userId, now);
    appendEvent(db, { actor: p.userId, type: "site.media_uploaded", entity: "site", entityId: siteId, data: { media_id: id, role, mime: info.mime, bytes: info.bytes, sha256: info.sha256 } });
    return { id, url: `/media/${id}.${ext}`, filename: cleanName, role, mime: info.mime, bytes: info.bytes, sha256: info.sha256, created_at: now };
  }).immediate();
}

export function listSiteMedia(db: DB, p: Principal, siteId: string) {
  const s = loadSite(db, siteId);
  requireOwner(db, p, s);
  const rows = db
    .query("SELECT id, filename, role, mime, bytes, sha256, created_at FROM site_media WHERE site_id = ? ORDER BY created_at DESC LIMIT 60")
    .all(siteId) as Array<{ id: string; filename: string; role: string; mime: string; bytes: number; sha256: string; created_at: string }>;
  return rows.map((r) => ({ ...r, url: `/media/${r.id}.${MIME_TO_EXT[r.mime] ?? "jpg"}` }));
}

export function serveSiteMedia(db: DB, mediaId: string, ext: string, rangeHeader?: string | null): Response | null {
  const row = db.query("SELECT mime, content, sha256 FROM site_media WHERE id = ?").get(mediaId) as { mime: string; content: Uint8Array; sha256: string } | null;
  if (!row || MIME_TO_EXT[row.mime] !== ext) return null;
  // Same serving contract as product clips: real Content-Type, explicit Content-Length, single-range 206/416.
  return mediaResponse(row.content, row.mime, row.sha256, rangeHeader ?? null);
}

/**
 * CoDIA — asistencia de encuadre de la foto de catálogo: segmenta LOCALMENTE una
 * foto ya remuestreada a RGB crudo 320×320×3 (307200 bytes exactos) y devuelve
 * máscara alfa 320×320 (un byte por píxel) + bounds normalizados del sujeto.
 *
 * Autorización equivalente a `uploadSiteMedia` (site:write + propietario o agente
 * ligado al sitio). Sin persistencia: ninguna escritura, ningún evento, ningún
 * log; la foto no se guarda ni sale del proceso. Inference real (u2netp local
 * con SHA-256 verificado), nunca simulada. Si el modelo o el runtime fallan, el
 * error es claro y recuperable y NO se conserva dato alguno de la foto.
 */
export async function analyzeSiteMediaAssist(db: DB, p: Principal, siteId: string, rgb: Uint8Array) {
  requireScope(p, "site:write");
  const s = loadSite(db, siteId);
  requireOwner(db, p, s);
  // Carga perezosa del núcleo de IA local: onnxruntime sólo se arranca si se
  // llega a inferir realmente.
  const { analyzeCatalogPhoto, CATALOG_PHOTO_INPUT_BYTES } = await import("./catalog_photo_ai");
  // Cap exacto ANTES del modelo: un tamaño distinto jamás ejecuta inferencia.
  if (rgb.byteLength !== CATALOG_PHOTO_INPUT_BYTES) {
    throw invalid(`media/assist espera exactamente ${CATALOG_PHOTO_INPUT_BYTES} bytes de RGB crudo (canvas 320×320×3); recibidos ${rgb.byteLength}.`);
  }
  const analysis = await analyzeCatalogPhoto(rgb).catch((e: unknown) => {
    if (e instanceof MarketError) throw e;
    // Fallo local verificable (modelo ausente/alterado, runtime caído): ni
    // fallback simulado ni persistencia; el cliente puede reintentar.
    const reason = e instanceof Error ? e.message : String(e);
    throw new MarketError(503, "AI_MODEL_UNAVAILABLE", `El análisis local de la foto no está disponible en este momento (${reason}). Inténtalo de nuevo más tarde; la foto no se guardó ni salió de este proceso.`);
  });
  return { mask_base64: Buffer.from(analysis.mask).toString("base64"), bounds: analysis.bounds };
}

export function getSellerSite(db: DB, p: Principal, id: string) {
  const site = getSite(db, p, id); // checks tenant and site:read before any private lookup
  if (p.kind !== "human") return site;
  const refs = db.query<{ sku: string; seller_sku: string }, [string]>(
    "SELECT r.sku, r.seller_sku FROM seller_product_refs r JOIN site_products p USING(site_id, sku) WHERE r.site_id = ? AND p.active = 1"
  ).all(id);
  return refs.length ? { ...site, seller_skus: Object.fromEntries(refs.map(r => [r.sku, r.seller_sku])) } : site;
}

export function getSite(db: DB, p: Principal, id: string) {
  const s = loadSite(db, id);
  requireOwner(db, p, s);
  const files = s.published_version_id
    ? db.query("SELECT path, mime, length(content) AS bytes, sha256 FROM site_version_files WHERE version_id = ? ORDER BY path").all(s.published_version_id)
    : [];
  const v = s.published_version_id ? (db.query("SELECT n FROM site_versions WHERE id = ?").get(s.published_version_id) as { n: number }) : null;
  return { ...s, spec: JSON.parse(s.spec), products: products(db, id), files, published_version: v?.n ?? null, url: `/s/${s.slug}/`, order_url: orderPathFor(s.slug) };
}

export function listMySites(db: DB, p: Principal) {
  requireScope(p, "site:read");
  const rows = db
    .query(
      `SELECT s.id, s.slug, json_extract(s.spec, '$.name') AS name, s.status, s.provider_id, s.build_sha256, s.built_at, s.updated_at FROM sites s
       JOIN providers pr ON pr.id = s.provider_id WHERE pr.operator_user_id = ? ORDER BY s.created_at`,
    )
    .all(p.userId) as Array<Record<string, any>>;
  return rows.filter((r) => actsForProvider(db, p, r.provider_id));
}

export const PREVIEW_TTL_MS = 24 * 3600_000;

function newPreviewToken() {
  return "spv_" + Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
}

function versionRow(db: DB, siteId: string, versionId: unknown) {
  if (typeof versionId !== "string") throw invalid("version_id is required");
  const v = db.query("SELECT id, site_id, n, build_sha256, created_at FROM site_versions WHERE id = ?").get(versionId) as Record<string, any> | null;
  // Another site's version is "not found", never "forbidden": no cross-merchant existence oracle.
  if (!v || v.site_id !== siteId) throw notFound("version not found");
  return v;
}

/** Portada pública de la vitrina: la imagen del primer nodo hero del documento compilado
 *  (la misma foto que los visitantes ven en la cabecera del sitio, ya recortada por el
 *  editor). Se guarda con la versión inmutable; nunca se lee del borrador mutable. */
function documentHeroImageUrl(doc: DocumentIR): string | null {
  let found = "";
  const walk = (node: DocNode) => {
    if (found) return;
    if (node.type === "hero") {
      const v = node.props?.image_url;
      if (typeof v === "string" && v.trim()) found = v.trim();
    }
    for (const c of node.children ?? []) walk(c);
  };
  walk(doc.root);
  return found ? safeImageUrl(found, "document.hero") : null;
}

/**
 * Build the current draft (spec + active products) into a new immutable version. Not public:
 * it gets a preview link (token shown once). Agents bound to the store may do this (site:write);
 * only a person publishes it.
 */
const SUBTLE_ANIMATION_SNIPPET =
  `<style data-isymarket-anim>html{scroll-behavior:smooth}@keyframes ismFadeUp{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}section,article{animation:ismFadeUp .55s cubic-bezier(.22,1,.36,1) both}@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}section,article{animation:none}}</style>`;

function photoCredits(db: DB, siteId: string, urls: string[]): PhotoCredit[] {
  const used = new Set(urls.filter(u => u?.startsWith("https://")));
  if (!used.size) return [];
  const rows = db.query(`SELECT source_url, attribution_text, license_url, license_code,
      json_extract(evidence_json,'$.provenance_url') AS provenance
    FROM licensed_assets WHERE site_id=? AND approved_by IS NOT NULL AND revoked_at IS NULL
      AND rights_decision='ALLOWED' ORDER BY approved_at DESC, id`).all(siteId) as PhotoCredit[];
  return rows.filter(r => used.delete(r.source_url));
}

export async function buildVersion(db: DB, p: Principal, id: string, publicUrl?: string | null) {
  requireScope(p, "site:write");
  const s = loadSite(db, id);
  requireOwner(db, p, s);
  if (s.status === "SUSPENDED") throw conflict("site is suspended", "INVALID_STATE");
  const spec = JSON.parse(s.spec) as SiteSpec;
  const prods = products(db, id);
  const docRow = db.query("SELECT doc_json, revision FROM site_documents WHERE site_id = ?").get(id) as { doc_json: string; revision: number } | null;
  const useLegacyWebbench = !docRow && (process.env.ISYMARKET_LEGACY_WEBBENCH === "1" || Boolean(builderSocket()));
  const compiledDoc: DocumentIR | null = docRow ? (JSON.parse(docRow.doc_json) as DocumentIR) : useLegacyWebbench ? null : migrateSpecToDocument(spec);
  const docAssetUrls = compiledDoc ? extractDocumentAssetUrls(compiledDoc) : [];
  const heroUrl = compiledDoc ? documentHeroImageUrl(compiledDoc) : null;
  const credits = photoCredits(db, id, [...docAssetUrls, spec.logo_url ?? "", ...prods.map(p => p.image_url ?? "")]);
  const specFingerprint = compiledDoc
    ? canonical({
        ...spec,
        ...(credits.length ? { _credits_sha256: sha256Hex(canonical(credits)) } : {}),
        _document_compiler: DOCUMENT_COMPILER_VERSION,
        _doc_sha256: docRow ? sha256Hex(docRow.doc_json) : sha256Hex(canonical(compiledDoc)),
        ...(docAssetUrls.length ? { _doc_asset_urls: docAssetUrls } : {}),
        ...(heroUrl ? { _hero_url: heroUrl } : {}),
      })
    : s.spec;
  // Nothing changed since the newest version: hand out a fresh preview link for it instead of
  // minting an identical vN+1 (the UI showed v5, v6, v7 with the same build hash).
  const latest = db.query("SELECT id, spec, products FROM site_versions WHERE site_id = ? ORDER BY n DESC LIMIT 1").get(id) as { id: string; spec: string; products: string } | null;
  if (latest && latest.spec === specFingerprint && latest.products === canonical(prods)) {
    const v = versionRow(db, id, latest.id);
    const link = previewLink(db, p, id, latest.id);
    return { id: v.id, n: v.n, build_sha256: v.build_sha256, reused: true, preview_url: link.preview_url, preview_expires_at: link.preview_expires_at };
  }
  let built: { files: Array<{ path: string; mime: string; content: Uint8Array; sha256: string }>; buildSha256: string; durationMs: number };
  if (compiledDoc) {
    const t0 = performance.now();
    const html = compileDocumentToHtml(compiledDoc, spec, prods, orderPathFor(s.slug, publicUrl), { animations: spec.animations, credits });
    const bytes = new TextEncoder().encode(html);
    const hash = sha256Hex(bytes);
    built = {
      files: [{ path: "index.html", mime: "text/html; charset=utf-8", content: bytes, sha256: hash }],
      buildSha256: sha256Hex(`index.html\t${hash}`),
      durationMs: Math.max(1, Math.round(performance.now() - t0)),
    };
  } else {
    const app = buildAppFiles(s.slug, spec, prods, orderPathFor(s.slug, publicUrl));
    try {
      built = await materializeSite(app.appId, app.files);
    } catch (e) {
      if (e instanceof BuildError) throw new MarketError(422, "BUILD_FAILED", e.message);
      throw e;
    }
    if (spec.animations !== "none") {
      const idx = built.files.find((f) => f.path === "index.html");
      if (idx) {
        const html = new TextDecoder().decode(idx.content);
        const patched = html.includes("</head>") ? html.replace("</head>", `${SUBTLE_ANIMATION_SNIPPET}</head>`) : html + SUBTLE_ANIMATION_SNIPPET;
        idx.content = new TextEncoder().encode(patched);
        idx.sha256 = sha256Hex(idx.content);
        built.buildSha256 = sha256Hex(built.files.map((f) => `${f.path}\t${f.sha256}`).join("\n"));
      }
    }
  }
  const token = newPreviewToken();
  return db.transaction(() => {
    const cur = loadSite(db, id);
    const curDoc = db.query("SELECT doc_json FROM site_documents WHERE site_id = ?").get(id) as { doc_json: string } | null;
    if (cur.spec !== s.spec || canonical(products(db, id)) !== canonical(prods) || (curDoc?.doc_json ?? null) !== (docRow?.doc_json ?? null)) {
      throw conflict("the site changed while it was being built; build again", "STALE_BUILD");
    }
    const n = ((db.query("SELECT max(n) AS n FROM site_versions WHERE site_id = ?").get(id) as { n: number | null }).n ?? 0) + 1;
    const vid = newId("ver");
    const now = nowIso();
    db.query("INSERT INTO site_versions (id, site_id, n, spec, products, build_sha256, build_ms, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(vid, id, n, specFingerprint, canonical(prods), built.buildSha256, built.durationMs, p.userId, now);
    for (const f of built.files) db.query("INSERT INTO site_version_files (version_id, path, mime, content, sha256) VALUES (?,?,?,?,?)").run(vid, f.path, f.mime, f.content, f.sha256);
    const expires = new Date(Date.now() + PREVIEW_TTL_MS).toISOString();
    db.query("INSERT INTO site_previews (token_hash, version_id, expires_at, created_by, created_at) VALUES (?,?,?,?,?)").run(sha256Hex(token), vid, expires, p.userId, now);
    appendEvent(db, { actor: p.userId, type: "site.version_built", entity: "site", entityId: id, data: { version_id: vid, n, build_sha256: built.buildSha256, files: built.files.length, ms: built.durationMs } });
    return { id: vid, n, build_sha256: built.buildSha256, files: built.files.length, preview_url: `/preview/${vid}/${token}/`, preview_expires_at: expires };
  }).immediate();
}

/** A fresh preview link for an existing version (the old ones keep working until they expire). */
export function previewLink(db: DB, p: Principal, id: string, versionId: string) {
  requireScope(p, "site:write");
  const s = loadSite(db, id);
  requireOwner(db, p, s);
  const v = versionRow(db, id, versionId);
  const token = newPreviewToken();
  const expires = new Date(Date.now() + PREVIEW_TTL_MS).toISOString();
  db.transaction(() => {
    db.query("INSERT INTO site_previews (token_hash, version_id, expires_at, created_by, created_at) VALUES (?,?,?,?,?)").run(sha256Hex(token), v.id, expires, p.userId, nowIso());
    appendEvent(db, { actor: p.userId, type: "site.preview_link", entity: "site", entityId: id, data: { version_id: v.id } });
  }).immediate();
  return { version_id: v.id, n: v.n, preview_url: `/preview/${v.id}/${token}/`, preview_expires_at: expires };
}

export function listVersions(db: DB, p: Principal, id: string) {
  const s = loadSite(db, id);
  requireOwner(db, p, s);
  const rows = db
    .query(
      `SELECT v.id, v.n, v.build_sha256, v.build_ms, v.created_at,
              (SELECT count(*) FROM site_deploys d WHERE d.version_id = v.id) AS deploys
       FROM site_versions v WHERE v.site_id = ? ORDER BY v.n DESC`,
    )
    .all(id) as Array<Record<string, any>>;
  return rows.map((r) => ({ ...r, live: r.id === s.published_version_id }));
}

export function listDeploys(db: DB, p: Principal, id: string) {
  const s = loadSite(db, id);
  requireOwner(db, p, s);
  return db.query("SELECT d.id, v.n, d.version_id, d.action, d.provider, d.mock, d.external_id, d.url, d.created_at FROM site_deploys d JOIN site_versions v ON v.id = d.version_id WHERE d.site_id = ? ORDER BY d.created_at DESC, d.id DESC").all(id);
}

/** One publish/rollback at a time per site in this process, so the provider and the DB agree on what is live. */
const siteLocks = new Map<string, Promise<unknown>>();
async function withSiteLock<T>(siteId: string, fn: () => Promise<T>): Promise<T> {
  const prev = siteLocks.get(siteId) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  siteLocks.set(siteId, run);
  try {
    return await run;
  } finally {
    if (siteLocks.get(siteId) === run) siteLocks.delete(siteId);
  }
}

/**
 * Make a version live: deploy to the hosting provider first (failure => nothing changes), then swap
 * the pointer in one transaction. Without version_id, the current draft is built first (one step).
 */
export async function publishSite(db: DB, p: Principal, id: string, body: Record<string, unknown> = {}, hosting: HostingProvider = new LocalHosting(), publicUrl?: string | null) {
  requireScope(p, "site:publish");
  const s = loadSite(db, id);
  requireOwner(db, p, s);
  if (s.status === "SUSPENDED") throw conflict("site is suspended", "INVALID_STATE");
  const versionId = body.version_id === undefined ? (await buildVersion(db, p, id, publicUrl)).id : versionRow(db, id, body.version_id).id;
  return activate(db, p, s, versionId, "PUBLISH", hosting);
}

/** Point the site back at a version that was live before. */
export async function rollbackSite(db: DB, p: Principal, id: string, body: Record<string, unknown>, hosting: HostingProvider = new LocalHosting()) {
  requireScope(p, "site:publish");
  const s = loadSite(db, id);
  requireOwner(db, p, s);
  if (s.status === "SUSPENDED") throw conflict("site is suspended", "INVALID_STATE");
  const v = versionRow(db, id, body.version_id);
  if (!db.query("SELECT 1 FROM site_deploys WHERE version_id = ?").get(v.id)) throw conflict("only a version that was live before can be rolled back to; publish it instead", "NEVER_PUBLISHED");
  if (s.published_version_id === v.id) throw conflict("that version is already live", "INVALID_STATE");
  return activate(db, p, s, v.id, "ROLLBACK", hosting);
}

async function activate(db: DB, p: Principal, s: Record<string, any>, versionId: string, action: "PUBLISH" | "ROLLBACK", hosting: HostingProvider) {
  return withSiteLock(s.id, async () => {
    const vCheck = db.query("SELECT spec, products FROM site_versions WHERE id = ?").get(versionId) as { spec: string; products: string } | null;
    if (vCheck) {
      const extraUrls: string[] = [];
      try {
        const parsedSpec = JSON.parse(vCheck.spec) as Record<string, unknown>;
        if (typeof parsedSpec.logo_url === "string" && parsedSpec.logo_url) extraUrls.push(parsedSpec.logo_url);
        if (Array.isArray(parsedSpec._doc_asset_urls)) {
          for (const u of parsedSpec._doc_asset_urls) if (typeof u === "string" && u) extraUrls.push(u);
        }
      } catch {}
      assertVersionAssetsAllowed(db, s.id, vCheck.products, extraUrls);
    }
    const files = db.query("SELECT path, sha256, content FROM site_version_files WHERE version_id = ? ORDER BY path").all(versionId) as Array<{ path: string; sha256: string; content: Uint8Array }>;
    let dep;
    try {
      dep = await hosting.deploy({ siteId: s.id, slug: s.slug, versionId, files });
    } catch (e) {
      appendEventTx(db, p, s.id, "site.deploy_failed", { version_id: versionId, action, provider: hosting.name, error: String((e as Error).message ?? e).slice(0, 200) });
      if (e instanceof HostingError) throw new MarketError(502, "HOSTING_FAILED", e.message);
      throw e;
    }
    return db.transaction(() => {
      const cur = loadSite(db, s.id);
      if (cur.status === "SUSPENDED") throw conflict("site is suspended", "INVALID_STATE");
      const v = db.query("SELECT n, build_sha256, created_at FROM site_versions WHERE id = ?").get(versionId) as { n: number; build_sha256: string; created_at: string };
      const now = nowIso();
      db.query("UPDATE sites SET status = 'PUBLISHED', published_version_id = ?, build_sha256 = ?, built_at = ?, updated_at = ? WHERE id = ?").run(versionId, v.build_sha256, v.created_at, now, s.id);
      db.query("INSERT INTO site_deploys (id, site_id, version_id, action, provider, mock, external_id, url, actor, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(newId("dep"), s.id, versionId, action, hosting.name, hosting.mock ? 1 : 0, dep.externalId, dep.url, p.userId, now);
      appendEvent(db, { actor: p.userId, type: action === "PUBLISH" ? "site.published" : "site.rolled_back", entity: "site", entityId: s.id, data: { version_id: versionId, n: v.n, build_sha256: v.build_sha256, provider: hosting.name, mock: hosting.mock, previous_version_id: cur.published_version_id ?? null } });
      return { ...getSite(db, p, s.id), deploy: { action, provider: hosting.name, mock: hosting.mock, external_id: dep.externalId, url: dep.url } };
    }).immediate();
  });
}

function appendEventTx(db: DB, p: Principal, siteId: string, type: string, data: Record<string, unknown>) {
  db.transaction(() => appendEvent(db, { actor: p.userId, type, entity: "site", entityId: siteId, data })).immediate();
}

/**
 * Strict default Content-Security-Policy for materialized sites (zero script-src 'unsafe-inline').
 * Trusted framework scripts (like SPA filters) receive explicit SHA-256 hashes in fileResponse().
 */
export const SITE_CSP = buildSiteCsp("");

function fileResponse(f: { mime: string; content: Uint8Array; sha256: string }, extra: Record<string, string> = {}) {
  const isHtml = f.mime.toLowerCase().includes("text/html");
  const csp = extra["content-security-policy"] ?? (isHtml ? buildSiteCsp(new TextDecoder().decode(f.content)) : SITE_CSP);
  return new Response(Buffer.from(f.content), {
    headers: {
      "content-type": f.mime,
      "content-security-policy": csp,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-opener-policy": "same-origin",
      etag: `"${f.sha256.slice(0, 32)}"`,
      "cache-control": "no-cache",
      ...extra,
    },
  });
}

/**
 * Vitrinas publicadas antes de que existiera el enlace «Comprar en ISyMarket»
 * conservan su HTML inmutable. Al servir el index.html se inserta el enlace
 * visible en la cabecera sin republish, sin tocar el snapshot y sin alterar el
 * diseño (reutiliza las variables y clases existentes de la vitrina).
 */
function injectStoreBuyLink(html: string): string {
  const href = "/#comprar";
  // Las versiones anteriores compartían destino con Hacer pedido. Conserva la versión almacenada.
  if (/class="ism-buy"/.test(html)) {
    return html.replace(/(<a class="ism-buy" href=")[^"]*(")/, "$1" + href + "$2");
  }
  const link = `<a class="ism-buy" href="${href}" target="_top" style="color:var(--color-accent,#2563eb);font-weight:600;text-decoration:none;display:inline-flex;align-items:center;gap:6px;min-height:24px;padding:3px 8px;border-radius:8px">Comprar en ISyMarket</a>`;
  const nav = /<nav\b[^>]*class="[^"]*\bism-nav\b[^"]*"[^>]*>/i.exec(html) || /<nav\b[^>]*>/i.exec(html);
  if (nav) {
    const at = nav.index + nav[0].length;
    return html.slice(0, at) + link + html.slice(at);
  }
  const header = /<header\b[^>]*>/i.exec(html);
  if (header) {
    const at = header.index + header[0].length;
    return html.slice(0, at) + link + html.slice(at);
  }
  return html;
}

export function servePublicFile(db: DB, slug: string, path: string): Response | null {
  const s = db.query("SELECT id, status, published_version_id FROM sites WHERE slug = ?").get(slug) as { id: string; status: string; published_version_id: string | null } | null;
  if (!s || s.status !== "PUBLISHED" || !s.published_version_id) return null;
  const f = db.query("SELECT mime, content, sha256 FROM site_version_files WHERE version_id = ? AND path = ?").get(s.published_version_id, path || "index.html") as
    | { mime: string; content: Uint8Array; sha256: string }
    | null;
  if (!f) return null;
  if (!/text\/html/i.test(f.mime)) return fileResponse(f);
  const html = injectStoreBuyLink(new TextDecoder().decode(f.content));
  const bytes = new TextEncoder().encode(html);
  return fileResponse({ mime: f.mime, content: bytes, sha256: sha256Hex(bytes) });
}

/** /preview/<version>/<token>/<path>: unlisted, short-lived, never indexed, never cached. */
export function servePreviewFile(db: DB, versionId: string, token: string, path: string): Response | null {
  const row = db
    .query(
      `SELECT pv.expires_at, s.status FROM site_previews pv JOIN site_versions v ON v.id = pv.version_id JOIN sites s ON s.id = v.site_id
       WHERE pv.token_hash = ? AND pv.version_id = ?`,
    )
    .get(sha256Hex(token), versionId) as { expires_at: string; status: string } | null;
  if (!row || row.status === "SUSPENDED" || Date.parse(row.expires_at) <= Date.now()) return null;
  const f = db.query("SELECT mime, content, sha256 FROM site_version_files WHERE version_id = ? AND path = ?").get(versionId, path || "index.html") as
    | { mime: string; content: Uint8Array; sha256: string }
    | null;
  return f ? fileResponse(f, { "x-robots-tag": "noindex, nofollow", "cache-control": "no-store" }) : null;
}

/** Compile the current draft document for live editor preview (with optional postMessage nonce). Never publishes. */
export function renderDraftDocumentPreview(
  db: DB,
  p: Principal,
  siteId: string,
  opts: { editorNonce?: string; publicUrl?: string | null } = {},
): Response {
  const s = loadSite(db, siteId);
  requireOwner(db, p, s);
  const spec = JSON.parse(s.spec) as SiteSpec;
  const prods = products(db, siteId);
  const docState = getSiteDocument(db, p, siteId);
  const nonce = opts.editorNonce && /^[a-zA-Z0-9_-]{8,64}$/.test(opts.editorNonce) ? opts.editorNonce : undefined;
  const html = compileDocumentToHtml(docState.document, spec, prods, orderPathFor(s.slug, opts.publicUrl), {
    credits: photoCredits(db, siteId, [...extractDocumentAssetUrls(docState.document), spec.logo_url ?? "", ...prods.map(p => p.image_url ?? "")]),
    editorNonce: nonce,
    animations: spec.animations,
  });
  const bytes = new TextEncoder().encode(html);
  return fileResponse(
    { mime: "text/html; charset=utf-8", content: bytes, sha256: sha256Hex(bytes) },
    {
      "x-robots-tag": "noindex, nofollow",
      "cache-control": "no-store",
      ...(nonce ? { "content-security-policy": buildSiteCsp(html, { editorMode: true }) } : {}),
    },
  );
}

/** Immutable published snapshot (spec + products) for a live site. Never reads the mutable draft. */
export function publishedSnapshot(db: DB, siteId: string, publishedVersionId: string | null): { versionId: string; n: number; spec: SiteSpec; products: ProductRow[] } {
  if (!publishedVersionId) throw notFound("store not found");
  const live = db.query("SELECT id, n, spec, products FROM site_versions WHERE id = ? AND site_id = ?").get(publishedVersionId, siteId) as
    | { id: string; n: number; spec: string; products: string }
    | null;
  if (!live) throw notFound("store not found");
  const parsedProducts = JSON.parse(live.products) as unknown;
  // Pre-version migrations recorded "unknown: migrated". Those files have no authoritative
  // SKU/price snapshot. The owner can publish the draft to make its products available.
  const prods = Array.isArray(parsedProducts) ? (parsedProducts as ProductRow[]) : [];
  return { versionId: live.id, n: live.n, spec: JSON.parse(live.spec) as SiteSpec, products: prods };
}

/** Public directory with the names and descriptions from the live storefronts, plus the
 *  minimal PUBLISHED facets the buyer's «Comprar» needs: which kinds (PRODUCT/SERVICE)
 *  the store offers and the distinct category names per kind. All of it comes from the
 *  same immutable snapshot in one query — no drafts, no per-store follow-ups (no N+1). */
export function listPublishedStores(db: DB) {
  return db.query<{ slug: string; name: string; tagline: string | null; logo_url: string | null; cover_url: string | null; products: string }, []>(
    `SELECT s.slug, json_extract(v.spec, '$.name') AS name,
            json_extract(v.spec, '$.tagline') AS tagline,
            json_extract(v.spec, '$.logo_url') AS logo_url,
            json_extract(v.spec, '$._hero_url') AS cover_url,
            v.products AS products
       FROM sites s JOIN site_versions v ON v.id = s.published_version_id
       WHERE s.status = 'PUBLISHED' ORDER BY name COLLATE NOCASE, s.slug`,
  ).all().map(({ slug, name, tagline, logo_url, cover_url, products }) => {
    const { types, categories } = publishedStoreFacets(products);
    return {
      slug, name, tagline,
      logo_url: publishedMediaUrl(logo_url),
      cover_url: publishedMediaUrl(cover_url),
      order_url: orderPathFor(slug),
      types, categories,
    };
  });
}

/** Kind + non-empty category names per kind from the immutable snapshot's products JSON.
 *  Merchant data stays data: it is returned as plain strings for the UI to render as text. */
function publishedStoreFacets(productsJson: string): { types: Array<"PRODUCT" | "SERVICE">; categories: { PRODUCT: string[]; SERVICE: string[] } } {
  const types: Array<"PRODUCT" | "SERVICE"> = [];
  const categories = { PRODUCT: [] as string[], SERVICE: [] as string[] };
  let parsed: unknown;
  try { parsed = JSON.parse(productsJson); } catch { parsed = null; }
  if (!Array.isArray(parsed)) return { types, categories };
  for (const row of parsed as unknown[]) {
    if (!row || typeof row !== "object") continue;
    const kind: "PRODUCT" | "SERVICE" = (row as { kind?: unknown }).kind === "SERVICE" ? "SERVICE" : "PRODUCT";
    if (!types.includes(kind)) types.push(kind);
    const category = (row as { category?: unknown }).category;
    const name = typeof category === "string" ? category.trim() : "";
    if (name && !categories[kind].includes(name)) categories[kind].push(name);
  }
  return { types, categories };
}

/** Read-time guard for public media: only the forms the API already accepts (/media/ or
 *  public https), and everything else surfaces as null instead of reaching the buyer. */
function publishedMediaUrl(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  try {
    return safeImageUrl(v, "public.media") || null;
  } catch {
    return null;
  }
}

/** Public catalog for the order page: immutable snapshot of published spec and products. */
export function publicCatalog(db: DB, slug: string) {
  const s = db.query("SELECT id, slug, status, published_version_id, vecinito_enabled, vecinito_radius_m, vecinito_capacity, vecinito_prep_minutes, vecinito_hours FROM sites WHERE slug = ?").get(slug) as Record<string, any> | null;
  if (!s || s.status !== "PUBLISHED" || !s.published_version_id) throw notFound("store not found");
  const snap = publishedSnapshot(db, s.id, s.published_version_id);
  return {
    slug: s.slug,
    name: snap.spec.name,
    tagline: snap.spec.tagline,
    accent: snap.spec.accent,
    logo_url: publishedMediaUrl(snap.spec.logo_url),
    cover_url: publishedMediaUrl((snap.spec as SiteSpec & { _hero_url?: unknown })._hero_url),
    palette: snap.spec.palette ?? null,
    shipping: snap.spec.shipping ?? null,
    vecinito: s.vecinito_enabled === 1
      ? { enabled: true, radius_m: s.vecinito_radius_m, capacity: s.vecinito_capacity, prep_minutes: s.vecinito_prep_minutes, hours: s.vecinito_hours ?? null }
      : { enabled: false },
    site_url: `/s/${s.slug}/`,
    // Solo canales comerciales de la versión publicada. Nunca la cuenta ni el borrador.
    contact: {
      phone: snap.spec.contact?.phone || "",
      email: snap.spec.contact?.email || "",
      whatsapp: snap.spec.contact?.whatsapp || "",
      address: snap.spec.contact?.address || "",
    },
    site_version_id: snap.versionId,
    published_version: snap.n,
    currency: "MXN",
    products: snap.products,
  };
}
