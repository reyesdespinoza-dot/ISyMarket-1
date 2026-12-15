import { hasConsent } from "./avisos.js";

const LOCAL = "http://127.0.0.1:18837";
const DEMO = "http://127.0.0.1:18836";
const STEPS = [
  ["Studio", "M6 7h36v25H6z M18 40h12m-6-8v8M12 14l6 5-6 5m11 0h10"],
  ["ChatGPT", "M21 33l-8 6v-8Q5 28 5 19C5 9 14 5 24 5s19 4 19 14-9 14-19 14z M15 19h1m7 0h1m7 0h1"],
  ["Tu token", "M26 22a11 11 0 1 0-5-5L5 33v9h9v-6h6v-5z M32 13h1"],
  ["Herramientas", "M14 5v10M30 5v10M8 15h28v7q0 12-14 12T8 22z M22 34v8h14"],
];
const START = "bun install --frozen-lockfile\nbash scripts/studio-codia.sh";
const ISYMCP = "git clone https://github.com/DannyBaanks/ISyMCP.git\ncd ISyMCP\nbun install --frozen-lockfile\nbun link\nisymcp doctor";

function drawing(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(svg.namespaceURI, "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

export function installCodiaSetup({ state, h, api, isPagesDemo, ensureClientAccount, refreshBackends, renderBackends, renderAll, save, toast, openChat }) {
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./codia_setup.css", import.meta.url).href }));
  const connected = () => state.backends.some(b => b.id === "codia");
  const button = (label, onclick, primary = false) =>
    h("button", { type: "button", class: primary ? "primary-btn" : "pill-btn", onclick }, label);
  const link = (label, href) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, label);
  const text = (...nodes) => h("p", {}, ...nodes);
  const title = h("h2", { id: "codia-title" });
  const nav = h("nav", { "aria-label": "Pasos para conectar CoDiA" });
  const panel = h("section", { "aria-labelledby": "codia-title" });
  const note = h("p", { role: "status", class: "cd-note" });
  const footer = h("footer");
  const dialog = h("dialog", { id: "codia-dialog", "aria-labelledby": "codia-title" },
    h("header", {}, h("strong", {}, "CoDiA Diseñador"), button("Cerrar", () => dialog.close())),
    nav, title, panel, note, footer);
  document.body.append(dialog);
  let busy = false;
  let linkTimer;
  const local = () => !isPagesDemo && Array.isArray(state.config.codia_local);
  const providers = {
    codex: ["ChatGPT", "Codex", "https://developers.openai.com/codex/cli/"],
    claude: ["Claude", "Claude Code", "https://code.claude.com/docs/es/quickstart"],
    grok: ["Grok", "Grok CLI", "https://grok.com/build"],
    agy: ["Google", "Antigravity", "https://antigravity.google"],
  };
  // A queue contains provider names only. The native clients own every login.
  let queue = null;
  function advance() {
    clearTimeout(linkTimer);
    queue = queue.filter(p => !state.backends.some(b => b.id === "personal-" + p));
    sessionStorage.setItem("ism.jury.queue", queue.join(","));
    if (!queue.length) {
      sessionStorage.setItem("ism.jury.step","1");
      location.replace("/setup");
      return;
    }
    const provider = queue[0];
    const [name,client] = providers[provider];
    title.textContent = "Conecta " + name;
    nav.replaceChildren();
    inform("");
    const hint = provider === "codex" ? "Elige Iniciar sesión con ChatGPT. Si usas Google, selecciona Continuar con Google y tu cuenta habitual."
      : provider === "agy" ? "Abre el enlace de Antigravity y elige tu cuenta de Google."
      : "Usa el método de acceso que elegiste al crear tu cuenta de " + name + ".";
    panel.replaceChildren(text(queue.length === 1 ? "Queda una autorización." : "Quedan " + queue.length + " autorizaciones."),
      text(hint), text("Confirma el código en la terminal. " + client + " gestiona el acceso. Las otras integraciones se autorizan por separado."));
    footer.replaceChildren(button("Omitir", () => { queue.shift(); advance(); }),
      button("Conectar " + name, () => perform(() => pair(provider)), true));
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  let popup;
  let transfer;
  const inform = (message, error = false) => {
    note.textContent = message;
    note.classList.toggle("cd-error", error);
  };
  dialog.addEventListener("close", () => {
    clearTimeout(linkTimer);
    panel.replaceChildren();
    inform("");
    if (queue) location.replace("/setup");
  });
  function command(value) {
    const code = h("code", {}, value);
    return h("div", { class: "cd-command" }, code, button("Copiar", async () => {
      try {
        await navigator.clipboard.writeText(value);
        inform("Comandos copiados. Revísalos antes de ejecutarlos.");
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        inform("Copia la selección con Ctrl+C o Cmd+C.");
      }
    }));
  }
  async function perform(action) {
    if (busy) return;
    busy = true;
    dialog.setAttribute("aria-busy", "true");
    dialog.querySelectorAll("button").forEach(b => b.disabled = true);
    try { await action(); }
    catch (err) { inform(err.message || "No se pudo completar el paso.", true); }
    finally {
      busy = false;
      dialog.removeAttribute("aria-busy");
      dialog.querySelectorAll("button").forEach(b => b.disabled = false);
    }
  }
  function accounts() {
    clearTimeout(linkTimer);
    inform("");
    nav.replaceChildren();
    title.textContent = "Elige tu cuenta";
    panel.replaceChildren(text("Usa tu plan con el cliente oficial instalado en esta computadora. Cada proveedor decide el acceso y los límites de uso."));
    for (const { provider, installed } of state.config.codia_local) {
      const [name, client, url] = providers[provider];
      const id = "personal-" + provider;
      const linked = state.backends.some(b => b.id === id);
      const selected = state.selectedBackend.split("::")[0] === id;
      const use = () => {
        if (!selected) state.selectedBackend = id;
        save();
        renderBackendsAndClose();
      };
      const unlink = button("Desvincular", () => perform(async () => {
        await api("POST", "/v1/codia/local/unlink", { provider });
        await refreshBackends();
        save();
        renderAll();
        accounts();
        inform("Studio dejó de usar esa cuenta. La sesión del cliente oficial sigue en esta computadora.");
      }));
      const action = !installed ? link("Instalar", url) : linked ? button(selected ? "Continuar" : "Usar", use, selected)
        : button("Conectar", () => perform(() => pair(provider)));
      const label = linked ? (selected ? "En uso" : "Vinculada") : installed ? "Disponible" : "Sin instalar";
      panel.append(h("div", { class: "cd-client", "data-provider": provider },
        h("div", {}, h("strong", {}, name), h("small", {}, client, " · ", label)),
        h("div", { class: "cd-controls" }, action, linked && unlink)));
    }
    panel.append(text("Al enviar, el modelo recibe tu petición y los datos del borrador que consulte. Puedes compartir la memoria de la tienda desde el chat. Solo tú publicas."));
    footer.replaceChildren(state.config.codia_workspace || state.codiaAvailable
      ? button("Workspace Agents", () => show(connected() ? 2 : 1)) : h("span"), button("Listo", renderBackendsAndClose));
    dialog.scrollTop = 0;
  }
  function renderBackendsAndClose() {
    renderBackends();
    renderAll();
    dialog.close();
    openChat();
  }
  async function pair(provider) {
    await ensureClientAccount();
    const { profile, terminal } = await api("POST", "/v1/codia/local/pair", { provider });
    if (!dialog.open || !/^[0-9a-f]{32}$/.test(profile)) return;
    const [name, client] = providers[provider];
    title.textContent = "Conecta " + name;
    panel.replaceChildren(
      text((state.config.jury ? (terminal ? "Regresa a la terminal donde iniciaste el asistente. " : "Ejecuta el comando de abajo en otra terminal. ") : "") + "Verifica que la terminal muestre @" + state.account.handle + ". Escribe este código en la terminal de CoDiA."),
      h("strong", { class: "cd-pin" }, profile.slice(-6).toUpperCase()),
      h("details", { open: !terminal }, h("summary", {}, terminal ? "¿No se abrió la terminal?" : "Abre una terminal"),
        text("Ejecuta este comando desde la carpeta de ISyMarket. El vínculo vence en 10 minutos."),
        command((state.config.jury ? "python3 wizard login " : "bun --no-env-file run scripts/codia-login.ts ") + profile)),
      text("Completa el inicio de sesión en " + client + " con tu cuenta personal. Vuelve aquí cuando termines. Studio no recibe tu contraseña."));
    const until = Date.now() + 600_000;
    const back = () => perform(async () => {
      await api("POST", "/v1/codia/local/unlink", { provider });
      await refreshBackends();
      if (queue) {
        advance();
        if (terminal) inform("Si la terminal aún espera un código, pulsa Intro allí antes de volver a empezar.");
      } else accounts();
    });
    let checking = false;
    const pin = panel.querySelector(".cd-pin");
    const check = async () => {
      if (checking || !pin.isConnected || !dialog.open) return;
      checking = true;
      clearTimeout(linkTimer);
      try {
        // The next provider needs the same terminal. Wait for the previous client to release it.
        if (terminal && state.config.jury && (await api("GET", "/setup/status", undefined, null)).busy) {
          if (pin.isConnected && dialog.open && Date.now() < until) linkTimer = setTimeout(check, 1500);
          else if (pin.isConnected) inform("El vínculo caducó. Vuelve a empezar.", true);
          return;
        }
        const r = await api("GET", "/v1/agent/backends");
        if (!pin.isConnected || !dialog.open) return;
        const id = "personal-" + provider;
        if (r.backends?.some(b => b.id === id)) {
          state.selectedBackend = id;
          await refreshBackends();
          save();
          if (!pin.isConnected || !dialog.open) return;
          renderAll();
          if (queue) return advance();
          accounts();
          inform(name + " está vinculado. Pulsa Continuar para diseñar tu tienda.");
          return;
        }
        if (terminal && state.config.jury) {
          panel.querySelector("details").open = true;
          inform("El cliente terminó sin confirmar el acceso. Revisa la terminal. Pulsa Cancelar para pedir un código nuevo.", true);
          return;
        }
      } catch { inform("No se pudo comprobar el acceso. Volveremos a intentarlo.", true); }
      finally { checking = false; }
      if (Date.now() < until && pin.isConnected && dialog.open) linkTimer = setTimeout(check, 3000);
      else if (pin.isConnected) inform("El vínculo caducó. Vuelve a empezar.", true);
    };
    footer.replaceChildren(button("Cancelar", back), button("Comprobar ahora", check, true));
    inform("Esperando al cliente oficial…");
    linkTimer = setTimeout(check, 3000);
  }
  function show(index) {
    clearTimeout(linkTimer);
    inform("");
    nav.replaceChildren(...STEPS.map(([label, path], i) =>
      h("button", { type: "button", "aria-current": i === index ? "step" : null, onclick: () => show(i) },
        drawing(path), h("span", {}, (i + 1) + ". " + label))));
    panel.replaceChildren();
    footer.replaceChildren(index ? button("Atrás", () => show(index - 1)) : h("span"),
      index === 3 ? button("Terminar", () => dialog.close(), true) : button(index === 2 ? "Ver herramientas" : "Continuar", () => show(index + 1)));
    if (local()) footer.prepend(button("Mis cuentas", accounts));
    if (index === 0) {
      title.textContent = isPagesDemo ? "Lleva tu tienda a Studio" : "Prepara tu sesión de Studio";
      if (isPagesDemo) {
        panel.append(text("Esta demo guarda la tienda en el navegador. Abre el servidor local para conectar tu cuenta sin entregar tu token a la demo."));
        if (state.activeSite && location.origin === DEMO) {
          panel.append(text("Puedes copiar «", state.activeSite.spec.name, "» como borrador local. Se incluyen el nombre, el estilo base y el catálogo básico. Se excluyen los ajustes del lienzo, fotos, contactos, pedidos y datos de cobro."),
            button("Copiar borrador a Studio local", sendDraft, true));
        } else panel.append(link("Abrir Studio local", LOCAL + "/studio?conectar=1"));
      } else {
        panel.append(text(state.account ? "Sesión activa de @" + state.account.handle + ". El acceso a CoDiA se guarda solo para esta sesión." :
          "Al probar tu token se creará una cuenta de prueba en este servidor si aún no tienes una sesión abierta."));
      }
      panel.append(h("details", { open: isPagesDemo && location.origin !== DEMO },
        h("summary", {}, "Instalar o iniciar el servidor"),
        text("Desde la carpeta de ISyMarket con ", link("Bun", "https://bun.sh/"), " instalado, ejecuta estos comandos. En Studio local puedes conectar ChatGPT, Claude Code, Grok o Antigravity. Workspace Agents requiere configurar el canal API por separado."),
        command(START), text("Mantén la terminal abierta y entra en ", link("Studio local", LOCAL + "/studio?conectar=1"), ".")));
    } else if (index === 1) {
      title.textContent = "Crea tu token en ChatGPT";
      panel.append(h("ol", {},
        h("li", {}, "En tu espacio de ChatGPT, abre Administración → Tokens de acceso."),
        h("li", {}, "Elige Crear token y selecciona el permiso ", h("strong", {}, "Workspace Agents"), "."),
        h("li", {}, "Copia el valor una sola vez y pégalo en el siguiente paso.")),
        text("Necesitas acceso al agente publicado. Si falta la opción, pide a tu administrador que habilite los tokens personales."),
        link("Ver las instrucciones oficiales", "https://learn.chatgpt.com/workspace-agents/authentication"));
    } else if (index === 2) {
      title.textContent = connected() ? "Tu cuenta está conectada" : "Conecta tu cuenta";
      if (isPagesDemo || !window.isSecureContext || (state.account && !state.codiaAvailable)) {
        panel.append(text(isPagesDemo ? "El token solo se introduce en Studio con servidor." :
          "Hace falta un servidor local o HTTPS con el canal API configurado."), button("Volver a la instalación", () => show(0)));
        return;
      }
      const field = h("input", { id: "cd-token", type: "password", autocomplete: "off", spellcheck: "false",
        autocapitalize: "none", maxlength: 4096, placeholder: "Pega aquí tu token personal", "aria-describedby": "cd-privacy" });
      const submit = button("Probar y guardar", () => perform(async () => {
        const token = field.value.trim();
        field.value = "";
        if (!token) return inform("Pega tu token de Workspace Agents.", true);
        inform("Probando la conexión con ChatGPT…");
        await ensureClientAccount();
        if (!state.codiaAvailable) throw new Error("Configura primero el ID de canal en este servidor.");
        await api("POST", "/v1/codia/connect", { token });
        state.selectedBackend = "codia";
        await refreshBackends();
        if (!connected()) throw new Error("No se pudo comprobar la conexión guardada. Recarga Studio.");
        save();
        renderAll();
        show(3);
        inform("ChatGPT aceptó la prueba. Tu token se guardó cifrado.");
      }), true);
      field.addEventListener("keydown", e => { if (e.key === "Enter") submit.click(); });
      panel.append(h("label", { for: "cd-token" }, connected() ? "Sustituir el token personal" : "Token de Workspace Agents"),
        field, h("p", { id: "cd-privacy" }, "La prueba envía un mensaje sin datos de la tienda y puede usar créditos del espacio. El servidor guarda tu token cifrado para esta sesión. No lo pegues en el chat."), submit);
      if (connected()) panel.append(button("Desconectar", () => perform(async () => {
        await api("POST", "/v1/codia/disconnect", {});
        state.selectedBackend = "";
        await refreshBackends();
        save();
        renderAll();
        show(2);
        inform("Token retirado de esta sesión. Puedes revocarlo también en ChatGPT.");
      })));
    } else {
      title.textContent = "Comprueba el acceso a tu tienda";
      panel.append(text(connected() ? "Canal de ChatGPT conectado. " : "El canal de ChatGPT aún no está conectado. ",
        "El agente necesita acceso independiente a las herramientas de ISyMarket Commerce."),
        h("details", { open: true }, h("summary", {}, "Conectar el catálogo"),
          text("En las aplicaciones del agente, usa una conexión autorizada de tu negocio al servidor HTTPS de ISyMarket en ",
            h("code", {}, "/mcp/commerce"), ". ChatGPT no puede abrir tu 127.0.0.1. Solicita a quien administra el servidor la URL y el acceso limitado a tu negocio."),
          text("En Vista previa del agente, prueba esta consulta de solo lectura."),
          command("Usa site_get y document_get" + (state.activeSite && !isPagesDemo ? " con site_id " + state.activeSite.id : "") +
            ". Dime el nombre de la tienda y la revisión del borrador. Si no tienes acceso, dilo. No modifiques nada.")),
        h("details", {}, h("summary", {}, "Instalar ISyMCP · opcional"),
          text("ISyMCP ofrece herramientas adicionales del equipo. Instálalo en otra carpeta si las necesitas. Revisa los permisos y evita dar acceso a la terminal al diseñador."),
          command(ISYMCP), link("Guía de ISyMCP", "https://github.com/DannyBaanks/ISyMCP/blob/main/GUIA.md")));
    }
    dialog.scrollTop = 0;
  }
  function open(index = connected() ? 2 : 0) {
    if (local()) accounts();
    else show(index);
    if (!dialog.open) dialog.showModal();
  }
  // Only the paired loopback demos can exchange a draft. Never send credentials or customer records.
  function sendDraft() {
    const { id, spec, products } = state.activeSite;
    transfer = {
      type: "ism.draft", id,
      spec: { name: spec.name, tagline: spec.tagline, about: spec.about, theme: spec.theme, accent: spec.accent },
      products: (products || []).map(({ sku, name, price_cents, category, description, shippable, variants }) =>
        ({ sku, name, price_cents, category, description, shippable, variants })),
    };
    popup = window.open(LOCAL + "/studio?importar=1", "_blank");
    if (!popup) return inform("Permite abrir la pestaña de Studio local y vuelve a intentarlo.", true);
    inform("Confirma la copia en la nueva pestaña. Si no se abre, inicia el servidor local.");
  }
  async function receiveDraft(data) {
    open(0);
    title.textContent = "Importar borrador";
    const { name, tagline, about, theme, accent } = data.spec;
    const products = data.products;
    const target = "ism.import." + String(data.id);
    let siteId = localStorage.getItem(target);
    const known = state.sites.some(s => s.id === siteId);
    if (!known) siteId = null;
    const finish = () => location.replace("/studio?desde=facil&site=" + encodeURIComponent(siteId) + "&conectar=1");
    panel.replaceChildren(
      text("«", name, "» · ", String(products.length), " productos"),
      text(known ? "Ya hay una copia en tu cuenta. Puedes abrirla sin reemplazar los cambios." :
        "Se creará un borrador nuevo en este servidor. Conservarás la tienda de prueba en tu navegador."),
      button(known ? "Abrir mi borrador" : "Crear borrador local", () => perform(async () => {
        if (known) return finish();
        const account = await ensureClientAccount();
        if (!siteId) {
          const site = await api("POST", "/v1/sites", { name, tagline, about, theme, accent,
            provider_id: account.providerId, slug: "tienda-" + crypto.randomUUID().slice(0, 12) });
          siteId = site.id;
        }
        if (products.length) await api("POST", "/v1/sites/" + siteId + "/products", { products });
        localStorage.setItem(target, siteId);
        await api("POST", "/v1/sites/" + siteId + "/versions", {});
        finish();
      }), true));
    footer.replaceChildren();
  }
  function ready() {
    const query = new URLSearchParams(location.search);
    if (isPagesDemo && location.origin === DEMO) {
      window.addEventListener("message", e => {
        if (e.origin !== LOCAL || !popup || e.source !== popup || e.data !== "ism.ready" || !transfer) return;
        popup.postMessage(transfer, LOCAL);
        transfer = null;
      });
    }
    if (!query.has("conectar") && !query.has("importar")) return;
    function start() {
      if (state.config.jury && local() && query.get("jurado") === "1") {
        const saved = (sessionStorage.getItem("ism.jury.queue") || "").split(",");
        queue = [...new Set(saved.filter(p => Object.hasOwn(providers,p) &&
          state.config.codia_local.some(c => c.provider === p && c.installed)))];
        return advance();
      }
      if (location.origin === LOCAL && query.has("importar") && window.opener) {
        const sender = window.opener;
        const receive = e => {
          if (e.origin !== DEMO || e.source !== sender || e.data?.type !== "ism.draft" ||
              !e.data.spec?.name || !Array.isArray(e.data.products)) return;
          window.removeEventListener("message", receive);
          window.opener = null;
          receiveDraft(e.data);
        };
        window.addEventListener("message", receive);
        sender.postMessage("ism.ready", DEMO);
      } else open(connected() ? 3 : 1);
      const url = new URL(location.href);
      url.searchParams.delete("conectar");
      url.searchParams.delete("importar");
      history.replaceState(null, "", url);
    }
    if (hasConsent()) start();
    else {
      const observer = new MutationObserver(() => {
        if (document.getElementById("consent-layer") || !hasConsent()) return;
        observer.disconnect();
        start();
      });
      observer.observe(document.body, { childList: true });
    }
  }
  return { open, ready };
}
