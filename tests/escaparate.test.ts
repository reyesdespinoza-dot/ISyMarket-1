import { expect, test } from "bun:test";
import { applyOps, compileDocumentToHtml, migrateSpecToDocument } from "../src/commerce/document";
import { validateSpec, type SiteSpec } from "../src/commerce/sitegen";
import { renderLocalPreviewHtml } from "../src/web/facil_logic.js";
import { MARKET_COVER_ART, marketCoverUrl, paperPrint, styleStorefrontPrint } from "../src/web/escaparate.js";

const products = [{ sku: "A", name: "Especial", category: "", description: "", price_cents: 2400, image_url: "" }];
for (const theme of ["clean-commerce", "editorial-luxury", "technical-dark"] as const) {
  test("Modo Fácil y Studio comparten ilustración y precios con " + theme, () => {
    const spec: SiteSpec = { name: "Mi negocio", tagline: "Local", about: "", theme, accent: "#145853",
      contact: { phone: "", whatsapp: "", address: "", email: "" }, faq: [] };
    const html = compileDocumentToHtml(migrateSpecToDocument(spec), spec, products, "/tienda/local");
    const preview = renderLocalPreviewHtml({ ...spec, products });
    for (const page of [html, preview]) {
      expect(page).toContain(paperPrint(theme));
      expect(page).toContain("Especial");
      expect(page).toContain("24");
      expect(page).toContain('class="menu-index"');
      expect(page).not.toContain("colecciones.js");
    }
    expect(html).toContain('href="/tienda/local"');
  });
}
test("Las fotos propias tienen preferencia y los nombres solo seleccionan arte fijo", () => {
  const preview = renderLocalPreviewHtml({name:"Tacos",cover_url:"https://example.com/local.jpg"});
  expect(preview).toContain('src="https://example.com/local.jpg"');
  expect(preview).not.toContain('class="print-cover"');
  expect(paperPrint("clean-commerce","Tacos de la plaza")).toEqual(paperPrint("clean-commerce","Tacos"));
  expect(new Set(["clean-commerce","editorial-luxury","technical-dark"].map(t=>paperPrint(t))).size).toBe(3);
});

test("Cambiar el dibujo no cambia la plantilla y quitar una foto recupera la portada", () => {
  const spec = validateSpec({ name: "La esquina", theme: "technical-dark", cover_art: "tacos" });
  const doc = migrateSpecToDocument(spec);
  const art = paperPrint(spec.theme, "Tacos");
  expect(renderLocalPreviewHtml({ ...spec, products })).toContain(art);
  const compile = (d: typeof doc) => compileDocumentToHtml(d, spec, products, "/tienda/local");
  expect(compile(doc)).toContain(art);
  const withPhoto = applyOps(doc, [{ op:"node.set_asset", node_id:"hero_main", role:"hero", url:"https://example.com/pan.jpg" }]).next;
  expect(compile(withPhoto)).toContain('src="https://example.com/pan.jpg"');
  expect(compile(withPhoto)).not.toContain(art);
  const removed = applyOps(withPhoto, [{ op:"node.set_asset", node_id:"hero_main", role:"hero", url:"" }]).next;
  expect(compile(removed)).toContain(art);
  expect(compile({ ...doc, template_id:"custom-layout" })).not.toContain('class="print-cover"');
});
test("La API acepta únicamente ilustraciones del catálogo local", () => {
  expect(() => validateSpec({ name:"Local", cover_art:"otra" })).toThrow("cover_art");
  expect(validateSpec({ name:"Local", cover_art:"" }).cover_art).toBeUndefined();
});

test("Las cinco tarjetas usan la misma portada que la vista previa", () => {
  const covers = Object.keys(MARKET_COVER_ART).map(cover_art => {
    const cover = marketCoverUrl(cover_art);
    expect(cover).toStartWith("data:image/svg+xml;charset=utf-8,");
    expect(renderLocalPreviewHtml({ name: "La esquina", cover_art })).toContain('src="' + cover + '"');
    return cover;
  });
  expect(new Set(covers).size).toBe(5);
  expect(decodeURIComponent(covers[0]!.split(",")[1]!)).toBe(styleStorefrontPrint("clean-commerce"));
});
