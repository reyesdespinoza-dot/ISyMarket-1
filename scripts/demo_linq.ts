// Demo aislada. Una tienda y un chat efímeros para dos vistas en el mismo navegador.
import { harness } from "../tests/helpers";
import { fixtureLinq, linqTick } from "../src/channels/linq_agent";
import { signStandardWebhook } from "../src/payments/standard_webhooks";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import type { PaymentsConfig } from "../src/payments/payments";

const port = Number(process.argv[2] ?? 18839);
const hostname = "127.0.0.1";
const publicUrl = `http://${hostname}:${port}`;
const secret = () => "whsec_" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
const webhookSecret = secret(), platformSecret = secret();
const client = new FixturePeyClient();
const pay: PaymentsConfig = { mode: "fixture", client, webhookSecret, accountOwnerHandle: "horno", platformAuthorized: false, qrExpirationS: 900 };
const linq = fixtureLinq({ platformSecret });
const webDir = import.meta.dir + "/../src/web";
const { app, db, user, anon } = harness(pay, { linq, publicUrl, webDir });
const owner = await user("horno");
async function create(path: string, data: Record<string, unknown> = {}) {
  const r = await owner.call("POST", path, data);
  if (r.status >= 400) throw new Error(path + " " + r.json?.error?.message);
  return r.json;
}
const name = "Horno de barrio";
const providerId = (await create("/v1/providers", { kind: "HUMAN", display_name: name })).id;
const activeSiteId = (await create("/v1/sites", { provider_id: providerId, slug: "horno", name })).id;
const shop = "/v1/sites/" + activeSiteId;
await create(shop + "/products", { products: [
  { sku: "PAN", name: "Bolillo", price_cents: 250 },
  { sku: "DULCE", name: "Concha", price_cents: 1000 },
  { sku: "DONA", name: "Dona de chocolate", price_cents: 1000 },
] });
await create(shop + "/publish");
await create(shop + "/vecinito", {vecinito_enabled:true, vecinito_radius_m:1000, vecinito_capacity:10, vecinito_prep_minutes:15, vecinito_hours:"24/7"});
await create(shop + "/linq", {enabled:true, zone_cp:"06700", studio_approval:true});
const customer: {from: string; text:string}[] = [];
let seen = 0;
async function tick() {
  await linqTick({ db, pay, linq, publicUrl });
  for (const m of linq.recorder!.sent.slice(seen)) customer.push({from:"shop", text:m.text});
  seen = linq.recorder!.sent.length;
}
const pending = () => Array.from(client.links).reverse().find(([,v]) => v.status === "PENDING");
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const server = Bun.serve({ hostname, port, maxRequestBodySize: 256_000, async fetch(req) {
  const url = new URL(req.url);
  if (req.headers.get("host") !== `${hostname}:${port}` || (req.method === "POST" && req.headers.get("origin") !== publicUrl)) return json({}, 403);
  if (url.pathname === "/demo") {
    const html = await Bun.file(webDir + "/studio.html").text();
    const chat = await Bun.file(import.meta.dir + "/demo_linq.html").text();
    return new Response(html.replace('<script src="/studio.js" type="module"></script>', () => chat), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" },
    });
  }
  if (!url.pathname.startsWith("/demo/")) return app(req);
  if (req.method !== "POST") return json({}, 405);
  if (url.pathname === "/demo/start") return json({account:{handle:"horno", name, providerId, token:owner.token}, activeSiteId});
  if (url.pathname === "/demo/send") {
    const text = String((await req.json() as { text?: string }).text ?? "").trim().slice(0, 400);
    if (!text) return json({}, 400);
    const id = crypto.randomUUID(), ts = Math.floor(Date.now()/1000);
    const event = { event_type:"message.received", event_id:id, data:{ chat:{id:"aaaa1111",is_group:false},
      sender_handle:{handle:"+15550000001"}, parts:[{type:"text",value:text}] } };
    const response = await anon.call("POST", "/v1/webhooks/linq", event, {
      "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": signStandardWebhook(platformSecret,id,ts,JSON.stringify(event)),
    });
    if (response.status !== 200 || response.json.failed) return json({}, 503);
    customer.push({from:"buyer",text});
  } else if (url.pathname === "/demo/pay") {
    const link = pending();
    if (!link) return json({}, 409);
    const hook = client.payLink(link[0], webhookSecret);
    const r = await app(new Request(publicUrl + "/v1/webhooks/pey", {method:"POST",headers:hook.headers,body:hook.body}));
    if ((await r.json() as {outcome:string}).outcome !== "CONFIRMED") return json({},409);
  } else if (url.pathname !== "/demo/updates") return json({},404);
  await tick();
  return json({ messages:customer.slice(-60), payable:!!pending() });
}});
console.log(`Linq y Pey simulados · ${publicUrl}/demo`);
