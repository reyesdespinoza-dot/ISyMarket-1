import { paperPrint, printKey } from "./escaparate.js";

import { shops } from "./galeria_datos.js";

// The first plate and its link work before the interactive bundle loads.
export function renderGallery(host, h, vitrina) {
  const [name,, theme] = shops[0];
  let closed = false, unmount, loading = false;
  async function activate(index, spatial = false) {
    if (loading || closed) return;
    loading = true;
    const buttons = host.querySelectorAll("button");
    buttons.forEach(button => { button.disabled = true; });
    host.setAttribute("aria-busy", "true");
    try {
      const { mountGallery } = await import("./colecciones.js");
      if (!closed) unmount = mountGallery(host, vitrina, index, spatial);
    } catch {
      loading = false;
      buttons.forEach(button => { button.disabled = false; });
      if (!closed && !host.querySelector("[role=status]")) {
        host.append(h("p", { role: "status" }, "No se pudo abrir la galería. Inténtalo de nuevo."));
      }
    } finally { host.removeAttribute("aria-busy"); }
  }
  const link = new URL("./facil.html?estilo=" + theme + "&arte=" + printKey(theme,name), import.meta.url);
  host.append(h("div", { class: "im-exhibit" },
    h("div", { class: "im-print" }, h("img", { class: "local-print", alt: "",
      src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(paperPrint(theme,name)) })),
    h("div", { class: "im-caption" },
      h("div", {}, h("span", { "aria-live": "polite" }, name),
        h("a", { href: link.href }, "Usar este estilo ", h("span", { "aria-hidden": "true" }, "↗"))),
      h("button", { type: "button", "aria-pressed": "false", onclick: () => activate(0,true) }, "Ver catálogo 3D")),
    h("div", { role: "group", "aria-label": "Tiendas de ejemplo", class: "im-choices" },
      ...shops.map(([, label],i) => h("button", { type: "button", "aria-pressed": String(i===0),
        onclick: () => activate(i) }, label)))));
  return () => { closed = true; unmount?.(); };
}
