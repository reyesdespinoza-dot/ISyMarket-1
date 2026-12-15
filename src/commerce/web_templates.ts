// Never import third-party markup or run a template's JavaScript. GitHub supplies
// license metadata only. The visual descriptions and destination hosts are ours.
const library = [
  ["business-casual", "theme", "Business Casual", "Portada cálida, fotos grandes y títulos de imprenta", "panaderia pan bakery cafeteria cafe restaurante comida vintage artesanal"],
  ["shop-homepage", "template", "Shop Homepage", "Vitrina de productos con precios y filtros visibles", "tienda tienda online shop ropa catalogo comercio productos discos"],
  ["shop-item", "template", "Shop Item", "Producto destacado a dos columnas y sugerencias debajo", "tienda shop catalogo producto joyeria"],
  ["agency", "theme", "Agency", "Portada a pantalla completa y galería de servicios", "negocio agencia servicios estudio eventos"],
  ["creative", "theme", "Creative", "Bloques de color y galería de fotos sin separación", "creativo moderno fotos flores arte panaderia"],
  ["freelancer", "theme", "Freelancer", "Ilustración central, color intenso y secciones redondeadas", "portafolio ilustracion creativo color infantil"],
  ["grayscale", "theme", "Grayscale", "Fotografía en blanco y negro con transiciones oscuras", "elegante oscuro minimalista musica vinilos discos"],
  ["landing-page", "theme", "Landing Page", "Fotos a todo lo ancho alternadas con textos breves", "servicios presentacion producto cafe restaurante comida"],
  ["stylish-portfolio", "theme", "Stylish Portfolio", "Mosaico editorial con títulos sobre las fotos", "portafolio fotos arte diseno moda"],
  ["one-page-wonder", "theme", "One Page Wonder", "Fotos circulares y formas superpuestas de colores vivos", "redondo curvas divertido juvenil panaderia musica"],
] as const;

const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function templateReferences(query: string, repos: unknown[] | null) {
  const words = new Set(fold(query).split(/[^a-z0-9]+/).filter(w => w.length > 2));
  const verified = new Set(repos?.flatMap((r: any) =>
    r?.owner?.login === "StartBootstrap" && !r.archived && !r.fork && r.license?.spdx_id === "MIT" ? [r.name] : []));
  return library.filter(([slug]) => !repos || verified.has("startbootstrap-" + slug))
    .map(([slug, kind, title, style, tags]) => {
      const keywords = fold(title + " " + tags + " " + style).split(/\W+/);
      return { slug, title, style, score: [...words].filter(w => keywords.includes(w)).length,
        preview: "https://startbootstrap.com/" + kind + "/" + slug,
        image: "https://assets.startbootstrap.com/img/meta/products/og/og-image-" + slug + ".png",
        source: "https://github.com/StartBootstrap/startbootstrap-" + slug,
        license: repos ? "MIT" : "Verificar licencia en la fuente" };
    }).sort((a,b) => b.score - a.score).slice(0,3);
}

let catalog: { expires: number; repos: unknown[] } | undefined;
export async function searchWebTemplates(query: string) {
  let repos = catalog && catalog.expires > Date.now() ? catalog.repos : null;
  if (!repos) {
    try {
      const r = await fetch("https://api.github.com/orgs/StartBootstrap/repos?per_page=100", {
        headers: { "User-Agent": "ISyMarket-Studio" }, redirect: "error", signal: AbortSignal.timeout(5000),
      });
      const items = r.ok ? await r.json() : null;
      if (Array.isArray(items)) {
        repos = items;
        catalog = { expires: Date.now() + 900_000, repos: items };
      }
    } catch { /* Keep saved references clearly labeled when GitHub is unavailable. */ }
  }
  return { provider: "Start Bootstrap", verified: !!repos, references: templateReferences(query.slice(0,120), repos),
    note: "Solo referencia visual. La licencia del código no cubre automáticamente las fotos ni las marcas." };
}
