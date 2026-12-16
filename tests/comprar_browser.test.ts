import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { harness } from "./helpers";

/*
 * Comprar (móvil 390 px) — navegación interna del recorrido de dos pasos:
 *   · «Comprar» es SIEMPRE #comprar. Una visita directa con dirección heredada
 *     (#/comprar/servicios/Imprenta) termina en el paso 1 (elegir tipo):
 *     sin estado de pestaña no hay nada que restaurar.
 *   · De una tienda (/tienda/<slug>, página completa) «Atrás» regresa a #comprar
 *     del MISMO origen y RESTAURA la última lista filtrada de esta pestaña
 *     (tipo + categoría + consulta del filtro por nombre): el recorrido es
 *     estado interno por pestaña, nunca URL.
 *   · Cadena «Atrás»: categoría → lista del tipo → elegir tipo → inicio.
 *     «Menú» abre siempre el inicio.
 *   · Clasificación visible: cada tienda sólo en el tipo que publicó, con sus
 *     categorías reales; una tienda PUBLISHED sin catálogo (types: []) no
 *     aparece en NINGUNA lista ni aporta categorías.
 *   · Filtro por nombre (segundo test): en vivo por tecla, insensible a
 *     acentos/mayúsculas, compone con tipo y categoría (filtra DENTRO de lo
 *     ya filtrado), vacío = lista completa, estado vacío de una línea y
 *     restauración al volver de una tienda o de Menú.
 */

const SECRET = "whsec_" + Buffer.from("isymarket-test-secret-0123456789").toString("base64");
const CHROME = process.env.CHROME || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome");
const OUT = process.env.COMPRAR_SHOTS_DIR || "data/browser/comprar";

async function publishStore(h: Awaited<ReturnType<typeof harness>>, handle: string, name: string, slug: string, products: unknown[]) {
  const merchant = await h.user(handle);
  const prov = await merchant.call("POST", "/v1/providers", { kind: "HUMAN", display_name: name, capabilities: ["demo"] });
  const site = await merchant.call("POST", "/v1/sites", {
    provider_id: prov.json.id, slug, name,
    tagline: "Tienda ficticia del QA de Comprar", about: "Sólo para pruebas.",
    theme: "clean-commerce", accent: "#e85d04",
    contact: { whatsapp: "5512345678", email: "demo@example.mx", address: "Calle 5 #12" },
  });
  expect(site.status).toBe(201);
  if (products.length) {
    const pr = await merchant.call("POST", `/v1/sites/${site.json.id}/products`, { products });
    expect(pr.status).toBe(201);
  }
  expect((await merchant.call("POST", `/v1/sites/${site.json.id}/publish`)).status).toBe(201);
  return slug;
}

test("Comprar en móvil: dos pasos, tienda vacía en ninguna lista, «Atrás» categoría→tipo→elegir→inicio y retorno a la lista filtrada", async () => {
  const h = harness({
    mode: "fixture", client: new FixturePeyClient(), webhookSecret: SECRET, accountOwnerHandle: null,
    platformAuthorized: false, qrExpirationS: 900,
  }, { webDir: `${import.meta.dir}/../src/web` });

  await publishStore(h, "mistral", "Artes Gráficas Mistral", "artes-mistral", [
    { sku: "BANNER", name: "Impresión de lona banner", price_cents: 25000, category: "Imprenta", kind: "SERVICE" },
    { sku: "TARJETAS", name: "Tarjetas de presentación", price_cents: 12000, category: "Imprenta", kind: "SERVICE" },
    { sku: "LOGOTIPO", name: "Diseño de logotipo", price_cents: 80000, category: "Diseño", kind: "SERVICE" },
  ]);
  await publishStore(h, "chuy", "Abarrotes Don Chuy", "abarrotes-chuy", [
    { sku: "ARROZ", name: "Arroz 1 kg", price_cents: 3200, category: "Despensa" },
    { sku: "FRIJOL", name: "Frijol 1 kg", price_cents: 3800, category: "Despensa" },
    { sku: "JABON", name: "Jabón de barra", price_cents: 1800, category: "Limpieza" },
  ]);
  // Tienda publicada SIN catálogo: real en el directorio, pero types: [] — no se ofrece en ningún tipo.
  await publishStore(h, "vacia", "Tienda Sin Catalogo", "tienda-vacia", []);

  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.addInitScript(({ consentVersion }) => {
      localStorage.setItem("ism.consent", JSON.stringify({ version: consentVersion, terms: true, cookies: { essential: true, analytics: false, media: false } }));
    }, { consentVersion: CONSENT_VERSION });

    const root = server.url.href;
    const kinds = () => page.locator(".store-browse-kind");
    const names = () => page.locator(".store-directory-link h2").allTextContents();
    const chips = () => page.locator(".store-browse-chip").allTextContents();
    const back = () => page.locator(".section-navigation button", { hasText: "Atrás" });
    const menu = () => page.locator(".section-navigation button", { hasText: "Menú" });

    // 1) Visita directa con dirección heredada: siempre termina en #comprar, paso 1.
    await page.goto(root + "#comprar/servicios/Imprenta");
    await kinds().first().waitFor();
    expect(await page.evaluate(() => location.hash)).toBe("#comprar");
    expect(await kinds().count()).toBe(2);
    await page.screenshot({ path: `${OUT}/Comprar-1-elegir-tipo-390px.png` });

    // 2) Servicios: sólo las tiendas que publicaron servicios, con sus categorías reales.
    await page.locator(".store-browse-kind", { hasText: "Servicios" }).click();
    await page.locator(".store-browse-chip").first().waitFor();
    expect(await names()).toEqual(["Artes Gráficas Mistral"]); // la tienda vacía, en ninguna lista
    expect(await chips()).toEqual(["Todo", "Diseño", "Imprenta"]);

    // 3) Filtrar por categoría y entrar a la tienda (página completa /tienda/<slug>).
    // Una respuesta lenta deja visible la misma tienda mientras se actualiza la categoría.
    await page.route("**/v1/public/stores", async route => {
      await Bun.sleep(300);
      await route.continue();
    }, { times: 1 });
    await page.locator(".store-browse-chip", { hasText: "Imprenta" }).click();
    await page.locator('.store-browse-chip[aria-pressed="true"]', { hasText: "Imprenta" }).waitFor();
    await page.locator(".store-directory-link", { hasText: "Artes Gráficas Mistral" }).waitFor();
    expect(await page.locator(".page-head p").textContent()).toContain("categoría «Imprenta»");
    await page.locator(".store-directory-link", { hasText: "Artes Gráficas Mistral" }).click();
    await page.locator("#back-link").waitFor();
    expect(await page.evaluate(() => location.pathname)).toBe("/tienda/artes-mistral");
    // El «Atrás» de la ficha apunta al #comprar del MISMO origen, nunca a una URL externa.
    const backHref = (await page.locator("#back-link").getAttribute("href"))!;
    expect(new URL(backHref).href).toBe(new URL("#comprar", root).href);

    // 4) «Atrás» de la tienda regresa a #comprar y RESTAURA la lista filtrada de esta pestaña.
    await page.locator("#back-link").click();
    await page.locator(".store-browse-chip.on", { hasText: "Imprenta" }).waitFor();
    expect(await page.evaluate(() => location.hash)).toBe("#comprar");
    expect(await page.locator(".store-browse-toggle-btn.on").textContent()).toBe("Servicios");
    expect(await names()).toEqual(["Artes Gráficas Mistral"]);
    await page.screenshot({ path: `${OUT}/Comprar-2-servicios-imprenta-restaurada-390px.png` });

    // 5) Cadena «Atrás»: categoría → lista del tipo → elegir tipo → inicio.
    await back().click();
    await page.locator(".store-browse-chip.on", { hasText: "Todo" }).waitFor();
    expect(await names()).toEqual(["Artes Gráficas Mistral"]); // sin filtro: los servicios
    await back().click();
    await kinds().first().waitFor(); // elegir tipo
    await back().click(); // elegir tipo → inicio
    await page.locator("#cover-title").waitFor();
    expect(await page.locator("#cover-title").textContent()).toBe("Compra cerca. Crea tu tienda.");

    // 6) «Comprar» desde la portada entra al recorrido; «Menú» abre SIEMPRE el inicio.
    await page.locator("button.im-access", { hasText: "Comprar" }).click();
    await kinds().first().waitFor(); // el paso guardado era «elegir tipo»
    await page.locator(".store-browse-kind", { hasText: "Productos" }).click();
    await page.locator(".store-directory-link", { hasText: "Abarrotes Don Chuy" }).waitFor();
    // Clasificación: el abasto sólo en Productos, la imprenta no; la vacía en ninguna.
    expect(await names()).toEqual(["Abarrotes Don Chuy"]);
    expect(await chips()).toEqual(["Todo", "Despensa", "Limpieza"]);
    await page.screenshot({ path: `${OUT}/Comprar-3-productos-390px.png` });
    await menu().click();
    await page.locator("#cover-title").waitFor();

    // 7) Reentrar desde la portada restaura el último paso de la pestaña (lista de
    //    Productos); con el toggle se cambia a Servicios sin pasar por el paso 1,
    //    y la tienda vacía sigue sin aparecer en ningún tipo.
    await page.locator("button.im-access", { hasText: "Comprar" }).click();
    await page.locator(".store-directory-link", { hasText: "Abarrotes Don Chuy" }).waitFor();
    await page.locator(".store-browse-toggle-btn", { hasText: "Servicios" }).click();
    await page.locator(".store-directory-link", { hasText: "Artes Gráficas Mistral" }).waitFor();
    expect(await names()).toEqual(["Artes Gráficas Mistral"]);
  } finally {
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 60_000);

test("Comprar en móvil: filtro por nombre (en vivo, acentos, tipo+categoría, vacío, restaurado)", async () => {
  const h = harness({
    mode: "fixture", client: new FixturePeyClient(), webhookSecret: SECRET, accountOwnerHandle: null,
    platformAuthorized: false, qrExpirationS: 900,
  }, { webDir: `${import.meta.dir}/../src/web` });

  // Nombres con acentos y tipos mixtos: el filtro debe ignorar diacríticos («tacos» →
  // «Tácos María», «cafeteria» → «Cafetería La Parroquia») y respetar el tipo publicado:
  // «Taquería El Güero» es SERVICE-only y jamás aparece con Productos elegido.
  await publishStore(h, "maria", "Tácos María", "tacos-maria", [
    { sku: "TACO-AS", name: "Taco de asador", price_cents: 2500, category: "Comida" },
  ]);
  await publishStore(h, "parroquia", "Cafetería La Parroquia", "cafeteria-parroquia", [
    { sku: "CAFE-OLA", name: "Café de olla", price_cents: 1800, category: "Bebidas" },
  ]);
  await publishStore(h, "guero", "Taquería El Güero", "taqueria-guero", [
    { sku: "TAQUIZA", name: "Taquizas para evento", price_cents: 120000, category: "Fiestas", kind: "SERVICE" },
  ]);
  await publishStore(h, "esquina", "Abarrotes La Esquina", "abarrotes-esquina", [
    { sku: "ARROZ", name: "Arroz 1 kg", price_cents: 3200, category: "Despensa" },
  ]);
  await publishStore(h, "gigantes", "Tortas Gigantes", "tortas-gigantes", [
    { sku: "TORTA", name: "Torta de la barda", price_cents: 4500, category: "Comida" },
  ]);

  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.addInitScript(({ consentVersion }) => {
      localStorage.setItem("ism.consent", JSON.stringify({ version: consentVersion, terms: true, cookies: { essential: true, analytics: false, media: false } }));
    }, { consentVersion: CONSENT_VERSION });

    const root = server.url.href;
    // El mismo criterio de la app (collación es-MX, sensibilidad «base»: «á» ordena como
    // «a», así «Tácos María» va antes de «Taquería» y «Tortas»). Sin depender del orden
    // que devuelva el servidor: `sorted()` normaliza antes de comparar.
    const full = ["Abarrotes La Esquina", "Cafetería La Parroquia", "Tácos María", "Tortas Gigantes"];
    const sorted = async () => (await page.locator(".store-directory-link h2").allTextContents())
      .map((name) => name.trim().normalize("NFC"))
      .sort((a, b) => a.localeCompare(b, "es-MX", { sensitivity: "base" }));
    const filter = () => page.locator(".store-browse-filter input[type=search]");
    const clearBtn = () => page.locator(".store-filter-clear");
    const emptyLine = () => page.locator(".store-browse-list .empty b");
    const back = () => page.locator(".section-navigation button", { hasText: "Atrás" });
    const menu = () => page.locator(".section-navigation button", { hasText: "Menú" });

    // Paso 1 aclara que se ELIGE el tipo; Productos muestra el directorio completo.
    await page.goto(root + "#comprar");
    await page.locator(".store-browse-kind").first().waitFor();
    expect(await page.locator(".page-head p").textContent()).toContain("Elige qué buscas");
    await page.locator(".store-browse-kind", { hasText: "Productos" }).click();
    await filter().waitFor();
    expect(await sorted()).toEqual(full);

    // 1) En vivo, tecla a tecla: «t» (4), «ta» (2), «tac» (1), «tacos» (1, con acento en la tienda).
    await filter().pressSequentially("t");
    expect(await sorted()).toEqual(full); // todos contienen «t» ya sin diacríticos
    await filter().pressSequentially("a");
    expect(await sorted()).toEqual(["Tácos María", "Tortas Gigantes"]);
    await filter().pressSequentially("c");
    expect(await sorted()).toEqual(["Tácos María"]);
    await filter().pressSequentially("os");
    expect(await filter().inputValue()).toBe("tacos");
    expect(await sorted()).toEqual(["Tácos María"]); // «tacos» encontró «Tácos»
    expect(await clearBtn().isVisible()).toBe(true);

    // 2) Borrar carácter a carácter restaura; vacío = lista completa y ✕ escondido.
    for (let i = 0; i < 5; i++) await filter().press("Backspace");
    expect(await filter().inputValue()).toBe("");
    expect(await sorted()).toEqual(full);
    expect(await clearBtn().isHidden()).toBe(true);

    // 3) «cafeteria» encuentra «Cafetería» (í); el botón ✕ limpia y restaura.
    await filter().fill("cafeteria");
    expect(await sorted()).toEqual(["Cafetería La Parroquia"]);
    await clearBtn().click();
    expect(await filter().inputValue()).toBe("");
    expect(await sorted()).toEqual(full);
    expect(await clearBtn().isHidden()).toBe(true);

    // 4) Nada coincide: estado vacío sobrio de una línea.
    await filter().fill("zzz");
    await emptyLine().waitFor();
    expect(await emptyLine().textContent()).toBe("Ninguna tienda coincide con eso");
    await clearBtn().click();

    // 5) Respeta el tipo: con Productos, «taqueria» NO saca a la tienda SERVICE-only;
    //    al cambiar a Servicios la misma consulta sí la encuentra (la consulta persiste).
    await filter().fill("taqueria");
    await emptyLine().waitFor();
    expect(await sorted()).toEqual([]);
    await page.locator(".store-browse-toggle-btn", { hasText: "Servicios" }).click();
    await page.locator(".store-directory-link", { hasText: "Taquería El Güero" }).waitFor();
    expect(await sorted()).toEqual(["Taquería El Güero"]);

    // 6) Compone con la categoría: dentro de «Comida» filtra; en «Despensa» el nombre
    //    que coincide no está y queda el estado vacío (el filtro no sustituye a la categoría).
    await page.locator(".store-browse-toggle-btn", { hasText: "Productos" }).click();
    await emptyLine().waitFor(); // «taqueria» sigue con Productos: nada
    await clearBtn().click();
    await page.locator(".store-browse-chip", { hasText: "Comida" }).click();
    // El chip re-pinta vía route("stores"), que re-consulta el directorio (async): esperar a
    // que el propio chip marque aria-pressed="true" antes de leer la lista — el DOM anterior
    // todavía muestra la lista completa y daría un falso resultado.
    await page.locator('.store-browse-chip[aria-pressed="true"]', { hasText: "Comida" }).waitFor();
    expect(await sorted()).toEqual(["Tácos María", "Tortas Gigantes"]);
    await filter().fill("tortas");
    expect(await sorted()).toEqual(["Tortas Gigantes"]);
    await page.locator(".store-browse-chip", { hasText: "Despensa" }).click();
    await emptyLine().waitFor();
    expect(await emptyLine().textContent()).toBe("Ninguna tienda coincide con eso");
    await clearBtn().click();
    expect(await sorted()).toEqual(["Abarrotes La Esquina"]); // Despensa sin filtro

    // 7) Volver de una tienda mantiene el filtro (estado por pestaña, no URL).
    await page.locator(".store-browse-chip", { hasText: "Todo" }).click();
    // Misma espera que «Comida»: el re-render de categoría es asíncrono; con «Todo»
    // marcado se garantiza que la lista leída ya es la de la nueva selección.
    await page.locator('.store-browse-chip[aria-pressed="true"]', { hasText: "Todo" }).waitFor();
    await filter().fill("tacos");
    expect(await sorted()).toEqual(["Tácos María"]);
    await page.locator(".store-directory-link", { hasText: "Tácos María" }).click();
    await page.locator("#back-link").waitFor();
    expect(await page.evaluate(() => location.pathname)).toBe("/tienda/tacos-maria");
    await page.locator("#back-link").click();
    await page.locator(".store-directory-link", { hasText: "Tácos María" }).waitFor();
    expect(await filter().inputValue()).toBe("tacos");
    expect(await sorted()).toEqual(["Tácos María"]);

    // 8) Menú → Comprar: el estado de la pestaña (tipo + consulta) sigue intacto.
    await menu().click();
    await page.locator("#cover-title").waitFor();
    await page.locator("button.im-access", { hasText: "Comprar" }).click();
    await page.locator(".store-directory-link", { hasText: "Tácos María" }).waitFor();
    expect(await page.locator(".store-browse-toggle-btn.on").textContent()).toBe("Productos");
    expect(await filter().inputValue()).toBe("tacos");
    expect(await sorted()).toEqual(["Tácos María"]);

    // 9) «Atrás» hasta el paso 1 limpia el recorrido; elegir de nuevo arranca sin filtro.
    await back().click();
    await page.locator(".store-browse-kind").first().waitFor();
    await page.locator(".store-browse-kind", { hasText: "Productos" }).click();
    await page.locator(".store-directory-link", { hasText: "Abarrotes La Esquina" }).waitFor();
    expect(await filter().inputValue()).toBe("");
    expect(await sorted()).toEqual(full);

    // 10) Overflow: con el campo visible y la lista filtrada, sin scroll horizontal a 320 y 390 px.
    for (const width of [320, 390] as const) {
      await page.setViewportSize({ width, height: 800 });
      await filter().fill("taco");
      const { sw, vw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
      expect(sw).toBeLessThanOrEqual(vw);
    }
  } finally {
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 120_000);
