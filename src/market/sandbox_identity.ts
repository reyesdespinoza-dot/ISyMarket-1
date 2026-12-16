import { randomInt } from "node:crypto";
import { z } from "zod";
import type { DB } from "../core/db";
import { authenticate, mintToken } from "../core/auth";
import { appendEvent } from "../core/audit";
import { invalid, newId, nowIso, unauthenticated } from "../core/util";

// This schema is installed only by the isolated account server. An address
// typed into the practice form is not a verified identifier or a linking key.
export function installIdentity(db: DB) {
  db.exec(`CREATE TABLE IF NOT EXISTS sandbox_accounts (
    user_id TEXT PRIMARY KEY REFERENCES users(id),
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    CHECK ((password_hash IS NULL) <> (google_sub IS NULL))
  )`);
}

type Account = { user_id: string; email: string; password_hash: string | null; google_sub: string | null };
export type Profile = { id: string; name: string; email: string; method: "google" | "password" };
export const sessionTTL = 60 * 60 * 8;
const settings = { algorithm: "argon2id", memoryCost: 32768, timeCost: 3 } as const;
const denied = () => unauthenticated("No se pudo acceder. Revisa los datos o usa el método con el que creaste tu cuenta.");

function address(raw: unknown) {
  const parsed = z.string().trim().max(254).email().safeParse(raw);
  if (!parsed.success) throw invalid("Revisa la dirección de correo.");
  return parsed.data.toLowerCase();
}

function nameOf(raw: unknown) {
  if (typeof raw !== "string" || !raw.trim() || raw.trim().length > 60 || /[\x00-\x1f\x7f]/.test(raw)) {
    throw invalid("Usa un nombre de hasta 60 caracteres.");
  }
  return raw.trim();
}

function profile(db: DB, userId: string): Profile {
  const row = db.query(`SELECT u.id, u.display_name AS name, a.email,
    CASE WHEN a.google_sub IS NULL THEN 'password' ELSE 'google' END AS method
    FROM users u JOIN sandbox_accounts a ON a.user_id=u.id WHERE u.id=?`).get(userId) as Profile | null;
  if (!row) throw denied();
  return row;
}

function audit(db: DB, id: string, type: string) {
  appendEvent(db, { actor: id, type: "identity." + type, entity: "user", entityId: id });
}

function create(db: DB, email: string, name: string, hash: string | null, subject: string | null) {
  if (db.query("SELECT 1 FROM sandbox_accounts WHERE email=?").get(email)) throw denied();
  const id = newId("usr");
  db.query("INSERT INTO users (id,handle,display_name,created_at) VALUES (?,?,?,?)").run(id, id, name, nowIso());
  db.query("INSERT INTO sandbox_accounts VALUES (?,?,?,?)").run(id, email, hash, subject);
  audit(db, id, "registered");
  return id;
}

function issue(db: DB, id: string, device = false) {
  // Identity only. No commerce, account administration, AI or payment grants.
  const session = mintToken(db, id, [], null, device ? "identity-iphone" : "identity-sandbox", { ttlS: sessionTTL });
  audit(db, id, "signed_in");
  return { user: profile(db, id), token: session.token };
}

export async function passwordSession(db: DB, body: Record<string, unknown>, signup: boolean) {
  const email = address(body.email);
  const password = body.password;
  if (typeof password !== "string" || password.length > 256 || password.includes("\0")) throw invalid("Revisa la contraseña.");
  if (signup) {
    const name = nameOf(body.name);
    if ([...password.trim()].length < 15 || password.toLowerCase().includes(email)) {
      throw invalid("Usa al menos 15 caracteres y evita incluir tu correo.");
    }
    const hash = await Bun.password.hash(password, settings);
    return db.transaction(() => issue(db, create(db, email, name, hash, null))).immediate();
  }
  const row = db.query("SELECT * FROM sandbox_accounts WHERE email=?").get(email) as Account | null;
  if (!row?.password_hash) {
    await Bun.password.hash(password || "missing", settings);
    throw denied();
  }
  if (!password || !await Bun.password.verify(password, row.password_hash)) throw denied();
  return db.transaction(() => issue(db, row.user_id)).immediate();
}

// The OIDC adapter has already validated signature, issuer, audience, nonce and email.
export function googleSession(db: DB, subject: string, rawEmail: string) {
  const email = address(rawEmail);
  if (!subject || subject.length > 255) throw denied();
  return db.transaction(() => {
    const row = db.query("SELECT * FROM sandbox_accounts WHERE google_sub=?").get(subject) as Account | null;
    if (!row) return issue(db, create(db, email, "Mi cuenta", null, subject));
    if (row.email !== email) {
      if (db.query("SELECT 1 FROM sandbox_accounts WHERE email=?").get(email)) throw denied();
      db.query("UPDATE sandbox_accounts SET email=? WHERE user_id=?").run(email, row.user_id);
      audit(db, row.user_id, "google_email_updated");
    }
    return issue(db, row.user_id);
  }).immediate();
}

function owner(db: DB, token: string, device = false) {
  const p = authenticate(db, "Bearer " + token);
  if (p.kind !== "human" || p.scopes.size ||
      !db.query("SELECT 1 FROM api_tokens WHERE id=? AND label=?").get(p.tokenId, device ? "identity-iphone" : "identity-sandbox")) throw denied();
  return p;
}

export function readProfile(db: DB, token: string) {
  return profile(db, owner(db, token).userId);
}

export function renameProfile(db: DB, token: string, name: unknown) {
  return db.transaction(() => {
    const { userId } = owner(db, token);
    db.query("UPDATE users SET display_name=? WHERE id=?").run(nameOf(name), userId);
    audit(db, userId, "renamed");
    return profile(db, userId);
  }).immediate();
}

export function signOut(db: DB, token: string, all: boolean, device = false) {
  db.transaction(() => {
    if (device && all) throw denied();
    const p = owner(db, token, device);
    db.query(`UPDATE api_tokens SET revoked_at=? WHERE user_id=? AND label IN ('identity-sandbox','identity-iphone')
      AND revoked_at IS NULL AND (id=? OR ?=1)`).run(nowIso(), p.userId, p.tokenId, Number(all));
    audit(db, p.userId, all ? "signed_out_everywhere" : "signed_out");
  }).immediate();
}

// Ephemeral, one pending code per account. Keep only a reference to the issuing
// web session. Revalidate that session inside the redeem transaction.
export function phonePairing(db: DB, clock = Date.now) {
  const codes = new Map<string, { user: string; issuer: string; until: number }>();
  const prune = () => {
    for (const [code, row] of codes) if (row.until <= clock()) codes.delete(code);
  };
  return {
    start(token: string, user: unknown) {
      const p = owner(db, token);
      if (user !== p.userId) throw denied();
      prune();
      for (const [code, row] of codes) if (row.user === user) codes.delete(code);
      if (codes.size >= 32) throw denied();
      let code: string;
      do { code = String(randomInt(100_000_000)).padStart(8, "0"); } while (codes.has(code));
      codes.set(code, { user, issuer: p.tokenId, until: clock() + 120_000 });
      return { code };
    },
    redeem(code: unknown) {
      prune();
      const row = typeof code === "string" && codes.get(code);
      if (!row) throw denied();
      codes.delete(code as string);
      return db.transaction(() => {
        const session = db.query(`SELECT 1 FROM api_tokens WHERE id=? AND user_id=? AND label='identity-sandbox'
          AND kind='human' AND revoked_at IS NULL AND expires_at>?`).get(row.issuer, row.user, nowIso());
        if (!session) throw denied();
        return issue(db, row.user, true);
      }).immediate();
    },
    me(token: string) { return profile(db, owner(db, token, true).userId); },
    logout(token: string) { signOut(db, token, false, true); },
  };
}
