export interface StyleOption {
  id: string;
  label: string;
  desc: string;
  bg: string;
  surface: string;
  text: string;
}

export interface ColorPalette {
  id: string;
  label: string;
  hex: string;
}

export interface ButtonSizeSpec {
  label: string;
  pad: string;
  fontSize: string;
  radius: string;
  smPad: string;
  smFontSize: string;
}

export interface SampleProduct {
  name: string;
  price_cents: number;
  category: string;
  description: string;
  variants: Array<{ label: string; options: string[] }>;
  shippable: boolean;
}

export interface BusinessPreset {
  id: string;
  title: string;
  examples: string;
  defaultTheme: string;
  defaultAccent: string;
  tagline: string;
  about: string;
  faq: Array<{ q: string; a: string }>;
  sampleProducts: SampleProduct[];
}

export interface OnboardingTask {
  id: string;
  step: number;
  target: string;
  title: string;
  tip: string;
  done: boolean;
}

export declare const RESERVED_SLUGS: Set<string>;
export declare const STYLE_OPTIONS: StyleOption[];
export declare const COLOR_PALETTES: ColorPalette[];
export declare const BUTTON_SIZE_OPTIONS: Record<"sm" | "md" | "lg", ButtonSizeSpec>;
export declare const BUSINESS_PRESETS: BusinessPreset[];

export declare function getPresetById(id: string): BusinessPreset;
export declare function slugifyStoreName(name: string, fallbackSuffix?: string): string;
export declare function parsePriceToCents(raw: unknown): { ok: boolean; cents: number; error: string | null };
export declare function formatMxn(cents: number): string;
export declare function generateSku(name: string, index?: number, existingSkus?: string[]): string;
export declare function parseVariantsLine(text: string, label?: string): Array<{ label: string; options: string[] }>;
export declare function cleanWhatsAppDigits(raw: unknown): string;
export declare function buildWhatsAppShareUrl(storeName: string, storeUrl: string): string;

/* ---------- WhatsApp con lada y país ---------- */
export interface WhatsAppCountry {
  id: string;
  label: string;
  cc: string;
  localLens: number[];
  example: string;
}
export declare const EMAIL_DOMAINS: string[];
export declare const WHATSAPP_COUNTRIES: WhatsAppCountry[];
export declare const WHATSAPP_DEFAULT_COUNTRY: string;
export declare function whatsappCountry(id: unknown): WhatsAppCountry;
export declare function whatsappFullNumber(raw: unknown, countryId: unknown): string;
export declare function splitWhatsAppNumber(raw: unknown, countryId: unknown): { country: string; local: string };
export declare function normalizeOfferKind(kind: unknown): "product" | "service";
export declare function conditionLabel(id: unknown): "Nuevo" | "Usado";
export declare function parseStockAmount(raw: unknown): { ok: boolean; amount: number | null; error: string | null };
export declare function isHeicFile(fileLike?: { name?: string; type?: string } | null): boolean;
export declare function clampPhotoFraming(value: unknown): { zoom: number; x: number; y: number };
export declare function defaultPhotoFraming(): { zoom: number; x: number; y: number };
export declare const PRODUCT_CONDITIONS: Array<{ id: "nuevo" | "usado"; label: "Nuevo" | "Usado" }>;

/* ---------- Recorte real de Perfil (puro, sin DOM) ---------- */
export declare const CROP_ZOOM_MAX: number;
export interface CropGeometry {
  frameW: number;
  frameH: number;
  imgW: number;
  imgH: number;
  zoom?: number;
  tx?: number;
  ty?: number;
}
export declare function clampCropZoom(raw: unknown): number;
export declare function cropCoverScale(frameW: number, frameH: number, imgW: number, imgH: number): number;
export declare function clampCropPan(g: CropGeometry): { tx: number; ty: number };
export declare function fitPhoto(frameW: number, frameH: number, imgW: number, imgH: number): { dispW: number; dispH: number; left: number; top: number };
export declare function cropDisplayMetrics(g: CropGeometry): {
  scale: number;
  dispW: number;
  dispH: number;
  left: number;
  top: number;
  tx: number;
  ty: number;
};
export declare function cropZoomAbout(g: CropGeometry, nextZoom: unknown): { zoom: number; tx: number; ty: number };
export declare function cropSourceRect(g: CropGeometry): { x: number; y: number; w: number; h: number };
export declare function suggestProfileCrop(args: {
  frameW: unknown;
  frameH: unknown;
  imgW: unknown;
  imgH: unknown;
  bounds?: { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | null;
  margin?: unknown;
}): { zoom: number; tx: number; ty: number; fitsFully: boolean; capped: boolean; snapped: boolean };

/* ---------- Perfil: hidratación y guardián del catálogo ---------- */
export declare function splitContactAddress(merged: unknown): { address: string; hours: string };

/* ---------- Horario del negocio (editor por días, tipo Google My Business) ---------- */
export interface HoursDay {
  status: "hours" | "closed" | "24h";
  open: string;
  close: string;
  open2: string;
  close2: string;
}
export interface SpecialDate {
  month: number;
  day: number;
  status: "hours" | "closed" | "24h";
  open?: string;
  close?: string;
}
export interface BusinessHoursPlan {
  days: HoursDay[];
  special: SpecialDate[];
}
export declare const WEEKDAY_LABELS: string[];
export declare const MONTHS_SHORT: string[];
export declare function parseBusinessHours(text: unknown): BusinessHoursPlan | null;
export declare function emptyBusinessHours(): BusinessHoursPlan;
export declare function formatBusinessHours(schedule: unknown): string;
export declare function daysInMonth(month: unknown): number;
/** Fusión «dirección · horario» respetando el tope real del servidor (160). */
export declare function mergeContactAddress(address: unknown, hours: unknown, limit?: number): string;

/* ---------- Alertas por fechas especiales (festivos fijos de México) ----- */
export interface HolidayMx {
  month: number;
  day: number;
  name: string;
}
export interface HolidayAlert {
  month: number;
  day: number;
  year: number;
  iso: string;
  name: string;
  daysUntil: number;
  isReminder: boolean;
}
export declare const HOLIDAYS_MX: HolidayMx[];
export declare const HOLIDAY_ALERT_WINDOW_DAYS: number;
export declare function holidayDaysUntil(month: number, day: number, today?: Date): number | null;
export declare function pickHolidayAlert(args?: {
  special?: SpecialDate[];
  answeredNormal?: string[];
  reminderDone?: string[];
  today?: Date;
}): HolidayAlert | null;
export declare function holidayShortLabel(holiday: HolidayAlert | HolidayMx | null): string;
export declare function holidayCountdownText(daysUntil: number): string;
export declare function profileHeroFromDocument(doc: unknown): { coverUrl: string; promo: string };
export declare function productsSyncFingerprint(products: unknown): string;
export declare const FIXTURE_PAYOUT: Readonly<{ clabe: string; holder: string; label: string }>;
export declare function validDeliveryZones(zones: unknown): { kind: "postal" | "address"; center: string; radius_km?: number }[];

export declare function computePublishChecklist(draft: Record<string, unknown>): {
  items: Array<{ id: string; label: string; done: boolean; required: boolean; step: number }>;
  requiredDone: number;
  totalRequired: number;
  canPublish: boolean;
};
export declare function computeOnboardingTasks(
  draft: Record<string, unknown>,
  meta?: { presetTouched?: boolean; styleTouched?: boolean; published?: boolean },
): {
  tasks: OnboardingTask[];
  completedCount: number;
  totalCount: number;
  percent: number;
  allDone: boolean;
  nextTask: OnboardingTask | null;
};
export declare function applyProposedActionsToDraft(
  draft: Record<string, unknown>,
  actions?: Array<Record<string, unknown>>,
): {
  nextDraft: Record<string, any>;
  applied: string[];
  docTokens: Record<string, string>;
};
export declare function renderLocalPreviewHtml(draft: Record<string, unknown>, publishedSlug?: string | null): string;
export declare function encodeQrMatrix(text: string): Uint8Array[];
export declare function renderQrSvg(text: string, opts?: { size?: number; fg?: string; bg?: string; quiet?: number }): string;
export declare function validateClabe(raw: string): {
  empty: boolean;
  valid: boolean;
  normalized: string;
  last4: string;
  error: string;
};
export declare function parseOpenFoodFactsProduct(raw: Record<string, unknown> | null | undefined): {
  name: string;
  category: string;
  description: string;
  image_url: string;
  barcode: string;
} | null;
