import { COVER_ART } from "../web/escaparate.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { safeRemoteImageUrl } from "../core/sanitize";
import { invalid } from "../core/util";

/*
 Site spec -> webbench app (manifest + content contracts), written as JSON (valid YAML).

 Everything a merchant types becomes TEXT in a contract; the vendored materializer escapes text
 when it renders. What this module guards is what the materializer passes through as attribute
 values: links (only https:, http:, mailto:, tel:, wa.me, or our own /tienda/ path), colours
 (only #rrggbb) and the theme (only the vendored templates). A site can never point a link at
 javascript: or inject CSS through a theme token.
*/

export const VENDOR_DIR = join(import.meta.dir, "../../vendor/webbench");
const THEME_DIR = join(VENDOR_DIR, "lab/capabilities/theme/templates");
export const THEMES = ["conversion", "clean-commerce", "minimal", "dark", "editorial-luxury", "industrial-retail", "technical-dark"] as const;
export type ThemeName = (typeof THEMES)[number];

export interface PaletteSpec {
  bg?: string | null;
  surface?: string | null;
  primary?: string | null;
  accent?: string | null;
  text?: string | null;
}

export interface ShippingSpec {
  pickup_enabled: boolean;
  pickup_address: string;
  delivery_enabled: boolean;
  flat_fee_cents: number;
  free_over_cents: number | null;
  zones: string[];
  notes: string;
}

export interface DeliveryZone {
  kind: "address" | "postal";
  center: string;
  radius_km?: number;
}

export interface SiteSpec {
  name: string;
  tagline: string;
  about: string;
  theme: ThemeName;
  accent: string | null;
  logo_url?: string | null;
  logo_ascii?: string;
  cover_art?: keyof typeof COVER_ART;
  business_giro?: string;
  palette?: PaletteSpec | null;
  animations?: "subtle" | "none";
  shipping?: ShippingSpec | null;
  contact: { whatsapp: string; phone: string; email: string; address: string; delivery_zones?: DeliveryZone[]; website?: string; instagram?: string; facebook?: string; tiktok?: string };
  faq: Array<{ q: string; a: string }>;
}

export interface ProductVariantGroup {
  label: string;
  options: string[];
}

export interface ProductRow {
  sku: string;
  name: string;
  description: string;
  category: string;
  price_cents: number;
  image_url: string;
  variants?: ProductVariantGroup[];
  shippable?: boolean;
  /** Absent = PRODUCT. Services carry no condition (and no stock). */
  kind?: "SERVICE";
  /** Absent = new / not stated. Only products can be USED. */
  condition?: "USED";
  stock_qty?: number;
  /** Optional ficha video. Absent = none stored; null = explicitly cleared. Only /media/ uploads. */
  video_url?: string | null;
  /** Ordered photo gallery (max 10); the cover (image_url) is element [0]. Absent = legacy row without gallery. */
  image_urls?: string[];
  /** Optional finer classification under category (max 40). Absent = not set. */
  subcategory?: string;
  /** Informational delivery preferences among "HOME" | "MEET". Absent = none. Never affects pricing. */
  delivery_options?: string[];
}

/**
 * Merchant text. Control characters are dropped. "<!--" is refused: the materializer escapes "</"
 * in the JSON it inlines into <script>, but "<!--<script>" inside script data would make the
 * browser swallow the real </script> and break (deface) the page.
 */
export const siteText = (v: unknown, field: string, max: number, min = 0): string => {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw invalid(`${field} must be a string`);
  const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (t.length < min || t.length > max) throw invalid(`${field} must be ${min}-${max} characters`);
  if (t.includes("<!--")) throw invalid(`${field} must not contain "<!--"`);
  return t;
};
const text = siteText;

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const RESERVED = new Set(["admin", "api", "v1", "mcp", "www", "tienda", "pedido", "caja", "static", "assets", "isymarket", "pey", "codi"]);

export function validSlug(v: unknown): string {
  const s = text(v, "slug", 40, 3).toLowerCase();
  if (!SLUG_RE.test(s) || RESERVED.has(s)) throw invalid("slug: 3-40 of a-z, 0-9 and '-', not reserved");
  return s;
}

const LOCAL_MEDIA_RE = /^\/media\/med_[A-Za-z0-9_-]{8,40}\.(png|jpg|webp)$/;

/** Only safe HTTPS images or server-stored /media/ uploads; local/private hosts and all other forms are refused. */
export function safeImageUrl(v: unknown, field: string): string {
  const s = text(v, field, 500);
  if (!s) return "";
  if (LOCAL_MEDIA_RE.test(s)) return s;
  return safeRemoteImageUrl(s, field);
}

const LOCAL_VIDEO_RE = /^\/media\/(med_[A-Za-z0-9_-]{8,40})\.(mp4|webm)$/;

/**
 * Optional ficha video. Only server-stored /media/ uploads (site_product_videos is the referent):
 * external URLs are never accepted — the video must be served by this marketplace, from this site.
 * undefined = omitted by the caller (preserve any stored value); null/"" = clear it.
 */
export function safeVideoUrl(v: unknown, field: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = text(v, field, 120);
  if (!s) return null;
  if (!LOCAL_VIDEO_RE.test(s)) throw invalid(`${field} must be null, "" or a /media/<id>.mp4|.webm upload from this site`);
  return s;
}

/** Inverse of safeVideoUrl: the media id + extension of an already-validated video_url. */
export function videoMediaRef(v: string): { id: string; ext: "mp4" | "webm" } | null {
  const m = LOCAL_VIDEO_RE.exec(v);
  return m ? { id: m[1]!, ext: m[2]! as "mp4" | "webm" } : null;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function optionalHex(v: unknown, field: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !HEX_COLOR_RE.test(v)) throw invalid(`${field} must be #rrggbb`);
  return v;
}

export const SOCIALS = { website: "Sitio web", instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok" } as const;

export function contactLinks(contact: SiteSpec["contact"]) {
  return (Object.keys(SOCIALS) as (keyof typeof SOCIALS)[]).flatMap(key => {
    const raw = text(contact[key], "contact." + key, 400);
    if (!raw) return [];
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : "https://" + raw;
    const href = safeRemoteImageUrl(absolute, "contact." + key);
    const host = new URL(href).hostname;
    if (key !== "website" && host !== key + ".com" && !host.endsWith("." + key + ".com")) {
      throw invalid("Revisa el enlace de " + SOCIALS[key]);
    }
    return [{ key, label: SOCIALS[key], href }];
  });
}

export function whatsappHref(number: string) {
  const digits = number.replace(/\D/g, "");
  return "https://wa.me/" + (digits.length === 10 && !number.startsWith("+") ? "52" : "") + digits;
}

export function validateSpec(body: Record<string, unknown>): SiteSpec {
  const theme = (body.theme ?? "conversion") as string;
  if (!(THEMES as readonly string[]).includes(theme)) throw invalid(`theme must be one of ${THEMES.join(", ")}`);
  const accentRaw = body.accent ?? null;
  if (accentRaw !== null && (typeof accentRaw !== "string" || !HEX_COLOR_RE.test(accentRaw))) throw invalid("accent must be #rrggbb");
  const logoRaw = body.logo_url ?? null;
  const logoUrl = logoRaw === null || logoRaw === "" ? null : safeImageUrl(logoRaw, "logo_url");

  let palette: PaletteSpec | null = null;
  if (body.palette !== undefined && body.palette !== null) {
    if (typeof body.palette !== "object" || Array.isArray(body.palette)) throw invalid("palette must be an object");
    const p = body.palette as Record<string, unknown>;
    const parsed: PaletteSpec = {
      bg: optionalHex(p.bg, "palette.bg"),
      surface: optionalHex(p.surface, "palette.surface"),
      primary: optionalHex(p.primary, "palette.primary"),
      accent: optionalHex(p.accent, "palette.accent"),
      text: optionalHex(p.text, "palette.text"),
    };
    if (Object.values(parsed).some((x) => x !== null)) palette = parsed;
  }

  const animRaw = body.animations ?? "subtle";
  if (animRaw !== "subtle" && animRaw !== "none") throw invalid("animations must be 'subtle' or 'none'");

  let shipping: ShippingSpec | null = null;
  if (body.shipping !== undefined && body.shipping !== null) {
    if (typeof body.shipping !== "object" || Array.isArray(body.shipping)) throw invalid("shipping must be an object");
    const sh = body.shipping as Record<string, unknown>;
    const pickupEnabled = sh.pickup_enabled === undefined ? true : Boolean(sh.pickup_enabled);
    const deliveryEnabled = sh.delivery_enabled === undefined ? false : Boolean(sh.delivery_enabled);
    const flatFee = sh.flat_fee_cents === undefined || sh.flat_fee_cents === null ? 0 : sh.flat_fee_cents;
    if (typeof flatFee !== "number" || !Number.isInteger(flatFee) || flatFee < 0 || flatFee > 500_000) {
      throw invalid("shipping.flat_fee_cents must be an integer 0..500000");
    }
    const freeOver = sh.free_over_cents === undefined || sh.free_over_cents === null ? null : sh.free_over_cents;
    if (freeOver !== null && (typeof freeOver !== "number" || !Number.isInteger(freeOver) || freeOver < 100 || freeOver > 5_000_000)) {
      throw invalid("shipping.free_over_cents must be null or an integer 100..5000000");
    }
    const zonesRaw = sh.zones ?? [];
    if (!Array.isArray(zonesRaw) || zonesRaw.length > 25) throw invalid("shipping.zones must be a list of at most 25 zones");
    const zones = zonesRaw.map((z, i) => text(z, `shipping.zones[${i}]`, 80, 1));
    shipping = {
      pickup_enabled: pickupEnabled,
      pickup_address: text(sh.pickup_address, "shipping.pickup_address", 160),
      delivery_enabled: deliveryEnabled,
      flat_fee_cents: flatFee,
      free_over_cents: freeOver,
      zones,
      notes: text(sh.notes, "shipping.notes", 300),
    };
  }

  const c = (body.contact ?? {}) as Record<string, unknown>;
  if (typeof c !== "object" || Array.isArray(c)) throw invalid("contact must be an object");
  const digits = (v: unknown, f: string) => {
    const d = text(v, f, 20).replace(/[\s()-]/g, "");
    if (d && !/^\+?[0-9]{10,13}$/.test(d)) throw invalid(`${f} must be a phone number`);
    return d;
  };
  const email = text(c.email, "contact.email", 120);
  if (email && !/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(email)) throw invalid("contact.email is not an email address");
  const faqIn = body.faq ?? [];
  if (!Array.isArray(faqIn) || faqIn.length > 12) throw invalid("faq must be a list of at most 12 items");
  const out: SiteSpec = {
    name: text(body.name, "name", 60, 2),
    tagline: text(body.tagline, "tagline", 160),
    about: text(body.about, "about", 800),
    theme: theme as ThemeName,
    accent: accentRaw as string | null,
    contact: { whatsapp: digits(c.whatsapp, "contact.whatsapp"), phone: digits(c.phone, "contact.phone"), email, address: text(c.address, "contact.address", 160) },
    faq: faqIn.map((f, i) => {
      const o = (f ?? {}) as Record<string, unknown>;
      return { q: text(o.q, `faq[${i}].q`, 160, 1), a: text(o.a, `faq[${i}].a`, 600, 1) };
    }),
  };
  if (c.delivery_zones !== undefined) {
    if (!Array.isArray(c.delivery_zones) || c.delivery_zones.length > 10) throw invalid("contact.delivery_zones must contain at most 10 zones");
    out.contact.delivery_zones = c.delivery_zones.map((raw, i): DeliveryZone => {
      const zone = (raw ?? {}) as Record<string, unknown>;
      const kind = zone.kind;
      const center = text(zone.center, "contact.delivery_zones[" + i + "].center", 100, 2);
      const radius = zone.radius_km;
      if (kind === "postal" && /^[0-9]{5}$/.test(center) && radius === undefined) return { kind, center };
      if ((kind !== "address" && kind !== "postal") || (kind === "postal" && !/^[0-9]{5}$/.test(center)) ||
        typeof radius !== "number" || !Number.isFinite(radius) || radius < 0.1 || radius > 100) {
        throw invalid("Each delivery zone needs a point of origin and radius from 0.1 to 100 km");
      }
      return { kind, center, radius_km: radius };
    });
  }
  if (body.cover_art != null && body.cover_art !== "") {
    if (typeof body.cover_art !== "string" || !Object.hasOwn(COVER_ART, body.cover_art)) throw invalid("unknown cover_art");
    out.cover_art = body.cover_art as keyof typeof COVER_ART;
  }
  const giro = text(body.business_giro, "business_giro", 120);
  if (giro) out.business_giro = giro;
  for (const {key, href} of contactLinks(c as SiteSpec["contact"])) out.contact[key] = href;
  const ascii = text(body.logo_ascii, "logo_ascii", 16);
  if (ascii && !/^[ -~]+$/.test(ascii)) throw invalid("logo_ascii must be printable ASCII");
  if (ascii) out.logo_ascii = ascii;
  if (logoUrl) out.logo_url = logoUrl;
  if (palette) out.palette = palette;
  if (animRaw !== "subtle") out.animations = animRaw;
  if (shipping) out.shipping = shipping;
  return out;
}

function loadTheme(name: ThemeName): Record<string, string> {
  const raw = Bun.YAML.parse(readFileSync(join(THEME_DIR, `${name}.iesy`), "utf8")) as { Tokens?: Record<string, unknown> };
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.Tokens ?? {})) {
    // Vendored tokens are trusted, but only plain values pass: no braces or semicolons in CSS.
    if (/^[a-z0-9-]+$/.test(k) && typeof v === "string" && !/[{};<>]/.test(v)) out[k] = v;
    else if (/^[a-z0-9-]+$/.test(k) && typeof v === "number") out[k] = String(v);
  }
  return out;
}

const es = (s: string) => ({ es: s });
const contract = (o: Record<string, unknown>) => JSON.stringify({ Version: "0.1", Status: "Published", Layer: "Content", ...o }, null, 1);

/**
 * Build the webbench app for one site. `orderPath` is the market's own order page for this site
 * (e.g. /tienda/<slug>); every "buy" link on the materialized site points there.
 */
export function buildAppFiles(slug: string, spec: SiteSpec, products: ProductRow[], orderPath: string): { appId: string; files: Record<string, string> } {
  const appId = "site_" + slug.replaceAll("-", "_");
  const tokens = loadTheme(spec.theme);
  if (spec.accent) tokens["color-accent"] = spec.accent;
  if (spec.palette) {
    if (spec.palette.bg) {
      tokens["color-bg"] = spec.palette.bg;
      tokens["color-bg-alt"] = spec.palette.bg;
    }
    if (spec.palette.surface) {
      tokens["color-surface"] = spec.palette.surface;
      tokens["product-card-bg"] = spec.palette.surface;
    }
    if (spec.palette.primary) {
      tokens["color-accent"] = spec.palette.primary;
      tokens["color-accent-hover"] = spec.palette.primary;
      tokens["color-heading"] = spec.palette.primary;
    }
    if (spec.palette.accent) {
      tokens["color-accent-2"] = spec.palette.accent;
      if (!spec.palette.primary && !spec.accent) tokens["color-accent"] = spec.palette.accent;
    }
    if (spec.palette.text) {
      tokens["color-text"] = spec.palette.text;
    }
  }
  const logoPath = spec.logo_url ? safeImageUrl(spec.logo_url, "logo_url") : "favicon.svg";
  const sections: string[] = [];
  const files: Record<string, string> = {};

  files["theme/site.iesy"] = JSON.stringify({ Identity: `${appId}.theme`, Layer: "Content", Capability: "theme", Tokens: tokens }, null, 1);
  files["content/seo.iesy"] = contract({ Identity: `${appId}.seo`, Capability: "seo", Content: { title: es(spec.name), description: es(spec.tagline || spec.name) } });

  files["content/hero.iesy"] = contract({
    Identity: `${appId}.hero`, Capability: "section", Representation: "hero", Anchor: "inicio",
    Content: {
      eyebrow: es("Pedidos en línea · Pago con CoDi"), title: es(spec.name), tagline: es(spec.tagline),
      cta: es("Hacer pedido"), cta_href: orderPath, cta_target: "_top",
      cta2: es(products.length ? "Ver productos" : "Contacto"), cta2_href: products.length ? "#productos" : "#contacto", cta2_target: "_self",
      logo: logoPath, art: "", badge: es("Cobro directo al negocio por CoDi"),
    },
  });
  sections.push("content/hero.iesy");

  if (products.length) {
    files["content/products.iesy"] = contract({
      Identity: `${appId}.products`, Capability: "product_catalog", Representation: "grid", Anchor: "productos", Nav: es("Productos"),
      Content: {
        heading: es("Productos"), subheading: es("Elige y paga con CoDi desde tu banco"),
        products: products.map((p, i) => {
          const variantHint = p.variants?.length
            ? " · " + p.variants.map((v) => `${v.label}: ${v.options.join(" / ")}`).join(" · ")
            : "";
          const shipHint = p.shippable === false && !(p.kind === "SERVICE" && p.delivery_options?.length) ? " · Solo en tienda" : "";
          const kindHint = p.kind === "SERVICE" ? " · Servicio" : p.condition === "USED" ? " · Usado" : "";
          // Entrega acordable (HOME|MEET) y subcategoría: informativas, mismo estilo de hint
          // que los demás. Filas legacy sin estos campos salen exactamente igual que antes.
          const deliveryHint = p.delivery_options?.length
            ? " · Entrega: " + p.delivery_options.map((d) => (d === "HOME" ? "a domicilio" : "en persona")).join(" o ")
            : "";
          const fullDesc = `${p.description}${variantHint}${shipHint}${kindHint}${deliveryHint}`.trim();
          const gallery = (p.image_urls ?? []).map((g, gi) => safeImageUrl(g, `products[${i}].image_urls[${gi}]`));
          return {
            id: p.sku, name: p.name, price: p.price_cents / 100, currency: "MXN", category: [p.category || "General", p.subcategory || ""].filter(Boolean).join(" · "),
            image: safeImageUrl(p.image_url, `products[${i}].image_url`), gallery: gallery.length ? gallery : undefined,
            short_description: fullDesc.slice(0, 160), description: fullDesc,
            url: `${orderPath}?sku=${encodeURIComponent(p.sku)}`,
          };
        }),
      },
    });
    sections.push("content/products.iesy");
  }

  if (spec.about) {
    files["content/about.iesy"] = contract({
      Identity: `${appId}.about`, Capability: "collection", Representation: "accordion", Anchor: "nosotros", Nav: es("Nosotros"),
      Content: { eyebrow: es("Nosotros"), title: es(spec.name), items: [{ q: es("¿Quiénes somos?"), a: es(spec.about) }] },
    });
    sections.push("content/about.iesy");
  }

  if (spec.faq.length) {
    files["content/faq.iesy"] = contract({
      Identity: `${appId}.faq`, Capability: "collection", Representation: "accordion", Anchor: "preguntas", Nav: es("Preguntas"),
      Content: { eyebrow: es("Dudas"), title: es("Preguntas frecuentes"), items: spec.faq.map((f) => ({ q: es(f.q), a: es(f.a) })) },
    });
    sections.push("content/faq.iesy");
  }

  const channels: Array<Record<string, unknown>> = [{ kind: es("Pedido"), value: "Pedir y pagar con CoDi", href: orderPath }];
  if (spec.contact.whatsapp) channels.push({ kind: es("WhatsApp"), value: spec.contact.whatsapp, href: whatsappHref(spec.contact.whatsapp) });
  if (spec.contact.phone) channels.push({ kind: es("Teléfono"), value: spec.contact.phone, href: `tel:${spec.contact.phone}` });
  if (spec.contact.email) channels.push({ kind: es("Correo"), value: spec.contact.email, href: `mailto:${spec.contact.email}` });
  for (const { label, href } of contactLinks(spec.contact)) channels.push({ kind: es(label), value: label, href });
  files["content/contact.iesy"] = contract({
    Identity: `${appId}.contact`, Capability: "action", Representation: "contact", Anchor: "contacto", Nav: es("Contacto"),
    Content: { eyebrow: es("Contacto"), title: es("¿Hablamos?"), subtitle: es(spec.contact.address || "Escríbenos o haz tu pedido en línea"), channels, note: es("Pagos con CoDi, confirmados por Pey. ISyMarket no guarda tu dinero.") },
  });
  sections.push("content/contact.iesy");

  files["app.manifest.iesy"] = JSON.stringify(
    {
      Identity: `app.${appId}`, Version: "0.1", Status: "Published", Layer: "Application", Laboratory: "web",
      Brand: spec.name, Logo: logoPath, Language: { default: "es", supported: ["es"] },
      Theme: "theme/site.iesy", Seo: "content/seo.iesy", Layout: "single_page",
      Pages: [{ slug: "index", sections }],
      Footer: { line: es(`${spec.name} — sitio creado con ISyMarket`), meta: "Materializado por ISyCo Web Laboratory (webbench)" },
    },
    null,
    1,
  );
  return { appId, files };
}
