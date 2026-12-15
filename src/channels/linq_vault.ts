// Server master key for Linq secrets. A Linq webhook arrives without the merchant present, so the
// CoDiA approach (key derived from the user's bearer on each request) cannot open a store's Linq
// key. This key lives in a file outside the database (ISYMARKET_LINQ_KEY_FILE, mode 600), like
// the audit anchor key. A copied database without the file opens nothing.
//
// Sealed blob = version(1) | iv(12) | tag(16) | ciphertext, AES-256-GCM. The AAD binds every
// record to where it belongs (e.g. "site_linq_connections:<site_id>:api_key"), so a row copied to
// another store, or a token copied to another order, fails to open.
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

const VERSION = 1;

export class LinqVault {
  private readonly sealKey: Buffer;
  private readonly handleKey: Buffer;
  /** Short public id of the key (never the key): lets an operator tell two installs apart. */
  readonly keyId: string;

  private constructor(master: Buffer) {
    if (master.length !== 32) throw new Error("linq master key must be 32 bytes");
    this.sealKey = Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "isymarket-linq/seal/v1", 32));
    this.handleKey = Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "isymarket-linq/handle/v1", 32));
    this.keyId = createHmac("sha256", master).update("isymarket-linq/key-id").digest("hex").slice(0, 12);
  }

  static ephemeral() {
    return new LinqVault(randomBytes(32));
  }

  /** Load the key, creating it (0600, never overwriting a sibling's) when missing. */
  static fromFile(path: string) {
    if (!existsSync(path)) {
      mkdirSync(dirname(path), { recursive: true });
      let fd: number | null = null;
      try {
        fd = openSync(path, "wx", 0o600);
      } catch (e) {
        if ((e as { code?: string }).code !== "EEXIST") throw e;
      }
      if (fd !== null) {
        try {
          writeSync(fd, randomBytes(32).toString("base64") + "\n");
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      }
    }
    chmodSync(path, 0o600);
    for (let i = 0; ; i++) {
      const raw = Buffer.from(readFileSync(path, "utf8").trim(), "base64");
      if (raw.length === 32) return new LinqVault(raw);
      if (i >= 50) throw new Error("linq master key file is not 32 bytes of base64");
      Bun.sleepSync(20); // the sibling that created it may still be writing
    }
  }

  seal(plain: string, aad: string): Uint8Array {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.sealKey, iv);
    c.setAAD(Buffer.from(aad, "utf8"));
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return new Uint8Array(Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), ct]));
  }

  /** Throws when the blob was not sealed by this key for this exact AAD. */
  open(blob: Uint8Array, aad: string): string {
    const b = Buffer.from(blob);
    if (b.length < 1 + 12 + 16 || b[0] !== VERSION) throw new Error("sealed blob: bad format");
    const d = createDecipheriv("aes-256-gcm", this.sealKey, b.subarray(1, 13));
    d.setAAD(Buffer.from(aad, "utf8"));
    d.setAuthTag(b.subarray(13, 29));
    return Buffer.concat([d.update(b.subarray(29)), d.final()]).toString("utf8");
  }

  /** Pseudonymous id of a customer handle inside one scope. The handle itself is never stored. */
  handleHash(scope: string, normalizedHandle: string): string {
    return createHmac("sha256", this.handleKey).update(scope + "\n" + normalizedHandle).digest("hex");
  }
}
