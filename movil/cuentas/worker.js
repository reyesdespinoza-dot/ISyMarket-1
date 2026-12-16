import { BackupError, ShopBackup } from '../../src/market/shop_backup.js';
import { DurableObject } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import { argon2id } from '@noble/hashes/argon2.js';
import { AccessError, CloudIdentity, ttl } from '../../src/market/cloud_identity.js';

const headers={
  'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
  'Cross-Origin-Opener-Policy':'same-origin', 'X-Robots-Tag':'noindex, nofollow',
  'Content-Security-Policy':"default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'none'; img-src 'self' data:",
};
const cookie='__Host-ism-central';
function json(body,status=200,token=undefined) {
  const h=new Headers(headers);
  if(token!==undefined) h.set('Set-Cookie',cookie+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+(token?ttl:0));
  return Response.json(body,{headers:h,status});
}
const native=new Set(['/pair','/me','/logout','/shop/save','/shop/read']);
const web=new Set(['/auth/shop','/auth/me','/auth/register','/auth/login','/auth/name','/auth/phone','/auth/logout','/auth/logout-all']);
const bodyLimit=path=>path==='/shop/save'?2000000:4096;
async function readBody(req,path) {
  if(req.headers.get('content-type')?.split(';')[0]!=='application/json' || !req.body ||
     req.headers.has('content-encoding')) throw new AccessError(400,'Se necesita JSON.');
  const reader=req.body.getReader();
  let size=0;
  const chunks=[];
  for(;;) {
    const {done,value}=await reader.read();
    if(done) break;
    size+=value.byteLength;
    if(size>bodyLimit(path)) { await reader.cancel(); throw new AccessError(413,'Demasiados datos.'); }
    chunks.push(value);
  }
  const body=await new Blob(chunks).text().then(JSON.parse).catch(()=>null);
  if(!body||typeof body!=='object'||Array.isArray(body)) throw new AccessError(400,'Revisa el formulario.');
  return body;
}
export default {
  async fetch(req,env) {
    const u=new URL(req.url), path=u.pathname;
    if(u.origin!==env.ORIGIN || u.search) return json(null,403);
    if(!web.has(path) && !native.has(path)) {
      if(req.method!=='GET' || path.startsWith('/auth/')) return json(null,404);
      const resource=await env.ASSETS.fetch(req);
      const response=new Response(resource.body,resource);
      for(const [key,value] of Object.entries(headers)) response.headers.set(key,value);
      if(path.startsWith('/movil/')) response.headers.set('Content-Security-Policy',headers['Content-Security-Policy']+" style-src 'self' 'unsafe-inline';");
      return response;
    }
    if(native.has(path)) {
      if(req.headers.has('origin')||req.headers.has('cookie')) return json(null,403);
    } else if(req.headers.has('authorization') || (req.method!=='GET' && req.headers.get('origin')!==env.ORIGIN)) return json(null,403);
    if(req.method!==(path==='/auth/me'?'GET':'POST')) return json(null,405);
    if(req.method==='POST' && Number(req.headers.get('content-length'))>bodyLimit(path)) return json(null,413);
    const h=new Headers(req.headers);
    h.set('X-Client-IP',req.headers.get('cf-connecting-ip') || 'local');
    const account=env.IDENTITY.getByName('practice-v1');
    try { return await account.fetch(new Request(req,{headers:h})); }
    catch { return json({error:'El servicio de práctica no está disponible.'},503); }
  }
};

export class Cuentas extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.accounts=new CloudIdentity(ctx.storage,(password,salt)=>
      Buffer.from(argon2id(password,salt,{m:19456,t:2,p:1,dkLen:32})));
    this.shops=new ShopBackup(this.accounts);
  }
  async fetch(req) {
    const path=new URL(req.url).pathname;
    const db=this.accounts;
    const webToken=req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
    const device=/^Bearer (ism_[A-Za-z0-9_-]{43})$/.exec(req.headers.get('authorization')||'')?.[1];
    const ip=req.headers.get('X-Client-IP');
    try {
      if(path==='/auth/me') {
        let user=null;
        if(webToken) {
          try { user=db.profile(db.owner(webToken,'web')); }
          catch(e) { if(!(e instanceof AccessError && e.status===401)) throw e; }
        }
        return json({user,google:false,phone:true});
      }
      if(path==='/shop/save'){
        db.owner(device,'phone');
        db.limit('shop',ip,70,240);
      }
      const body=await readBody(req,path);
      if(path==='/auth/shop') return json(this.shops.read(webToken,'web',body.id));
      if(path==='/shop/read') return json(this.shops.read(device,'phone',body.id));
      if(path==='/shop/save') return json(await this.shops.save(device,body));
      if(path==='/auth/register'||path==='/auth/login') {
        db.limit('login',ip,8,24);
        const signup=path==='/auth/register';
        const result=db.login(body,signup,this.env.INVITACION_SHA256);
        return json({user:result.user},signup?201:200,result.token);
      }
      if(path==='/auth/name') return json({user:db.rename(webToken,body)});
      if(path==='/auth/phone') {
        db.limit('issue',ip,8,24);
        return json(db.start(webToken,body.id));
      }
      if(path==='/auth/logout'||path==='/auth/logout-all') {
        try { db.logout(webToken,'web',path.endsWith('-all')); }
        catch(e) { if(!(e instanceof AccessError && e.status===401)) throw e; }
        return json({user:null},200,'');
      }
      if(path==='/pair') {
        db.limit('pair',ip,8,20);
        return json(db.redeem(body.code));
      }
      if(path==='/me') return json({user:db.profile(db.owner(device,'phone'))});
      if(path==='/logout') { db.logout(device,'phone'); return json({}); }
      return json(null,404);
    } catch(e) {
      if(e instanceof AccessError || e instanceof BackupError) return json({error:e.message},e.status);
      return json({error:'No se pudo completar la operación.'},500);
    }
  }
}
