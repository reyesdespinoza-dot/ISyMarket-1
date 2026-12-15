// Integration check using disposable profiles and stand-ins for native clients. No provider traffic.
import { strict as assert } from "node:assert";
import { mkdtempSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signStandardWebhook } from "../src/payments/standard_webhooks";
import { chromium } from "playwright-core";
import { acceptFirstVisitNotice } from "./ui_accept_notice";

const temp = mkdtempSync(join(tmpdir(), "market-jury-"));
symlinkSync(process.execPath, join(temp,"bun"));
for (const name of ["codex","claude","grok"]) {
  writeFileSync(join(temp,name), `#!/bin/sh
case "$1" in
  app-server) exec "${process.execPath}" --no-env-file "${join(import.meta.dir,"../tests/fixtures/fake_codex_models.ts")}" ;;
  auth|login) test -z "$OPENAI_API_KEY$PEY_API_KEY$LINQ_API_KEY" && test -d "$HOME/.codex" ;;
  *) exit 1 ;;
esac
`, {mode:0o700});
}
const python = Bun.which("python3")!;
const env = {HOME:temp, XDG_DATA_HOME:temp, PATH:temp+":/usr/bin:/bin"};
const port = Number(process.argv[2] || 18855);
const origin = `http://127.0.0.1:${port}`;
const testCredential = "test_"+crypto.randomUUID();
const secret = "whsec_"+Buffer.from(crypto.randomUUID()).toString("base64");
const server = Bun.spawn([process.execPath,"--no-env-file","tests/fixtures/jury_integrations.ts",String(port+1)], {
  env:{...env,JURY_TEST_CREDENTIAL:testCredential, LINQ_API_KEY:crypto.randomUUID(),LINQ_NUMBER:"+15550000000",LINQ_WEBHOOK_SECRET:secret,
    ISYMARKET_PUBLIC_URL:"https://example.org",ISYMARKET_DB:join(temp,"isymarket/jurado/studio.sqlite")},stdin:"ignore",stderr:"inherit",stdout:"inherit",
});
try {
  let ready = false;
  for (let i=0;i<300;i++) {
    if (server.exitCode != null) throw new Error("No se pudo iniciar el servidor de prueba.");
    const probe = await fetch(origin+"/setup").catch(()=>null);
    if (probe) {
      await probe.body?.cancel();
      assert.equal(probe.headers.get("x-isymarket"),"jury");
      ready = true;
      break;
    }
    await Bun.sleep(100);
  }
  assert(ready,"El servidor de prueba no inició a tiempo.");
  assert.equal((await fetch(origin+"/v1/webhooks/linq",{method:"POST",headers:{Origin:origin}})).status,404);
  assert.equal((await fetch(origin+"/setup/check/pey",{method:"POST",headers:{Origin:"https://example.org","X-Jury":"check"}})).status,403);
  assert.equal((await fetch(origin+"/setup/check/linq",{method:"POST",headers:{Origin:origin,"X-Jury":"check"}})).status,409);
  const ingress = "http://127.0.0.1:"+(port+2);
  assert.equal((await fetch(ingress+"/studio")).status,404);
  const endpoint = ingress+"/v1/webhooks/linq?version=2026-02-03";
  const body = JSON.stringify({event_type:"message.received",event_id:crypto.randomUUID(),data:{
    chat:{id:"aabb1122",is_group:false},sender_handle:{handle:"+15550000001"},parts:[{type:"text",value:"hola"}],
  }});
  const id = crypto.randomUUID(), timestamp = Math.floor(Date.now()/1000);
  const headers = {"webhook-timestamp":String(timestamp),"webhook-id":id,
    "webhook-signature":signStandardWebhook(secret,id,timestamp,body)};
  assert(!(await fetch(endpoint,{method:"POST",body})).ok);
  for (let i=0;i<2;i++) assert.equal((await fetch(endpoint,{method:"POST",body,headers})).status,200);
  const info = await fetch(origin+"/setup/status").then(r=>r.json());
  assert.equal(info.received,1);
  assert(!JSON.stringify(info).includes(secret));
  const browser = await chromium.launch({executablePath:process.env.CHROME || "/usr/bin/brave-browser",headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1360,height:900},reducedMotion:"reduce"});
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on("pageerror",e=>errors.push(e.message));
    const click = (name:string) => page.getByRole("button",{name,exact:true}).click();
    await page.goto(origin+"/setup",{waitUntil:"networkidle"});
    await page.locator("input[value=claude]").check();
    await page.locator("input[value=grok]").check();
    if (process.argv[3]) await page.screenshot({path:join(process.argv[3],"setup.png"),fullPage:true});
    await page.setViewportSize({width:360,height:760});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    if (process.argv[3]) await page.screenshot({path:join(process.argv[3],"movil.png"),fullPage:true});
    await click("Conectar (3) →");
    await acceptFirstVisitNotice(page);
    const dialog = page.locator("#codia-dialog");
    for (const name of ["ChatGPT","Claude"]) {
      if (name==="Claude") {
        await dialog.getByRole("button",{name:"Conectar Claude"}).waitFor();
        await page.reload();
      }
      await click("Conectar "+name);
      const code = await dialog.locator(".cd-pin").innerText();
      const command = await dialog.locator("code").innerText();
      assert.match(command,/^python3 wizard login [a-f0-9]{32}$/);
      assert.equal(code,command.slice(-6).toUpperCase());
      const helper = Bun.spawn([python,...command.split(" ").slice(1)],{env:{...env,OPENAI_API_KEY:"unused",LINQ_API_KEY:"unused",PEY_API_KEY:"unused"},
        stdin:new Blob([code+"\n"]),stdout:"ignore",stderr:"ignore"});
      assert.equal(await helper.exited,0);
      const check = dialog.getByText("Comprobar ahora");
      if (await check.isVisible()) await check.click();
    }
    await dialog.getByRole("button",{name:"Conectar Grok"}).waitFor();
    await click("Omitir");
    await page.getByText("Recibe tu primer pedido").waitFor();
    assert.equal(await page.getByText("Probar ahora").getAttribute("href"),"http://127.0.0.1:"+(port+1)+"/demo");
    await click("Continuar →");
    await page.getByText("Del pedido al recibo").waitFor();
    await page.reload();
    await page.getByText("Del pedido al recibo").waitFor();
    await page.goto(origin+"/setup?paso=cobros");
    const id = page.locator("#pey-id"), key = page.locator("#pey-key");
    const verify = page.getByRole("button",{name:"Consultar cuenta",exact:true});
    const probe = page.getByRole("button",{name:"Probar API key",exact:true});
    await probe.waitFor();
    assert(await id.isHidden());
    const userId = crypto.randomUUID();
    await key.fill(userId);
    await page.getByText(/Parece el ID de Usuario/).waitFor();
    assert(await probe.isDisabled());
    await key.fill(testCredential);
    await key.press("Enter");
    assert(await probe.evaluate(b=>document.activeElement===b));
    await probe.click();
    await page.getByText(/Pey aceptó la API key/).waitFor();
    assert.equal(await key.inputValue(),"");
    await click("Limpiar");
    if (process.argv[3]) {
      await page.setViewportSize({width:1300,height:890});
      await page.screenshot({path:join(process.argv[3],"pey-inicio.png"),fullPage:true});
      await page.setViewportSize({width:360,height:760});
    }
    await click("Cuenta CoDi");
    await id.fill(userId);
    await key.fill(testCredential);
    await page.getByText(/Parece el ID de Usuario/).waitFor();
    assert(await verify.isDisabled());
    await click("Solo API key");
    assert(await id.isHidden());
    assert.equal(await id.inputValue(),"");
    assert(await probe.isEnabled());
    await click("Limpiar");
    await click("Cuenta CoDi");
    await id.fill("123 456 789 012 345 678");
    await page.getByText(/Parece una CLABE/).waitFor();
    assert(await verify.isDisabled());
    await id.fill(" 01ARZ3NDEKTS V4RRFFQ69 G5FAV ");
    await id.press("Enter");
    assert(await key.evaluate(k=>k===document.activeElement));
    await key.fill("incorrect");
    await verify.click();
    await page.getByText(/Pey rechazó la API key/).waitFor();
    assert.equal(await key.inputValue(),"");
    assert(await verify.isDisabled());
    await key.fill(testCredential);
    await key.press("Enter");
    await page.getByText(/cuenta de Pey está activa/).waitFor();
    assert.equal(await key.inputValue(),"");
    assert.equal(await id.inputValue(),"");
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert(!await page.evaluate(value=>JSON.stringify([localStorage,sessionStorage,location.href]).includes(value),testCredential));
    if (process.argv[3]) await page.screenshot({path:join(process.argv[3],"pey-movil.png"),fullPage:true});
    await page.locator("[data-step='0']").click();
    const linked = page.locator(".line small").filter({hasText:/ · Vinculada$/});
    await linked.nth(1).waitFor();
    assert.equal(await linked.count(),2);
    assert.deepEqual(errors,[]);
    console.log("OK · dos clientes simulados, reanudación, omisión, Linq, Pey solo clave, ID de usuario de 36 caracteres, ID bancario con espacios, CLABE, clave rechazada, reintento, móvil y origen.");
  } finally { await browser.close(); }
} finally { server.kill(); await server.exited; }
