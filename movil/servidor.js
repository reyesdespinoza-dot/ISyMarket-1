// Servidor exclusivo para el ensayo. No abre la base de ISyMarket ni los clientes de cobro.
import { join } from 'node:path';
const dir = import.meta.dir;
const files = new Map();
for (const name of ['index.html','publicar.js','centro.js','centro.css','respaldo.js','respaldo.css','negocio.js','vitrina.js','horno.jpg','cuernito.jpg','pan.jpg','galleta.jpg','rol.jpg','caja.js','codia.js','movil.css','manifest.webmanifest','sw.js'])
  files.set('/'+name,join(dir,name));
for (const name of ['codia.svg','icon-192.png','icon-512.png','font-inter.woff2','font-fraunces.woff2','voz.js','qr.js','ISyMarket_02_Alcancia.mp3'])
  files.set('/'+name,join(dir,'../src/web',name));
files.set('/',files.get('/index.html'));
const pending = new Map();
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
 'Content-Security-Policy':"default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'"};
const json=(v,status=200)=>Response.json(v,{status,headers});
export function demo(req) {
  const path=new URL(req.url).pathname;
  if (req.method==='GET' && files.has(path)){
    const f=Bun.file(files.get(path));
    return new Response(f,{headers:{...headers,'Content-Type':f.type||'application/octet-stream'}});
  }
  if (path.startsWith('/practica/') && ['GET','POST'].includes(req.method)){
    if(req.method==='POST' && req.headers.get('x-practica')!=='1') return json(null,403);
    for(const [key,v] of pending)if(v.until<=Date.now())pending.delete(key);
    const key=path.slice(10);
    if(req.method==='POST' && /^nueva\/[0-9]{1,8}$/.test(key)){
      const total=Number(key.split('/')[1]);
      if(!total||pending.size>=150)return json(null,429);
      const id=crypto.randomUUID();
      pending.set(id,{total,until:Date.now()+300000,paid:false});
      return json({id});
    }
    const row=pending.get(key);
    if(row){
      if(req.method==='POST')row.paid=true;
      return json(row);
    }
  }
  return json(null,404);
}
if(import.meta.main){
  const server=Bun.serve({hostname:process.env.HOST||'127.0.0.1',port:Number(process.env.PORT||18864),
      maxRequestBodySize:1024,fetch:demo});
  console.log('ISyMarket · Solo práctica',server.url.href);
}
