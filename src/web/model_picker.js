// The native select remains the form's value. The popup adds grouped model names,
// reasoning levels and keyboard navigation without sending requests on selection.
const levels = {
  minimal: ["Mínimo", "Respuestas breves"],
  low: ["Bajo", "Cambios sencillos"],
  medium: ["Medio", "Equilibrio entre detalle y rapidez"],
  high: ["Alto", "Diseños con varias secciones"],
  xhigh: ["Muy alto", "Revisiones complejas"],
  max: ["Máximo", "Mayor profundidad y tiempo de espera"],
};
const icons = {
  model: "M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5",
  down: "m6 9 6 6 6-6",
  check: "m5 12 4 4L19 6",
  settings: "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 0 0-4 0",
};

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", icons[name]);
  svg.append(path);
  return svg;
}

export function installModelPicker({ h, state, options, labels, manage }) {
  const native = document.querySelector("#backend-select");
  const root = document.querySelector("#model-picker");
  const menu = h("div", { class: "mp-menu", id: "model-menu", role: "menu", hidden: true });
  const trigger = (id, kind) => h("button", {
    id, type: "button", class: "mp-trigger", "aria-haspopup": "menu",
    "aria-expanded": "false", "aria-controls": menu.id, onclick: () => open(kind),
  });
  const model = trigger("model-toggle", "model");
  const effort = trigger("effort-toggle", "effort");
  root.append(model, effort, menu);
  let owner = null;
  const current = () => options().find(o => o.value === native.value);
  function selectedEffort() {
    const choice = current();
    if (choice?.efforts?.includes(state.reasoningEffort)) return state.reasoningEffort;
    return choice?.defaultEffort;
  }
  function close(focus = false) {
    if (!owner) return;
    const previous = owner;
    previous.setAttribute("aria-expanded", "false");
    owner = null;
    menu.hidden = true;
    if (focus) previous.focus();
  }
  function signal(level) {
    const n = ["minimal", "low", "medium", "high", "xhigh", "max"].indexOf(level);
    return h("span", { class: "mp-signal", "aria-hidden": "true" },
      ...[1, 2, 3, 4, 5].map(i => h("i", { class: i <= Math.max(1, n) ? "lit" : "" })));
  }
  function render() {
    close();
    const opt = current();
    const title = opt?.short || opt?.label || native.selectedOptions[0]?.textContent || "Modelo";
    model.replaceChildren(icon("model"), h("span", {}, title), icon("down"));
    model.title = "Cambiar modelo · " + title;
    model.setAttribute("aria-label", model.title);
    effort.hidden = !opt?.efforts?.length;
    const level = selectedEffort();
    const name = levels[level]?.[0] || "Auto";
    effort.replaceChildren(signal(level), h("span", {}, name));
    effort.title = "Esfuerzo de razonamiento · " + name;
    effort.setAttribute("aria-label", effort.title);
  }
  function setBusy(busy) {
    if (busy) close();
    model.disabled = effort.disabled = busy;
  }
  function change(value, level) {
    close(true);
    native.value = value;
    state.reasoningEffort = level || "";
    native.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function open(kind) {
    const anchor = kind === "model" ? model : effort;
    if (owner === anchor) return close(true);
    close();
    owner = anchor;
    anchor.setAttribute("aria-expanded", "true");
    const item = (name, detail, checked, onChoose, glyph) => h("button", {
      type: "button", class: "mp-item", role: "menuitemradio",
      "aria-checked": String(checked), tabindex: "-1", onclick: onChoose,
    }, glyph, h("span", {}, name), detail && h("small", {}, detail), checked && icon("check"));
    const children = [];
    const opt = current();
    if (kind === "model") {
      let section;
      for (const option of options()) {
        const provider = option.value.split("::")[0];
        if (section !== provider) {
          section = provider;
          children.push(h("div", { class: "mp-section", role: "presentation" }, labels[provider] || provider));
        }
        children.push(item(option.label, option.detail, native.value === option.value,
          () => change(option.value, option.value === native.value ? state.reasoningEffort : "")));
      }
      children.push(h("button", { type: "button", role: "menuitem", tabindex: "-1", class: "mp-manage",
        onclick: () => { close(true); manage(); } }, icon("settings"), "Gestionar cuentas"));
    } else {
      children.push(h("div", { class: "mp-section", role: "presentation" }, "Esfuerzo de razonamiento"));
      for (const level of opt.efforts) {
        const [name, detail] = levels[level];
        children.push(item(name, detail, level === selectedEffort(),
          () => change(opt.explicit || native.value, level), signal(level)));
      }
    }
    menu.setAttribute("aria-label", kind === "model" ? "Modelos" : "Esfuerzo de razonamiento");
    menu.dataset.kind = kind;
    menu.replaceChildren(...children);
    menu.hidden = false;
    const chosen = menu.querySelector('[aria-checked="true"]') || menu.querySelector("button");
    chosen?.focus({ preventScroll: true });
    menu.scrollTop = 0;
    if (chosen && chosen.offsetTop + chosen.offsetHeight > menu.clientHeight - 6)
      menu.scrollTop = chosen.offsetTop - (menu.clientHeight - chosen.offsetHeight) / 2;
  }
  root.addEventListener("keydown", event => {
    if (event.key === "Escape" && owner) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!owner) return open(event.target === effort ? "effort" : "model");
      const items = [...menu.querySelectorAll("button")];
      const index = items.indexOf(document.activeElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  });
  document.addEventListener("pointerdown", e => { if (!root.contains(e.target)) close(); });
  root.addEventListener("focusout", e => { if (e.relatedTarget && !root.contains(e.relatedTarget)) close(); });
  return { render, setBusy };
}
