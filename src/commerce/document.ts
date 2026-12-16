import { paperPrint, storefrontCss } from "../web/escaparate.js";
import { templateArtCss } from "./template-art";
import { assertNotProhibited } from "./taxonomy";
import { compileDesignLayer, compileFrameworkLayer, FRAMEWORK_REGISTRY, validateBuildMode, validateDesignLayer, type BuildMode, type DesignLayer } from "./design_engine";
import { requireScope, type Principal } from "../core/auth";
import { appendEvent } from "../core/audit";
import type { DB } from "../core/db";
import { canonical, conflict, invalid, notFound, nowIso, sha256Hex } from "../core/util";
import { safeRemoteImageUrl, sanitizeAllowlistHtml, sanitizeSafeCss } from "../core/sanitize";
import { actsForProvider } from "../market/catalog";
import { contactLinks, whatsappHref, safeImageUrl, siteText, type ProductRow, type SiteSpec } from "./sitegen";

/*
 Visual Document Engine (IR v1) — Single source of truth for editable store pages.

 - Versioned IR (`isymarket.document/v1`) with stable node IDs, typed component allowlist,
   responsive layout/style constraints, design tokens, and commercial slots (product_grid,
   product_feature) that bind strictly to server-owned catalog/pricing/shipping/payment data.
 - HTML/CSS is a deterministic compiled projection of this document, never a second mutable source.
 - Both human Studio UI and AI agents mutate the draft exclusively through the same validated
   discriminated operations (`DocumentOp`) with optimistic concurrency (`expected_revision`),
   atomic transactions, diff output, and real revision-backed undo/redo.
*/

// Bump when compiled output changes, so rebuild never reuses pre-fix HTML.
export const DOCUMENT_COMPILER_VERSION = "2026-12-12.2";
export const DOCUMENT_SCHEMA = "isymarket.document/v1" as const;
export const MAX_DOCUMENT_NODES = 120;
export const MAX_DOCUMENT_DEPTH = 6;
export const MAX_OPS_PER_PATCH = 25;

export const NODE_TYPES = [
  "page",
  "header",
  "hero",
  "section",
  "text",
  "image",
  "cta",
  "product_grid",
  "product_feature",
  "faq",
  "contact",
  "footer",
  "custom_block",
  "component",
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const ASSET_ROLES = ["hero", "lifestyle", "logo", "product", "decorative", "placeholder"] as const;
export type AssetRole = (typeof ASSET_ROLES)[number];

export const WIDTH_CONSTRAINTS = ["full", "wide", "medium", "narrow", "half", "third"] as const;
export type WidthConstraint = (typeof WIDTH_CONSTRAINTS)[number];

export interface NodeLayout {
  display?: "stack" | "flex" | "grid";
  direction?: "row" | "column";
  columns?: number;
  gap?: string;
  align?: "start" | "center" | "end" | "stretch";
  justify?: "start" | "center" | "end" | "between";
  width?: WidthConstraint;
  max_width?: string;
  min_height?: string;
}

export interface NodeStyle {
  bg?: string;
  color?: string;
  padding?: string;
  radius?: string;
  border?: string;
  shadow?: "none" | "sm" | "md" | "lg";
  font_scale?: "sm" | "md" | "lg" | "xl" | "2xl";
  text_align?: "left" | "center" | "right";
}

export interface BreakpointOverride {
  layout?: NodeLayout;
  style?: NodeStyle;
  hidden?: boolean;
}

export interface DocNode {
  id: string;
  type: NodeType;
  props: Record<string, unknown>;
  layout?: NodeLayout;
  style?: NodeStyle;
  responsive?: {
    desktop?: BreakpointOverride;
    mobile?: BreakpointOverride;
  };
  children?: DocNode[];
}

export interface DocumentIR {
  schema: typeof DOCUMENT_SCHEMA;
  build_mode?: BuildMode;
  template_id: string | null;
  template_revision: string | null;
  template_css?: string;
  tokens: Record<string, string>;
  breakpoints: {
    desktop: { container_max: string; columns: number; padding: string };
    mobile: { container_max: string; columns: number; padding: string };
  };
  design?: DesignLayer;
  root: DocNode;
}

export type DocumentOp =
  | { op: "node.insert"; parent_id: string; index?: number; node: DocNode }
  | { op: "node.remove"; node_id: string }
  | { op: "node.duplicate"; node_id: string }
  | { op: "node.set_hidden"; node_id: string; hidden: boolean; breakpoint?: "desktop" | "mobile" }
  | { op: "node.move"; node_id: string; target_parent_id: string; index?: number }
  | { op: "node.resize"; node_id: string; width?: WidthConstraint; max_width?: string; min_height?: string; columns?: number; breakpoint?: "desktop" | "mobile" }
  | { op: "node.set_text"; node_id: string; field: string; value: string }
  | { op: "node.set_custom_html"; node_id: string; html: string }
  | { op: "node.set_style"; node_id: string; style: NodeStyle; breakpoint?: "desktop" | "mobile" }
  | { op: "node.set_asset"; node_id: string; url: string; role: AssetRole; alt?: string; field?: string }
  | { op: "layout.set_breakpoint"; breakpoint: "desktop" | "mobile"; container_max?: string; columns?: number; padding?: string }
  | { op: "tokens.set"; tokens: Record<string, string> }
  | { op: "design.set"; design: DesignLayer; merge?: boolean }
  | { op: "framework.set"; build_mode: BuildMode; apply_defaults?: boolean };

// ---- Strict validators (no XSS, no CSS injection, no javascript: URLs)

const NODE_ID_RE = /^[a-zA-Z0-9_-]{2,48}$/;
const TOKEN_KEY_RE = /^[a-z0-9-]{2,40}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{6}|var\(--[a-z0-9-]{2,40}\)|transparent)$/;
const SAFE_LEN_RE = /^([0-9]{1,4}(\.[0-9]{1,2})?(px|rem|em|%|vw|vh)|auto|0)$/;
const SAFE_PADDING_RE = /^(([0-9]{1,3}(\.[0-9]{1,2})?(px|rem|em)|0)(\s+([0-9]{1,3}(\.[0-9]{1,2})?(px|rem|em)|0)){0,3})$/;
const SAFE_BORDER_RE = /^(none|1px solid (#[0-9a-fA-F]{6}|var\(--[a-z0-9-]{2,40}\)))$/;
const SAFE_TOKEN_VAL_RE = /^[A-Za-z0-9#.,()'"%\s/_:-]{1,120}$/;

function accessibleAccent(hex: string, surfaces: string[] = ["#ffffff", "#f8f9fa"]): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const parseRgb = (h: string) => [0, 2, 4].map((i) => parseInt(h.slice(i + 1, i + 3), 16));
  const rgb = parseRgb(hex);
  const chan = (n: number) => { const c = n / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = (c: number[]) => 0.2126 * chan(c[0]!) + 0.7152 * chan(c[1]!) + 0.0722 * chan(c[2]!);
  const surfaceLums = surfaces
    .filter((s) => /^#[0-9a-f]{6}$/i.test(s))
    .map((s) => lum(parseRgb(s)))
    .filter((l) => l > 0.5);
  const targets = surfaceLums.length ? surfaceLums : [1.0, lum([248, 249, 250])];
  const minContrast = (color: number[]) => {
    const fg = lum(color);
    return Math.min(...targets.map((bg) => (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)));
  };
  let factor = 1;
  while (minContrast(rgb.map((n) => Math.round(n * factor))) < 4.6 && factor > 0.15) factor -= 0.02;
  if (factor === 1) return hex;
  return `#${rgb.map((n) => Math.max(0, Math.round(n * factor)).toString(16).padStart(2, "0")).join("")}`;
}

export function safeHref(v: unknown, field: string): string {
  const s = siteText(v, field, 300);
  if (!s) return "#";
  if (s.startsWith("#") && /^#[a-zA-Z0-9_-]{1,64}$/.test(s)) return s;
  if (s.startsWith("/tienda/") && /^\/tienda\/[a-z0-9-]+(\?sku=[A-Za-z0-9_%-]+)?$/.test(s)) return s;
  if (/^(https:\/\/|http:\/\/|mailto:|tel:)/i.test(s)) {
    try {
      const u = new URL(s);
      if (["https:", "http:", "mailto:", "tel:"].includes(u.protocol)) return u.toString();
    } catch {}
  }
  throw invalid(`${field} must be a safe anchor, /tienda/ path, or https/mailto/tel URL`);
}

/**
 * Strict parser-based allowlist sanitizer for controlled custom_block HTML.
 * Rejects forbidden active/form/SVG/MathML tags, any on* event handler regardless of separator,
 * and entity-encoded javascript:/data: URIs.
 */
export function sanitizeCustomHtml(raw: unknown, field = "custom_block.html"): string {
  return sanitizeAllowlistHtml(raw, field, 4000);
}

/** Self-only product video: /media/<id>.mp4|.webm. External video URLs are never rendered. */
const PRODUCT_VIDEO_RE = /^\/media\/med_[A-Za-z0-9_-]{8,40}\.(mp4|webm)$/;

/** Optional ProductRow.video_url (persistence is added separately): read with safe type narrowing + strict pattern. */
export function productVideoUrl(prod: ProductRow): string {
  const v = (prod as { video_url?: unknown }).video_url;
  return typeof v === "string" && PRODUCT_VIDEO_RE.test(v) ? v : "";
}

/** Compact «Ver video» disclosure: native controls, playsinline, no autoplay, poster from the product photo, accessible title + description beside. */
export function productVideoHtml(prod: ProductRow): string {
  const src = productVideoUrl(prod);
  if (!src) return "";
  const poster = prod.image_url ? ` poster="${esc(prod.image_url)}"` : "";
  const title = esc(`Video de ${prod.name}`);
  const desc = prod.description ? `<p class="ism-video-desc">${esc(prod.description)}</p>` : "";
  return `<details class="ism-video"><summary>Ver video</summary><div class="ism-video-wrap"><video class="ism-video-player" src="${esc(src)}"${poster} controls playsinline preload="metadata" title="${title}" aria-label="${title}"></video></div>${desc}</details>`;
}

export function validateTokens(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid("tokens must be an object");
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!TOKEN_KEY_RE.test(k)) throw invalid(`invalid token key: ${k}`);
    if (typeof v !== "string" || !SAFE_TOKEN_VAL_RE.test(v) || /[{};<>]|expression|javascript|url\(/i.test(v)) {
      throw invalid(`invalid token value for ${k}`);
    }
    out[k] = v.trim();
  }
  return out;
}

export function validateLayout(raw: unknown, field = "layout"): NodeLayout | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw invalid(`${field} must be an object`);
  const l = raw as Record<string, unknown>;
  const out: NodeLayout = {};
  if (l.display !== undefined) {
    if (!["stack", "flex", "grid"].includes(String(l.display))) throw invalid(`${field}.display invalid`);
    out.display = l.display as NodeLayout["display"];
  }
  if (l.direction !== undefined) {
    if (!["row", "column"].includes(String(l.direction))) throw invalid(`${field}.direction invalid`);
    out.direction = l.direction as NodeLayout["direction"];
  }
  if (l.columns !== undefined) {
    if (typeof l.columns !== "number" || !Number.isInteger(l.columns) || l.columns < 1 || l.columns > 6) {
      throw invalid(`${field}.columns must be 1..6`);
    }
    out.columns = l.columns;
  }
  if (l.gap !== undefined) {
    if (typeof l.gap !== "string" || !SAFE_LEN_RE.test(l.gap)) throw invalid(`${field}.gap invalid`);
    out.gap = l.gap;
  }
  if (l.align !== undefined) {
    if (!["start", "center", "end", "stretch"].includes(String(l.align))) throw invalid(`${field}.align invalid`);
    out.align = l.align as NodeLayout["align"];
  }
  if (l.justify !== undefined) {
    if (!["start", "center", "end", "between"].includes(String(l.justify))) throw invalid(`${field}.justify invalid`);
    out.justify = l.justify as NodeLayout["justify"];
  }
  if (l.width !== undefined) {
    if (!(WIDTH_CONSTRAINTS as readonly string[]).includes(String(l.width))) throw invalid(`${field}.width invalid`);
    out.width = l.width as WidthConstraint;
  }
  if (l.max_width !== undefined) {
    if (typeof l.max_width !== "string" || !SAFE_LEN_RE.test(l.max_width)) throw invalid(`${field}.max_width invalid`);
    out.max_width = l.max_width;
  }
  if (l.min_height !== undefined) {
    if (typeof l.min_height !== "string" || !SAFE_LEN_RE.test(l.min_height)) throw invalid(`${field}.min_height invalid`);
    out.min_height = l.min_height;
  }
  return out;
}

export function validateStyle(raw: unknown, field = "style"): NodeStyle | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw invalid(`${field} must be an object`);
  const s = raw as Record<string, unknown>;
  const out: NodeStyle = {};
  if (s.bg !== undefined && s.bg !== "") {
    if (typeof s.bg !== "string" || !SAFE_COLOR_RE.test(s.bg)) throw invalid(`${field}.bg must be #rrggbb or var(--token)`);
    out.bg = s.bg;
  }
  if (s.color !== undefined && s.color !== "") {
    if (typeof s.color !== "string" || !SAFE_COLOR_RE.test(s.color)) throw invalid(`${field}.color must be #rrggbb or var(--token)`);
    out.color = s.color;
  }
  if (s.padding !== undefined && s.padding !== "") {
    if (typeof s.padding !== "string" || !SAFE_PADDING_RE.test(s.padding)) throw invalid(`${field}.padding invalid`);
    out.padding = s.padding;
  }
  if (s.radius !== undefined && s.radius !== "") {
    if (typeof s.radius !== "string" || !SAFE_LEN_RE.test(s.radius)) throw invalid(`${field}.radius invalid`);
    out.radius = s.radius;
  }
  if (s.border !== undefined && s.border !== "") {
    if (typeof s.border !== "string" || !SAFE_BORDER_RE.test(s.border)) throw invalid(`${field}.border invalid`);
    out.border = s.border;
  }
  if (s.shadow !== undefined) {
    if (!["none", "sm", "md", "lg"].includes(String(s.shadow))) throw invalid(`${field}.shadow invalid`);
    out.shadow = s.shadow as NodeStyle["shadow"];
  }
  if (s.font_scale !== undefined) {
    if (!["sm", "md", "lg", "xl", "2xl"].includes(String(s.font_scale))) throw invalid(`${field}.font_scale invalid`);
    out.font_scale = s.font_scale as NodeStyle["font_scale"];
  }
  if (s.text_align !== undefined) {
    if (!["left", "center", "right"].includes(String(s.text_align))) throw invalid(`${field}.text_align invalid`);
    out.text_align = s.text_align as NodeStyle["text_align"];
  }
  return out;
}

export function validateNode(raw: unknown, seenIds: Set<string>, depth = 0): DocNode {
  if (depth > MAX_DOCUMENT_DEPTH) throw invalid(`document nesting exceeds ${MAX_DOCUMENT_DEPTH}`);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid("node must be an object");
  const n = raw as Record<string, unknown>;
  const id = typeof n.id === "string" ? n.id.trim() : "";
  if (!NODE_ID_RE.test(id)) throw invalid(`invalid node id: ${id}`);
  if (seenIds.has(id)) throw invalid(`duplicate node id: ${id}`);
  if (seenIds.size >= MAX_DOCUMENT_NODES) throw invalid(`document exceeds ${MAX_DOCUMENT_NODES} nodes`);
  seenIds.add(id);

  const type = String(n.type ?? "");
  if (!(NODE_TYPES as readonly string[]).includes(type)) throw invalid(`unsupported node type: ${type}`);
  const propsIn = (n.props ?? {}) as Record<string, unknown>;
  if (typeof propsIn !== "object" || Array.isArray(propsIn)) throw invalid(`node ${id}.props must be an object`);
  const props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(propsIn)) {
    if (!/^[a-zA-Z0-9_]{1,40}$/.test(k)) throw invalid(`node ${id}.props.${k}: invalid key`);
    if (k === "html" && type === "custom_block") {
      props[k] = sanitizeCustomHtml(v, `${id}.props.html`);
    } else if (k === "image_url" || k === "logo_url" || k === "url") {
      props[k] = v ? safeImageUrl(v, `${id}.props.${k}`) : "";
    } else if (k === "href" || k === "cta_href" || k === "cta2_href") {
      props[k] = v ? safeHref(v, `${id}.props.${k}`) : "#";
    } else if (k === "role") {
      const r = String(v ?? "placeholder");
      if (!(ASSET_ROLES as readonly string[]).includes(r)) throw invalid(`${id}.props.role invalid`);
      props[k] = r;
    } else if (typeof v === "string") {
      props[k] = siteText(v, `${id}.props.${k}`, 1200);
    } else if (typeof v === "number" || typeof v === "boolean" || v === null) {
      props[k] = v;
    } else if (k === "component_props" && type === "component" && v && typeof v === "object" && !Array.isArray(v)) {
      const cleanCompProps: Record<string, unknown> = {};
      for (const [ck, cv] of Object.entries(v as Record<string, unknown>)) {
        if (!/^[a-zA-Z0-9_]{1,40}$/.test(ck)) throw invalid(`${id}.props.component_props.${ck}: invalid key`);
        if (typeof cv === "string") cleanCompProps[ck] = siteText(cv, `${id}.props.component_props.${ck}`, 1200);
        else if (typeof cv === "number" || typeof cv === "boolean" || cv === null) cleanCompProps[ck] = cv;
      }
      props[k] = cleanCompProps;
    } else if (Array.isArray(v)) {
      // Allow simple arrays of strings or {q,a} / {label,href} objects
      if (v.length > 20) throw invalid(`${id}.props.${k} exceeds 20 items`);
      props[k] = v.map((item, idx) => {
        if (typeof item === "string") return siteText(item, `${id}.props.${k}[${idx}]`, 200);
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const outItem: Record<string, string> = {};
          for (const [ik, iv] of Object.entries(item as Record<string, unknown>)) {
            if (ik === "href") outItem[ik] = safeHref(iv, `${id}.props.${k}[${idx}].href`);
            else outItem[ik] = siteText(iv, `${id}.props.${k}[${idx}].${ik}`, 600);
          }
          return outItem;
        }
        throw invalid(`${id}.props.${k}[${idx}] unsupported value`);
      });
    }
  }

  const out: DocNode = { id, type: type as NodeType, props };
  const layout = validateLayout(n.layout, `${id}.layout`);
  if (layout && Object.keys(layout).length) out.layout = layout;
  const style = validateStyle(n.style, `${id}.style`);
  if (style && Object.keys(style).length) out.style = style;

  if (n.responsive && typeof n.responsive === "object" && !Array.isArray(n.responsive)) {
    const resp = n.responsive as Record<string, unknown>;
    const parsedResp: NonNullable<DocNode["responsive"]> = {};
    for (const bp of ["desktop", "mobile"] as const) {
      if (resp[bp] && typeof resp[bp] === "object" && !Array.isArray(resp[bp])) {
        const b = resp[bp] as Record<string, unknown>;
        parsedResp[bp] = {
          ...(b.layout ? { layout: validateLayout(b.layout, `${id}.responsive.${bp}.layout`) } : {}),
          ...(b.style ? { style: validateStyle(b.style, `${id}.responsive.${bp}.style`) } : {}),
          ...(b.hidden !== undefined ? { hidden: Boolean(b.hidden) } : {}),
        };
      }
    }
    if (Object.keys(parsedResp).length) out.responsive = parsedResp;
  }

  if (n.children !== undefined) {
    if (!Array.isArray(n.children)) throw invalid(`${id}.children must be an array`);
    out.children = n.children.map((c) => validateNode(c, seenIds, depth + 1));
  }
  return out;
}

export function validateDocument(raw: unknown): DocumentIR {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid("document must be an object");
  const d = raw as Record<string, unknown>;
  if (d.schema !== DOCUMENT_SCHEMA) throw invalid(`document.schema must be ${DOCUMENT_SCHEMA}`);
  const tokens = validateTokens(d.tokens ?? {});
  const bpIn = (d.breakpoints ?? {}) as Record<string, any>;
  const desk = bpIn.desktop ?? {};
  const mob = bpIn.mobile ?? {};
  const breakpoints = {
    desktop: {
      container_max: typeof desk.container_max === "string" && SAFE_LEN_RE.test(desk.container_max) ? desk.container_max : "1200px",
      columns: typeof desk.columns === "number" && Number.isInteger(desk.columns) && desk.columns >= 1 && desk.columns <= 6 ? desk.columns : 3,
      padding: typeof desk.padding === "string" && SAFE_PADDING_RE.test(desk.padding) ? desk.padding : "24px",
    },
    mobile: {
      container_max: typeof mob.container_max === "string" && SAFE_LEN_RE.test(mob.container_max) ? mob.container_max : "100%",
      columns: typeof mob.columns === "number" && Number.isInteger(mob.columns) && mob.columns >= 1 && mob.columns <= 3 ? mob.columns : 1,
      padding: typeof mob.padding === "string" && SAFE_PADDING_RE.test(mob.padding) ? mob.padding : "16px",
    },
  };
  const seen = new Set<string>();
  const root = validateNode(d.root, seen, 0);
  if (root.type !== "page") throw invalid("document.root.type must be 'page'");
  const design = validateDesignLayer(d.design);
  const buildMode = d.build_mode !== undefined ? validateBuildMode(d.build_mode) : undefined;
  const templateCss = d.template_css !== undefined ? sanitizeSafeCss(d.template_css, "template_css", 16000) : "";
  return {
    schema: DOCUMENT_SCHEMA,
    ...(buildMode ? { build_mode: buildMode } : {}),
    template_id: typeof d.template_id === "string" && d.template_id ? d.template_id : null,
    template_revision: typeof d.template_revision === "string" && d.template_revision ? d.template_revision : null,
    ...(templateCss ? { template_css: templateCss } : {}),
    tokens,
    breakpoints,
    ...(design ? { design } : {}),
    root,
  };
}

// ---- Tree helpers & Migration from SiteSpec

function findNodeAndParent(root: DocNode, nodeId: string, parent: DocNode | null = null): { node: DocNode; parent: DocNode | null; index: number } | null {
  if (root.id === nodeId) return { node: root, parent, index: -1 };
  const kids = root.children ?? [];
  for (let i = 0; i < kids.length; i++) {
    if (kids[i]!.id === nodeId) return { node: kids[i]!, parent: root, index: i };
    const found = findNodeAndParent(kids[i]!, nodeId, kids[i]!);
    if (found) return found;
  }
  return null;
}

function containsNode(sub: DocNode, id: string): boolean {
  if (sub.id === id) return true;
  return (sub.children ?? []).some((c) => containsNode(c, id));
}

function collectIds(node: DocNode, set = new Set<string>()): Set<string> {
  set.add(node.id);
  for (const c of node.children ?? []) collectIds(c, set);
  return set;
}

/** Migrate an existing SiteSpec into a clean editable DocumentIR (preserving all commercial bindings). */
export function migrateSpecToDocument(spec: SiteSpec): DocumentIR {
  const isDark = spec.theme === "dark" || spec.theme === "technical-dark";
  const bgHex = spec.palette?.bg ?? (isDark ? "#0D0F12" : "#FFFFFF");
  const surfaceHex = spec.palette?.surface ?? (isDark ? "#171A21" : "#F8F9FA");
  const lightSurfaces = isDark ? ["#ffffff", "#f8f9fa"] : ["#ffffff", "#f8f9fa", bgHex, surfaceHex];
  const rawPrimary = spec.palette?.primary ?? spec.accent ?? (isDark ? "#F3F4F6" : "#111827");
  const rawAccent = spec.palette?.accent ?? spec.accent ?? "#2563EB";
  const tokens: Record<string, string> = {
    "color-bg": bgHex,
    "color-surface": surfaceHex,
    "color-primary": isDark ? rawPrimary : accessibleAccent(rawPrimary, lightSurfaces),
    "color-accent": accessibleAccent(rawAccent, lightSurfaces),
    "accent-text": "#FFFFFF",
    "color-text": spec.palette?.text ?? (isDark ? "#E5E7EB" : "#1F2937"),
    "color-muted": isDark ? "#9CA3AF" : "#6B7280",
    "color-border": isDark ? "#2A2F3A" : "#E5E7EB",
    "font-display": "Georgia, ui-serif, serif",
    "font-body": "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
    "radius-card": "14px",
  };

  const children: DocNode[] = [
    {
      id: "header_main",
      type: "header",
      props: {
        brand: spec.name,
        logo_url: spec.logo_url ?? "",
        cta_label: "Hacer pedido",
      },
      layout: { display: "flex", justify: "between", align: "center", width: "full" },
    },
    {
      id: "hero_main",
      type: "hero",
      props: {
        eyebrow: "Pedidos en línea · Pago directo con CoDi",
        title: spec.name,
        tagline: spec.tagline || "Descubre nuestros productos y haz tu pedido en línea.",
        cta_label: "Hacer pedido",
        cta2_label: "Ver productos",
        image_url: "",
        role: "hero",
      },
      layout: { display: "stack", gap: "18px", width: "full" },
      style: { padding: "48px 24px", radius: "18px" },
    },
    {
      id: "catalog_grid",
      type: "product_grid",
      props: {
        heading: "Productos",
        subheading: "Precios en MXN · cobro directo al comercio con pey / CoDi",
      },
      layout: { display: "grid", columns: 3, gap: "20px", width: "full" },
      responsive: { mobile: { layout: { columns: 1, gap: "14px" } } },
    },
  ];

  if (spec.about) {
    children.push({
      id: "about_section",
      type: "text",
      props: {
        heading: "Nosotros",
        body: spec.about,
      },
      layout: { width: "wide" },
      style: { padding: "32px 24px", radius: "14px" },
    });
  }

  if (spec.faq?.length) {
    children.push({
      id: "faq_section",
      type: "faq",
      props: {
        heading: "Preguntas frecuentes",
        items: spec.faq.map((f) => ({ q: f.q, a: f.a })),
      },
      layout: { width: "wide" },
    });
  }

  children.push(
    {
      id: "contact_section",
      type: "contact",
      props: {
        heading: "Contacto",
        subtitle: spec.contact.address || "Escríbenos o haz tu pedido en línea",
        whatsapp: spec.contact.whatsapp,
        phone: spec.contact.phone,
        email: spec.contact.email,
        address: spec.contact.address,
      },
      layout: { width: "full" },
    },
    {
      id: "footer_main",
      type: "footer",
      props: {
        line: `${spec.name} — tienda creada con ISyMarket`,
        note: "Pagos con CoDi, confirmados por Pey. ISyMarket no retiene fondos.",
      },
      layout: { width: "full" },
    },
  );

  return {
    schema: DOCUMENT_SCHEMA,
    template_id: null,
    template_revision: null,
    tokens,
    breakpoints: {
      desktop: { container_max: "1200px", columns: 3, padding: "24px" },
      mobile: { container_max: "100%", columns: 1, padding: "16px" },
    },
    root: {
      id: "page_root",
      type: "page",
      props: { title: spec.name },
      layout: { display: "stack", gap: "28px", width: "full" },
      children,
    },
  };
}

// ---- Applying discriminated DocumentOps (pure & atomic)

export function applyOps(doc: DocumentIR, ops: unknown[]): { next: DocumentIR; diff: Array<{ op: string; target: string; detail?: string }> } {
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > MAX_OPS_PER_PATCH) {
    throw invalid(`ops must be a list of 1-${MAX_OPS_PER_PATCH} operations`);
  }
  const next: DocumentIR = JSON.parse(JSON.stringify(doc));
  const diff: Array<{ op: string; target: string; detail?: string }> = [];

  for (const [idx, rawOp] of ops.entries()) {
    if (!rawOp || typeof rawOp !== "object" || Array.isArray(rawOp)) throw invalid(`ops[${idx}] must be an object`);
    const o = rawOp as Record<string, unknown>;
    const opName = String(o.op ?? "");

    if (opName === "node.insert") {
      const parentId = String(o.parent_id ?? "");
      const found = findNodeAndParent(next.root, parentId);
      if (!found) throw notFound(`parent node ${parentId} not found`);
      const existingIds = collectIds(next.root);
      const newNode = validateNode(o.node, existingIds, 1);
      found.node.children ||= [];
      const at = typeof o.index === "number" && Number.isInteger(o.index) ? Math.max(0, Math.min(found.node.children.length, o.index)) : found.node.children.length;
      found.node.children.splice(at, 0, newNode);
      diff.push({ op: opName, target: newNode.id, detail: `inserted under ${parentId} at ${at}` });
    } else if (opName === "node.remove") {
      const nodeId = String(o.node_id ?? "");
      if (nodeId === next.root.id) throw invalid("cannot remove root node");
      const found = findNodeAndParent(next.root, nodeId);
      if (!found || !found.parent) throw notFound(`node ${nodeId} not found`);
      found.parent.children!.splice(found.index, 1);
      diff.push({ op: opName, target: nodeId });
    } else if (opName === "node.duplicate") {
      const nodeId = String(o.node_id ?? "");
      if (nodeId === next.root.id) throw invalid("cannot duplicate root node");
      const found = findNodeAndParent(next.root, nodeId);
      if (!found || !found.parent) throw notFound(`node ${nodeId} not found`);
      const usedIds = collectIds(next.root);
      const cloneWithFreshIds = (n: DocNode): DocNode => {
        const base = n.id.slice(0, 36);
        let suffix = 2;
        let candidate = `${base}_${suffix}`;
        while (usedIds.has(candidate)) {
          suffix++;
          candidate = `${base}_${suffix}`;
        }
        usedIds.add(candidate);
        return {
          ...JSON.parse(JSON.stringify(n)),
          id: candidate,
          ...(n.children ? { children: n.children.map(cloneWithFreshIds) } : {}),
        };
      };
      const copy = cloneWithFreshIds(found.node);
      found.parent.children!.splice(found.index + 1, 0, copy);
      diff.push({ op: opName, target: copy.id, detail: `duplicated from ${nodeId}` });
    } else if (opName === "node.set_hidden") {
      const nodeId = String(o.node_id ?? "");
      if (nodeId === next.root.id) throw invalid("cannot hide root node");
      const found = findNodeAndParent(next.root, nodeId);
      if (!found) throw notFound(`node ${nodeId} not found`);
      const hidden = Boolean(o.hidden);
      const bp = o.breakpoint === "mobile" ? "mobile" : "desktop";
      found.node.responsive ||= {};
      found.node.responsive[bp] ||= {};
      found.node.responsive[bp]!.hidden = hidden;
      if (o.breakpoint === undefined) {
        found.node.responsive.mobile ||= {};
        found.node.responsive.mobile.hidden = hidden;
      }
      diff.push({ op: opName, target: nodeId, detail: `${bp}:${hidden}` });
    } else if (opName === "node.move") {
      const nodeId = String(o.node_id ?? "");
      const targetParentId = String(o.target_parent_id ?? "");
      if (nodeId === next.root.id) throw invalid("cannot move root node");
      const src = findNodeAndParent(next.root, nodeId);
      if (!src || !src.parent) throw notFound(`node ${nodeId} not found`);
      if (containsNode(src.node, targetParentId)) throw invalid("cannot move a node into itself or its descendant");
      const dst = findNodeAndParent(next.root, targetParentId);
      if (!dst) throw notFound(`target parent ${targetParentId} not found`);
      src.parent.children!.splice(src.index, 1);
      dst.node.children ||= [];
      const at = typeof o.index === "number" && Number.isInteger(o.index) ? Math.max(0, Math.min(dst.node.children.length, o.index)) : dst.node.children.length;
      dst.node.children.splice(at, 0, src.node);
      diff.push({ op: opName, target: nodeId, detail: `moved to ${targetParentId}[${at}]` });
    } else if (opName === "node.resize") {
      const nodeId = String(o.node_id ?? "");
      const found = findNodeAndParent(next.root, nodeId);
      if (!found) throw notFound(`node ${nodeId} not found`);
      const patch = validateLayout(
        {
          ...(o.width !== undefined ? { width: o.width } : {}),
          ...(o.max_width !== undefined ? { max_width: o.max_width } : {}),
          ...(o.min_height !== undefined ? { min_height: o.min_height } : {}),
          ...(o.columns !== undefined ? { columns: o.columns } : {}),
        },
        `ops[${idx}]`,
      );
      if (!patch || !Object.keys(patch).length) throw invalid(`ops[${idx}]: specify at least one responsive constraint (width, max_width, min_height, columns)`);
      const bp = o.breakpoint === "mobile" || o.breakpoint === "desktop" ? o.breakpoint : null;
      if (bp) {
        found.node.responsive ||= {};
        found.node.responsive[bp] ||= {};
        found.node.responsive[bp]!.layout = { ...(found.node.responsive[bp]!.layout ?? {}), ...patch };
      } else {
        found.node.layout = { ...(found.node.layout ?? {}), ...patch };
      }
      diff.push({ op: opName, target: nodeId, detail: JSON.stringify(patch) });
    } else if (opName === "node.set_text") {
      const nodeId = String(o.node_id ?? "");
      const field = String(o.field ?? "");
      if ((!/^[a-zA-Z0-9_]{1,40}$/.test(field) && !/^items\.\d{1,2}\.[qa]$/.test(field)) || field === "html") throw invalid(`ops[${idx}].field invalid`);
      const found = findNodeAndParent(next.root, nodeId);
      if (!found) throw notFound(`node ${nodeId} not found`);
      const faqField = /^items\.(\d{1,2})\.([qa])$/.exec(field);
      if (faqField) {
        const items = found.node.props.items;
        const item = Array.isArray(items) ? items[Number(faqField[1])] : null;
        if (found.node.type !== "faq" || !item || typeof item !== "object") throw invalid("FAQ item not found");
        item[faqField[2]!] = siteText(o.value, `ops[${idx}].value`, 600);
        assertNotProhibited(item[faqField[2]!], `ops[${idx}]`);
      } else {
        found.node.props[field] = siteText(o.value, `ops[${idx}].value`, 1200);
        assertNotProhibited(found.node.props[field], `ops[${idx}]`);
      }
      diff.push({ op: opName, target: `${nodeId}.${field}` });
    } else if (opName === "node.set_custom_html") {
      const nodeId = String(o.node_id ?? "");
      const found = findNodeAndParent(next.root, nodeId);
      if (!found) throw notFound(`node ${nodeId} not found`);
      if (found.node.type !== "custom_block") throw invalid(`ops[${idx}]: node.set_custom_html only applies to custom_block nodes`);
      found.node.props.html = sanitizeCustomHtml(o.html, `ops[${idx}].html`);
      diff.push({ op: opName, target: `${nodeId}.html` });
    } else if (opName === "node.set_style") {
      const nodeId = String(o.node_id ?? "");
      const found = findNodeAndParent(next.root, nodeId);
      if (!found) throw notFound(`node ${nodeId} not found`);
      const st = validateStyle(o.style, `ops[${idx}].style`);
      if (!st || !Object.keys(st).length) throw invalid(`ops[${idx}].style must have at least one valid property`);
      const bp = o.breakpoint === "mobile" || o.breakpoint === "desktop" ? o.breakpoint : null;
      if (bp) {
        found.node.responsive ||= {};
        found.node.responsive[bp] ||= {};
        found.node.responsive[bp]!.style = { ...(found.node.responsive[bp]!.style ?? {}), ...st };
      } else {
        found.node.style = { ...(found.node.style ?? {}), ...st };
      }
      diff.push({ op: opName, target: nodeId, detail: Object.keys(st).join(",") });
    } else if (opName === "node.set_asset") {
      const nodeId = String(o.node_id ?? "");
      const found = findNodeAndParent(next.root, nodeId);
      if (!found) throw notFound(`node ${nodeId} not found`);
      const role = String(o.role ?? "");
      if (!(ASSET_ROLES as readonly string[]).includes(role)) throw invalid(`ops[${idx}].role must be one of ${ASSET_ROLES.join(", ")}`);
      const url = o.url ? safeImageUrl(o.url, `ops[${idx}].url`) : "";
      const field = typeof o.field === "string" && /^(image_url|logo_url|url)$/.test(o.field) ? o.field : found.node.type === "header" ? "logo_url" : "image_url";
      found.node.props[field] = url;
      found.node.props.role = role;
      if (o.alt !== undefined) found.node.props.alt = siteText(o.alt, `ops[${idx}].alt`, 160);
      diff.push({ op: opName, target: `${nodeId}.${field}`, detail: `${role}:${url || "placeholder"}` });
    } else if (opName === "layout.set_breakpoint") {
      const bp = o.breakpoint === "mobile" || o.breakpoint === "desktop" ? o.breakpoint : null;
      if (!bp) throw invalid(`ops[${idx}].breakpoint must be 'desktop' or 'mobile'`);
      if (o.container_max !== undefined) {
        if (typeof o.container_max !== "string" || !SAFE_LEN_RE.test(o.container_max)) throw invalid("container_max invalid");
        next.breakpoints[bp].container_max = o.container_max;
      }
      if (o.columns !== undefined) {
        const maxCols = bp === "mobile" ? 3 : 6;
        if (typeof o.columns !== "number" || !Number.isInteger(o.columns) || o.columns < 1 || o.columns > maxCols) {
          throw invalid(`columns for ${bp} must be 1..${maxCols}`);
        }
        next.breakpoints[bp].columns = o.columns;
      }
      if (o.padding !== undefined) {
        if (typeof o.padding !== "string" || !SAFE_PADDING_RE.test(o.padding)) throw invalid("padding invalid");
        next.breakpoints[bp].padding = o.padding;
      }
      diff.push({ op: opName, target: bp });
    } else if (opName === "tokens.set") {
      const t = validateTokens(o.tokens);
      next.tokens = { ...next.tokens, ...t };
      diff.push({ op: opName, target: Object.keys(t).join(",") });
    } else if (opName === "design.set") {
      const incoming = validateDesignLayer(o.design) ?? {};
      const merged = o.merge === false ? incoming : { ...(next.design ?? {}), ...incoming };
      const validated = validateDesignLayer(merged);
      if (validated) next.design = validated;
      else delete next.design;
      diff.push({
        op: opName,
        target: "design",
        detail: `${validated?.backdrop?.preset ?? "none"}/${validated?.intro_animation ?? "none"}`,
      });
    } else if (opName === "framework.set") {
      const mode = validateBuildMode(o.build_mode);
      next.build_mode = mode;
      if (o.apply_defaults !== false) {
        const fw = FRAMEWORK_REGISTRY.find((f) => f.id === mode);
        if (fw) {
          const curDesign = next.design ?? {};
          const nextDesign = validateDesignLayer({
            ...curDesign,
            backdrop: fw.defaultBackdrop === "none" ? undefined : (curDesign.backdrop ?? { preset: fw.defaultBackdrop, intensity: "medium", speed: "normal" }),
            intro_animation: curDesign.intro_animation ?? fw.defaultIntro,
          });
          if (nextDesign) next.design = nextDesign;
        }
      }
      diff.push({ op: opName, target: "build_mode", detail: mode });
    } else {
      throw invalid(`unsupported document operation: ${opName}`);
    }
  }

  // Final full structural re-validation guarantees invariant preservation
  return { next: validateDocument(next), diff };
}

// ---- DB Persistence, Optimistic Concurrency & Undo/Redo

function loadSiteOwnerChecked(db: DB, p: Principal, siteId: string) {
  requireScope(p, "site:read");
  const s = db.query("SELECT * FROM sites WHERE id = ?").get(siteId) as Record<string, any> | null;
  if (!s || !actsForProvider(db, p, s.provider_id)) throw notFound("site not found");
  return s;
}

export function getSiteDocument(db: DB, p: Principal, siteId: string) {
  const s = loadSiteOwnerChecked(db, p, siteId);
  const row = db.query("SELECT * FROM site_documents WHERE site_id = ?").get(siteId) as Record<string, any> | null;
  if (!row) {
    const spec = JSON.parse(s.spec) as SiteSpec;
    const doc = migrateSpecToDocument(spec);
    return {
      site_id: siteId,
      revision: 0,
      cursor_rev: 0,
      can_undo: false,
      can_redo: false,
      migrated_on_read: true,
      template_id: null,
      template_revision: null,
      document: doc,
      doc_sha256: sha256Hex(canonical(doc)),
    };
  }
  const doc = JSON.parse(row.doc_json) as DocumentIR;
  return {
    site_id: siteId,
    revision: row.revision as number,
    cursor_rev: row.cursor_rev as number,
    can_undo: (row.cursor_rev as number) > 1,
    can_redo: (row.cursor_rev as number) < (row.max_rev as number),
    migrated_on_read: false,
    template_id: row.template_id as string | null,
    template_revision: row.template_revision as string | null,
    document: doc,
    doc_sha256: sha256Hex(canonical(doc)),
    updated_at: row.updated_at as string,
  };
}

/** Save a new document state (from patch or template apply) atomically with optimistic concurrency. */
export function commitDocumentInTx(
  db: DB,
  p: Principal,
  siteId: string,
  nextDoc: DocumentIR,
  opts: { expectedRevision?: number; opSummary: string; diff: unknown },
) {
  const existing = db.query("SELECT revision, cursor_rev, max_rev FROM site_documents WHERE site_id = ?").get(siteId) as
    | { revision: number; cursor_rev: number; max_rev: number }
    | null;
  const currentRev = existing?.revision ?? 0;
  if (opts.expectedRevision !== undefined && opts.expectedRevision !== currentRev) {
    throw conflict(`document revision mismatch: expected ${opts.expectedRevision}, current is ${currentRev}`, "REVISION_CONFLICT");
  }
  const now = nowIso();
  const docJson = canonical(nextDoc);
  const nextCursor = (existing?.cursor_rev ?? 0) + 1;
  const nextRev = currentRev + 1;

  // Truncate any redo branch ahead of cursor_rev before appending the new revision
  if (existing && existing.cursor_rev < existing.max_rev) {
    db.query("DELETE FROM site_document_revisions WHERE site_id = ? AND rev > ?").run(siteId, existing.cursor_rev);
  }
  // If this is the first persisted edit on a migrated site, also save rev 1 (pre-edit baseline) so undo works!
  let finalCursor = nextCursor;
  if (!existing) {
    const s = db.query("SELECT spec FROM sites WHERE id = ?").get(siteId) as { spec: string };
    const baseline = migrateSpecToDocument(JSON.parse(s.spec) as SiteSpec);
    db.query("INSERT INTO site_document_revisions (site_id, rev, doc_json, op_summary, diff_json, actor, created_at) VALUES (?,1,?,?,?,?,?)").run(
      siteId,
      canonical(baseline),
      "baseline:migrated_from_spec",
      "[]",
      p.userId,
      now,
    );
    finalCursor = 2;
  }

  db.query("INSERT INTO site_document_revisions (site_id, rev, doc_json, op_summary, diff_json, actor, created_at) VALUES (?,?,?,?,?,?,?)").run(
    siteId,
    finalCursor,
    docJson,
    opts.opSummary.slice(0, 160),
    JSON.stringify(opts.diff),
    p.userId,
    now,
  );
  db.query(
    `INSERT INTO site_documents (site_id, revision, cursor_rev, max_rev, template_id, template_revision, doc_json, updated_by, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT (site_id) DO UPDATE SET revision = excluded.revision, cursor_rev = excluded.cursor_rev, max_rev = excluded.max_rev,
       template_id = excluded.template_id, template_revision = excluded.template_revision, doc_json = excluded.doc_json,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(siteId, nextRev, finalCursor, finalCursor, nextDoc.template_id, nextDoc.template_revision, docJson, p.userId, now);

  appendEvent(db, {
    actor: p.userId,
    type: "site.document_updated",
    entity: "site",
    entityId: siteId,
    data: { revision: nextRev, cursor_rev: finalCursor, op_summary: opts.opSummary, doc_sha256: sha256Hex(docJson) },
  });
  return { revision: nextRev, cursor_rev: finalCursor, max_rev: finalCursor, doc_sha256: sha256Hex(docJson) };
}

export function patchSiteDocument(
  db: DB,
  p: Principal,
  siteId: string,
  body: Record<string, unknown>,
) {
  requireScope(p, "site:write");
  return db.transaction(() => {
    const cur = getSiteDocument(db, p, siteId);
    const expectedRevision = body.expected_revision === undefined ? undefined : Number(body.expected_revision);
    if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
      throw invalid("expected_revision must be a non-negative integer");
    }
    if (expectedRevision !== undefined && expectedRevision !== cur.revision) {
      throw conflict(`document revision mismatch: expected ${expectedRevision}, current is ${cur.revision}`, "REVISION_CONFLICT");
    }
    const { next, diff } = applyOps(cur.document, body.ops as unknown[]);
    const summary = diff.map((d) => `${d.op}(${d.target})`).join(", ");
    const meta = commitDocumentInTx(db, p, siteId, next, { expectedRevision, opSummary: summary, diff });
    return {
      site_id: siteId,
      ...meta,
      can_undo: meta.cursor_rev > 1,
      can_redo: false,
      diff,
      document: next,
    };
  }).immediate();
}

export function undoRedoSiteDocument(db: DB, p: Principal, siteId: string, direction: "undo" | "redo", expectedRevision?: number) {
  requireScope(p, "site:write");
  return db.transaction(() => {
    loadSiteOwnerChecked(db, p, siteId);
    const row = db.query("SELECT * FROM site_documents WHERE site_id = ?").get(siteId) as Record<string, any> | null;
    if (!row) throw conflict("nothing to undo or redo yet", "NO_HISTORY");
    if (expectedRevision !== undefined && expectedRevision !== row.revision) {
      throw conflict(`document revision mismatch: expected ${expectedRevision}, current is ${row.revision}`, "REVISION_CONFLICT");
    }
    const targetCursor = direction === "undo" ? (row.cursor_rev as number) - 1 : (row.cursor_rev as number) + 1;
    if (targetCursor < 1 || targetCursor > (row.max_rev as number)) {
      throw conflict(direction === "undo" ? "already at oldest revision" : "already at newest revision", "NO_HISTORY");
    }
    const revRow = db.query("SELECT doc_json FROM site_document_revisions WHERE site_id = ? AND rev = ?").get(siteId, targetCursor) as { doc_json: string } | null;
    if (!revRow) throw conflict("revision snapshot missing", "NO_HISTORY");
    const doc = JSON.parse(revRow.doc_json) as DocumentIR;
    const nextRev = (row.revision as number) + 1;
    const now = nowIso();
    db.query("UPDATE site_documents SET revision = ?, cursor_rev = ?, template_id = ?, template_revision = ?, doc_json = ?, updated_by = ?, updated_at = ? WHERE site_id = ?").run(
      nextRev,
      targetCursor,
      doc.template_id,
      doc.template_revision,
      revRow.doc_json,
      p.userId,
      now,
      siteId,
    );
    appendEvent(db, {
      actor: p.userId,
      type: direction === "undo" ? "site.document_undo" : "site.document_redo",
      entity: "site",
      entityId: siteId,
      data: { revision: nextRev, cursor_rev: targetCursor },
    });
    return {
      site_id: siteId,
      revision: nextRev,
      cursor_rev: targetCursor,
      can_undo: targetCursor > 1,
      can_redo: targetCursor < (row.max_rev as number),
      document: doc,
      doc_sha256: sha256Hex(revRow.doc_json),
    };
  }).immediate();
}

// ---- Deterministic IR -> HTML/CSS Compiler (Zero external CDN, strict escaping, sandbox-safe)

function esc(s: unknown): string {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const mxn = (cents: number) =>
  "$" + (cents / 100).toLocaleString("es-MX", { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 }) + " MXN";

const WIDTH_CSS: Record<WidthConstraint, string> = {
  full: "100%",
  wide: "min(100%, 960px)",
  medium: "min(100%, 720px)",
  narrow: "min(100%, 540px)",
  half: "min(100%, 50%)",
  third: "min(100%, 33.333%)",
};

const SHADOW_CSS: Record<string, string> = {
  none: "none",
  sm: "0 1px 3px rgba(0,0,0,.08)",
  md: "0 8px 24px rgba(0,0,0,.12)",
  lg: "0 18px 42px rgba(0,0,0,.18)",
};

const SCALE_CSS: Record<string, string> = {
  sm: "0.9rem",
  md: "1rem",
  lg: "1.15rem",
  xl: "1.35rem",
  "2xl": "1.65rem",
};

function nodeInlineCss(layout?: NodeLayout, style?: NodeStyle): string {
  const decls: string[] = [];
  if (layout?.display === "flex") {
    decls.push("display:flex", `flex-direction:${layout.direction === "column" ? "column" : "row"}`, "flex-wrap:wrap");
  } else if (layout?.display === "grid") {
    decls.push("display:grid", `grid-template-columns:repeat(${layout.columns ?? 3},minmax(0,1fr))`);
  } else if (layout?.display === "stack") {
    decls.push("display:flex", "flex-direction:column");
  }
  if (layout?.gap) decls.push(`gap:${layout.gap}`);
  if (layout?.align) decls.push(`align-items:${layout.align === "start" ? "flex-start" : layout.align === "end" ? "flex-end" : layout.align}`);
  if (layout?.justify) decls.push(`justify-content:${layout.justify === "between" ? "space-between" : layout.justify === "start" ? "flex-start" : layout.justify === "end" ? "flex-end" : layout.justify}`);
  if (layout?.width) decls.push(`width:${WIDTH_CSS[layout.width] ?? "100%"}`, "margin-inline:auto");
  if (layout?.max_width) decls.push(`max-width:${layout.max_width}`, "margin-inline:auto");
  if (layout?.min_height) decls.push(`min-height:${layout.min_height}`);
  if (style?.bg) decls.push(`background:${style.bg}`);
  if (style?.color) decls.push(`color:${style.color}`);
  if (style?.padding) decls.push(`padding:${style.padding}`);
  if (style?.radius) decls.push(`border-radius:${style.radius}`);
  if (style?.border) decls.push(`border:${style.border}`);
  if (style?.shadow) decls.push(`box-shadow:${SHADOW_CSS[style.shadow] ?? "none"}`);
  if (style?.font_scale) decls.push(`font-size:${SCALE_CSS[style.font_scale] ?? "1rem"}`);
  if (style?.text_align) decls.push(`text-align:${style.text_align}`);
  return decls.join(";");
}

// Only uploaded media has local derivatives. Keep src for exports and older clients.
function imageWidths(url: string, sizes: string) {
  if (!/^\/media\/med_[0-9a-z]{26}\.(jpg|png|webp)$/.test(url)) return "";
  const srcset = [480, 960, 1600].map(width => `${url}?w=${width} ${width}w`).join(", ");
  return ` srcset="${srcset}" sizes="${sizes}"`;
}

function renderNodeHtml(
  node: DocNode,
  spec: SiteSpec,
  products: ProductRow[],
  orderPath: string,
  mobileRules: string[],
  desktopRules: string[],
  isEditor = false,
  illustrated = false,
): string {
  const hiddenDesktop = Boolean(node.responsive?.desktop?.hidden);
  if (hiddenDesktop && node.responsive?.mobile?.hidden && !isEditor) return "";
  const desktopCss = nodeInlineCss(node.responsive?.desktop?.layout, node.responsive?.desktop?.style);
  if (desktopCss || (hiddenDesktop && !isEditor)) desktopRules.push(`[data-node-id="${node.id}"]{${desktopCss.split(";").filter(Boolean).map(d => d + "!important").join(";")};${hiddenDesktop && !isEditor ? "display:none!important" : ""}}`);
  // The original hero_main stack has no media slot. Let the shared split
  // layout own its defaults, keeping Studio overrides and custom templates.
  const shopHero = illustrated && node.type === "hero" && node.id === "hero_main"
    && !node.children?.length && (!node.layout?.display || node.layout.display === "stack");
  const effectiveLayout = node.type === "product_grid" && node.layout
    ? { ...node.layout, display: undefined, columns: undefined }
    : shopHero ? { ...node.layout, display: undefined, gap: node.layout?.gap === "18px" ? undefined : node.layout?.gap }
    : node.layout;
  const effectiveStyle = shopHero ? {
    ...node.style,
    padding: node.style?.padding === "48px 24px" ? undefined : node.style?.padding,
    radius: node.style?.radius === "18px" ? undefined : node.style?.radius,
  } : node.style;
  const inline = nodeInlineCss(effectiveLayout, effectiveStyle);
  if (node.responsive?.mobile) {
    const mobLayout = node.type === "product_grid" && node.responsive.mobile.layout
      ? { ...node.responsive.mobile.layout, display: undefined, columns: undefined }
      : node.responsive.mobile.layout;
    const mobCss = nodeInlineCss(mobLayout, node.responsive.mobile.style);
    const hideCss = node.responsive.mobile.hidden && !isEditor ? "display:none!important;" : "";
    if (mobCss || hideCss) mobileRules.push(`[data-node-id="${node.id}"]{${mobCss.split(";").filter(Boolean).map(d => d + "!important").join(";")};${hideCss}}`);
  }
  const hiddenAttr = hiddenDesktop ? ' data-ism-hidden="1"' : "";
  const attrs = `data-node-id="${esc(node.id)}" data-node-type="${esc(node.type)}"${hiddenAttr}${inline ? ` style="${esc(inline)}"` : ""}`;
  const kidsHtml = (node.children ?? []).map((c) => renderNodeHtml(c, spec, products, orderPath, mobileRules, desktopRules, isEditor, illustrated)).join("\n");
  const p = node.props;

  switch (node.type) {
    case "page":
      return `<main class="ism-page" ${attrs}>\n${kidsHtml}\n</main>`;
    case "header": {
      const brand = esc(p.brand || spec.name);
      const logo = spec.logo_ascii
        ? `<span class="ism-logo-mark ism-logo-ascii" aria-hidden="true">${esc(spec.logo_ascii)}</span>`
        : typeof p.logo_url === "string" && p.logo_url ? `<img class="ism-logo" src="${esc(p.logo_url)}" alt="${brand}">` : `<span class="ism-logo-mark" aria-hidden="true">${esc((String(p.brand || spec.name)).slice(0, 1).toUpperCase())}</span>`;
      const cta = esc(p.cta_label || "Hacer pedido");
      // «Comprar en ISyMarket»: salida fija de la vitrina al catálogo interno del MISMO negocio
      // (orderPath, p.ej. /tienda/<slug>). Misma pestaña, visible al abrir la vitrina directa,
      // sin depender del historial. Comparte destino con «Hacer pedido».
      const buySvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10h16M5 10l1-5h12l1 5M6 10v9h12v-9M10 19v-5h4v5"/></svg>`;
      return `<header class="ism-header" ${attrs}><div class="ism-brand">${logo}<span data-edit-field="brand">${brand}</span></div><nav class="ism-nav" aria-label="Principal"><a class="ism-buy" href="${esc(orderPath)}" target="_top">${buySvg}Comprar en ISyMarket</a><a href="#productos">Productos</a><a href="#contacto">Contacto</a><a class="ism-btn" href="${esc(orderPath)}" target="_top">${cta}</a></nav></header>`;
    }
    case "hero": {
      const eyebrow = p.eyebrow ? `<div class="ism-eyebrow" data-edit-field="eyebrow">${esc(p.eyebrow)}</div>` : "";
      const title = esc(p.title || spec.name);
      const tagline = p.tagline ? `<p class="ism-lead" data-edit-field="tagline">${esc(p.tagline)}</p>` : "";
      const img = typeof p.image_url === "string" && p.image_url ? `<figure class="ism-hero-media"><img src="${esc(p.image_url)}"${imageWidths(p.image_url, "(max-width: 740px) 100vw, 50vw")} fetchpriority="high" alt="${esc(p.alt || title)}" loading="eager"></figure>` : shopHero ? `<figure class="print-cover">${paperPrint(spec.theme, spec.name, spec.cover_art)}</figure>` : "";
      return `<section id="inicio" class="ism-hero" ${attrs}${shopHero ? " data-shop-hero" : ""}><div class="ism-hero-copy">${eyebrow}<h1 data-edit-field="title">${title}</h1>${tagline}<div class="ism-actions"><a class="ism-btn" href="${esc(orderPath)}" target="_top">${esc(p.cta_label || "Hacer pedido")}</a><a class="ism-btn-ghost" href="#productos">${esc(p.cta2_label || "Ver productos")}</a></div></div>${img}${kidsHtml}</section>`;
    }
    case "section":
      return `<section class="ism-section" ${attrs}>${p.heading ? `<h2 data-edit-field="heading">${esc(p.heading)}</h2>` : ""}${kidsHtml}</section>`;
    case "text":
      return `<article class="ism-text-block" ${attrs}>${p.heading ? `<h2 data-edit-field="heading">${esc(p.heading)}</h2>` : ""}${p.body ? `<p data-edit-field="body">${esc(p.body)}</p>` : ""}${kidsHtml}</article>`;
    case "image": {
      const url = typeof p.image_url === "string" ? p.image_url : typeof p.url === "string" ? p.url : "";
      const alt = esc(p.alt || p.caption || "Imagen");
      const role = esc(p.role || "placeholder");
      const inner = url ? `<img src="${esc(url)}"${imageWidths(url, "100vw")} alt="${alt}" loading="lazy">` : `<div class="ism-ph"><span>Sin foto (${role})</span></div>`;
      return `<figure class="ism-figure" data-asset-role="${role}" ${attrs}>${inner}${p.caption ? `<figcaption data-edit-field="caption">${esc(p.caption)}</figcaption>` : ""}</figure>`;
    }
    case "cta":
      return `<div class="ism-cta-wrap" ${attrs}>${p.heading ? `<h2 data-edit-field="heading">${esc(p.heading)}</h2>` : ""}${p.body ? `<p data-edit-field="body">${esc(p.body)}</p>` : ""}<a class="ism-btn" data-edit-field="${p.label !== undefined ? "label" : "cta_label"}" href="${esc(p.href || orderPath)}" target="_top">${esc(p.label ?? p.cta_label ?? "Hacer pedido")}</a></div>`;
    case "product_grid": {
      const cards = products
        .map((prod, index) => {
          const media = prod.image_url
            ? `<img class="ism-prod-img" src="${esc(prod.image_url)}"${imageWidths(prod.image_url, "(max-width: 640px) 100vw, (max-width: 1000px) 50vw, 360px")} alt="${esc(prod.name)}" loading="lazy">`
            : `<div class="menu-index" aria-hidden="true">${String(index + 1).padStart(2, "0")}</div>`;
          const varBadges = prod.variants?.length
            ? `<div class="ism-var-list">${prod.variants.map((v) => `<span class="ism-chip">${esc(v.label)}: ${esc(v.options.join(" / "))}</span>`).join("")}</div>`
            : "";
          const shipBadge = prod.shippable === false && !(prod.kind === "SERVICE" && prod.delivery_options?.length) ? `<span class="ism-chip ism-chip-pickup">Solo en tienda</span>` : "";
          const kindBadge = prod.kind === "SERVICE" ? `<span class="ism-chip">Servicio</span>` : prod.condition === "USED" ? `<span class="ism-chip">Usado</span>` : "";
          // Subcategoría (máx. 40) y entrega acordable (HOME|MEET): datos informativos del
          // catálogo nuevo; en filas viejas no existen y la tarjeta sale igual que antes.
          const delivery = (prod.delivery_options ?? []).filter((d) => d === "HOME" || d === "MEET");
          const deliveryBadge = delivery.length ? `<span class="ism-chip">${esc("Entrega: " + delivery.map((d) => (d === "HOME" ? "a domicilio" : "en persona")).join(" o "))}</span>` : "";
          const catLine = [prod.category || "General", typeof prod.subcategory === "string" ? prod.subcategory : ""].filter(Boolean).join(" · ");
          return `<article class="ism-card" data-sku="${esc(prod.sku)}"><div class="ism-card-media">${media}</div><div class="ism-card-body"><div class="ism-card-cat">${esc(catLine)}</div><h3>${esc(prod.name)}</h3>${prod.description ? `<p>${esc(prod.description)}</p>` : ""}${varBadges}${shipBadge}${kindBadge}${deliveryBadge}${productVideoHtml(prod)}<div class="ism-card-foot"><strong>${esc(mxn(prod.price_cents))}</strong><a class="ism-btn-sm" href="${esc(`${orderPath}?sku=${encodeURIComponent(prod.sku)}`)}" target="_top">Pedir</a></div></div></article>`;
        })
        .join("\n");
      const gridCols = node.layout?.columns;
      const gridGap = node.layout?.gap;
      const gridStyleParts: string[] = [];
      if (gridCols) gridStyleParts.push(`--ism-grid-cols:${gridCols}`);
      if (gridGap) gridStyleParts.push(`gap:${gridGap}`);
      const gridStyleAttr = gridStyleParts.length ? ` style="${esc(gridStyleParts.join(";"))}"` : "";
      const empty = `<div class="ism-text-block"><p class="ism-muted">Aún no hay productos activos en el catálogo.</p></div>`;
      return `<section id="productos" class="ism-catalog" ${attrs}><div class="ism-sec-head"><h2 data-edit-field="heading">${esc(p.heading || "Productos")}</h2>${p.subheading ? `<p class="ism-muted" data-edit-field="subheading">${esc(p.subheading)}</p>` : ""}</div>${products.length ? `<div class="ism-grid"${gridStyleAttr}>${cards}</div>` : empty}</section>`;
    }
    case "product_feature": {
      const sku = String(p.sku ?? "");
      const prod = products.find((x) => x.sku === sku) ?? products[0];
      if (!prod) return `<section class="ism-feature" ${attrs}><p class="ism-muted">Producto destacado pendiente.</p></section>`;
      const media = prod.image_url ? `<img src="${esc(prod.image_url)}" alt="${esc(prod.name)}" loading="lazy">` : `<div class="ism-prod-ph">${paperPrint(spec.theme, prod.name)}</div>`;
      return `<section class="ism-feature" data-sku="${esc(prod.sku)}" ${attrs}><div class="ism-feature-media">${media}</div><div class="ism-feature-body"><div class="ism-eyebrow">Destacado</div><h2>${esc(prod.name)}</h2><p>${esc(prod.description)}</p>${productVideoHtml(prod)}<strong>${esc(mxn(prod.price_cents))}</strong><a class="ism-btn" href="${esc(`${orderPath}?sku=${encodeURIComponent(prod.sku)}`)}" target="_top">Pedir ahora</a></div></section>`;
    }
    case "faq": {
      const items = Array.isArray(p.items) ? (p.items as Array<{ q?: string; a?: string }>) : spec.faq;
      const htmlItems = items
        .map((it, i) => `<details class="ism-faq-item"><summary data-edit-field="items.${i}.q">${esc(it.q)}</summary><p data-edit-field="items.${i}.a">${esc(it.a)}</p></details>`)
        .join("\n");
      return `<section id="preguntas" class="ism-faq" ${attrs}><h2 data-edit-field="heading">${esc(p.heading || "Preguntas frecuentes")}</h2>${htmlItems}</section>`;
    }
    case "contact": {
      const links: string[] = [`<a class="ism-btn" href="${esc(orderPath)}" target="_top">Pedir y pagar con CoDi</a>`];
      const wa = String(spec.contact.whatsapp || p.whatsapp || "");
      const ph = String(spec.contact.phone || p.phone || "");
      const em = String(spec.contact.email || p.email || "");
      const addr = String(p.address || spec.contact.address || "");
      const icon = (mark: string) => `<span class="ism-social-mark" aria-hidden="true">${mark}</span>`;
      if (wa) links.push(`<a class="ism-btn-ghost" href="${whatsappHref(wa)}" target="_blank" rel="noopener noreferrer">${icon("...")}WhatsApp</a>`);
      const marks = { website: "www", instagram: "@", facebook: "f", tiktok: "♪" };
      for (const { key, href, label } of contactLinks(spec.contact)) {
        links.push(`<a class="ism-btn-ghost" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${icon(marks[key])}${esc(label)}</a>`);
      }
      if (ph) links.push(`<a class="ism-btn-ghost" href="tel:${esc(ph)}">${esc(ph)}</a>`);
      if (em) links.push(`<a class="ism-btn-ghost" href="mailto:${esc(em)}">${esc(em)}</a>`);
      const zones = spec.contact.delivery_zones ?? [];
      const localCoverage = zones.length
        ? "<p>Zonas de entrega</p><ul>" + zones.map(zone => "<li>" + esc((zone.radius_km ? zone.radius_km + " km desde " : "") + (zone.kind === "postal" ? "CP " : "") + zone.center) + "</li>").join("") + "</ul>"
        : "";
      const shipNote = spec.shipping?.delivery_enabled
        ? `<p class="ism-muted">Envío a domicilio disponible${spec.shipping.zones?.length ? ` (${esc(spec.shipping.zones.join(", "))})` : ""}${spec.shipping.notes ? ` · ${esc(spec.shipping.notes)}` : ""}</p>`
        : "";
      return `<section id="contacto" class="ism-contact" ${attrs}><h2 data-edit-field="heading">${esc(p.heading || "Contacto")}</h2>${addr ? `<p>${esc(addr)}</p>` : ""}${localCoverage}${shipNote}<div class="ism-actions">${links.join("")}</div></section>`;
    }
    case "footer":
      return `<footer class="ism-footer" ${attrs}><p data-edit-field="line"><strong>${esc(p.line || `${spec.name} — ISyMarket`)}</strong></p><p class="ism-muted" data-edit-field="note">${esc(p.note || "Pagos con CoDi, confirmados por Pey. ISyMarket no guarda tu dinero.")}</p></footer>`;
    case "custom_block":
      return `<section class="ism-custom" ${attrs}>${sanitizeCustomHtml(p.html ?? "")}${kidsHtml}</section>`;
    case "component": {
      const compId = String(p.component_id ?? "");
      const compProps = (p.component_props && typeof p.component_props === "object" ? p.component_props : p) as Record<string, unknown>;
      const rendered = customComponentRenderer
        ? customComponentRenderer(compId, compProps, { spec, products, orderPath, childrenHtml: kidsHtml })
        : null;
      if (rendered !== null) {
        return `<section class="ism-component" data-component-id="${esc(compId)}" ${attrs}>${sanitizeCustomHtml(rendered, `component(${compId})`)}</section>`;
      }
      return `<section class="ism-component ism-text-block" data-component-id="${esc(compId)}" ${attrs}><p class="ism-muted">Componente ${esc(compId || "desconocido")} sin renderizador registrado.</p>${kidsHtml}</section>`;
    }
  }
}

export type DocumentComponentRenderer = (
  componentId: string,
  props: Record<string, unknown>,
  ctx: { spec: SiteSpec; products: ProductRow[]; orderPath: string; childrenHtml: string },
) => string | null;

let customComponentRenderer: DocumentComponentRenderer | null = null;

/** Register a safe renderer callback (used by ComponentRegistry in @isymarket/framework). Output is always allowlist-sanitized. */
export function setDocumentComponentRenderer(fn: DocumentComponentRenderer | null) {
  customComponentRenderer = fn;
}

/** Extract all asset URLs referenced anywhere inside a DocumentIR (hero, image, header logo, etc.). */
export function extractDocumentAssetUrls(doc: DocumentIR): string[] {
  const urls = new Set<string>();
  const walk = (node: DocNode) => {
    for (const k of ["image_url", "logo_url", "url"]) {
      const v = node.props?.[k];
      if (typeof v === "string" && v.trim()) urls.add(v.trim());
    }
    for (const c of node.children ?? []) walk(c);
  };
  walk(doc.root);
  return [...urls];
}

/** Remove a revoked asset URL from all nodes in a DocumentIR (immutably). */
export function scrubAssetUrlFromDocument(doc: DocumentIR, targetUrl: string): { next: DocumentIR; changed: boolean } {
  let changed = false;
  const clone = JSON.parse(JSON.stringify(doc)) as DocumentIR;
  const walk = (node: DocNode) => {
    for (const k of ["image_url", "logo_url", "url"]) {
      if (node.props?.[k] === targetUrl) {
        node.props[k] = "";
        changed = true;
      }
    }
    for (const c of node.children ?? []) walk(c);
  };
  walk(clone.root);
  return { next: clone, changed };
}

export type PhotoCredit = { source_url: string; attribution_text: string; license_url: string; license_code: string; provenance: string };

function renderCredits(html: string, credits: PhotoCredit[]) {
  const ref = (url: string, label: string) => {
    try {
      const href = safeRemoteImageUrl(url, "credit");
      return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
    } catch { return esc(label); }
  };
  const items = credits.filter(c => html.includes(`src="${esc(c.source_url)}"`)).map(c =>
    `<li>${ref(c.provenance || c.source_url, c.attribution_text || "Fuente")} · ${ref(c.license_url, c.license_code)}</li>`);
  return items.length ? `<details class="ism-credits"><summary>Créditos de las imágenes</summary><ul>${items.join("")}</ul></details>` : "";
}

export function compileDocumentToHtml(
  doc: DocumentIR,
  spec: SiteSpec,
  products: ProductRow[],
  orderPath: string,
  opts: { credits?: PhotoCredit[]; editorNonce?: string; animations?: "subtle" | "none"; allowTrustedDemoImages?: boolean } = {},
): string {
  if (spec.logo_url) safeImageUrl(spec.logo_url, "logo_url");
  for (const [i, url] of extractDocumentAssetUrls(doc).entries()) safeImageUrl(url, `document.images[${i}]`);
  for (const [i, product] of products.entries()) {
    if (opts.allowTrustedDemoImages && typeof product.image_url === "string" && product.image_url.startsWith("data:image/svg+xml;base64,")) continue;
    safeImageUrl(product.image_url, `products[${i}].image_url`);
  }

  const tokenCss = Object.entries(doc.tokens)
    .map(([k, v]) => `--${k}:${v};`)
    .join("");
  const mobileRules: string[] = [];
  const desktopRules: string[] = [];
  const isEditor = Boolean(opts.editorNonce);
  const bodyHtml = renderNodeHtml(doc.root, spec, products, orderPath, mobileRules, desktopRules, isEditor, !doc.template_id);
  const designCompiled = compileDesignLayer(doc.design, spec.name);
  const frameworkCompiled = compileFrameworkLayer(doc.build_mode ?? "editorial", { isEditor });
  const animCss =
    opts.animations === "none"
      ? ""
      : `html{scroll-behavior:smooth}@keyframes ismFadeUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}section,article{animation:ismFadeUp .5s cubic-bezier(.22,1,.36,1) both}@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}section,article{animation:none}}`;

  // Tactile Editor bridge: ONLY emitted in draft editor preview with a per-session nonce.
  // Runs inside the opaque sandbox (no allow-same-origin), so it can never read host cookies/DOM.
  // Supports tap/click selection, live rect tracking on scroll/resize, drag-and-drop reorder, and double-click inline plaintext editing.
  const editorScript = opts.editorNonce
    ? `<script src="/editor_bridge_runtime.js" data-editor-nonce="${esc(opts.editorNonce)}"></script>`
    : "";

  const editorCss = opts.editorNonce
    ? `[data-node-id]{cursor:pointer;position:relative;transition:outline-color .15s ease,opacity .15s ease}[data-node-id]:hover{outline:1.5px dashed var(--color-accent,#2563eb);outline-offset:3px}[data-ism-sel="1"]{outline:2.5px solid var(--color-accent,#2563eb)!important;outline-offset:4px}[data-ism-dragging="1"]{opacity:.45}[data-ism-drop="before"]{box-shadow:inset 0 4px 0 0 #3b82f6!important}[data-ism-drop="after"]{box-shadow:inset 0 -4px 0 0 #3b82f6!important}[data-ism-hidden="1"]{opacity:.4;filter:grayscale(.65)}[data-ism-hidden="1"]::after{content:"OCULTO";position:absolute;top:8px;right:8px;font:600 10px/1 system-ui,sans-serif;padding:3px 6px;border-radius:999px;background:#111827;color:#fbbf24;border:1px solid rgba(251,191,36,.4)}[data-ism-editing="1"]{outline:2px solid #3b82f6!important;border-radius:6px;padding:2px 4px;cursor:text}`
    : "";

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(spec.name)}</title>
<meta name="description" content="${esc(spec.tagline || spec.name)}">
<style>
:root{${tokenCss}}
*{box-sizing:border-box}
body{margin:0;background:var(--color-bg,#fff);color:var(--color-text,#1f2937);font-family:var(--font-body,system-ui,sans-serif);line-height:1.55;-webkit-font-smoothing:antialiased}
h1,h2,h3{font-family:var(--font-display,Georgia,serif);color:var(--color-primary,#111827);line-height:1.15;margin:0 0 .5rem}
h1{font-size:clamp(2rem,4.5vw,3.4rem);letter-spacing:-.025em}
h2{font-size:clamp(1.4rem,2.6vw,2.1rem);letter-spacing:-.015em}
p{margin:0 0 .75rem}
img{max-width:100%;display:block}
.ism-page{max-width:${doc.breakpoints.desktop.container_max};margin:0 auto;padding:${doc.breakpoints.desktop.padding}}
.ism-header{padding:12px 0;border-bottom:1px solid var(--color-border,#e5e7eb);gap:14px}
.ism-brand{display:flex;align-items:center;gap:10px;font-family:var(--font-display,Georgia,serif);font-weight:700;font-size:1.15rem;color:var(--color-primary,#111827)}
.ism-logo-mark.ism-logo-ascii{width:auto;max-width:100%;padding:0 9px;white-space:pre;font:700 14px monospace}
.ism-social-mark{display:inline-grid;place-items:center;min-width:1.8em;line-height:1.7em;border:1px solid;border-radius:7px;margin-right:.55em;padding:0 .23em;font:700 .83em/1.75 monospace}
.ism-credits{font-size:.8rem;padding:1em 0;overflow-wrap:anywhere}
.ism-credits a{color:inherit;text-decoration:underline}
.ism-logo{width:38px;height:38px;object-fit:cover;border-radius:10px}
.ism-logo-mark{width:36px;height:36px;border-radius:10px;background:var(--color-accent,#2563eb);color:#fff;display:grid;place-items:center;font-weight:700}
.ism-nav{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.ism-nav a{color:var(--color-text,#1f2937);text-decoration:none;font-size:.92rem;font-weight:500;display:inline-flex;align-items:center;min-height:24px;padding:3px 4px}
.ism-nav a.ism-buy{color:var(--color-accent,#2563eb);font-weight:600;gap:6px;padding:3px 8px 3px 4px;border-radius:8px}
.ism-buy svg{width:16px;height:16px;flex:none}
a.ism-buy:hover{text-decoration:underline;text-underline-offset:4px}
.ism-hero{background:var(--color-surface,#f8f9fa);border:1px solid var(--color-border,#e5e7eb);padding:42px 28px;border-radius:var(--radius-card,16px);display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:24px;align-items:center}
.ism-eyebrow{font-size:.78rem;text-transform:uppercase;letter-spacing:.09em;color:var(--color-accent,#2563eb);font-weight:700;margin-bottom:8px}
.ism-lead{font-size:1.08rem;color:var(--color-muted,#6b7280);max-width:52ch}
.ism-hero-media{margin:0;border-radius:var(--radius-card,14px);overflow:hidden}
.ism-hero-media img{width:100%;aspect-ratio:4/3;object-fit:contain}
.ism-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}
.ism-nav a.ism-btn,.ism-btn,.ism-btn-sm{display:inline-flex;align-items:center;justify-content:center;padding:var(--btn-pad,10px 18px);border-radius:var(--btn-radius,10px);background:var(--color-accent,#2563eb);color:var(--accent-text,#fff);text-decoration:none;font-weight:600;font-size:var(--btn-font-size,.94rem);border:0}
.ism-btn-sm{padding:var(--btn-sm-pad,7px 13px);font-size:var(--btn-sm-font-size,.86rem)}
@media (pointer:coarse){.ism-nav a,.ism-btn,.ism-btn-sm,.ism-btn-ghost{min-height:44px}}
.ism-btn-ghost{display:inline-flex;align-items:center;justify-content:center;padding:var(--btn-pad,10px 16px);border-radius:var(--btn-radius,10px);border:1px solid var(--color-border,#e5e7eb);color:var(--color-text,#1f2937);text-decoration:none;font-weight:500;font-size:var(--btn-font-size,.92rem);background:transparent}
.ism-grid{display:grid;grid-template-columns:repeat(var(--ism-grid-cols,${doc.breakpoints.desktop.columns}),minmax(0,1fr));gap:18px;margin-top:14px}
.ism-card{background:var(--color-surface,#f8f9fa);border:1px solid var(--color-border,#e5e7eb);border-radius:var(--radius-card,14px);overflow:hidden;display:flex;flex-direction:column}
.ism-card-media{aspect-ratio:4/3;background:var(--color-bg,#fff);overflow:hidden}
.ism-prod-img{width:100%;height:100%;object-fit:contain}
.ism-prod-ph,.ism-ph{width:100%;height:100%;min-height:150px;display:grid;place-items:center;padding:16px;text-align:center;color:var(--color-muted,#6b7280);background:var(--color-bg,#fff);font-weight:600}
.ism-card-body{padding:14px 16px;display:flex;flex-direction:column;gap:6px;flex:1}
.ism-card-cat{font-size:.75rem;text-transform:uppercase;letter-spacing:.06em;color:var(--color-muted,#6b7280)}
.ism-card-foot{margin-top:auto;padding-top:10px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ism-var-list{display:flex;flex-wrap:wrap;gap:6px}
.ism-chip{display:inline-block;font-size:.74rem;padding:3px 8px;border-radius:8px;border:1px solid var(--color-border,#e5e7eb);color:var(--color-muted,#6b7280);line-height:1.35}
.ism-chip-pickup{border-style:dashed}
.ism-video{border:1px solid var(--color-border,#e5e7eb);border-radius:10px;padding:8px 10px}
.ism-video summary{cursor:pointer;font-weight:600;color:var(--color-accent,#2563eb)}
.ism-video-player{width:100%;max-height:420px;display:block;border-radius:8px;background:#000}
.ism-video-desc{font-size:.85rem;color:var(--color-muted,#6b7280);margin:8px 0 0}
.ism-text-block,.ism-contact,.ism-faq{background:var(--color-surface,#f8f9fa);border:1px solid var(--color-border,#e5e7eb);border-radius:var(--radius-card,14px);padding:26px}
.ism-faq-item{border-top:1px solid var(--color-border,#e5e7eb);padding:10px 0}
.ism-faq-item summary{cursor:pointer;font-weight:600}
.ism-feature{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:22px;background:var(--color-surface,#f8f9fa);border:1px solid var(--color-border,#e5e7eb);border-radius:var(--radius-card,14px);padding:24px;align-items:center}
.ism-footer{border-top:1px solid var(--color-border,#e5e7eb);padding:22px 0 8px;font-size:.88rem}
.ism-muted{color:var(--color-muted,#6b7280)}
.ism-figure{margin:0}
.ism-figure img{border-radius:var(--radius-card,14px)}
.ism-figure figcaption{font-size:.82rem;color:var(--color-muted,#6b7280);margin-top:6px}
.ism-promo{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;padding:22px 26px;border-radius:var(--radius-card,16px);background:var(--color-surface,#f8f9fa);border:1px solid var(--color-border,#e5e7eb)}
.ism-promo-copy{flex:1 1 280px}
.ism-promo-badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:.72rem;font-weight:700;letter-spacing:.08em;background:var(--color-accent,#2563eb);color:var(--accent-text,#fff);margin-bottom:8px}
.ism-comp-stack{display:grid;gap:14px}
.ism-trust-grid,.ism-quotes-grid,.ism-spotlight-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.ism-trust-card,.ism-quote-card,.ism-spotlight-card{margin:0;padding:18px;border-radius:var(--radius-card,14px);background:var(--color-surface,#f8f9fa);border:1px solid var(--color-border,#e5e7eb)}
.ism-trust-kicker{display:block;font-size:.76rem;letter-spacing:.08em;color:var(--color-accent,#2563eb);margin-bottom:6px}
.ism-quote-card{font-style:italic;line-height:1.55}
.ism-spotlight-card{display:grid;gap:8px}
.ism-spotlight-head{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.ism-price{font-weight:700;color:var(--color-primary,#111827)}
@media (max-width:720px){
  .ism-page{max-width:${doc.breakpoints.mobile.container_max};padding:${doc.breakpoints.mobile.padding}}
  .ism-grid{grid-template-columns:repeat(${doc.breakpoints.mobile.columns},minmax(0,1fr))}
}
${storefrontCss(spec.theme)}
${templateArtCss(doc)}
${doc.template_css ? sanitizeSafeCss(doc.template_css, "template_css", 16000) : ""}
${frameworkCompiled.css}
${designCompiled.css}
@media (min-width:721px){${desktopRules.join("\n")}}
@media (max-width:720px){
  ${mobileRules.join("\n  ")}
}
${editorCss}
</style>${animCss ? `\n<style data-isymarket-anim>${animCss}</style>` : ""}
</head>
<body>
${designCompiled.html}
${bodyHtml}${renderCredits(bodyHtml, opts.credits ?? [])}
${frameworkCompiled.script}
${editorScript}
</body>
</html>`;
}
