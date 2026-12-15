type MarketCover = "mercado-local" | "mercado-futurista" | "mercado-moderna" | "mercado-antigua" | "mercado-clasica";
export const MARKET_COVER_ART: Readonly<Record<MarketCover, string>>;
export const STYLE_COVER_ART: "fachada-del-estilo";
export const COVER_ART: Readonly<Record<MarketCover | typeof STYLE_COVER_ART | "shop" | "coffee" | "garden" | "tacos" | "orbit", string>>;
export function marketCoverUrl(choice: string): string;
export function styleStorefrontPrint(style: string): string;
export function printKey(theme: string, subject?: string): string;
export function paperPrint(theme: string, subject?: string, choice?: string): string;
export function storefrontCss(theme: string): string;
