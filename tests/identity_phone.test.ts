import { expect, test } from "bun:test";
import { openDb } from "../src/core/db";
import { verifyChain } from "../src/core/audit";
import { identitySandbox } from "../src/api/identity_sandbox";
import { phoneEndpoint } from "../src/api/identity_phone";
import { phonePairing, readProfile } from "../src/market/sandbox_identity";

test("only the owning browser can link an iPhone and revoke its read-only session", async () => {
  const db = openDb();
  const site = "http://localhost:18867", ip = "192.168.1.2";
  let now = Date.now();
  const pairing = phonePairing(db, () => now);
  const web = identitySandbox(db, site, undefined, pairing);
  const endpoint = phoneEndpoint(pairing, ip, () => now);
  const post = (path: string, body: object, cookie = "") => web(new Request(site + "/auth/" + path, {
    method: "POST", headers: { host: "localhost:18867", origin:site, "content-type":"application/json", cookie },
    body: JSON.stringify(body),
  }));
  const phone = (path: string, code = "", raw = "", extra = {}) => endpoint(new Request("https://" + ip + ":18868/" + path, {
    method: "POST", headers: { host: ip + ":18868", "content-type":"application/json", authorization: "Bearer " + raw, ...extra },
    body: JSON.stringify({ code }),
  }));
  try {
    expect(() => phoneEndpoint(pairing,"0.0.0.0")).toThrow();
    const details = { name:"Miga", email:"miga@example.test", password:"frase larga de prueba" };
    const signup = await post("register", details);
    const id = (await signup.json() as any).user.id;
    const session = (r:Response) => r.headers.get("set-cookie")!.split(";")[0]!;
    const cookie = session(signup);
    const code = async (c = cookie) => (await (await post("phone", {id}, c)).json() as any).code;
    expect((await post("phone",{id})).status).toBe(401);
    expect((await post("phone",{id:"other"},cookie)).status).toBe(401);
    expect((await phone("auth/login")).status).toBe(404);
    expect((await phone("me","",cookie.split("=")[1])).status).toBe(401);
    const old = await code(), next = await code();
    expect((await phone("pair",old)).status).toBe(401);
    now += 120000;
    expect((await phone("pair",next)).status).toBe(401);
    const pin = await code();
    expect(pin).toMatch(/^[0-9]{8}$/);
    expect((await phone("pair",pin,"",{origin:site})).status).toBe(403);
    expect((await phone("pair",pin,"",{cookie})).status).toBe(403);
    const result = await Promise.all([phone("pair",pin), phone("pair",pin)]);
    expect(result.map(r => r.status).sort()).toEqual([200,401]);
    const linked = await result.find(r => r.ok)!.json() as any;
    expect(linked.user.id).toBe(id);
    expect(() => readProfile(db, linked.token)).toThrow();
    await post("name",{id,name:"Horno"},cookie);
    const me = () => phone("me","",linked.token);
    expect((await (await me()).json() as any).user.name).toBe("Horno");
    const revoked = await code();
    await post("logout",{},cookie);
    expect((await phone("pair",revoked)).status).toBe(401);
    expect((await me()).status).toBe(200);
    const another = session(await post("login",details));
    const other = await (await phone("pair",await code(another))).json() as any;
    expect((await phone("logout","",other.token)).status).toBe(200);
    expect((await phone("me","",other.token)).status).toBe(401);
    await post("logout-all",{},another);
    expect((await me()).status).toBe(401);
    for (let i=0;i<10;i++) await phone("pair","invalid");
    expect((await phone("pair","invalid")).status).toBe(429);
    expect(verifyChain(db).ok).toBe(true);
  } finally { db.close(); }
});

import { chromium } from "playwright-core";
// @ts-expect-error The offline storefront is JavaScript.
import { demo } from "../movil/servidor.js";

test("web generates a code and the native view can return to an untouched local profile", async () => {
  const db = openDb();
  const pair = phonePairing(db);
  let web: ReturnType<typeof identitySandbox>;
  const server = Bun.serve({ port: 0, hostname:"127.0.0.1", fetch:r=>web(r) });
  const origin = "http://localhost:" + server.port;
  web = identitySandbox(db, origin, undefined, pair);
  const bundle = Bun.serve({ port:0, hostname:"127.0.0.1", fetch:demo });
  const browser = await chromium.launch({ executablePath:process.env.CHROME || "/usr/bin/google-chrome" });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4500);
    await page.goto(origin);
    await page.locator("#toggle").click();
    await page.locator("#name-field input").fill("Alma");
    await page.locator("input[type=email]").fill("alma@example.test");
    await page.locator("#password").fill(crypto.randomUUID());
    await page.locator("#submit").click();
    await page.locator("#phone").click();
    await page.locator("#pair").waitFor();
    const code = (await page.locator("#pair").textContent())?.match(/\d{4} \d{4}/)?.[0].replace(" ","");
    const link = pair.redeem(code);
    const app = await browser.newPage({viewport:{width:375,height:812}, isMobile:true});
    app.setDefaultTimeout(4500);
    const local = JSON.stringify({name:"Perfil previo", email:"local@example.test"});
    await app.addInitScript(data=>{
      localStorage.setItem("ism.perfil.local.v1",data);
      const w = window as any;
      w.CajaIOS = { cuenta: (action:string) => { w.lastAccountAction = action; } };
    },local);
    await app.goto(String(bundle.url));
    await app.locator('[data-act="cuenta"]').first().click();
    await app.getByText("Perfil previo").click({trial:true});
    await app.getByText("Vincular con la web").click();
    expect(await app.evaluate(()=>(window as any).lastAccountAction)).toBe("pair");
    await app.evaluate(user=>(window as any).cuentaEstado(user,true,""), link.user);
    await app.getByText("Alma",{exact:true}).waitFor();
    expect(await app.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await app.getByText("Cerrar sesión en el iPhone").click();
    expect(await app.evaluate(()=>(window as any).lastAccountAction)).toBe("logout");
    await app.evaluate(()=>(window as any).cuentaEstado(null,false,""));
    await app.getByText("Perfil previo").waitFor();
    expect(await app.evaluate(()=>localStorage.getItem("ism.perfil.local.v1"))).toBe(local);
    await page.locator("#logout-all").click();
    await page.locator("#guest").waitFor();
    expect(await page.locator("#pair").textContent()).toBe("");
    expect(()=>pair.me(link.token)).toThrow();
  } finally {
    await browser.close();
    bundle.stop(true);
    server.stop(true);
    db.close();
  }
}, 30000);
