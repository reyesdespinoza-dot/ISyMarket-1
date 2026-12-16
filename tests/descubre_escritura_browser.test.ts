import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { CONSENT_VERSION } from "../src/web/avisos.js";
import { harness } from "./helpers";

/*
 * CoDIA /descubre — QA aislado de los nodos 6 y 9 del plan de frontend, más la
 * revisión visual de la transcripción (nodo 12, modelo rápido).
 * Móvil de referencia: 320 y 390 px. Camera/headless: SIN micrófono físico y
 * SIN audio real; la voz es siempre simulada por la prueba:
 *
 *   · Nodo 9 / voz bloqueada: síntesis que falla al instante (onerror) y pistas
 *     .wav abortadas. Un observador de mutaciones «testigo» instalado en la
 *     página captura (sin carreras) que la respuesta se anticipa deshabilitada
 *     junto a la pregunta y queda usable <300 ms después de verse la pregunta.
 *     Luego escribir + confirmar avanza directo (el texto ya lo escribió la
 *     persona: no hay transcripción que revisar).
 *   · Nodo 9 / pregunta sonando: síntesis estancada (onstart pero nunca onend)
 *     mantiene la fase «asking»: «Escribir sin esperar» es visible, corta la
 *     espera en <300 ms, habilita y enfoca el campo, y los controles manuales
 *     quedan intactos.
 *   · Nodos 6 y 12 / dictado simulado: reconocedor falso controlado por la
 *     prueba (jamás micrófono), síntesis que termina sola. La transcripción
 *     vive con aria-live="polite"; tras la pausa del dictado aparece la
 *     revisión visual [Sí] / [Corregir] — CoDIA NO repite nada en voz alta ni
 *     escucha en esa fase; «Sí» avanza y «Corregir» reabre el turno para
 *     escribir o volver a hablar.
 *
 * Lo que aquí NO se puede probar (sin teléfono físico, sin micrófono real ni
 * lector de pantalla) se documenta en work/codia-escritura-qa/RESULTADO.md.
 */

const CHROME = process.env.CHROME || (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/google-chrome");
const OUT = process.env.COMODIAQA_SHOTS_DIR || "data/browser/descubre";
mkdirSync(OUT, { recursive: true });

/** Entorno simulado de la página. Un solo init script, configurable. */
function init(cfg: { v: string; synth: "blocked" | "stalled" | "fast"; gum: "reject" | "ok"; witness?: boolean }) {
  localStorage.setItem("ism.consent", JSON.stringify({ version: cfg.v, terms: true, cookies: { essential: true, analytics: false, media: false } }));

  // Pistas .wav bloqueadas DENTRO de la página: rechazo instantáneo sin red.
  // (Con route.abort() de Playwright el viaje CDP añade cientos de ms de
  // latencia variable al say() y contaminaría la medición <300 ms del nodo 9.)
  {
    const of = window.fetch;
    window.fetch = function (input: any, opts?: any) {
      const url = typeof input === "string" ? input : String(input?.url ?? "");
      if (/\/voz\/.+\.wav(\?.*)?$/.test(url)) return Promise.reject(new TypeError("Failed to fetch"));
      return of.call(window, input, opts);
    } as typeof window.fetch;
  }

  // Síntesis simulada (sin sonido): "blocked" falla al instante (como un motor
  // de voz bloqueado), "stalled" empieza y nunca termina (como una pregunta
  // sonando), "fast" termina en 30 ms.
  const synth = cfg.synth === "blocked"
    ? { cancel() {}, getVoices: () => [], speak(u: any) { queueMicrotask(() => { if (u.onerror) u.onerror(); }); } }
    : cfg.synth === "stalled"
      ? { cancel() {}, getVoices: () => [], speak(u: any) { queueMicrotask(() => { if (u.onstart) u.onstart(); }); } }
      : { cancel() {}, getVoices: () => [], speak(u: any) {
        if (u.text.startsWith("Entendí:")) {
          (window as any).__voiceEcho = { text: u.text, listening: Boolean((window as any).__activeRec) };
        }
        setTimeout(() => { if (u.onend) u.onend(); }, 30);
      } };
  try { Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synth }); } catch {}

  // Dictado simulado: reconocedor falso; getUserMedia responde SIN abrir
  // micrófono ("ok") o niega el permiso ("reject"), según el caso a probar.
  // __activeRec apunta al reconocedor ARMADO (start sin abort posterior):
  // continuousDictation descarta todo lo que llegue a un REC pausado, así que
  // la prueba debe entregar al activo, no al último creado.
  class FakeRec {
    onstart: any = null; onresult: any = null; onerror: any = null; onend: any = null;
    lang = ""; continuous = false; interimResults = false;
    constructor() { (window as any).__recs.push(this); }
    start() { (window as any).__activeRec = this; if (this.onstart) this.onstart(); }
    stop() {
      const final = (window as any).__finalOnStop;
      if (final) {
        this.onresult?.({ results: [{ isFinal: true, 0: { transcript: final } }] });
        (window as any).__finalOnStop = null;
      }
      this.onend?.();
    }
    abort() { if ((window as any).__activeRec === this) (window as any).__activeRec = null; }
  }
  (window as any).__recs = [];
  (window as any).SpeechRecognition = FakeRec;
  (window as any).webkitSpeechRecognition = FakeRec;
  (window as any).__dictate = (text: string) => {
    const rec = (window as any).__activeRec;
    if (rec && rec.onresult) rec.onresult({ results: [{ isFinal: true, length: 1, 0: { transcript: text } }] });
    return Boolean(rec);
  };
  try {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: cfg.gum === "ok"
        ? async () => ({ getTracks: () => [{ stop() {} }] })
        : async () => { throw new DOMException("Permission denied", "NotAllowedError"); },
    });
  } catch {}

  // Testigo del nodo 9: observa el DOM (sin carreras de polling) y anota cuándo
  // se ve la pregunta, cuándo aparece «Escribir sin esperar» y si el campo
  // llegó deshabilitado, y cuándo el campo queda usable (fase answering).
  if (cfg.witness) {
    const w = { qTs: 0, skipTs: 0, skipFieldDisabled: undefined as boolean | undefined, enabledTs: 0 };
    (window as any).__witness = w;
    const mo = new MutationObserver(() => {
      if (!w.qTs) {
        const q = document.getElementById("dz-question");
        if (q && (q.textContent || "").trim()) w.qTs = performance.now();
      }
      const wrap = document.querySelector(".dz-qwrap");
      if (!wrap) return;
      const skip = wrap.querySelector(".dz-write-now");
      const input = wrap.querySelector("[data-dz-dictation]");
      if (skip && !w.skipTs) { w.skipTs = performance.now(); w.skipFieldDisabled = input ? (input as HTMLInputElement).disabled : undefined; }
      if (input && !(input as HTMLInputElement).disabled && wrap.getAttribute("data-phase") === "answering" && !w.enabledTs) w.enabledTs = performance.now();
    });
    mo.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-phase"] });
  }
}
type Cfg = Parameters<typeof init>[0];

// Regex, no glob: las pistas se piden con query (?v=dalia-v1) y el glob de
// Playwright no casa la URL con query, así que el wav real acababa sonando.
const abortWavs = (page: import("playwright-core").Page) =>
  page.route(/\/voz\/.+\.wav(\?.*)?$/, (route) => route.abort());

test("Nodo 9: con audio bloqueado el campo anticipado queda usable <300 ms y escribir avanza igual que por voz; con la pregunta sonando, «Escribir sin esperar» corta la espera (320 y 390 px)", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web` });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    for (const vw of [390, 320] as const) {
      const viewport = { width: vw, height: vw === 390 ? 844 : 700 };

      // --- A) Audio bloqueado: la respuesta se anticipa deshabilitada y el
      //        turno queda usable <300 ms tras verse la pregunta (criterio del plan).
      {
        const cfg: Cfg = { v: CONSENT_VERSION, synth: "blocked", gum: "reject", witness: true };
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        page.setDefaultTimeout(20_000);
        await page.addInitScript(init, cfg);
        await abortWavs(page);
        await page.goto(server.url.href + "descubre");

        await page.locator("#dz-question").filter({ hasText: "¿Qué producto o servicio ofreces?" }).waitFor();
        await page.waitForFunction(() => { const w = (window as any).__witness; return w && w.qTs > 0 && w.enabledTs > 0; });
        const w = await page.evaluate(() => (window as any).__witness);
        expect(w.skipTs).toBeGreaterThan(0); // nodo 9: la respuesta se pintó junto a la pregunta
        expect(w.skipFieldDisabled).toBe(true); // …pero deshabilitada mientras CoDIA pregunta
        expect(w.enabledTs - w.qTs).toBeLessThan(300); // criterio del plan: campo usable <300 ms
        const field = page.locator("[data-dz-dictation]");
        expect(await field.isEnabled()).toBe(true); // y sigue ahí, sin esperas

        // Escribir y confirmar avanza directo: el texto ya lo escribió la persona,
        // no hay transcripción que revisar (sin [Sí]/[Corregir] → pregunta 2).
        await field.fill("Imprenta de lonas");
        await field.press("Enter");
        if (vw === 390) await page.screenshot({ path: `${OUT}/escritura-bloqueo-390px.png` });
        await page.locator("#dz-question").filter({ hasText: "eslogan" }).waitFor();
        await context.close();
      }

      // --- B) La pregunta está sonando (síntesis estancada): el enlace
      //        «Escribir sin esperar» corta la espera, habilita y enfoca YA,
      //        sin romper los controles manuales.
      {
        const cfg: Cfg = { v: CONSENT_VERSION, synth: "stalled", gum: "ok" };
        const context = await browser.newContext({ viewport });
        const page = await context.newPage();
        page.setDefaultTimeout(20_000);
        await page.addInitScript(init, cfg);
        await abortWavs(page);
        await page.goto(server.url.href + "descubre");

        await page.locator("#dz-question").filter({ hasText: "¿Qué producto o servicio ofreces?" }).waitFor();
        await page.locator('[data-phase="asking"]').waitFor(); // la pregunta permanece sonando
        const skip = page.locator(".dz-write-now");
        expect(await skip.isVisible()).toBe(true);
        const field = page.locator("[data-dz-dictation]");
        expect(await field.isDisabled()).toBe(true); // se ve, pero deshabilitado
        expect(await field.isHidden()).toBe(true); // en modo escucha manda la transcripción
        const transcript = page.locator("[data-dz-transcript]");
        expect(await transcript.isVisible()).toBe(true);
        expect(await transcript.getAttribute("aria-live")).toBe("polite"); // nodo 6 también al anticiparse
        if (vw === 390) await page.screenshot({ path: `${OUT}/escritura-anticipada-390px.png` });

        // Medición sin la sobrecarga de Playwright (los viajes CDP del click
        // tardan más que la propia app): t0 = timeStamp del clic REAL dentro de
        // la página; el observador anota cuándo el campo queda habilitado Y
        // enfocado. Eso es la latencia real de «Escribir sin esperar».
        await page.evaluate(() => {
          const w = window as any;
          w.__t0 = -1; w.__enabledAt = -1;
          document.addEventListener("click", (e) => { if (w.__t0 < 0) w.__t0 = e.timeStamp; }, true);
          const mo = new MutationObserver(() => {
            const el = document.querySelector("[data-dz-dictation]") as HTMLInputElement;
            if (el && !el.disabled && document.activeElement === el && w.__enabledAt < 0) w.__enabledAt = performance.now();
          });
          mo.observe(document, { subtree: true, childList: true, attributes: true });
        });
        await skip.click(); // interacción real de usuario, sin evaluate
        await page.waitForFunction(() => {
          const w = window as any;
          if (!(w.__enabledAt > 0) || !(w.__t0 >= 0)) return false;
          const el = document.querySelector("[data-dz-dictation]") as HTMLInputElement;
          return !!el && !el.disabled && document.activeElement === el;
        });
        const elapsed = await page.evaluate(() => (window as any).__enabledAt - (window as any).__t0);
        expect(elapsed).toBeLessThan(300); // el turno se habilita al instante
        expect(await page.locator(".dz-qwrap").getAttribute("data-phase")).toBe("answering");
        if (vw === 390) await page.screenshot({ path: `${OUT}/escritura-skip-respondiendo-390px.png` });

        // Controles manuales intactos: el micrófono se rearma desde «Hablar».
        const mic = page.locator(".dz-mic-controls .btn");
        expect(await mic.count()).toBe(1);
        expect(await mic.textContent()).toBe("Hablar");
        expect(await mic.isEnabled()).toBe(true);

        // Prefiero escribir desactiva la voz durante el resto del recorrido.
        await page.getByRole("button", { name: "Prefiero escribir" }).click();
        await field.fill("Servicio de impresión de lonas");
        await field.press("Enter");
        await page.locator("#dz-question").filter({ hasText: "eslogan" }).waitFor();
        await page.reload();
        await page.getByRole("button", { name: "Activar voz" }).waitFor();
        expect(await page.getByRole("button", { name: "Hablar", exact: true }).count()).toBe(0);
        expect(await page.evaluate(() => Boolean((window as any).__activeRec))).toBe(false);
        expect(await field.isEnabled()).toBe(true);
        await page.getByRole("button", { name: /^Pregunta 1\./ }).click();
        expect(await field.inputValue()).toBe("Servicio de impresión de lonas");
        expect(await page.getByRole("button", { name: /^Pregunta 3\./ }).isDisabled()).toBe(true);
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await server.stop(true);
    h.db.close();
  }
}, 150_000);

test("Dictado simulado: silencio, confirmación por voz y botones de respaldo", async () => {
  const h = harness(undefined, { webDir: `${import.meta.dir}/../src/web` });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: h.app });
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    // Recorrido completo con voz simulada en 390 px.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(25_000);
    await page.addInitScript(init, { v: CONSENT_VERSION, synth: "fast", gum: "ok" } satisfies Cfg);
    await abortWavs(page);

    const title = () => page.locator("#dz-question");
    const confirmText = async () => {
      const t = await page.locator(".dz-echo-text").textContent();
      expect(t).not.toBeNull(); // la transcripción debe existir cuando esto se consulta
      return t as string;
    };
    type Phase = "answering" | "confirm";

    /** Dictado simulado: espera el turno de ESA fase con su reconocedor ya
     *  ARMADO (tras la pausa/corrección el REC se rearma unos ms después de
     *  cambiar la fase; hablar antes de eso se descarta) y habla. Sólo en
     *  answering o confirm, después de terminar el audio de CoDIA. */
    const dictate = async (text: string, phase: Phase) => {
      await page.locator(`[data-phase="${phase}"]`).waitFor();
      await page.waitForFunction((p) => {
        const w = document.querySelector(".dz-qwrap");
        return Boolean((window as any).__activeRec) && w?.getAttribute("data-phase") === p;
      }, phase);
      const delivered = await page.evaluate((t) => (window as any).__dictate(t), text);
      expect(delivered).toBe(true); // habló al REC activo, no a uno pausado
    };
    /** Los botones siguen disponibles cuando llega la revisión. */
    const reviewShown = async () => {
      await page.locator('[data-phase="confirm"]').waitFor();
      const manual = page.locator(".dz-echo-actions .btn");
      expect(await manual.count()).toBe(2);
      expect(await manual.first().isEnabled()).toBe(true);
      expect(await manual.nth(1).isEnabled()).toBe(true);
      expect(await page.locator(".dz-mic-controls .btn").textContent()).toBe("Detener");
    };

    await page.goto(process.env.ISYMARKET_VOICE_DEMO_URL || server.url.href + "descubre");

    // Q1 «¿Qué ofreces?»: la transcripción anuncia lo dictado (nodo 6).
    await title().filter({ hasText: "¿Qué producto o servicio ofreces?" }).waitFor();
    await page.locator('[data-phase="answering"]').waitFor();
    expect(await page.locator("[data-dz-transcript]").getAttribute("aria-live")).toBe("polite");
    await dictate("Servicio de impresión de lonas", "answering");
    expect(await page.locator("[data-dz-transcript]").textContent()).toContain("impresión de lonas");
    await reviewShown(); // tras la pausa del dictado, la revisión [Sí]/[Corregir] llega sola
    expect(await confirmText()).toContain("impresión de lonas");
    await page.screenshot({ path: `${OUT}/voz-simulada-q1-confirmar-390px.png` });
    await dictate("No sé", "confirm");
    expect(await confirmText()).toContain("impresión de lonas");
    const echo = await page.evaluate(() => (window as any).__voiceEcho);
    expect(echo.text).toContain("impresión de lonas");
    expect(echo.listening).toBe(false);
    await dictate("Sí.", "confirm");
    await title().filter({ hasText: "eslogan" }).waitFor();
    await page.locator('[data-phase="answering"]').waitFor();

    // Q2 eslogan: dictar, revisar y confirmar con «Sí».
    await dictate("Calidad que se nota", "answering");
    await reviewShown();
    await page.locator("#dz-yes").click();
    await title().filter({ hasText: "¿Cómo se llama tu negocio?" }).waitFor();
    await page.locator('[data-phase="answering"]').waitFor();

    // Q3 nombre: «Corregir» reabre el turno BORRANDO lo capturado (el micrófono
    // se rearma y la transcripción queda limpia para volver a hablar)…
    await dictate("Ferretería El Tornillo", "answering");
    await reviewShown();
    expect(await confirmText()).toContain("Ferretería El Tornillo");
    await dictate("No", "confirm");
    await page.locator('[data-phase="answering"]').waitFor();
    expect(await page.locator("[data-dz-transcript]").textContent()).toContain("Tu respuesta aparecerá aquí.");
    await dictate("Tornillería Buen Paso", "answering");
    await reviewShown();
    expect(await confirmText()).toContain("Tornillería Buen Paso");
    // …y «Sí» lo confirma.
    await dictate("Sí", "confirm");
    await title().filter({ hasText: "código postal" }).waitFor();
    await page.locator('[data-phase="answering"]').waitFor();

    // Q4 zona: dígitos dictados («cero seis cero cero cero» → 06000,
    // catálogo SEPOMEX real del servidor de pruebas).
    await dictate("cero seis cero cero cero", "answering");
    expect(await page.locator("[data-dz-transcript]").textContent()).toContain("06000");
    await reviewShown();
    expect(await confirmText()).toContain("06000");
    expect(await confirmText()).toContain("Cuauhtémoc");
    await page.screenshot({ path: `${OUT}/voz-simulada-q4-confirmar-zona-390px.png` });
    await page.locator("#dz-yes").click();

    // Sin pausa: tras confirmar la zona llega directa la pregunta de clientes.
    await title().filter({ hasText: "¿Quién te compra normalmente?" }).waitFor();
    await page.locator('[data-phase="answering"]').waitFor();
    await dictate("vecinos de mi zona", "answering");
    await reviewShown();
    expect((await confirmText()).toLowerCase()).toContain("vecinos");
    await page.locator("#dz-yes").click();
    await title().filter({ hasText: "¿Cómo te pagan hoy?" }).waitFor();
    await page.locator('[data-phase="answering"]').waitFor();

    // Q6 pagos: dicta métodos, la revisión los muestra («efectivo, CoDi») y «Sí» confirma.
    await dictate("efectivo y códi", "answering");
    await reviewShown();
    const payReview = (await confirmText()).toLowerCase();
    expect(payReview).toContain("efectivo");
    expect(payReview).toContain("codi");
    await page.locator("#dz-yes").click();
    await title().filter({ hasText: "¿Qué te gustaría lograr primero?" }).waitFor();

    await dictate("vender más", "answering");
    await reviewShown();
    await dictate("Sí", "confirm");
    await page.locator("#f-wa:focus").waitFor();
    expect(new URL(page.url()).pathname).toBe("/facil");
    expect(new URL(page.url()).searchParams.get("paso")).toBe("1");
    expect(await page.locator("#f-email:required").count()).toBe(1);

    await context.close();

    // Mismo arranque por voz simulada en 320 px (sanity del recorrido audible).
    const c320 = await browser.newContext({ viewport: { width: 320, height: 600 } });
    const p320 = await c320.newPage();
    p320.setDefaultTimeout(25_000);
    await p320.addInitScript(init, { v: CONSENT_VERSION, synth: "fast", gum: "ok" } satisfies Cfg);
    await abortWavs(p320);
    await p320.goto(server.url.href + "descubre");
    await p320.locator('[data-phase="answering"]').waitFor();
    expect(await p320.locator("[data-dz-transcript]").getAttribute("aria-live")).toBe("polite");
    await p320.waitForFunction(() => Boolean((window as any).__activeRec));
    await p320.evaluate(() => {
      const w = window as any;
      w.__activeRec.onspeechstart();
      w.__finalOnStop = "Tacos al pastor y gringas";
      w.__activeRec.onresult({ results: [{ isFinal: false, 0: { transcript: "Tacos al pastor" } }] });
    });
    await p320.waitForTimeout(1100);
    expect(await p320.locator('[data-phase="confirm"]').count()).toBe(0);
    const silenceStart = await p320.evaluate(() => {
      (window as any).__activeRec.onspeechend();
      return performance.now();
    });
    await p320.locator('[data-phase="confirm"]').waitFor();
    expect(await p320.locator(".dz-echo-text").textContent()).toContain("Tacos al pastor y gringas");
    expect((await p320.evaluate(() => performance.now())) - silenceStart).toBeGreaterThanOrEqual(950);
    await p320.screenshot({ path: `${OUT}/voz-simulada-q1-confirmar-320px.png` });
    await p320.locator("#dz-yes").click();
    await p320.locator("#dz-question").filter({ hasText: "eslogan" }).waitFor();
    await c320.close();
  } finally {
    await browser.close();
    await server.stop(true);
    h.db.close();
  }
}, 240_000);
