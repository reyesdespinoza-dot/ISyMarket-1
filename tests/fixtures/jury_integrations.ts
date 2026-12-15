// Stand-alone child for ui_jury_check.ts. No network access to providers.
import { strict as assert } from "node:assert";
import { verifyPey, verifyPeyKey } from "../../scripts/jury_pey";
import { linqWebhookUrl } from "../../src/channels/linq_readiness";

const number = process.env.LINQ_NUMBER!;
const peyKey = process.env.JURY_TEST_CREDENTIAL!;
const peyId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
let outcome: string | number = "active";
let checks = 0, discarded = 0;
globalThis.fetch = (async (input: string, init?:RequestInit) => {
  if (init?.method !== "GET" || init.redirect !== "error") throw new Error("Expected read-only request");
  const headers = new Headers(init.headers);
  if (input === "https://api.pey.mx/transaction/api-key") {
    const authorized = headers.get("authorization") === "Bearer "+peyKey;
    const stream = new ReadableStream({cancel() { discarded++; }});
    return new Response(stream,{status:authorized ? 200 : 401,headers:{"content-type":"application/json"}});
  }
  if (input === "https://api.pey.mx/bank-account/"+peyId) {
    checks++;
    if (headers.get("authorization") !== "Bearer "+peyKey) return new Response(null,{status:401});
    if (typeof outcome==="number") return Response.json({error:{message:peyKey}}, {status:outcome});
    return Response.json({id:peyId,codiStatus:outcome,alias:peyKey});
  }
  if (headers.get("authorization") !== "Bearer "+process.env.LINQ_API_KEY) throw new Error("Expected test key.");
  if (input.endsWith("/v3/phone_numbers")) return Response.json({phone_numbers:[{line_status:"ACTIVE",phone_number:number}]});
  if (input.endsWith("/v3/webhook-subscriptions")) return Response.json({subscriptions:[{
    target_url:linqWebhookUrl(process.env.ISYMARKET_PUBLIC_URL!), subscribed_events:["message.received"],is_active:true,phone_numbers:[number],
  }]});
  throw new Error("Unexpected network request.");
}) as typeof fetch;
for (const id of ["..","/test-id","123 456 789 012 345 678", "123-456-789-012-345-678", ""]) {
  assert.equal((await verifyPey(peyKey,id)).ok,false);
}
assert.equal((await verifyPey("Bearer "+peyKey,peyId)).ok,false);
assert.match((await verifyPey(peyKey,crypto.randomUUID())).message,/ID de Usuario/);
assert.equal((await verifyPeyKey(crypto.randomUUID())).ok,false);
assert.equal(discarded,0);
assert.equal((await verifyPeyKey("wrong")).ok,false);
const accepted = await verifyPeyKey(peyKey);
assert(accepted.ok && "status" in accepted && accepted.status === "KEY_ACCEPTED");
assert(!JSON.stringify(accepted).includes(peyKey));
assert.equal(discarded,2);
assert.equal(checks,0);
for (outcome of [400,401,403,404,429,503,"unexpected","PENDING","processing","ERROR","active"]) {
  const response = await verifyPey(peyKey,peyId.slice(0,12)+" \u200B "+peyId.slice(12));
  assert.equal(response.ok,typeof outcome==="string" && outcome!=="unexpected");
  if ("status" in response) assert.equal(response.status,String(outcome).toUpperCase());
  assert(!JSON.stringify(response).includes(peyKey));
  if (outcome===404) assert.match(response.message,/bankAccountId/);
  if (outcome===429) assert.match(response.message,/límite/);
}
assert.equal(checks,11);
await import("../../scripts/jury");
