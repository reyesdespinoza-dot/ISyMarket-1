// A single pilot merchant. Only public templates/assets live here.
// No persisted menu, sales or orders. Hibernating socket attachments hold the slug.
import { DurableObject } from 'cloudflare:workers';

const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"};
const fail=status=>new Response(null,{status,headers});
const json=(body,status=200)=>Response.json(body,{status,headers});
const paths=new Set(['vitrina.js','movil.css','centro.css','font-fraunces.woff2','font-inter.woff2','horno.jpg','pan.jpg','galleta.jpg','rol.jpg','cuernito.jpg']);
const slugPath=/^\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-z0-9.-]*)$/;
const from64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const bytes=new TextEncoder();

async function authorize(req,slug,id){
  if(!/^[0-9a-f]{32}$/.test(id))return false;
  try{
    const get=k=>req.headers.get('x-'+k)||'';
    const date=get('date'),nonce=get('nonce');
    if(!/^\d{10}$/.test(date)||Math.abs(Date.now()/1000-Number(date))>90||!/^[A-F0-9-]{36}$/i.test(nonce))return false;
    const raw=from64(get('public'));
    if(raw.length!==32)return false;
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',raw));
    if(Array.from(digest.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('')!==id)return false;
    const key=await crypto.subtle.importKey('raw',raw,'Ed25519',false,['verify']);
    return crypto.subtle.verify('Ed25519',key,from64(get('signature')),bytes.encode(['ISyMarket/v1',slug,date,nonce].join('\n')));
  }catch{return false}
}
export default {
  async fetch(req,env){
    const u=new URL(req.url),match=u.pathname.match(slugPath);
    if(!match||match[1].length<3||match[1].length>40||u.search)return fail(404);
    const [,slug,file]=match;
    if(req.method==='GET'&&(file===''||paths.has(file))){
      const asset=await env.ASSETS.fetch(new URL('/'+(file||'cliente.html'),u));
      if(!asset.ok)return fail(404);
      return new Response(asset.body,{headers:{...headers,'Content-Type':asset.headers.get('Content-Type')}});
    }
    if(file==='conexion'){
      if(req.method!=='GET'||req.headers.get('Upgrade')?.toLowerCase()!=='websocket'||!await authorize(req,slug,env.PHONE_ID))return fail(403);
    }else if(file==='pedido'&&req.method==='POST'){
      const length=Number(req.headers.get('content-length'));
      if(req.headers.get('Origin')!==u.origin||req.headers.get('X-Mostrador')!=='1'||req.headers.get('Content-Type')!=='application/json'||length<1||length>1024)return fail(400);
    }else if(file!=='menu.json'||req.method!=='GET')return fail(404);
    const instance=env.TIENDA.get(env.TIENDA.idFromName('piloto'));
    return instance.fetch(req);
  }
};

export class Mostrador extends DurableObject{
  waiting=new Map();
  current(slug){
    return this.ctx.getWebSockets('phone').find(ws=>ws.readyState===1&&ws.deserializeAttachment()?.slug===slug);
  }
  async fetch(req){
    const [,slug,file]=new URL(req.url).pathname.match(slugPath);
    if(file==='conexion'){
      const nonce=req.headers.get('x-nonce');
      // Keep a bounded replay window across hibernations.
      const accepted=await this.ctx.storage.transaction(async tx=>{
        const recent=((await tx.get('nonces'))||[]).filter(v=>v.until>Date.now());
        if(recent.length>=80||recent.some(v=>v.nonce===nonce))return false;
        await tx.put('nonces',[...recent,{nonce,until:Date.now()+185000}]);
        return true;
      });
      if(!accepted)return fail(409);
      for(const prior of this.ctx.getWebSockets('phone'))prior.close(1000,'Nueva sesión');
      const pair=new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1],['phone']);
      pair[1].serializeAttachment({slug,last:0});
      pair[1].send(JSON.stringify({type:'ready'}));
      return new Response(null,{status:101,webSocket:pair[0]});
    }
    const ws=this.current(slug);
    if(!ws)return json({closed:true},503);
    if(this.waiting.size>=8)return fail(429);
    const id=crypto.randomUUID();
    const msg={id,type:file==='pedido'?'order':'menu'};
    if(msg.type==='order'){
      let data;
      try{data=await req.json()}catch{return fail(400)}
      if(!data||typeof data.id!=='string'||!/^sim_[a-f0-9]{32}$/.test(data.id)||!Number.isSafeInteger(data.rev)||
         !Array.isArray(data.qty)||!data.qty.length||data.qty.length>40||!data.qty.some(Boolean)||
         !data.qty.every(n=>Number.isInteger(n)&&n>=0&&n<=20))return fail(400);
      const saved=ws.deserializeAttachment();
      if(Date.now()-saved.last<1000)return fail(429);
      ws.serializeAttachment({slug,last:Date.now()});
      msg.body=JSON.stringify({id:data.id,rev:data.rev,qty:data.qty});
    }
    return new Promise(resolve=>{
      const done=res=>{clearTimeout(timer);this.waiting.delete(id);resolve(res)};
      const timer=setTimeout(()=>done(fail(504)),6500);
      this.waiting.set(id,{ws,type:msg.type,done});
      try{ws.send(JSON.stringify(msg))}catch{done(fail(503))}
    });
  }
  webSocketMessage(ws,text){
    if(typeof text!=='string'||text.length>2500040||text[36]!=='\n')return;
    const job=this.waiting.get(text.slice(0,36));
    if(!job||job.ws!==ws)return;
    const body=text.slice(37);
    if(job.type==='order'){
      const number=Number(body);
      job.done(Number.isSafeInteger(number)&&number>0?json({number}):fail(409));
    }else job.done(new Response(body,{headers:{...headers,'Content-Type':'application/json'}}));
  }
  webSocketClose(ws){
    for(const job of this.waiting.values())if(job.ws===ws)job.done(fail(503));
  }
  webSocketError(ws){this.webSocketClose(ws)}
}
