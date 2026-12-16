// SB7: POST /v1/icp/generate. Opt-in (AppOptions.icpBroker). Fake runtime only: no VM, no host model.
import { describe, expect, test } from "bun:test";
import { createApp } from "../src/api/server";
import { openDb } from "../src/core/db";
import { FixturePeyClient } from "../src/payments/fixture_pey";
import { FakeRuntime, InferenceBroker, type ModelRef } from "../src/icp/broker";

const MODEL: ModelRef = { model_id: "fake-tiny-1", model_digest: "sha256:" + "a".repeat(64) };
const RT_DIGEST = "sha256:" + "c".repeat(64);
const payments = { mode: "fixture" as const, client: new FixturePeyClient(), webhookSecret: "sb7-secret", accountOwnerHandle: "danny", platformAuthorized: false, qrExpirationS: 600 };

async function setup(withBroker: boolean) {
  const db = openDb(":memory:");
  const broker = withBroker ? new InferenceBroker({ runtime: new FakeRuntime([MODEL], RT_DIGEST) }) : null;
  const app = createApp(db, { devSignup: true, payments, icpBroker: broker });
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app(new Request("http://t" + path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const token = (await call("POST", "/v1/users", { handle: "sb7" })).json.token as string;
  return { call, auth: { authorization: `Bearer ${token}` } };
}

const good = (over: Record<string, unknown> = {}) => ({
  job_id: "job-sb7-1", model_id: MODEL.model_id, model_digest: MODEL.model_digest, runtime_digest: RT_DIGEST,
  input: "hola", max_output_tokens: 8, ...over,
});

describe("SB7 ICP generate route", () => {
  test("without a broker the route does not exist (404), even when authenticated", async () => {
    const { call, auth } = await setup(false);
    expect((await call("POST", "/v1/icp/generate", good(), auth)).status).toBe(404);
  });

  test("unauthenticated requests are refused before the handler", async () => {
    const { call } = await setup(true);
    expect((await call("POST", "/v1/icp/generate", good())).status).toBe(401);
  });

  test("valid request runs one metered generation", async () => {
    const { call, auth } = await setup(true);
    const r = await call("POST", "/v1/icp/generate", good(), auth);
    expect(r.status).toBe(201); // the API answers every POST with 201
    expect(r.json.ok).toBe(true);
    expect(typeof r.json.text).toBe("string");
  });

  test("model digest not on the allowlist => 422 and nothing runs", async () => {
    const { call, auth } = await setup(true);
    const r = await call("POST", "/v1/icp/generate", good({ model_digest: "sha256:" + "b".repeat(64) }), auth);
    expect(r.status).toBe(422);
  });

  test("unexpected fields are rejected (strict body, no silent defaults)", async () => {
    const { call, auth } = await setup(true);
    expect((await call("POST", "/v1/icp/generate", good({ max_input_bytes: 999999 }), auth)).status).toBe(400);
  });

  test("output token ceiling and oversized input are enforced at the edge", async () => {
    const { call, auth } = await setup(true);
    expect((await call("POST", "/v1/icp/generate", good({ max_output_tokens: 100000 }), auth)).status).toBe(400);
    expect((await call("POST", "/v1/icp/generate", good({ input: "x".repeat(9000) }), auth)).status).toBe(413);
  });
});
