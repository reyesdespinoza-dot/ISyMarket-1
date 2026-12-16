import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { openDb } from "../src/core/db";
import { identitySandbox } from "../src/api/identity_sandbox";

test("the web and mobile Cuenta share identity without exposing or replacing a local profile", async () => {
  const db = openDb();
  let handler: ReturnType<typeof identitySandbox>;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: r => handler(r) });
  const origin = "http://localhost:" + server.port;
  handler = identitySandbox(db, origin);
  const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: true });
  try {
    const web = await browser.newPage({ viewport: {width:1280,height:860} });
    const mobile = await browser.newPage({ viewport:{width:390,height:844}, isMobile:true, hasTouch:true });
    const errors:string[] = [];
    for (const p of [web,mobile]) {
      p.on("pageerror",error=>errors.push(error.message));
      p.setDefaultTimeout(5000);
      await p.goto(origin);
      await p.locator("#guest").waitFor();
      expect(await p.locator("#google").isDisabled()).toBe(true);
    }
    const capture = async (page: typeof web, name: string) => {
      if (process.env.ISM_ACCOUNT_SHOTS) await page.screenshot({path: process.env.ISM_ACCOUNT_SHOTS+"/"+name+".png",fullPage:true});
    };
    await web.locator("#toggle").click();
    expect(await web.locator("#advice").innerText()).toContain("distinta a la de tu correo");
    await capture(web,"registro");
    await capture(mobile,"entrar");
    await web.locator("#name-field input").fill("María García");
    const password = crypto.randomUUID();
    const local = JSON.stringify({name:"Nombre local",email:"local@example.test"});
    await mobile.evaluate(value=>localStorage.setItem("ism.perfil.local.v1",value),local);
    for (const p of [web,mobile]) {
      await p.locator("input[type=email]").fill("maria@example.test");
      await p.locator("#password").fill(password);
      await p.locator("#submit").click();
      await p.locator("#profile").waitFor();
      expect(await p.locator("#rename input").inputValue()).toBe("María García");
      expect(await p.evaluate(()=>document.cookie.includes("ism-identity"))).toBe(false);
      expect(await p.evaluate(()=>JSON.stringify(localStorage).includes("ism_"))).toBe(false);
    }
    await web.locator("#rename input").fill("María del Horno");
    await web.locator("#rename button").click();
    await web.getByText("Nombre guardado", {exact:false}).waitFor();
    await mobile.locator("#profile a").click();
    await mobile.getByText("María del Horno",{exact:true}).waitFor();
    await capture(mobile,"cuenta");
    expect(await mobile.evaluate(()=>localStorage.getItem("ism.perfil.local.v1"))).toBe(local);
    expect(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await mobile.getByText("María del Horno",{exact:true}).click();
    await mobile.locator("#profile").waitFor();
    await web.locator("#logout-all").click();
    await web.locator("#guest").waitFor();
    await mobile.reload();
    await mobile.locator("#guest").waitFor();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.stop(true);
    db.close();
  }
}, 35000);
