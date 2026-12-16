// Builds the ICP golden vectors. `bun run scripts/icp_vectors.ts --write` regenerates docs/icp/vectors/.
// tests/icp_vectors.test.ts rebuilds them and requires byte equality with the committed files.
import { b64uEncode, canonicalize, jsonDigest, signingInput } from "../src/icp/crypto";
import { fixtureWorld, makeGrant, makeSubmit } from "../src/icp/fixture";
import type { Envelope } from "../src/icp/schema";

export const RFC8032_VECTORS = [
  {
    name: "RFC 8032 §7.1 TEST 1",
    secret_key: "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    public_key: "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
    message: "",
    signature:
      "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
  },
  {
    name: "RFC 8032 §7.1 TEST 2",
    secret_key: "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
    public_key: "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
    message: "72",
    signature:
      "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
  },
  {
    name: "RFC 8032 §7.1 TEST 3",
    secret_key: "c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7",
    public_key: "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
    message: "af82",
    signature:
      "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a",
  },
];

// RFC 8785 §3.2.2 / §3.2.3 examples (input text, expected canonical output) plus ES number cases (Appendix B style).
export const JCS_VECTORS = [
  {
    name: "RFC 8785 §3.2.2 sample",
    input:
      '{"numbers": [333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001], "string": "\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/", "literals": [null, true, false]}',
    canonical: '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"\u20ac$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}',
  },
  {
    name: "RFC 8785 §3.2.3 property sorting (UTF-16 code units)",
    input:
      '{"\\u20ac": "Euro Sign", "\\r": "Carriage Return", "\\ufb33": "Hebrew Letter Dalet With Dagesh", "1": "One", "\\ud83d\\ude00": "Emoji: Grinning Face", "\\u0080": "Control", "\\u00f6": "Latin Small Letter O With Diaeresis"}',
    canonical:
      '{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}',
  },
  { name: "numbers: -0, 1e21, 1e20, 5e-324, 2^53-1", input: "[-0, 1e21, 1e20, 5e-324, 9007199254740991]", canonical: "[0,1e+21,100000000000000000000,5e-324,9007199254740991]" },
];

function hexOf(b: Uint8Array) {
  return Buffer.from(b).toString("hex");
}

export async function buildFlowVectors() {
  const w = await fixtureWorld();
  const grant = await makeGrant(w);
  const submit = await makeSubmit(w, grant);
  const s = await w.gateway.submit(JSON.stringify(submit));
  if (!s.ok) throw new Error("fixture submit denied: " + s.reason);
  w.now.t += 1_000;
  await w.gateway.runNext();
  const receipt = w.gateway.receipt(s.job_id, "buyer-a") as Envelope;
  const unsigned = (e: Envelope) => ({ v: e.v, type: e.type, key_id: e.key_id, body: e.body });
  const sample = (e: Envelope) => ({
    envelope: e,
    signing_input_hex: hexOf(signingInput(e.type, unsigned(e) as never)),
    jcs_body: canonicalize(e.body),
  });
  return {
    note: "Deterministic fixture (public seeds in src/icp/fixture.ts). Not real keys, no money.",
    keys: {
      [w.issuer.keyId]: { owner: w.issuer.ownerId, public_key_b64u: b64uEncode(w.issuer.publicRaw) },
      [w.provider.keyId]: { owner: w.provider.ownerId, public_key_b64u: b64uEncode(w.provider.publicRaw) },
      [w.buyerA.keyId]: { owner: w.buyerA.ownerId, public_key_b64u: b64uEncode(w.buyerA.publicRaw) },
    },
    grant: sample(grant),
    submit: { ...sample(submit), request_digest: await jsonDigest(submit.body) },
    receipt: sample(receipt),
  };
}

export async function buildAll(): Promise<Record<string, string>> {
  return {
    "ed25519_rfc8032.json": JSON.stringify(RFC8032_VECTORS, null, 2) + "\n",
    "jcs_rfc8785.json": JSON.stringify(JCS_VECTORS, null, 2) + "\n",
    "flow_v0.json": JSON.stringify(await buildFlowVectors(), null, 2) + "\n",
  };
}

if (import.meta.main && process.argv.includes("--write")) {
  const dir = import.meta.dir + "/../docs/icp/vectors/";
  for (const [name, text] of Object.entries(await buildAll())) {
    await Bun.write(dir + name, text);
    console.log("wrote", dir + name);
  }
}
