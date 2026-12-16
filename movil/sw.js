const CACHE='centro-v4';
const assets=['./','./index.html','./publicar.js','./centro.js','./centro.css','./respaldo.js','./respaldo.css','./negocio.js','./vitrina.js','./horno.jpg','./cuernito.jpg','./pan.jpg','./galleta.jpg','./rol.jpg','./caja.js','./codia.js','./movil.css','./manifest.webmanifest','./voz.js','./qr.js','./codia.svg','./icon-192.png','./icon-512.png','./font-inter.woff2','./font-fraunces.woff2','./ISyMarket_02_Alcancia.mp3'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(assets)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
  if(e.request.method==='GET' && assets.some(a=>new URL(a,self.registration.scope).href===e.request.url)){
    e.respondWith(caches.open(CACHE).then(c=>c.match(e.request)).then(r=>r||fetch(e.request)));
  }
});
