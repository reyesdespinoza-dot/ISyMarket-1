import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { ShopBackup } from '../../src/market/shop_backup.js';
import { businessCopy, copyView } from '../respaldo.js';
import { initial, receive, advance, adopt } from '../negocio.js';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2.js';
import { CloudIdentity, ttl } from '../../src/market/cloud_identity.js';
const hash=s=>createHash('sha256').update(s).digest('hex');

function fixture() {
  const db=new Database(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  const sql={exec(statement,...args){
    if(!args.length){ db.exec(statement); return; }
    const rows=db.query(statement).all(...args);
    return {toArray:()=>rows};
  }};
  let t=Date.now();
  const accounts=new CloudIdentity({sql,transactionSync:f=>db.transaction(f).immediate()},
    (password,salt)=>Buffer.from(argon2id(password,salt,{m:19456,t:2,p:1,dkLen:32})),()=>t);
  return {db,accounts,advance:ms=>{t+=ms}};
}
const sample=()=>({name:'Miga',email:'miga@ejemplo.test',password:crypto.randomUUID(),invite:crypto.randomUUID()});

test('Solo la invitación vigente crea un perfil ficticio. El teléfono puede leerlo hasta cerrar sesión.',()=>{
  const {db,accounts:a,advance}=fixture();
  try{
    const x=sample(), allowed=hash(x.invite);
    expect(()=>a.login(x,true,undefined)).toThrow();
    expect(()=>a.login({...x,email:'real@example.org'},true,allowed)).toThrow();
    const first=a.login(x,true,allowed);
    expect(()=>a.login({...x,email:'otro@ejemplo.test'},true,allowed)).toThrow();
    expect(()=>a.login({...x,password:crypto.randomUUID()},false)).toThrow();
    const y={...sample(),email:'otra@ejemplo.test'};
    const second=a.login(y,true,hash(y.invite));
    expect(()=>a.start(second.token,first.user.id)).toThrow();
    expect(()=>a.rename(second.token,{id:first.user.id,name:'Cambio'})).toThrow();
    const code=()=>a.start(first.token,first.user.id).code;
    const old=code(), fresh=code();
    expect(()=>a.redeem(old)).toThrow();
    advance(120000);
    expect(()=>a.redeem(fresh)).toThrow();
    const valid=code(), device=a.redeem(valid);
    expect(()=>a.redeem(valid)).toThrow();
    expect(()=>a.owner(device.token,'web')).toThrow();
    expect(()=>a.logout(device.token,'phone',true)).toThrow();
    expect(()=>a.rename(device.token,{id:first.user.id,name:'Cambio'})).toThrow();
    a.rename(first.token,{id:first.user.id,name:'Horno'});
    expect(a.profile(a.owner(device.token,'phone')).name).toBe('Horno');
    const rows=JSON.stringify(['accounts','sessions','pairs','events'].map(t=>db.query('SELECT * FROM '+t).all()));
    for(const secret of [x.password,x.invite,first.token,device.token])expect(rows.includes(secret)).toBe(false);
    const pending=code();
    a.logout(first.token,'web',true);
    expect(()=>a.redeem(pending)).toThrow();
    expect(()=>a.owner(device.token,'phone')).toThrow();
    expect(a.owner(second.token,'web')).toBe(second.user.id);
    advance(ttl*1000);
    expect(()=>a.owner(second.token,'web')).toThrow();
  } finally {db.close()}
});

test('Los límites temporales se aplican por origen y al conjunto del piloto',()=>{
  const {db,accounts:a,advance}=fixture();
  try {
    a.limit('pair','a',1,2);
    expect(()=>a.limit('pair','a',1,2)).toThrow();
    a.limit('pair','b',1,2);
    expect(()=>a.limit('pair','c',1,2)).toThrow();
    advance(120001);
    a.limit('pair','a',1,2);
  } finally {db.close()}
});

function seller(accounts,email){
  const x={...sample(),email};
  const {token:web,user:{id}}=accounts.login(x,true,hash(x.invite));
  const {token:phone}=accounts.redeem(accounts.start(web,id).code);
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const writer=publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64');
  const packet=(shop,version=0,account=id)=>{
    const message=['ISyMarket/shop/1',account,version,hash(shop)].join('\n');
    const signature=sign(null,Buffer.from(message),privateKey).toString('base64');
    return {shop,version,writer,signature};
  };
  return {web,phone,id,packet};
}

test('Copia de práctica por cuenta, un solo dispositivo editor y reintentos sin duplicar', async()=>{
  const {db,accounts}=fixture();
  try{
    const copies=new ShopBackup(accounts);
    const a=seller(accounts,'primera@ejemplo.test'),b=seller(accounts,'segunda@ejemplo.test');
    const local=initial();
    local.items[2].available=false;
    const order=receive(local,{id:'sim_'+'a'.repeat(32),rev:1,qty:[2,1,0,0,0]});
    adopt(local,{...order,id:'sim_'+'b'.repeat(32),seq:4,number:10004});
    const first=businessCopy(local);
    const packet=a.packet(first);
    const saved=await copies.save(a.phone,packet);
    expect(saved.version).toBe(1);
    expect(await copies.save(a.phone,packet)).toEqual(saved);
    const view=copies.read(a.web,'web',a.id);
    expect(view.shop).toEqual(JSON.parse(first));
    expect(copyView(view,true)).toContain('#10004');
    expect(copyView(view,true)).toContain('Agotado');
    expect(copyView(view)).toContain('$75.00');
    expect(copies.read(b.phone,'phone',b.id).shop).toBeNull();
    expect(()=>copies.read(b.web,'web',a.id)).toThrow();
    await expect(copies.save(b.phone,packet)).rejects.toMatchObject({status:403});
    await expect(copies.save(b.phone,a.packet(first,0,b.id))).rejects.toMatchObject({status:409});
    await expect(copies.save(a.phone,b.packet(first,1,a.id))).rejects.toMatchObject({status:409});
    advance(local,order.id,0);
    const next=businessCopy(local);
    await expect(copies.save(a.phone,a.packet(next))).rejects.toMatchObject({status:409});
    await expect(copies.save(a.phone,{...packet,shop:next})).rejects.toMatchObject({status:403});
    expect((await copies.save(a.phone,a.packet(next,1))).version).toBe(2);
    await expect(copies.save(a.phone,packet)).rejects.toMatchObject({status:409});
    expect(copyView(copies.read(a.phone,'phone',a.id))).toContain('En preparación');
    accounts.logout(a.web,'web',true);
    expect(()=>copies.read(a.phone,'phone',a.id)).toThrow();
  }finally{db.close()}
});

test('La copia omite datos de cliente y pago y conserva la última versión ante un pedido incoherente',async()=>{
  const {db,accounts}=fixture();
  try{
    const copies=new ShopBackup(accounts),a=seller(accounts,'miga@ejemplo.test');
    const local=initial();
    const order=receive(local,{id:'sim_'+'c'.repeat(32),rev:1,qty:[1,0,0,0,0,0]});
    order.customer='omitido';
    order.paid=true;
    local.sales=['omitido'];
    local.items[1].internal='omitido';
    const first=businessCopy(local);
    expect(first).not.toContain('omitido');
    expect(first).not.toContain('paid');
    await copies.save(a.phone,a.packet(JSON.stringify(local)));
    expect(copies.read(a.web,'web',a.id).shop).toEqual(JSON.parse(first));
    order.total++;
    await expect(copies.save(a.phone,a.packet(businessCopy(local),1))).rejects.toMatchObject({status:422});
    order.total--;
    order.id='real';
    await expect(copies.save(a.phone,a.packet(businessCopy(local),1))).rejects.toMatchObject({status:422});
    expect(copies.read(a.web,'web',a.id).version).toBe(1);
  }finally{db.close()}
});
