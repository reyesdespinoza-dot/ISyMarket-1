// Almacén exclusivo del piloto. Sin tablas ni permisos de comercio.
// SQLite de Durable Objects ofrece transactionSync para serializar cada mutación.
import { Buffer } from "node:buffer";
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
const digest = value => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const denied = () => { throw new AccessError(401, 'Revisa los datos de acceso o solicita otra invitación.'); };
const invalid = message => { throw new AccessError(400, message); };
export class AccessError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function display(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 60 || /[\x00-\x1f\x7f]/.test(value)) {
    invalid('Escribe un nombre de hasta 60 caracteres.');
  }
  return value.trim();
}
export const ttl = 8 * 60 * 60;
export class CloudIdentity {
  constructor(storage, derive, clock = Date.now) {
    this.store = storage;
    this.derive = derive;
    this.clock = clock;
    this.sql = storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
        salt TEXT NOT NULL, verifier TEXT NOT NULL, invitation TEXT UNIQUE NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('web','phone'))
      );
      CREATE TABLE IF NOT EXISTS pairs (
        digest TEXT PRIMARY KEY, issuer TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE,
        account TEXT UNIQUE NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY, account TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS limits (
        bucket TEXT PRIMARY KEY, used INTEGER NOT NULL, until INTEGER NOT NULL
      );
    `);
  }
  one(sql,...args) { return this.sql.exec(sql,...args).toArray()[0]; }
  appendEvent(id, action) {
    this.sql.exec('INSERT INTO events(account,action,at) VALUES(?,?,?)',id,action,this.clock());
  }
  write(fn) {
    return this.store.transactionSync(() => {
      this.sql.exec('DELETE FROM pairs WHERE expires<=?',this.clock());
      this.sql.exec('DELETE FROM sessions WHERE expires<=?',this.clock());
      return fn();
    });
  }
  // Límites compartidos también entre reinicios. Solo guarda un resumen temporal de la IP.
  limit(action, ip, perIP, total) {
    const now=this.clock();
    this.store.transactionSync(() => {
      this.sql.exec('DELETE FROM limits WHERE until<=?',now);
      for (const [bucket,maximum] of [[action,total],[digest(action+':'+ip),perIP]]) {
        const row=this.one('SELECT used FROM limits WHERE bucket=?',bucket);
        if (row && row.used>=maximum) throw new AccessError(429,'Espera dos minutos y vuelve a intentarlo.');
        this.sql.exec('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET used=used+1',bucket,now+120000);
      }
    });
  }
  profile(id) {
    const user=this.one('SELECT id,name,email FROM accounts WHERE id=?',id);
    if (!user) denied();
    return {...user,method:'password'};
  }
  owner(raw,kind) {
    if (!raw) denied();
    const s=this.one('SELECT account FROM sessions WHERE hash=? AND kind=? AND expires>?',digest(raw),kind,this.clock());
    if (!s) denied();
    return s.account;
  }
  issue(id,kind) {
    const token='ism_'+random();
    this.sql.exec('INSERT INTO sessions VALUES(?,?,?,?)',digest(token),id,this.clock()+ttl*1000,kind);
    this.appendEvent(id,'session.'+kind);
    return {token,user:this.profile(id)};
  }
  login(body, register, inviteHash) {
    const {email,password}=body;
    if (typeof email!=='string'||email.length>160||!/^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9-]+\.test$/i.test(email.trim())) {
      invalid('Usa un correo ficticio como nombre@ejemplo.test.');
    }
    const mail=email.trim().toLowerCase();
    if (typeof password!=='string'||password.includes('\0')||password.length>256||
        [...password.trim()].length<15||password.toLowerCase().includes(mail)) invalid('Usa una frase única de al menos 15 caracteres.');
    const row=this.one('SELECT id,salt,verifier FROM accounts WHERE email=?',mail);
    let name;
    if (register) {
      if (!inviteHash || typeof body.invite!=='string' || digest(body.invite.trim())!==inviteHash ||
          this.one('SELECT 1 FROM accounts WHERE invitation=?',inviteHash) || row) denied();
      name=display(body.name);
    }
    const salt=row?.salt || random();
    const verifier=this.derive(password,salt);
    if (!register && (!row || !timingSafeEqual(Buffer.from(row.verifier,'hex'),verifier))) denied();
    return this.write(()=>{
      const id=row?.id || crypto.randomUUID();
      if (register) {
        this.sql.exec('INSERT INTO accounts VALUES(?,?,?,?,?,?)',id,mail,name,salt,verifier.toString('hex'),inviteHash);
        this.appendEvent(id,'registered');
      }
      return this.issue(id,'web');
    });
  }
  rename(raw,body) {
    return this.write(()=>{
      const id=this.owner(raw,'web');
      if (id!==body.id) denied();
      this.sql.exec('UPDATE accounts SET name=? WHERE id=?',display(body.name),id);
      this.appendEvent(id,'renamed');
      return this.profile(id);
    });
  }
  start(raw,expected) {
    return this.write(()=>{
      const id=this.owner(raw,'web');
      if (id!==expected) denied();
      this.sql.exec('DELETE FROM pairs WHERE account=?',id);
      let code;
      do { code=String(randomInt(100000000)).padStart(8,'0'); }
      while(this.one('SELECT 1 FROM pairs WHERE digest=?',digest(code)));
      this.sql.exec('INSERT INTO pairs VALUES(?,?,?,?)',digest(code),digest(raw),id,this.clock()+120000);
      this.appendEvent(id,'pair.started');
      return {code};
    });
  }
  redeem(code) {
    if (typeof code!=='string'||!/^\d{8}$/.test(code)) denied();
    return this.write(()=>{
      const row=this.one(`SELECT p.account FROM pairs p JOIN sessions s ON p.issuer=s.hash
        WHERE p.digest=? AND p.account=s.account AND s.kind='web' AND s.expires>? AND p.expires>?`,
        digest(code),this.clock(),this.clock());
      if (!row) denied();
      this.sql.exec('DELETE FROM pairs WHERE account=?',row.account);
      return this.issue(row.account,'phone');
    });
  }
  logout(raw,kind,all=false) {
    if (all && kind!=='web') denied();
    this.write(()=>{
      const id=this.owner(raw,kind);
      this.sql.exec('DELETE FROM sessions WHERE account=? AND (hash=? OR ?=1)',id,digest(raw),Number(all));
      this.appendEvent(id,all?'logout.all':'logout.'+kind);
    });
  }
}
