import {Avisos} from './avisos.js';
import {DurableObject} from 'cloudflare:workers';
import {initial,snapshot,receive} from '../negocio.js';

const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex'};
const json=(data,status=200)=>Response.json(data,{headers,status});
const fail=status=>json({ok:false},status);
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const bytes=s=>new TextEncoder().encode(s);
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const digest=async b=>hex(await crypto.subtle.digest('SHA-256',b));
const verbs=['consultar','publicar','pausar','recibir','activarAvisos','quitarAvisos'];

async function verify(req,data,fingerprint){
  try{
    const get=k=>req.headers.get('x-'+k)||'';
    const date=get('date'),nonce=get('nonce'),pub=decode(get('public'));
    if(pub.length!==32||!/^\d{10}$/.test(date)||Math.abs(Date.now()/1000-Number(date))>90||
       !/^[A-F0-9-]{36}$/i.test(nonce)||(await digest(pub)).slice(0,32)!==fingerprint)return false;
    const key=await crypto.subtle.importKey('raw',pub,'Ed25519',false,['verify']);
    const signed=['ISyMarket/permanente/1',date,nonce,await digest(data)].join('\n');
    return await crypto.subtle.verify('Ed25519',key,decode(get('signature')),bytes(signed));
  }catch{return false}
}

function cleanMenu(menu){
  const valid=(v,max)=>typeof v==='string'&&v.trim()&&v.length<=max;
  if(!valid(menu?.name,48)||!valid(menu.line,100)||!Array.isArray(menu.items)||!menu.items.length||menu.items.length>40)return;
  const items=[];
  for(const p of menu.items){
    if(!valid(p?.name,42)||!Number.isSafeInteger(p.price)||p.price<=0||p.price>9999999||
       typeof p.photo!=='string'||!(/^(cafe|concha|rol|cuernito|galleta|pan|item)$/.test(p.photo)||
       /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2}$/.test(p.photo)))return;
    items.push({name:p.name,price:p.price,photo:p.photo});
  }
  return {name:menu.name,line:menu.line,items};
}

export default {
  async fetch(req,env){
    const {pathname}=new URL(req.url);
    const shop=env.SHOP.get(env.SHOP.idFromName('horno-de-miga'));
    if(pathname==='/menu.json'&&req.method==='GET')return shop.fetch('https://internal/menu.json');
    if(pathname==='/avisos/clave'&&req.method==='GET'){
      return env.WEB_PUSH?json({key:JSON.parse(env.WEB_PUSH).publicKey}):fail(503);
    }
    const enrolling=pathname==='/avisos/alta';
    if(req.method!=='POST'||!['/pedido','/control','/avisos/alta'].includes(pathname))return fail(404);
    const internal=pathname==='/control';
    if(!internal){
      const hosts=enrolling?[env.PUBLIC_HOST]:[env.PUBLIC_HOST,env.DEMO_HOST,env.CUSTOM_HOST].filter(Boolean);
      if(!hosts.some(h=>req.headers.get('origin')==='https://'+h)||req.headers.get('x-mostrador')!=='1')return fail(403);
    }
    const length=Number(req.headers.get('content-length'));
    if(!length||length>(internal?2500000:enrolling?3072:1024)||req.headers.get('content-type')!=='application/json')return fail(400);
    const body=await req.arrayBuffer();
    if(internal&&!await verify(req,body,env.PHONE_ID))return fail(403);
    return shop.fetch('https://internal'+pathname,{method:'POST',body,
      headers:internal?{'x-nonce':req.headers.get('x-nonce')}:{}});
  }
};

export class TiendaPublicada extends DurableObject{
  constructor(ctx,env){
    super(ctx,env);
    this.sql=ctx.storage.sql;
    this.alerts=new Avisos(ctx,env);
    this.sql.exec('CREATE TABLE IF NOT EXISTS shop (id INTEGER PRIMARY KEY,rev INTEGER,menu TEXT,open INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS inbox (seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE, payload TEXT, created INTEGER, saved INTEGER DEFAULT 0)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS recent (nonce TEXT PRIMARY KEY,expiry INTEGER)');
    // Initial publication contains only the six example items from the pilot.
    this.sql.exec('INSERT OR IGNORE INTO shop VALUES (1,1,?,1)',JSON.stringify(snapshot(initial())));
  }
  info(){
    const {open,rev}=this.sql.exec('SELECT open,rev FROM shop').one();
    return {open:!!open,rev,host:this.env.PUBLIC_HOST,custom:this.env.CUSTOM_HOST||'',alerts:this.alerts.state()};
  }
  menu(){
    const row=this.sql.exec('SELECT * FROM shop').one();
    if(row.open)return {...JSON.parse(row.menu),rev:row.rev};
  }
  async fetch(req){
    if(req.method==='GET'){
      const menu=this.menu();
      return menu?json(menu):fail(503);
    }
    let data;
    try{data=await req.json()}catch{return fail(400)}
    if(!data||typeof data!=='object')return fail(400);
    const path=new URL(req.url).pathname;
    const result=this.ctx.storage.transactionSync(()=>{
      if(path==='/avisos/alta')return this.alerts.enroll(data)?json({ok:true}):fail(403);
      if(path==='/pedido')return this.order(data);
      return this.manage(data,req.headers.get('x-nonce'));
    });
    // El envío se realiza fuera de la transacción. Un fallo del transporte nunca revierte el pedido.
    if(result.ok)await this.alerts.schedule().catch(()=>{});
    return result;
  }
  async alarm(){
    await this.alerts.alarm();
  }
  order(data){
    const menu=this.menu();
    if(!menu)return fail(503);
    if(typeof data.id!=='string'||!/^sim_[0-9a-f]{32}$/.test(data.id))return fail(400);
    const old=this.sql.exec('SELECT seq FROM inbox WHERE id=?',data.id).toArray()[0];
    if(old)return json({number:10000+old.seq});
    if(data.rev!==menu.rev)return fail(409);
    if(this.sql.exec('SELECT count(*) AS n FROM inbox WHERE saved=0').one().n>=30||
       this.sql.exec('SELECT count(*) AS n FROM inbox WHERE created>?',Date.now()-15000).one().n>=6)return fail(429);
    let row;
    try{
      row=receive({items:menu.items.map(p=>({...p,available:true})),seq:0,orders:[],rev:menu.rev},data);
    }catch{return fail(400)}
    const number=10000+this.sql.exec('INSERT INTO inbox(id,payload,created) VALUES(?,?,?) RETURNING seq',
      row.id,JSON.stringify(row),row.at).one().seq;
    this.sql.exec('DELETE FROM inbox WHERE saved=1 AND seq<=?',number-10200);
    this.alerts.enqueue(number);
    return json({number});
  }
  manage({action,menu,rev,cursor},nonce){
    if(!verbs.includes(action)||!nonce)return fail(400);
    this.sql.exec('DELETE FROM recent WHERE expiry<?',Date.now());
    if(!this.sql.exec('INSERT OR IGNORE INTO recent VALUES(?,?)',nonce,Date.now()+185000).rowsWritten)return fail(409);
    if(action==='activarAvisos'){
      const code=this.alerts.issue();
      return code?json({...this.info(),code}):fail(503);
    }
    if(action==='quitarAvisos')this.alerts.revoke();
    if(action==='publicar'||action==='pausar'){
      if(rev!==this.info().rev)return fail(409);
      if(action==='publicar'){
        const next=cleanMenu(menu);
        if(!next)return fail(422);
        this.sql.exec('UPDATE shop SET open=1,rev=rev+1,menu=?',JSON.stringify(next));
      }else this.sql.exec('UPDATE shop SET open=0,rev=rev+1');
    }
    if(action==='recibir'){
      if(!Number.isSafeInteger(cursor)||cursor<0)return fail(400);
      this.sql.exec('UPDATE inbox SET saved=1 WHERE seq<=? AND saved=0',cursor);
      const orders=this.sql.exec('SELECT seq,payload FROM inbox WHERE seq>? ORDER BY seq LIMIT 30',cursor)
        .toArray().map(({seq,payload})=>({...JSON.parse(payload),number:10000+seq,seq}));
      return json({...this.info(),orders});
    }
    return json(this.info());
  }
}
