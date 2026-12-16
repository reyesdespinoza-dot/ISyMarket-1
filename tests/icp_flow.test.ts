import { describe, expect, test } from "bun:test";
import { canonicalize } from "../src/icp/json";
import { signingKeyFromSeed, textDigest } from "../src/icp/crypto";
import { KeyRegistry, openEnvelope, signEnvelope } from "../src/icp/envelope";
import { fixtureWorld, makeCancel, makeGrant, makeRevoke, makeSubmit, type FixtureWorld } from "../src/icp/fixture";
import type { Envelope } from "../src/icp/schema";

const wire = (e: Envelope) => JSON.stringify(e);

/** Provider-side registry as a buyer would hold it, to verify receipts independently. */
function buyerView(w: FixtureWorld) {
  const r = new KeyRegistry();
  r.add({
    keyId: w.provider.keyId,
    ownerId: w.provider.ownerId,
    publicRaw: w.provider.publicRaw,
    types: ["capabilities", "quote", "status", "result", "receipt"],
  });
  return r;
}

async function submitted(w: FixtureWorld) {
  const grant = await makeGrant(w);
  const s = await w.gateway.submit(wire(await makeSubmit(w, grant)));
  if (!s.ok) throw new Error(s.reason);
  return s.job_id;
}

describe("happy path: capabilities -> grant -> submit -> run -> result -> receipt -> verify", () => {
  test("end to end with independent receipt verification", async () => {
    const w = await fixtureWorld();
    const caps = await w.gateway.capabilities();
    await openEnvelope(wire(caps), "capabilities", buyerView(w));

    const jobId = await submitted(w);
    expect((await w.gateway.status(jobId, "buyer-a")) as Envelope).toMatchObject({ body: { state: "QUEUED" } });
    w.now.t += 500;
    await w.gateway.runNext();

    const res = (await w.gateway.result(jobId, "buyer-a")) as Envelope;
    const { env: r } = await openEnvelope(wire(res), "result", buyerView(w));
    expect(r.body.output_digest).toBe(await textDigest(r.body.output as string));

    const rc = w.gateway.receipt(jobId, "buyer-a") as Envelope;
    const { env } = await openEnvelope(wire(rc), "receipt", buyerView(w));
    expect(env.body.state).toBe("SUCCEEDED");
    expect(env.body.result_digest).toBe(r.body.output_digest);
    expect(env.body.cost_minor).toBe(150);
    // receipt never carries the raw prompt or the output
    expect(canonicalize(env)).not.toContain("hola mundo");
    expect(canonicalize(env)).not.toContain("fake:");
    // sandbox was torn down
    expect(await w.backend.reconcile()).toEqual([]);
    expect(w.backend.log.filter((l) => l.startsWith("destroy")).length).toBe(1);
  });

  test("forged receipt (any body field changed) fails verification", async () => {
    const w = await fixtureWorld();
    const jobId = await submitted(w);
    await w.gateway.runNext();
    const rc = w.gateway.receipt(jobId, "buyer-a") as Envelope;
    for (const [k, v] of [
      ["cost_minor", 1],
      ["state", "FAILED"],
      ["output_tokens", 999],
      ["buyer_id", "buyer-b"],
    ] as const) {
      const forged = { ...rc, body: { ...rc.body, [k]: v } };
      await expect(openEnvelope(wire(forged as Envelope), "receipt", buyerView(w))).rejects.toThrow(/bad_signature/);
    }
    // receipt re-labelled as another message type: domain separation breaks the signature
    const relabel = { ...rc, type: "status" };
    await expect(openEnvelope(JSON.stringify(relabel), "receipt", buyerView(w))).rejects.toThrow(/schema/);
  });
});

describe("submit is denied before any reservation", () => {
  test("mutated signed fields", async () => {
    const w = await fixtureWorld();
    const s = await makeSubmit(w, await makeGrant(w));
    for (const [k, v] of [
      ["max_output_tokens", 64],
      ["input", "otra cosa"],
      ["model_id", "fake-huge-9"],
      ["provider_id", "prov-other"],
    ] as const) {
      const r = await w.gateway.submit(wire({ ...s, body: { ...s.body, [k]: v } } as Envelope));
      expect(r).toEqual({ ok: false, reason: "bad_signature" });
    }
    const flipped = s.sig.slice(0, -2) + (s.sig.endsWith("AA") ? "AQ" : "AA");
    expect((await w.gateway.submit(wire({ ...s, sig: flipped }))).ok).toBe(false);
    expect(await w.backend.reconcile()).toEqual([]);
  });

  test("mutated grant inside a validly re-signed submit", async () => {
    const w = await fixtureWorld();
    const g = await makeGrant(w);
    const forgedGrant = { ...g, body: { ...g.body, max_output_tokens: 8192, price_minor: 0 } } as Envelope;
    const r = await w.gateway.submit(wire(await makeSubmit(w, forgedGrant)));
    expect(r).toEqual({ ok: false, reason: "grant_bad_signature" });
  });

  const grantCases: [string, (w: FixtureWorld) => Promise<Envelope>, string][] = [
    ["wrong audience", (w) => makeGrant(w, { audience: "prov-other" }), "grant_wrong_audience"],
    ["wrong policy", async (w) => makeGrant(w, { policy_digest: await textDigest("other") }), "grant_wrong_policy"],
    ["model not offered", async (w) => makeGrant(w, { model_digest: await textDigest("x") }), "grant_model_not_offered"],
    ["price above max cost", (w) => makeGrant(w, { price_minor: 500 }), "grant_price_exceeds_max_cost"],
    ["expired", (w) => makeGrant(w, { issued_at: w.now.t - 120_000, expires_at: w.now.t - 1 }), "grant_expired"],
    ["not yet valid", (w) => makeGrant(w, { issued_at: w.now.t + 120_000, expires_at: w.now.t + 180_000 }), "grant_not_yet_valid"],
    ["lifetime too long", (w) => makeGrant(w, { expires_at: w.now.t + 24 * 3600_000 }), "grant_lifetime_too_long"],
    ["for another buyer", (w) => makeGrant(w, { buyer_id: "buyer-b" }), "grant_not_for_buyer"],
    ["signed by a buyer key", (w) => makeGrant(w, {}, w.buyerA), "grant_key_not_allowed_for_type"],
    ["issuer_id does not match key owner", (w) => makeGrant(w, { issuer_id: "evil-market" }), "grant_issuer_key_mismatch"],
  ];
  for (const [name, mk, reason] of grantCases)
    test(`grant: ${name}`, async () => {
      const w = await fixtureWorld();
      const r = await w.gateway.submit(wire(await makeSubmit(w, await mk(w))));
      expect(r).toEqual({ ok: false, reason });
      expect(await w.backend.reconcile()).toEqual([]);
    });

  test("unknown issuer key", async () => {
    const w = await fixtureWorld();
    const rogue = await signingKeyFromSeed("key.rogue.1", "isymarket", new Uint8Array(32).fill(7));
    const r = await w.gateway.submit(wire(await makeSubmit(w, await makeGrant(w, {}, rogue))));
    expect(r).toEqual({ ok: false, reason: "grant_unknown_key" });
  });

  test("scope limits from the grant", async () => {
    const w = await fixtureWorld();
    const g = await makeGrant(w, { max_input_tokens: 2, max_total_bytes: 4096 });
    expect(await w.gateway.submit(wire(await makeSubmit(w, g)))).toEqual({ ok: false, reason: "input_too_many_tokens" });
    const g2 = await makeGrant(w, { max_output_tokens: 8 });
    expect(await w.gateway.submit(wire(await makeSubmit(w, g2)))).toEqual({ ok: false, reason: "output_tokens_exceed_grant" });
    const g3 = await makeGrant(w, { max_total_bytes: 5 });
    expect(await w.gateway.submit(wire(await makeSubmit(w, g3)))).toEqual({ ok: false, reason: "input_too_large" });
    const s = await makeSubmit(w, await makeGrant(w), { input_digest: await textDigest("not the input") });
    expect(await w.gateway.submit(wire(s))).toEqual({ ok: false, reason: "input_digest_mismatch" });
  });

  test("buyer cannot smuggle commands, paths or model files: unknown fields are rejected", async () => {
    const w = await fixtureWorld();
    const s = await makeSubmit(w, await makeGrant(w));
    for (const extra of [{ cmd: "sh -c id" }, { model_path: "/etc/passwd" }, { env: { LD_PRELOAD: "x" } }, { flags: ["--x"] }]) {
      const forged = await signEnvelope("submit", { ...s.body, ...extra } as never, w.buyerA).catch((e) => e as Error);
      expect(forged).toBeInstanceOf(Error); // our own signer refuses to emit it
      const raw = JSON.stringify({ ...s, body: { ...s.body, ...extra } });
      expect((await w.gateway.submit(raw)) as { reason: string }).toMatchObject({ ok: false, reason: "schema" });
    }
  });

  test("buyer key signing as another buyer", async () => {
    const w = await fixtureWorld();
    const g = await makeGrant(w);
    const s = await makeSubmit(w, g, {}, w.buyerA);
    const relabelled = await signEnvelope("submit", { ...s.body, buyer_id: "buyer-b" }, w.buyerA);
    expect(await w.gateway.submit(wire(relabelled))).toEqual({ ok: false, reason: "buyer_key_mismatch" });
  });

  test("expired or future-dated request", async () => {
    const w = await fixtureWorld();
    const g = await makeGrant(w);
    const late = await makeSubmit(w, g, { issued_at: w.now.t - 120_000, expires_at: w.now.t - 1 });
    expect(await w.gateway.submit(wire(late))).toEqual({ ok: false, reason: "request_expired" });
    const early = await makeSubmit(w, g, { issued_at: w.now.t + 60_000, expires_at: w.now.t + 120_000 });
    expect(await w.gateway.submit(wire(early))).toEqual({ ok: false, reason: "request_not_yet_valid" });
  });
});

describe("idempotency, replay and single use", () => {
  test("same idempotency key + same body => same job, no second run, one receipt", async () => {
    const w = await fixtureWorld();
    const s = await makeSubmit(w, await makeGrant(w));
    const a = await w.gateway.submit(wire(s));
    const b = await w.gateway.submit(wire(s));
    expect(a).toMatchObject({ ok: true, replayed: false });
    expect(b).toMatchObject({ ok: true, replayed: true, job_id: (a as { job_id: string }).job_id });
    await w.gateway.runNext();
    expect(await w.gateway.runNext()).toBeNull();
    const c = await w.gateway.submit(wire(s));
    expect(c).toMatchObject({ ok: true, replayed: true, state: "SUCCEEDED" });
    expect(w.gateway.receiptLog.length).toBe(1);
    expect(w.backend.log.filter((l) => l.startsWith("run")).length).toBe(1);
  });

  test("same idempotency key + different body => DENY", async () => {
    const w = await fixtureWorld();
    const g = await makeGrant(w);
    expect((await w.gateway.submit(wire(await makeSubmit(w, g)))).ok).toBe(true);
    const other = await makeSubmit(w, g, { input: "texto distinto" });
    expect(await w.gateway.submit(wire(other))).toEqual({ ok: false, reason: "idempotency_conflict" });
  });

  test("nonce replay with a new idempotency key => DENY", async () => {
    const w = await fixtureWorld();
    const g = await makeGrant(w);
    const first = await makeSubmit(w, g);
    expect((await w.gateway.submit(wire(first))).ok).toBe(true);
    const again = await makeSubmit(w, g, { idempotency_key: "idem-2", nonce: first.body.nonce as string });
    expect(await w.gateway.submit(wire(again))).toEqual({ ok: false, reason: "replay" });
  });

  test("a grant is single-use", async () => {
    const w = await fixtureWorld();
    const g = await makeGrant(w);
    expect((await w.gateway.submit(wire(await makeSubmit(w, g)))).ok).toBe(true);
    const second = await makeSubmit(w, g, { idempotency_key: "idem-2", request_id: "req-2" });
    expect(await w.gateway.submit(wire(second))).toEqual({ ok: false, reason: "grant_already_used" });
  });

  test("revoked grant: queued job never runs, new submits denied", async () => {
    const w = await fixtureWorld();
    const jobId = await submitted(w);
    expect(await w.gateway.revoke(wire(await makeRevoke(w, "grant-1")))).toEqual({ ok: true });
    expect(await w.gateway.runNext()).toBeNull();
    expect((w.gateway.receipt(jobId, "buyer-a") as Envelope).body).toMatchObject({ state: "CANCELLED", cost_minor: 0 });
    const fresh = await makeGrant(w, { grant_id: "grant-1" });
    const s = await makeSubmit(w, fresh, { idempotency_key: "idem-9", request_id: "req-9" });
    expect(await w.gateway.submit(wire(s))).toEqual({ ok: false, reason: "grant_revoked" });
    // a buyer cannot revoke
    expect((await w.gateway.revoke(wire(await signEnvelope("revoke", (await makeRevoke(w, "grant-2")).body, w.buyerA)))).ok).toBe(false);
  });
});

describe("two buyers are isolated", () => {
  test("B cannot read, cancel or reuse A's job or grant", async () => {
    const w = await fixtureWorld();
    const jobA = await submitted(w);
    // B uses A's grant
    const gA = await makeGrant(w, { grant_id: "grant-a2" });
    expect(await w.gateway.submit(wire(await makeSubmit(w, gA, {}, w.buyerB)))).toEqual({
      ok: false,
      reason: "grant_not_for_buyer",
    });
    // B reads / cancels A's job: same answer as a missing job
    expect(await w.gateway.status(jobA, "buyer-b")).toEqual({ ok: false, reason: "job_not_found" });
    expect(await w.gateway.result(jobA, "buyer-b")).toEqual({ ok: false, reason: "job_not_found" });
    expect(w.gateway.receipt(jobA, "buyer-b")).toEqual({ ok: false, reason: "job_not_found" });
    expect(await w.gateway.cancel(wire(await makeCancel(w, jobA, {}, w.buyerB)))).toEqual({ ok: false, reason: "job_not_found" });
    expect(await w.gateway.cancel(wire(await makeCancel(w, "job-doesnotexist", {}, w.buyerB)))).toEqual({
      ok: false,
      reason: "job_not_found",
    });
    // B with its own grant and the SAME idempotency key gets its own job
    const gB = await makeGrant(w, { grant_id: "grant-b1", buyer_id: "buyer-b" });
    const sB = await w.gateway.submit(wire(await makeSubmit(w, gB, {}, w.buyerB)));
    expect(sB).toMatchObject({ ok: true, replayed: false });
    expect((sB as { job_id: string }).job_id).not.toBe(jobA);
    await w.gateway.runNext();
    await w.gateway.runNext();
    const tenants = w.backend.log.filter((l) => l.startsWith("prepare")).map((l) => l.split("tenant=")[1]);
    expect(tenants.sort()).toEqual(["buyer-a", "buyer-b"]);
    expect(await w.backend.reconcile()).toEqual([]);
  });
});

describe("state machine", () => {
  test("cancel while queued is idempotent and costs 0", async () => {
    const w = await fixtureWorld();
    const jobId = await submitted(w);
    const c = await makeCancel(w, jobId);
    const r1 = await w.gateway.cancel(wire(c));
    const r2 = await w.gateway.cancel(wire(c));
    expect(r1).toMatchObject({ ok: true, state: "CANCELLED" });
    expect(r2).toMatchObject({ ok: true, state: "CANCELLED" });
    expect(canonicalize((r1 as { receipt: Envelope }).receipt)).toBe(canonicalize((r2 as { receipt: Envelope }).receipt));
    expect(w.gateway.receiptLog.length).toBe(1);
    expect(await w.gateway.runNext()).toBeNull();
  });

  test("cancel after success does not change the outcome or the charge", async () => {
    const w = await fixtureWorld();
    const jobId = await submitted(w);
    await w.gateway.runNext();
    const r = await w.gateway.cancel(wire(await makeCancel(w, jobId)));
    expect(r).toMatchObject({ ok: true, state: "SUCCEEDED" });
    expect(w.gateway.receiptLog.length).toBe(1);
  });

  test("backend crash => FAILED, cost 0, sandbox destroyed", async () => {
    const w = await fixtureWorld();
    w.backend.mode = "crash";
    const jobId = await submitted(w);
    await w.gateway.runNext();
    expect((w.gateway.receipt(jobId, "buyer-a") as Envelope).body).toMatchObject({
      state: "FAILED",
      cost_minor: 0,
      result_digest: null,
    });
    expect(await w.gateway.result(jobId, "buyer-a")).toEqual({ ok: false, reason: "no_result" });
    expect(await w.backend.reconcile()).toEqual([]);
  });

  test("non-cooperating guest (hang) => EXPIRED at deadline, sandbox killed and destroyed", async () => {
    const w = await fixtureWorld();
    w.backend.mode = "hang";
    const jobId = await submitted(w);
    await w.gateway.runNext();
    expect(((await w.gateway.status(jobId, "buyer-a")) as Envelope).body.state).toBe("RUNNING");
    expect((await w.backend.reconcile()).length).toBe(1);
    expect(await w.gateway.orphans()).toEqual([]);
    w.now.t += 30_000;
    await w.gateway.tick();
    expect((w.gateway.receipt(jobId, "buyer-a") as Envelope).body).toMatchObject({ state: "EXPIRED", cost_minor: 0 });
    expect(w.backend.log.some((l) => l.startsWith("cancel"))).toBe(true);
    expect(await w.backend.reconcile()).toEqual([]);
  });

  test("queued past its deadline => EXPIRED without running", async () => {
    const w = await fixtureWorld();
    const jobId = await submitted(w);
    w.now.t += 31_000;
    expect(await w.gateway.runNext()).toBeNull();
    expect((w.gateway.receipt(jobId, "buyer-a") as Envelope).body.state).toBe("EXPIRED");
    expect(w.backend.log.some((l) => l.startsWith("prepare"))).toBe(false);
  });

  test("status seq is monotonic", async () => {
    const w = await fixtureWorld();
    const jobId = await submitted(w);
    const seqs: number[] = [];
    seqs.push(((await w.gateway.status(jobId, "buyer-a")) as Envelope).body.seq as number);
    await w.gateway.runNext();
    seqs.push(((await w.gateway.status(jobId, "buyer-a")) as Envelope).body.seq as number);
    expect(seqs[1]!).toBeGreaterThan(seqs[0]!);
  });
});
