import {expect, test} from "bun:test";
import {configIssues, inspectRouting, linqWebhookUrl, remoteIssues} from "../src/channels/linq_readiness";
import {LinqHttpSubscriber, LinqSender} from "../src/channels/linq";

const env = {
  LINQ_API_KEY: crypto.randomUUID(),
  LINQ_WEBHOOK_SECRET: "whsec_" + Buffer.from(crypto.randomUUID()).toString("base64"),
  ISYMARKET_PUBLIC_URL: "https://market.example",
  LINQ_NUMBER: "+15550000001",
};
const target = linqWebhookUrl(env.ISYMARKET_PUBLIC_URL);
const sub = { target_url:target, subscribed_events:["message.received"], is_active:true, phone_numbers:[env.LINQ_NUMBER] };

test("Linq preflight never connects with incomplete configuration or prints provider details", async () => {
  const calls:string[] = [];
  const denied = (async (url: string) => {
    calls.push(url);
    return new Response(env.LINQ_API_KEY, { status:403 });
  }) as typeof fetch;
  expect(configIssues(env)).toEqual([]);
  expect(await remoteIssues({...env, ISYMARKET_PUBLIC_URL:"https://user:pw@market.example"},denied)).toHaveLength(1);
  expect(await remoteIssues({...env, LINQ_WEBHOOK_SECRET:"invalid"},denied)).toHaveLength(1);
  expect(calls).toHaveLength(0);
  const errors = await remoteIssues(env, denied);
  expect(errors).toHaveLength(1);
  expect(errors.join(" ")).not.toContain(env.LINQ_API_KEY);
  expect(calls).toHaveLength(1);
});

test("Only an active shared line with one matching, filtered subscription passes preflight", async () => {
  const calls:string[] = [];
  const run = (subscriptions:unknown[], line_status = "ACTIVE") => remoteIssues(env, (async (url:string, opts:RequestInit) => {
    calls.push(opts.method + " " + url);
    expect(opts.redirect).toBe("error");
    return Response.json(url.endsWith("/phone_numbers")
      ? {phone_numbers:[{phone_number:env.LINQ_NUMBER,line_status}]} : {subscriptions});
  }) as typeof fetch);
  expect(await run([sub])).toEqual([]);
  expect(calls).toEqual(["GET https://api.linqapp.com/api/partner/v3/phone_numbers", "GET https://api.linqapp.com/api/partner/v3/webhook-subscriptions"]);
  expect(await run([sub],"FLAGGED")).toHaveLength(1);
  expect(await run([sub,sub])).toHaveLength(1);
  for (const invalid of [{phone_numbers:[]}, {is_active:false}, {target_url:target.split("?")[0]}, {subscribed_events:["message.sent"]}]) {
    expect(await run([{...sub,...invalid}])).toHaveLength(1);
  }
});

test("Linq V3 subscription and message adapters send the expected body to an isolated mock", async () => {
  const calls: {path:string, method:string, body:unknown}[] = [];
  const request = (async (url:string, opts:RequestInit) => {
    calls.push({path:new URL(url).pathname, method:opts.method!, body:JSON.parse(String(opts.body))});
    return Response.json({ id:"subscription", signing_secret:env.LINQ_WEBHOOK_SECRET, message:{id:"message"} });
  }) as typeof fetch;
  const base = "https://mock.invalid";
  await new LinqHttpSubscriber(base, request).subscribe(env.LINQ_API_KEY, target, env.LINQ_NUMBER);
  const result = await new LinqSender(env.LINQ_API_KEY, base, request).send("aaaabbbb", "Hola");
  expect(result).toEqual({ok:true,id:"message"});
  expect(calls).toEqual([
    {method:"POST",path:"/v3/webhook-subscriptions",body:{target_url:target,phone_numbers:[env.LINQ_NUMBER],subscribed_events:["message.received"]}},
    {method:"POST",path:"/v3/chats/aaaabbbb/messages",body:{message:{parts:[{type:"text",value:"Hola"}]}}},
  ]);
});

test("Read-only inventory counts only matching incoming routes and masks all account identifiers", async () => {
  const existing = {...sub, target_url:"https://private.example/webhooks/linq", phone_numbers:[]};
  const request = (async (url:string, opts:RequestInit) => {
    expect(opts.method).toBe("GET");
    return Response.json(url.endsWith("/phone_numbers") ?
      {phone_numbers:[{phone_number:env.LINQ_NUMBER,line_status:"ACTIVE"}]} :
      {subscriptions:[sub,existing,{...sub,is_active:false},{...sub,phone_numbers:["+15550000002"]},{...sub,subscribed_events:["message.sent"]}]});
  }) as typeof fetch;
  const info = await inspectRouting({LINQ_API_KEY: env.LINQ_API_KEY},request);
  expect(info).toEqual([{index:1,active:true,market:1,other:1,allNumbers:1}]);
});
