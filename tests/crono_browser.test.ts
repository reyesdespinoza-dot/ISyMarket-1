import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { harness } from "./helpers";

/*
 * Cronómetro (Mi negocio) — verificación visual en Chrome a 390 px de ancho:
 *   · fila compacta por pedido (≈60 px, no tarjeta alta): cabe sin desbordarse (ni el documento ni la barra)
 *   · panel instrumental de vidrio oscuro: base petróleo casi negra (#061b22) común a los 4 tonos,
 *     el color del estado vive sólo en el indicador luminoso y en el carril segmentado de tiempo restante
 *   · el carril es el tiempo que QUEDA (dirección): casi lleno con 18:58 de 20 min, se vacía
 *     hacia 0 al vencer; en atraso queda vacío y sólo late el punto rojo
 *   · el reloj (blanco tibio) es legible sobre el fondo traslúcido (contraste WCAG AA ≥ 4.5), en tema claro Y oscuro
 *   · el reloj es Inter con números tabulares (nada de monoespaciada) y la etiqueta discreta dice «Restantes»/«Atraso»
 *   · sólo late el indicador del atraso; la fila en sí nunca se anima (menta/amarillo/naranja quietos)
 *   · el latido se apaga con «movimiento reducido» activado
 *   · el plazo sobrevive una recarga (sale del servidor, no del estado local)
 * Deja evidencia reproducible en data/browser/crono_panel/ (result.json) y la captura
 * futurista (las cuatro filas a 390 px sobre el panel oscuro de la app) en
 * outputs/Cronometro-Mi-negocio-futurista.png, sin pisar las anteriores (…-v2.png y …png).
 * `bun test tests/crono_browser.test.ts`
 */

const MIN = 60_000;
const SECRET = "whsec_" + Buffer.from("isymarket-test-secret-crono-vis").toString("base64");
const CHROME = process.env.CHROME || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome");
const TONES = { 1: "ok", 6: "warn", 12: "hot", 21: "late" } as Record<number, "ok" | "warn" | "hot" | "late">;
// Papel debajo de la barra traslúcida en cada tema (var(--paper) de app.css): el contraste se compone sobre él.
const PAPER_LIGHT: [number, number, number] = [246, 242, 234]; // #f6f2ea
const PAPER_DARK: [number, number, number] = [11, 18, 15]; // #0b120f
// Captura futurista de las cuatro filas sobre el panel oscuro de la app (los archivos
// anteriores, outputs/Cronometro-Mi-negocio.png y …-v2.png, no se tocan).
const SHOT = process.env.CRONO_SHOT || "data/browser/crono.png";

test("el cronómetro es una fila compacta y legible a 390 px en ambos temas; sólo late el punto del atraso (y se apaga con movimiento reducido)", async () => {
  const peyFixture = new FixturePeyClient();
  const h = harness({
    mode: "fixture", client: peyFixture, webhookSecret: SECRET, accountOwnerHandle: "cronovis", platformAuthorized: false, qrExpirationS: 900,
  }, { webDir: `${import.meta.dir}/../src/web` });
  const merchant = await h.user("cronovis");
  const provider = await merchant.call("POST", "/v1/providers", { kind: "HUMAN", display_name: "Crono Vis", capabilities: ["comida"] });
  const site = await merchant.call("POST", "/v1/sites", { provider_id: provider.json.id, slug: "crono-vis", name: "Crono Vis" });
  const base = `/v1/sites/${site.json.id}`;
  await merchant.call("POST", base + "/products", { products: [{ sku: "CAFE", name: "Café de olla", price_cents: 3000 }] });
  await merchant.call("POST", base + "/publish", {});
  await merchant.call("POST", base + "/negotiation", { negotiation_required: true });

  // Cuatro pedidos en línea pagados con 20 min aceptados. El «pago» (orders.updated_at,
  // que la lista expone como paid_at) se corre atrás en el tiempo para fabricar un tono
  // por pedido: verde, amarillo, naranja y rojo en atraso.
  const byOffset = new Map<number, string>();
  for (const elapsed of Object.keys(TONES).map(Number)) {
    const o = await h.anon.call("POST", "/v1/public/stores/crono-vis/orders", { items: [{ sku: "CAFE", qty: 1 }] });
    expect(o.status).toBe(201);
    const id = o.json.order.id as string, token = o.json.order_token as string;
    expect((await merchant.call("POST", `/v1/orders/${id}/propose-time`, { prep_minutes: 20 })).status).toBe(201);
    expect((await h.anon.call("POST", `/v1/orders/${id}/answer`, { accept: true }, { "x-order-token": token })).status).toBe(201);
    const p = await h.anon.call("POST", `/v1/orders/${id}/pay`, { method: "QR" }, { "x-order-token": token });
    expect(p.status).toBe(201);
    const qrId = (h.db.query("SELECT pey_qr_id FROM order_payments WHERE id = ?").get(p.json.payment.id) as { pey_qr_id: string }).pey_qr_id;
    const hook = peyFixture.payQr(qrId, SECRET);
    const wh = await h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: hook.headers, body: hook.body }));
    expect(wh.status).toBe(200);
    h.db.query("UPDATE orders SET updated_at = ? WHERE id = ?").run(new Date(Date.now() - elapsed * MIN).toISOString(), id);
    byOffset.set(elapsed, id);
  }

  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.addInitScript(({ token, id, consentVersion }) => {
      localStorage.setItem("ism.current", "cronovis");
      localStorage.setItem("ism.accounts", JSON.stringify({ cronovis: { token, id } }));
      localStorage.setItem("ism.consent", JSON.stringify({ version: consentVersion, terms: true, cookies: { essential: true, analytics: false, media: false } }));
    }, { token: merchant.token, id: merchant.id, consentVersion: CONSENT_VERSION });
    await page.goto(server.url.href);
    // En móvil (<1020 px) el nav vive tras «Menú»: abrir el panel y navegar a «Mi negocio».
    await page.locator("#menu-toggle").click();
    await page.locator('nav.main button[data-view="business"]').click();
    await page.locator(".dash-crono .crono-bar").first().waitFor();

    // El reloj está arriba del informe «Resumen de ventas» (plegado al inicio) y
    // muestra los 4 pedidos (uno por tono).
    const placed = await page.evaluate(() => {
      const crono = document.querySelector(".dash-crono")!.getBoundingClientRect();
      const ventas = document.querySelector(".dash-fold")!.getBoundingClientRect();
      return { above: crono.bottom <= ventas.top + 1, bars: document.querySelectorAll(".dash-crono .crono-bar").length };
    });
    expect(placed.above).toBe(true);
    expect(placed.bars).toBe(4);

    // Antes de recargar: el reloj del rojo es el atraso creciendo y su etiqueta dice
    // «Atraso»; los demás cuentan hacia atrás con «Restantes».
    const readClocks = () => page.evaluate(() => {
      const read: Record<string, { clock: string; caption: string }> = {};
      for (const bar of document.querySelectorAll<HTMLElement>(".dash-crono .crono-bar")) {
        read[bar.title] = {
          clock: (bar.querySelector(".crono-clock") as HTMLElement).textContent ?? "",
          caption: ((bar.querySelector(".crono-caption") as HTMLElement)?.textContent ?? "").trim(),
        };
      }
      return read;
    });
    const toSec = (time: string) => {
      const [m = 0, s = 0] = time.split(":").map(Number);
      return m * 60 + s;
    };

    // Recargar conserva el plazo: el reloj sigue al tiempo REAL, no se reinicia.
    // El delta visible se contrasta con el delta real transcurrido entre las dos
    // lecturas DOM, medido con el reloj monotónico del proceso (performance.now()
    // justo junto a cada lectura): «Atraso» CRECE con ese delta y los «Restantes»
    // DECRECEN con él, con la misma holgura de ±2 s ya usada.
    // Tras recargar la app arranca en «Mercado»: re-abrir el panel móvil y volver a «Mi negocio».
    const t0 = performance.now();
    const before = await readClocks();
    await page.reload();
    await page.locator("#menu-toggle").click();
    await page.locator('nav.main button[data-view="business"]').click();
    await page.locator(".dash-crono .crono-bar").first().waitFor();
    // Tras la recarga nada puede estar congelado: se espera (hasta 10 s) a que algún
    // reloj cambie de texto respecto a la primera lectura post-recarga.
    const firstAfter = await readClocks();
    const alive = await page.waitForFunction((start: Record<string, { clock: string }>) => {
      for (const bar of document.querySelectorAll<HTMLElement>(".dash-crono .crono-bar")) {
        const clock = (bar.querySelector(".crono-clock") as HTMLElement).textContent ?? "";
        if ((start[bar.title]?.clock ?? "") !== clock) return true;
      }
      return false;
    }, firstAfter, { timeout: 10_000 }).then(() => true, () => false);
    expect(alive).toBe(true); // el reloj sigue corriendo tras la recarga
    const after = await readClocks();
    const realDelta = (performance.now() - t0) / 1000;
    expect(Object.keys(before).length).toBe(4);
    for (const [title, cell] of Object.entries(before)) {
      expect(after[title]).toBeTruthy();
      const afterTime = after[title]?.clock ?? "";
      const delta = toSec(afterTime) - toSec(cell.clock);
      const expected = cell.caption === "Atraso" ? realDelta : -realDelta; // atraso creciente, restantes decreciente
      expect(delta).toBeGreaterThanOrEqual(expected - 2);
      expect(delta).toBeLessThanOrEqual(expected + 2);
    }

    // Medición de encuadre, contraste (WCAG) y animaciones desde el propio Chrome, en
    // tema claro y también en oscuro: la fila es traslúcida y se compone con el papel
    // que queda debajo en cada tema.
    const measure = (paper: [number, number, number]) => page.evaluate((paperRGB: [number, number, number]) => {
      const parseColor = (value: string) => {
        const nums = (value.match(/-?[\d.]+/g) || []).map(Number);
        const [r = 0, g = 0, b = 0, a = 1] = nums;
        if (value.startsWith("color(")) return { r: r * 255, g: g * 255, b: b * 255, a };
        return { r, g, b, a };
      };
      const lum = (c: { r: number; g: number; b: number }) => {
        const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
      };
      const contrast = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) => {
        const l1 = lum(a), l2 = lum(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const compose = (fg: { r: number; g: number; b: number; a: number }) =>
        ({ r: fg.r * fg.a + paperRGB[0] * (1 - fg.a), g: fg.g * fg.a + paperRGB[1] * (1 - fg.a), b: fg.b * fg.a + paperRGB[2] * (1 - fg.a) }); // papel debajo de la fila
      const bars = [];
      for (const bar of document.querySelectorAll<HTMLElement>(".dash-crono .crono-bar")) {
        const cs = getComputedStyle(bar);
        const clock = bar.querySelector<HTMLElement>(".crono-clock")!;
        const caption = bar.querySelector<HTMLElement>(".crono-caption")!;
        const dot = bar.querySelector<HTMLElement>(".crono-dot");
        const track = bar.querySelector<HTMLElement>(".crono-track")!;
        const fill = track.querySelector<HTMLElement>(".crono-fill")!;
        const bg = parseColor(cs.backgroundColor);
        const clockStyle = getComputedStyle(clock);
        const tone = [...bar.classList].find((c) => c.startsWith("crono-") && c !== "crono-bar")!.replace("crono-", "");
        bars.push({
          title: bar.title, tone,
          docOverflows: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          barOverflows: bar.scrollWidth > bar.clientWidth + 1 || bar.scrollHeight > bar.clientHeight + 1,
          width: bar.getBoundingClientRect().width,
          height: bar.getBoundingClientRect().height, // fila compacta, no tarjeta alta
          translucent: bg.a < 1,
          textColor: clockStyle.color,
          clockTime: clock.textContent,
          caption: caption.textContent.trim(),
          clockFont: clockStyle.fontFamily, // Inter, nunca monoespaciada
          clockTabs: clockStyle.fontVariantNumeric, // tabular-nums: ancho estable al cambiar dígitos
          contrast: contrast(parseColor(clockStyle.color) as { r: number; g: number; b: number }, compose(bg) as { r: number; g: number; b: number }), // blanco tibio real del reloj
          fillRatio: fill.getBoundingClientRect().width / track.getBoundingClientRect().width, // fracción del carril: el tiempo restante
          barAnimation: cs.animationName, // la fila en sí nunca late
          dotAnimation: dot ? getComputedStyle(dot).animationName : "none", // sólo el punto del atraso late
        });
      }
      return bars;
    }, paper);
    const lightBars = await measure(PAPER_LIGHT);
    await page.emulateMedia({ colorScheme: "dark" });
    const darkBars = await measure(PAPER_DARK);
    await page.emulateMedia({ colorScheme: "light" });

    // Con «movimiento reducido» el punto del atraso deja de latir; al restaurar, vuelve.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const lateStill = await page.evaluate(() => getComputedStyle(document.querySelector(".dash-crono .crono-bar.crono-late .crono-dot")!).animationName);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const lateBack = await page.evaluate(() => getComputedStyle(document.querySelector(".dash-crono .crono-bar.crono-late .crono-dot")!).animationName);

    const result = {
      viewport: "390x844", date: new Date().toISOString(),
      themes: { light: lightBars, dark: darkBars },
      reloadKeptDeadline: true, lateStopsWithReducedMotion: lateStill === "none", latePulsesByDefault: lateBack === "crono-latido",
    };
    await Bun.write(`${import.meta.dir}/../data/browser/crono_panel/result.json`, JSON.stringify(result, null, 2));

    // Verificación por fila y por tema: tono esperado (title es «Pedido <id>»), encuadre
    // a 390 px sin desborde del documento ni de la fila, fondo traslúcido, fila compacta
    // (no tarjeta alta), contraste WCAG AA ≥ 4.5 del reloj (blanco tibio) sobre la base
    // petróleo, reloj Inter tabular — sin monoespaciada — con la etiqueta
    // «Restantes»/«Atraso», y latido SÓLO en el indicador del atraso: la fila en sí
    // nunca se anima.
    const checkBars = (bars: Awaited<ReturnType<typeof measure>>, theme: string) => {
      expect(bars.length).toBe(4);
      for (const bar of bars) {
        const elapsed = [...byOffset.entries()].find(([, id]) => `Pedido ${id}` === bar.title)?.[0];
        expect(elapsed).toBeGreaterThan(0);
        if (elapsed === undefined) throw new Error(`fila del cronometro sin pedido reconocido: ${bar.title}`);
        const expectedTone = TONES[elapsed];
        if (expectedTone === undefined) throw new Error(`tono no configurado para ${elapsed} min`);
        expect(bar.tone).toBe(expectedTone);
        // El carril representa el tiempo RESTANTE (dirección): casi lleno con 19 de 20 min,
        // a media barra con ~14, escaso con ~8 y VACÍO en atraso (0); el punto rojo sigue late.
        // El reloj real sólo puede haber corrido HACIA ABAJO desde el pago fijado, así que
        // la fracción queda en ±(deriva de ejecución) del valor nominal.
        const expectedFill = Math.max(0, (20 - elapsed) / 20);
        expect(bar.fillRatio).toBeGreaterThanOrEqual(Math.max(0, expectedFill - 0.08));
        expect(bar.fillRatio).toBeLessThanOrEqual(expectedFill + 0.01);
        expect(bar.fillRatio).toBeGreaterThanOrEqual(0);
        expect(bar.fillRatio).toBeLessThanOrEqual(1);
        expect(bar.docOverflows).toBe(false);
        expect(bar.barOverflows).toBe(false);
        expect(bar.translucent).toBe(true);
        expect(bar.height).toBeLessThanOrEqual(64); // fila compacta, no tarjeta alta
        expect(bar.contrast).toBeGreaterThanOrEqual(4.5);
        expect(String(bar.clockTime)).toMatch(/^\d{2,3}:\d{2}$/);
        expect(bar.caption).toBe(bar.tone === "late" ? "Atraso" : "Restantes");
        expect(String(bar.clockFont)).toContain("Inter");
        expect(String(bar.clockFont)).not.toMatch(/mono/i);
        expect(String(bar.clockTabs)).toContain("tabular-nums");
        expect(bar.barAnimation).toBe("none");
        expect(bar.dotAnimation).toBe(bar.tone === "late" ? "crono-latido" : "none");
      }
    };
    checkBars(lightBars, "tema claro");
    checkBars(darkBars, "tema oscuro");
    expect(lateStill).toBe("none");
    expect(lateBack).toBe("crono-latido");

    // Captura reproducible: las cuatro filas completas a 390 px, esta vez sobre el panel
    // oscuro de la app (tema oscuro) y con el latido quieto (movimiento reducido sólo
    // para congelar el fotograma, sin anillo a medio pulso). Se escribe como
    // «futurista»: NO pisa las capturas anteriores.
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.locator(".dash-crono").screenshot({ path: SHOT });
  } finally {
    await browser.close();
    server.stop(true);
    h.db.close();
  }
}, 60_000);
