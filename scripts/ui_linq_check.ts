// bun --no-env-file scripts/ui_linq_check.ts · inicia su propio servidor en memoria
import { chromium } from "playwright-core";
import { acceptFirstVisitNotice } from "./ui_accept_notice";
import { server } from "./demo_linq";

const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/brave-browser", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 810 } });
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(9000);
  await page.goto(server.url.origin + "/demo");
  await acceptFirstVisitNotice(page);
  const click = (name: string) => page.getByRole("button", {name, exact:true}).click();
  const reply = async (text: string) => {
    await page.locator("#linq-history p.shop").filter({hasText:text}).last().waitFor();
  };
  await page.locator(".linq-card").waitFor();
  await click("Buscar cerca");
  await reply("tienda:horno");
  await click("Elegir Horno");
  await reply("Horno de barrio");
  await click("Pedir pan · $15");
  await reply("$15");
  await click("Sí");
  await page.locator(".linq-inbox").getByText(/2 × Bolillo/).waitFor();
  await click("Proponer tiempo");
  await reply("15 min");
  await click("Sí");
  await reply("fixture://pey");
  await click("Simular pago");
  await reply("Pago confirmado");
  await click("Preparar");
  await click("Marcar listo");
  await reply("listo para recoger");
  await click("Entregar");
  await reply("entregó");
  await page.getByText("Entregado", { exact:true }).waitFor();
  if (process.env.LINQ_SCREEN) await page.screenshot({path:process.env.LINQ_SCREEN});
  await page.setViewportSize({width:390,height:844});
  await page.locator(".linq-card summary").click();
  await page.getByLabel("Bienvenida").fill("Pan recién horneado");
  await click("Guardar ajustes");
  await page.getByText("Ajustes de iMessage guardados").waitFor();
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error("mobile overflow");
  if (errors.length) throw new Error(errors.join(", "));
  console.log("OK · búsqueda, propuesta, pago, preparación, entrega y configuración móvil");
} finally {
  await browser.close();
  server.stop(true);
}
