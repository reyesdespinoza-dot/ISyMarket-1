// Deterministic ICP fixture world: fixed seeds, fixed clock, fake backend. FOR TESTS AND GOLDEN VECTORS ONLY.
// The seeds below are public test material; never use them for real keys.
import { signingKeyFromSeed, sha256Hex, textDigest, type SigningKey } from "./crypto";
import { KeyRegistry, signEnvelope } from "./envelope";
import type { Envelope } from "./schema";
import { FakeBackend, type BackendCapabilities, type SandboxBackend } from "./sandbox";
import { IcpProvider } from "./provider";

export const FIXTURE_T0 = Date.UTC(2026, 11, 11, 16, 0, 0); // 2026-12-11T16:00:00Z

const seed = async (label: string) => Buffer.from(await sha256Hex(`isymarket.icp/v0 fixture seed ${label}`), "hex");

export interface FixtureWorld<B extends SandboxBackend = FakeBackend> {
  now: { t: number };
  issuer: SigningKey;
  provider: SigningKey;
  buyerA: SigningKey;
  buyerB: SigningKey;
  registry: KeyRegistry;
  backend: B;
  gateway: IcpProvider;
  model: { model_id: string; model_digest: string };
  policyDigest: string;
}

export async function fixtureWorld(): Promise<FixtureWorld>;
export async function fixtureWorld<B extends SandboxBackend>(
  makeBackend: (caps: BackendCapabilities) => B,
): Promise<FixtureWorld<B>>;
export async function fixtureWorld(
  makeBackend?: (caps: BackendCapabilities) => SandboxBackend,
): Promise<FixtureWorld<SandboxBackend>> {
  const now = { t: FIXTURE_T0 };
  const issuer = await signingKeyFromSeed("key.isymarket.issuer.1", "isymarket", await seed("issuer"));
  const provider = await signingKeyFromSeed("key.prov-demo.1", "prov-demo", await seed("provider"));
  const buyerA = await signingKeyFromSeed("key.buyer-a.1", "buyer-a", await seed("buyer-a"));
  const buyerB = await signingKeyFromSeed("key.buyer-b.1", "buyer-b", await seed("buyer-b"));
  const registry = new KeyRegistry();
  registry.add({ keyId: issuer.keyId, ownerId: issuer.ownerId, publicRaw: issuer.publicRaw, types: ["grant", "revoke"] });
  for (const b of [buyerA, buyerB])
    registry.add({ keyId: b.keyId, ownerId: b.ownerId, publicRaw: b.publicRaw, types: ["submit", "cancel"] });
  const model = { model_id: "fake-tiny-1", model_digest: await textDigest("fake-tiny-1 weights (fixture)") };
  const fakeCaps: BackendCapabilities = {
    backend_id: "fake.v0",
    isolation: "none-fixture",
    operations: ["inference.generate"],
    models: [model],
    runtime_digest: await textDigest("fake-backend runtime v0"),
  };
  const backend = makeBackend ? makeBackend(fakeCaps) : new FakeBackend(fakeCaps);
  const policyDigest = await textDigest("prov-demo local policy v0: deny-by-default, inference.generate only");
  const gateway = new IcpProvider({
    providerId: "prov-demo",
    providerKey: provider,
    registry,
    backend,
    policyDigest,
    clock: () => now.t,
  });
  return { now, issuer, provider, buyerA, buyerB, registry, backend, gateway, model, policyDigest };
}

let nonceCounter = 0;
/** Deterministic 128-bit+ nonce (base64url, 32 chars) derived from a label. */
export async function fixtureNonce(label?: string): Promise<string> {
  const h = await sha256Hex(`nonce:${label ?? String(++nonceCounter)}`);
  return Buffer.from(h, "hex").subarray(0, 24).toString("base64url");
}

export async function makeGrant(
  w: FixtureWorld<SandboxBackend>,
  over: Partial<Record<string, string | number>> = {},
  key: SigningKey = w.issuer,
): Promise<Envelope> {
  return signEnvelope(
    "grant",
    {
      grant_id: "grant-1",
      contract_id: "contract-1",
      quote_id: "quote-1",
      issuer_id: "isymarket",
      buyer_id: "buyer-a",
      provider_id: "prov-demo",
      audience: "prov-demo",
      operation: "inference.generate",
      model_id: w.model.model_id,
      model_digest: w.model.model_digest,
      policy_digest: w.policyDigest,
      max_input_tokens: 512,
      max_output_tokens: 64,
      max_total_bytes: 4096,
      timeout_ms: 30_000,
      price_minor: 150,
      max_cost_minor: 200,
      currency: "MXN",
      issued_at: w.now.t,
      expires_at: w.now.t + 10 * 60_000,
      nonce: await fixtureNonce(`grant:${over.grant_id ?? "grant-1"}`),
      ...over,
    },
    key,
  );
}

export async function makeSubmit(
  w: FixtureWorld<SandboxBackend>,
  grant: Envelope,
  over: Partial<Record<string, string | number>> = {},
  key: SigningKey = w.buyerA,
): Promise<Envelope> {
  const input = (over.input as string | undefined) ?? "hola mundo resume esto";
  return signEnvelope(
    "submit",
    {
      request_id: "req-1",
      idempotency_key: "idem-1",
      buyer_id: key.ownerId,
      provider_id: "prov-demo",
      operation: "inference.generate",
      model_id: w.model.model_id,
      model_digest: w.model.model_digest,
      input,
      input_digest: await textDigest(input),
      max_output_tokens: 16,
      grant: grant as never,
      issued_at: w.now.t,
      expires_at: w.now.t + 60_000,
      nonce: await fixtureNonce(`submit:${over.request_id ?? "req-1"}:${over.idempotency_key ?? "idem-1"}:${key.ownerId}`),
      ...over,
    },
    key,
  );
}

export async function makeCancel(
  w: FixtureWorld<SandboxBackend>,
  jobId: string,
  over: Partial<Record<string, string | number>> = {},
  key: SigningKey = w.buyerA,
): Promise<Envelope> {
  return signEnvelope(
    "cancel",
    {
      job_id: jobId,
      request_id: "req-1",
      buyer_id: key.ownerId,
      issued_at: w.now.t,
      expires_at: w.now.t + 60_000,
      nonce: await fixtureNonce(`cancel:${jobId}:${key.ownerId}`),
      ...over,
    },
    key,
  );
}

export async function makeRevoke(w: FixtureWorld<SandboxBackend>, grantId: string, key: SigningKey = w.issuer): Promise<Envelope> {
  return signEnvelope(
    "revoke",
    { grant_id: grantId, issuer_id: key.ownerId, reason: "buyer_request", issued_at: w.now.t },
    key,
  );
}
