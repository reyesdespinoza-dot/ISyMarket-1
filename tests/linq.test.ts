import { expect, test } from "bun:test";
import { harness } from "./helpers";
import { fixtureLinq, linqTick, openForPickup } from "../src/channels/linq_agent";
import { signStandardWebhook } from "../src/payments/standard_webhooks";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import type { PaymentsConfig } from "../src/payments/payments";

const secret = "whsec_" + Buffer.from("linq-demo-test-only-00000").toString("base64");
function setup() {
  const linq = fixtureLinq({ platformSecret: secret });
  const client = new FixturePeyClient();
  const pay: PaymentsConfig = { mode: "fixture", client, webhookSecret: secret, accountOwnerHandle: null, platformAuthorized: false, qrExpirationS: 900 };
  const publicUrl = "https://market.example";
  const h = harness(pay, { publicUrl, linq });
  const db = h.db;
  const tick = () => linqTick({ db, linq, pay, publicUrl });
  async function shop(slug: string, approval = true) {
    const owner = await h.user(slug);
    pay.accountOwnerHandle ??= slug;
    const provider = await owner.call("POST", "/v1/providers", { kind: "HUMAN", display_name: slug });
    const site = await owner.call("POST", "/v1/sites", { provider_id: provider.json.id, slug, name: slug });
    const path = "/v1/sites/" + site.json.id;
    const products = [{ sku: "PAN", name: "Bolillo", price_cents: 250 }, { sku: "DULCE", name: "Concha", price_cents: 1000 }];
    expect((await owner.call("POST", path + "/products", { products })).status).toBe(201);
    expect((await owner.call("POST", path + "/publish")).status).toBe(201);
    const settings = await owner.call("POST", path + "/linq", { enabled: true, zone_cp: null, studio_approval: approval });
    expect(settings.json.settings?.enabled, JSON.stringify(settings.json.error)).toBe(true);
    return { owner, path, slug, products };
  }
  const sent = linq.recorder!.sent;
  async function send(text: string, id = String(Math.random()), group = false, valid = true) {
    const ts = Math.floor(Date.now()/1000);
    const event = { event_type: "message.received", event_id: id, data: { chat: { id: "aaaa1111", is_group: group },
      sender_handle: { handle: "+525500000001" }, parts: [{ type: "text", value: text }] } };
    const before = sent.length;
    const response = await h.anon.call("POST", "/v1/webhooks/linq", event, {
      "webhook-id": id, "webhook-timestamp": String(ts),
      "webhook-signature": valid ? signStandardWebhook(secret, id, ts, JSON.stringify(event)) : "invalid",
    });
    expect(response.status).toBe(valid ? 200 : 401);
    expect(response.json.failed).toBeUndefined();
    return sent.slice(before).map(x => x.text).join("\n");
  }
  return { shop, send, tick, h, db, sent, client, linq };
}

test("Linq shared number → published catalog → proposal → Pey → fulfillment", async () => {
  const { shop, send, tick, h, sent, client } = setup();
  const { owner, path } = await shop("panaderia");
  expect(await send("tienda:panaderia", "bad", false, false)).toBe("");
  expect(await send("tienda:panaderia", "group", true)).toBe("");
  expect(await send("tienda:panaderia", "hello")).toContain("panaderia");
  expect(await send("tienda:panaderia", "hello")).toBe("");
  expect(await send("tienen bolillos")).toContain("2.50");
  expect(await send("quiero 2 bolillos y una concha")).toContain("$15");
  expect(await send("sí", "ok")).toContain("pedido");
  expect(await send("sí", "ok")).toBe("");
  const list = (await owner.call("GET", path + "/orders")).json;
  const orders = list.orders ?? list;
  expect(orders).toHaveLength(1);
  const order = orders[0];
  expect(order.total_cents).toBe(1500);
  expect(order.via_imessage).toBe(1);
  expect(client.links.size).toBe(0);
  const url = "/v1/orders/" + order.id;
  expect((await owner.call("POST", url + "/propose-time", { prep_minutes: 15 })).status).toBe(201);
  await tick();
  expect(sent.at(-1)?.text).toContain("15 min");
  expect(client.links.size).toBe(0);
  expect(await send("sí")).toContain("fixture://pey/");
  expect(client.links.size).toBe(1);
  expect(await send("ya pagué")).not.toContain("Pago confirmado");
  const hook = client.payLink([...client.links.keys()][0]!, secret);
  const response = await h.app(new Request("http://t/v1/webhooks/pey", { method: "POST", headers: hook.headers, body: hook.body }));
  expect((await response.json() as any).outcome).toBe("CONFIRMED");
  await tick();
  await tick();
  expect(sent.filter(s => s.text.includes("Pago confirmado"))).toHaveLength(1);
  expect((await owner.call("GET", path + "/orders")).json[0].status).toBe("PAID");
  expect(h.db.query("SELECT 1 FROM site_notifications WHERE order_id=? AND kind='SALE_CONFIRMED'").get(order.id)).toBeTruthy();
  expect((await owner.call("GET", path + "/linq")).json.orders[0].status).toBe("PAID");
  for (const status of ["PREPARING", "READY", "DELIVERED"]) {
    expect((await owner.call("POST", url + "/fulfillment", { status })).status).toBe(201);
    await tick();
  }
  expect(sent.at(-1)?.text).toContain("entregó");
});

test("Only open, opted-in stores with available products in this municipality appear", async () => {
  const { shop, send } = setup();
  const {owner,path} = await shop("horno");
  const zone = { vecinito_enabled:true, vecinito_radius_m:1000, vecinito_capacity:10, vecinito_prep_minutes:15, vecinito_hours:"24/7" };
  expect((await owner.call("POST", path + "/linq", {zone_cp:"06700"})).json.settings.zone_cp).toBe("06700");
  expect(await send("bolillos 06700")).not.toContain("tienda:horno");
  await owner.call("POST", path + "/vecinito", zone);
  expect(await send("bolillos 06700")).toContain("tienda:horno");
  expect(await send("bolillos 01000")).not.toContain("tienda:horno");
  await owner.call("POST", path + "/linq", {hours:"cerrado"});
  expect(await send("bolillos 06700")).not.toContain("tienda:horno");
  const night = new Date("2026-01-10T07:00:00Z");
  expect(openForPickup("23:00-02:00", night)).toBe(true);
  expect(openForPickup("09:00-20:00", night)).toBe(false);
  expect(openForPickup(null, night)).toBe(false);
});

test("Linq rejects a stale quote and rechecks permission before placing the order", async () => {
  const {shop,send,client} = setup();
  const {owner,path,products} = await shop("horno", false);
  await send("tienda:horno");
  expect(await send("quiero 2 bolillos")).toContain("$5");
  products[0]!.price_cents = 350;
  expect((await owner.call("POST",path + "/products",{products})).status).toBe(201);
  expect((await owner.call("POST",path + "/publish")).status).toBe(201);
  expect(await send("sí")).toContain("cambiar su catálogo");
  expect(await send("quiero 2 bolillos")).toContain("$7");
  await owner.call("POST",path + "/linq",{can_order:false});
  expect(await send("sí")).toContain("solo responde consultas");
  expect((await owner.call("GET",path + "/orders")).json).toHaveLength(0);
  expect(client.links.size).toBe(0);
});

test("A shared chat cannot approve an order in the wrong shop or duplicate a confirmation", async () => {
  const {shop,send,tick,sent,client} = setup();
  const {owner,path} = await shop("horno");
  const second = await shop("cafe");
  expect((await second.owner.call("GET", path + "/linq")).status).toBe(404);
  await send("tienda:horno");
  await send("quiero una concha");
  await Promise.all([send("sí"),send("sí")]);
  const orders = (await owner.call("GET",path + "/orders")).json;
  expect(orders).toHaveLength(1);
  await send("tienda:cafe");
  const url = "/v1/orders/" + orders[0].id;
  expect((await owner.call("POST", url + "/propose-time", {prep_minutes:20})).status).toBe(201);
  await tick();
  expect(sent.at(-1)?.text).not.toContain("20 min");
  await send("sí");
  expect(client.links.size).toBe(0);
  await send("tienda:horno");
  await tick();
  expect(sent.at(-1)?.text).toContain("20 min");
  await send("no");
  expect((await owner.call("GET",path + "/orders")).json[0].status).toBe("CANCELLED");
  expect(client.links.size).toBe(0);
});

test("Handoff can be answered once by this shop only. BAJA suppresses replies until ALTA", async () => {
  const {shop, send, tick, sent, db} = setup();
  const {owner,path} = await shop("horno");
  const cafe = await shop("cafe");
  await send("tienda:horno");
  await send("hablar con la tienda");
  const pending = (await owner.call("GET", path + "/linq")).json.needs_human;
  expect(pending).toHaveLength(1);
  const resolve = "/linq/conversations/" + pending[0].conversation_id + "/resolve";
  const message = {reply:"Llámame por favor"};
  expect((await cafe.owner.call("POST", cafe.path + resolve, message)).status).toBe(404);
  expect((await owner.call("POST",path + resolve, message)).status).toBe(201);
  expect((await owner.call("POST",path + resolve, message)).status).toBe(404);
  await tick();
  expect(sent.at(-1)?.text).toContain(message.reply);
  const rows = db.query("SELECT body FROM linq_outbox").all() as {body:Uint8Array}[];
  expect(rows.every(r => !Buffer.from(r.body).includes(message.reply))).toBe(true);
  expect(await send("BAJA")).toBe("");
  expect(await send("tienda:horno")).toBe("");
  await send("ALTA");
  expect(await send("tienda:horno")).toContain("horno");
});

test("Dedicated number seals credentials, isolates webhook secrets and disconnects", async () => {
  const { shop, linq, h } = setup();
  const { owner, path } = await shop("horno");
  const api_key = crypto.randomUUID();
  linq.subscriber.subscribe = async () => ({ id:"test", signingSecret:secret });
  const connected = await owner.call("POST",path+"/linq/connect",{linq_number:"+15550000001",api_key});
  expect(connected.json.own_connection?.key_hint).toBe(api_key.slice(-4));
  expect(JSON.stringify(connected.json)).not.toContain(api_key);
  expect((await h.anon.call("GET","/v1/public/stores/horno/imessage")).json.available).toBe(false);
  const ts = Math.floor(Date.now()/1000);
  const event = {event_type:"message.received",data:{chat:{id:"deadbeef",is_group:false}, sender_handle:{handle:"+15550000002"},parts:[{type:"text",value:"tienen bolillos"}]}};
  const headers = { "webhook-id":"own", "webhook-timestamp":String(ts), "webhook-signature":signStandardWebhook(secret,"own",ts,JSON.stringify(event)) };
  const hook = "/v1/webhooks/linq/" + connected.json.site_id;
  expect((await h.anon.call("POST",hook,event,headers)).status).toBe(200);
  expect(linq.recorder!.sent.some(r=>r.text.includes("2.50"))).toBe(true);
  expect((await owner.call("POST",path+"/linq/disconnect",{})).json.own_connection.status).toBe("DISABLED");
  expect((await h.anon.call("POST",hook,event,headers)).status).toBe(404);
});

test("Consultation, price, explicit consent and opt-out are independent of template and payment", async () => {
  const {shop,send,tick,client,db,sent} = setup();
  const {owner,path} = await shop("horno", false);
  await send("tienda:horno");
  expect(await send("quiero 2 bolillos, una concha")).toContain("$15");
  await send("sí pero no quiero comprar todavía");
  expect(client.links.size).toBe(0);
  expect(await send("sí")).toContain("fixture://pey");
  expect(client.links.size).toBe(1);
  expect(JSON.stringify(db.query("SELECT state,sender_hash FROM linq_conversations").all())).not.toContain("horno");
  expect((await owner.call("GET", path + "/linq")).json.orders[0].total_cents).toBe(1500);
  await send("stop");
  const count = sent.length;
  const url = "/v1/orders/" + (await owner.call("GET", path + "/orders")).json[0].id;
  expect((await owner.call("POST", url + "/cancel", {})).status).toBe(201);
  await tick();
  expect(sent.length).toBe(count);
});

test("A daily cap limits outbound messages, including under repeated requests", async () => {
  const {shop,send,sent} = setup();
  const {owner,path} = await shop("horno");
  await owner.call("POST", path + "/linq", {daily_cap:10});
  await send("tienda:horno");
  for (let i=0;i<11;i++) await send("hola");
  expect(sent).toHaveLength(10);
  expect(await send("BAJA")).toBe("");
});

test("One dedicated Linq number cannot be connected by two shops or reuse the shared line", async () => {
  const {shop, linq} = setup();
  const a = await shop("cafe");
  const b = await shop("horno");
  const body = { api_key:crypto.randomUUID(), linq_number:"+1 555-000-0012" };
  const connect = (store:typeof a, linq_number = body.linq_number) =>
    store.owner.call("POST",store.path + "/linq/connect",{...body,linq_number});
  const calls: string[] = [];
  linq.subscriber.subscribe = async (_, url, number) => {
    calls.push(number);
    expect(url).toEndWith("/v1/webhooks/linq/" + a.path.split("/").at(-1) + "?version=2026-02-03");
    await Bun.sleep(30);
    return { id:"test", signingSecret:secret };
  };
  expect((await connect(a, linq.platformNumber!)).status).toBe(409);
  const [first,second] = await Promise.all([connect(a),connect(b,"+15550000012")]);
  expect(first.status).toBe(201);
  expect(second.status).toBe(409);
  expect((await connect(b)).status).toBe(409);
  expect(calls).toEqual(["+15550000012"]);
});

test("Even signed events routed to the wrong line are ignored", async () => {
  const {h,shop,sent} = setup();
  await shop("horno");
  const id = crypto.randomUUID(), ts = Math.floor(Date.now() / 1000);
  const body = { event_type:"message.received", data:{ chat:{ id:"aaaabbbb", is_group:false, owner_handle:{handle:"+15550000003"} },
    sender_handle:{handle:"+15550000004"}, parts:[{type:"text",value:"tienda:horno"}] } };
  const r = await h.anon.call("POST","/v1/webhooks/linq",body,{
    "webhook-id":id,"webhook-timestamp":String(ts),"webhook-signature":signStandardWebhook(secret,id,ts,JSON.stringify(body)),
  });
  expect(r.json.ignored).toBe("wrong_line");
  expect(sent).toHaveLength(0);
});
