// ICP crypto: SHA-256 digests and Ed25519 (RFC 8032) through WebCrypto. No custom primitives.
import { canonicalBytes, canonicalize, parseStrict, type Json } from "./json";

export const PROTOCOL = "isymarket.icp/v0" as const;

/** Copy into a plain ArrayBuffer-backed view (WebCrypto typings reject SharedArrayBuffer). */
const ab = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u);

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const d = await crypto.subtle.digest("SHA-256", ab(bytes));
  return Buffer.from(d).toString("hex");
}

/** "sha256:<hex>" of the canonical form of a JSON value. */
export async function jsonDigest(v: unknown): Promise<string> {
  return "sha256:" + (await sha256Hex(canonicalBytes(v)));
}

export async function textDigest(s: string): Promise<string> {
  return "sha256:" + (await sha256Hex(s));
}

/** Domain-separated signing input: "isymarket.icp/v0/<type>\n" || JCS(unsigned envelope). */
export function signingInput(type: string, unsigned: Json): Uint8Array {
  const prefix = new TextEncoder().encode(`${PROTOCOL}/${type}\n`);
  const body = canonicalBytes(unsigned);
  const out = new Uint8Array(prefix.length + body.length);
  out.set(prefix, 0);
  out.set(body, prefix.length);
  return out;
}

export interface SigningKey {
  keyId: string;
  ownerId: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicRaw: Uint8Array;
}

export async function generateSigningKey(keyId: string, ownerId: string): Promise<SigningKey> {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  return { keyId, ownerId, privateKey: kp.privateKey, publicKey: kp.publicKey, publicRaw: raw };
}

/** Deterministic key from a 32-byte seed (for golden vectors and fixtures only). */
export async function signingKeyFromSeed(keyId: string, ownerId: string, seed: Uint8Array): Promise<SigningKey> {
  if (seed.byteLength !== 32) throw new Error("seed must be 32 bytes");
  // WebCrypto has no raw-seed import; derive the public key through a PKCS#8 import.
  const pkcs8 = new Uint8Array([
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...seed,
  ]);
  const tmp = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", tmp);
  const publicRaw = new Uint8Array(Buffer.from(jwk.x!, "base64url"));
  const publicKey = await crypto.subtle.importKey("raw", ab(publicRaw), { name: "Ed25519" }, true, ["verify"]);
  return { keyId, ownerId, privateKey: tmp, publicKey, publicRaw };
}

export async function ed25519Sign(key: CryptoKey, msg: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign("Ed25519", key, ab(msg)));
}

export async function ed25519Verify(publicRaw: Uint8Array, sig: Uint8Array, msg: Uint8Array): Promise<boolean> {
  if (publicRaw.byteLength !== 32 || sig.byteLength !== 64) return false;
  try {
    const k = await crypto.subtle.importKey("raw", ab(publicRaw), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", k, ab(sig), ab(msg));
  } catch {
    return false;
  }
}

export function b64uEncode(b: Uint8Array): string {
  return Buffer.from(b).toString("base64url");
}

/** Strict base64url decode: rejects padding, invalid chars and non-canonical encodings. */
export function b64uDecode(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const b = new Uint8Array(Buffer.from(s, "base64url"));
  return b64uEncode(b) === s ? b : null;
}

export { canonicalize, parseStrict };
