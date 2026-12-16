import { describe, expect, test } from "bun:test";
import { canonicalize, parseStrict, IcpJsonError, ICP_LIMITS } from "../src/icp/json";
import { b64uDecode, ed25519Sign, ed25519Verify, signingInput, signingKeyFromSeed } from "../src/icp/crypto";
import { validateEnvelope } from "../src/icp/schema";
import { JCS_VECTORS, RFC8032_VECTORS } from "../scripts/icp_vectors";

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const LOOSE = { ...ICP_LIMITS, integersOnly: false };

function code(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    return e instanceof IcpJsonError ? e.code : `other:${(e as Error).message}`;
  }
  return "accepted";
}

describe("RFC 8785 JCS", () => {
  for (const v of JCS_VECTORS)
    test(v.name, () => {
      expect(canonicalize(parseStrict(v.input, LOOSE))).toBe(v.canonical);
    });
  test("NaN / Infinity cannot be canonicalized", () => {
    expect(code(() => canonicalize(NaN))).toBe("non_finite");
    expect(code(() => canonicalize([Infinity]))).toBe("non_finite");
  });
});

describe("strict parser rejects ambiguous JSON", () => {
  const cases: [string, string | Uint8Array, string][] = [
    ["duplicate key", '{"a":1,"a":1}', "duplicate_key"],
    ["duplicate key via escape", '{"a":1,"\\u0061":2}', "duplicate_key"],
    ["float in ICP mode", '{"a":1.5}', "not_integer"],
    ["exponent in ICP mode", '{"a":1e3}', "not_integer"],
    ["unsafe integer", '{"a":9007199254740993}', "unsafe_integer"],
    ["-0", '{"a":-0}', "negative_zero"],
    ["NaN literal", '{"a":NaN}', "syntax"],
    ["Infinity literal", '{"a":Infinity}', "syntax"],
    ["leading zero", '{"a":01}', "syntax"],
    ["trailing comma", '{"a":1,}', "syntax"],
    ["trailing garbage", '{"a":1} x', "trailing"],
    ["lone high surrogate", '{"a":"\\ud800"}', "lone_surrogate"],
    ["lone low surrogate", '{"a":"\\udc00x"}', "lone_surrogate"],
    ["raw control char", '{"a":"\u0001"}', "syntax"],
    ["BOM", "﻿{}", "bom"],
    ["invalid UTF-8", new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]), "bad_utf8"],
    ["depth 9", "[[[[[[[[[1]]]]]]]]]", "too_deep"],
  ];
  for (const [name, input, want] of cases) test(name, () => expect(code(() => parseStrict(input))).toBe(want));

  test("depth 8 is accepted", () => expect(code(() => parseStrict("[[[[[[[[1]]]]]]]]"))).toBe("accepted"));
  test("size limit applied to bytes before parsing", () => {
    const big = '"' + "x".repeat(64 * 1024) + '"';
    expect(code(() => parseStrict(big))).toBe("too_large");
    expect(code(() => parseStrict(new TextEncoder().encode(big)))).toBe("too_large");
    // multi-byte chars count as bytes, not UTF-16 units
    expect(code(() => parseStrict('"' + "é".repeat(33 * 1024) + '"'))).toBe("too_large");
  });
  test("__proto__ is an ordinary key, not prototype pollution", () => {
    const v = parseStrict('{"__proto__":{"x":1}}') as Record<string, unknown>;
    expect(Object.keys(v)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe("RFC 8032 Ed25519 via WebCrypto", () => {
  for (const v of RFC8032_VECTORS)
    test(v.name, async () => {
      const k = await signingKeyFromSeed("k", "o", hex(v.secret_key));
      expect(Buffer.from(k.publicRaw).toString("hex")).toBe(v.public_key);
      const sig = await ed25519Sign(k.privateKey, hex(v.message));
      expect(Buffer.from(sig).toString("hex")).toBe(v.signature);
      expect(await ed25519Verify(hex(v.public_key), hex(v.signature), hex(v.message))).toBe(true);
      const bad = hex(v.signature);
      bad[0]! ^= 1;
      expect(await ed25519Verify(hex(v.public_key), bad, hex(v.message))).toBe(false);
    });

  test("domain separation: same body, different type => different signing input", () => {
    const u = { v: "isymarket.icp/v0", type: "x", key_id: "k", body: { a: 1 } };
    const a = Buffer.from(signingInput("grant", u)).toString();
    const b = Buffer.from(signingInput("receipt", u)).toString();
    expect(a.startsWith("isymarket.icp/v0/grant\n{")).toBe(true);
    expect(a).not.toBe(b);
  });

  test("base64url decode is canonical-only", () => {
    expect(b64uDecode("AA")).not.toBeNull();
    expect(b64uDecode("AB")).toBeNull(); // non-zero trailing bits
    expect(b64uDecode("AA==")).toBeNull();
    expect(b64uDecode("A+")).toBeNull();
  });
});

describe("schema", () => {
  test("unknown envelope field and unknown body field rejected", () => {
    const base = { v: "isymarket.icp/v0", type: "revoke", key_id: "k1", sig: "A".repeat(86) };
    const body = { grant_id: "g", issuer_id: "i", reason: "buyer_request", issued_at: 1 };
    expect(() => validateEnvelope({ ...base, body })).not.toThrow();
    expect(() => validateEnvelope({ ...base, body, extra: 1 })).toThrow(/unknown field/);
    expect(() => validateEnvelope({ ...base, body: { ...body, cmd: "rm -rf /" } })).toThrow(/unknown field/);
    expect(() => validateEnvelope({ ...base, body: { ...body, reason: "because" } })).toThrow(/expected one of/);
    expect(() => validateEnvelope({ ...base, v: "isymarket.icp/v1", body })).toThrow(/expected isymarket.icp\/v0/);
    const { issued_at: _drop, ...missing } = body;
    expect(() => validateEnvelope({ ...base, body: missing })).toThrow(/missing/);
  });
});
