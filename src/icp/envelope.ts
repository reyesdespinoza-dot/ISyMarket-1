// Signed envelopes: {v, type, key_id, body, sig}. sig = Ed25519(domain-prefix || JCS({v,type,key_id,body})).
import { b64uDecode, b64uEncode, ed25519Sign, ed25519Verify, PROTOCOL, signingInput, type SigningKey } from "./crypto";
import { parseStrict, type Json } from "./json";
import { validateEnvelope, type Envelope, type MessageType } from "./schema";

export interface PublicKeyEntry {
  keyId: string;
  ownerId: string;
  publicRaw: Uint8Array;
  /** Roles this key may sign: e.g. issuer signs grant/revoke, buyer signs submit/cancel. */
  types: readonly MessageType[];
  revoked?: boolean;
}

export class KeyRegistry {
  private keys = new Map<string, PublicKeyEntry>();
  add(e: PublicKeyEntry): void {
    if (this.keys.has(e.keyId)) throw new Error(`duplicate key_id ${e.keyId}`);
    this.keys.set(e.keyId, e);
  }
  get(keyId: string): PublicKeyEntry | undefined {
    return this.keys.get(keyId);
  }
  revoke(keyId: string): void {
    const e = this.keys.get(keyId);
    if (e) e.revoked = true;
  }
}

export async function signEnvelope(type: MessageType, body: Record<string, Json>, key: SigningKey): Promise<Envelope> {
  const unsigned = { v: PROTOCOL, type, key_id: key.keyId, body };
  const sig = await ed25519Sign(key.privateKey, signingInput(type, unsigned));
  const env = { ...unsigned, sig: b64uEncode(sig) };
  return validateEnvelope(env, type); // never emit something we would reject
}

export type VerifyFailure =
  | "parse"
  | "schema"
  | "unknown_key"
  | "key_revoked"
  | "key_not_allowed_for_type"
  | "bad_signature";

export class IcpVerifyError extends Error {
  constructor(public readonly reason: VerifyFailure | string, detail = "") {
    super(detail ? `${reason}: ${detail}` : reason);
  }
}

/** Parse (strict), validate schema, then verify signature against the registry. */
export async function openEnvelope(
  raw: Uint8Array | string | unknown,
  expectType: MessageType,
  registry: KeyRegistry,
): Promise<{ env: Envelope; signer: PublicKeyEntry }> {
  let v: unknown = raw;
  if (typeof raw === "string" || raw instanceof Uint8Array) {
    try {
      v = parseStrict(raw);
    } catch (e) {
      throw new IcpVerifyError("parse", (e as Error).message);
    }
  }
  let env: Envelope;
  try {
    env = validateEnvelope(v, expectType);
  } catch (e) {
    throw new IcpVerifyError("schema", (e as Error).message);
  }
  return { env, signer: await verifyEnvelopeSignature(env, registry) };
}

export async function verifyEnvelopeSignature(env: Envelope, registry: KeyRegistry): Promise<PublicKeyEntry> {
  const k = registry.get(env.key_id);
  if (!k) throw new IcpVerifyError("unknown_key", env.key_id);
  if (k.revoked) throw new IcpVerifyError("key_revoked", env.key_id);
  if (!k.types.includes(env.type)) throw new IcpVerifyError("key_not_allowed_for_type", `${env.key_id} -> ${env.type}`);
  const sig = b64uDecode(env.sig);
  if (!sig) throw new IcpVerifyError("bad_signature", "non-canonical base64url");
  const unsigned = { v: env.v, type: env.type, key_id: env.key_id, body: env.body };
  const ok = await ed25519Verify(k.publicRaw, sig, signingInput(env.type, unsigned));
  if (!ok) throw new IcpVerifyError("bad_signature");
  return k;
}
