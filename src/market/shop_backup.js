// Private, read-only projections. No publishing keys, paid flags or customer fields.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
const hash = text => createHash('sha256').update(text).digest('hex');
const valid = condition => { if(!condition) throw new BackupError(422,'Revisa los productos y pedidos de práctica.'); };
const text = (s,max) => { valid(typeof s==='string' && s.trim() && s.length<=max && !/[\x00-\x1f\x7f]/.test(s)); return s; };
const integer = (n,min,max) => { valid(Number.isSafeInteger(n)&&n>=min&&n<=max); return n; };
export class BackupError extends Error {
  constructor(status,message){ super(message); this.status=status; }
}
function clean(data) {
  valid(Array.isArray(data?.items)&&data.items.length>=1&&data.items.length<=40);
  valid(Array.isArray(data.orders)&&data.orders.length<=200);
  const items=data.items.map(p=>{
    valid(typeof p?.available==='boolean' && typeof p.photo==='string');
    valid(/^(cafe|concha|rol|cuernito|galleta|pan|item|horno)$/.test(p.photo)||
      /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(p.photo));
    return {name:text(p.name,42),price:integer(p.price,1,9999999),photo:p.photo,available:p.available};
  });
  const ids=new Set(),numbers=new Set();
  const orders=data.orders.map(o=>{
    valid(typeof o?.id==='string' && /^(web_)?sim_[a-f0-9]{32}$/.test(o.id) && !ids.has(o.id) && !numbers.has(o.number));
    ids.add(o.id); numbers.add(o.number);
    valid(Array.isArray(o.rows)&&o.rows.length>=1&&o.rows.length<=40);
    const rows=o.rows.map(r=>{
      const qty=integer(r?.qty,1,20);
      return {name:text(r.name,42),qty,amount:integer(r.amount,1,qty*9999999)};
    });
    valid(o.total===rows.reduce((a,r)=>a+r.amount,0));
    return {id:o.id,number:integer(o.number,1,Number.MAX_SAFE_INTEGER),rows,
      total:integer(o.total,1,99999999),step:integer(o.step,0,4),at:integer(o.at,1,8640000000000000)};
  });
  return {name:text(data.name,48),line:text(data.line,100),items,orders};
}
const conflict=()=>{throw new BackupError(409,'La copia pertenece a otra tienda o hay una versión más reciente.');};

export class ShopBackup {
  constructor(db) {
    this.db=db;
    db.sql.exec(`CREATE TABLE IF NOT EXISTS private_shops (
      account TEXT PRIMARY KEY REFERENCES accounts(id), writer TEXT NOT NULL UNIQUE,
      version INTEGER NOT NULL, updated INTEGER NOT NULL, digest TEXT NOT NULL, snapshot TEXT NOT NULL
    )`);
  }
  read(raw,kind,expected) {
    const id=this.db.owner(raw,kind);
    if(id!==expected) throw new BackupError(409,'La cuenta cambió. Actualiza la página.');
    const row=this.db.one('SELECT version,updated,snapshot FROM private_shops WHERE account=?',id);
    return row ? {version:row.version,updated:row.updated,shop:JSON.parse(row.snapshot)} : {version:0,shop:null};
  }
  async save(raw,{writer,signature,version,shop}) {
    const db=this.db, id=db.owner(raw,'phone');
    valid(typeof writer==='string'&&/^[a-zA-Z0-9+/]{43}=$/.test(writer));
    valid(typeof signature==='string'&&/^[a-zA-Z0-9+/]{86}==$/.test(signature));
    valid(typeof shop==='string'&&Buffer.byteLength(shop)<=1600000);
    integer(version,0,Number.MAX_SAFE_INTEGER);
    const pub=Buffer.from(writer,'base64');
    const signed=Buffer.from(['ISyMarket/shop/1',id,version,hash(shop)].join('\n'));
    const key=await crypto.subtle.importKey('raw',pub,'Ed25519',false,['verify']);
    if(!await crypto.subtle.verify('Ed25519',key,Buffer.from(signature,'base64'),signed)){
      throw new BackupError(403,'No se pudo confirmar la firma de esta tienda.');
    }
    let payload;
    try { payload=JSON.parse(shop); } catch { valid(false); }
    const snapshot=JSON.stringify(clean(payload));
    const digest=hash(snapshot), device=hash(pub);
    return db.write(()=>{
      // Recheck the live session after async signature verification.
      if(db.owner(raw,'phone')!==id) conflict();
      const row=db.one('SELECT writer,version,updated,digest FROM private_shops WHERE account=?',id);
      if(row && row.writer!==device) conflict();
      if(row && row.digest===digest) return {version:row.version,updated:row.updated};
      if(version!==(row?.version??0)) conflict();
      if(!row && db.one('SELECT 1 FROM private_shops WHERE writer=?',device)) conflict();
      const updated=db.clock();
      db.sql.exec(`INSERT INTO private_shops VALUES(?,?,?,?,?,?)
        ON CONFLICT(account) DO UPDATE SET version=excluded.version,updated=excluded.updated,
        digest=excluded.digest,snapshot=excluded.snapshot`,id,device,version+1,updated,digest,snapshot);
      db.appendEvent(id,row?'shop.updated':'shop.linked');
      return {version:version+1,updated};
    });
  }
}
