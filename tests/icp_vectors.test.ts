import { expect, test } from "bun:test";
import { buildAll } from "../scripts/icp_vectors";
import { openEnvelope, KeyRegistry } from "../src/icp/envelope";
import { b64uDecode } from "../src/icp/crypto";

const dir = import.meta.dir + "/../docs/icp/vectors/";

test("golden vectors in docs/icp/vectors are reproducible byte-for-byte", async () => {
  for (const [name, text] of Object.entries(await buildAll())) {
    expect(await Bun.file(dir + name).text()).toBe(text);
  }
});

test("flow vectors verify with only the published public keys", async () => {
  const flow = JSON.parse(await Bun.file(dir + "flow_v0.json").text());
  const r = new KeyRegistry();
  const roles: Record<string, ("grant" | "submit" | "receipt")[]> = {
    isymarket: ["grant"],
    "buyer-a": ["submit"],
    "prov-demo": ["receipt"],
  };
  for (const [keyId, k] of Object.entries(flow.keys as Record<string, { owner: string; public_key_b64u: string }>))
    r.add({ keyId, ownerId: k.owner, publicRaw: b64uDecode(k.public_key_b64u)!, types: roles[k.owner]! });
  await openEnvelope(JSON.stringify(flow.grant.envelope), "grant", r);
  await openEnvelope(JSON.stringify(flow.receipt.envelope), "receipt", r);
  // submit embeds the grant: both signatures must hold
  const { env } = await openEnvelope(JSON.stringify(flow.submit.envelope), "submit", r);
  expect(env.body.grant).toEqual(flow.grant.envelope);
  expect(flow.receipt.envelope.body.request_digest).toBe(flow.submit.request_digest);
});
