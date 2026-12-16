// Only customer-facing assets. Use a fresh folder for every release.
// Netlify is the default. The optional Vercel demo shares its routes and headers.
import {mkdir,copyFile,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const root=join(import.meta.dir,'..');
const name=process.argv[2];
const provider=process.argv[3]||'netlify';
if(!['netlify','vercel'].includes(provider))throw Error('Proveedor no disponible.');
if(!/^sitio-[a-z0-9-]+$/.test(name))throw Error('Elige una carpeta de salida nueva.');
const dir=join(root,'../data/caja-movil/permanente',name);
await mkdir(dir);
for(const f of ['cliente.html','vitrina.js','centro.css','movil.css','horno.jpg','galleta.jpg','rol.jpg','pan.jpg','cuernito.jpg','font-inter.woff2','font-fraunces.woff2']){
  const src=join(root,f.endsWith('.woff2')?'../src/web':'.',f);
  await copyFile(src,join(dir,f==='cliente.html'?'index.html':f));
}
const vercel=JSON.parse(await readFile(join(import.meta.dir,'vercel.json'),'utf8'));
if(provider==='netlify'){
  await mkdir(join(dir,'avisos'));
  for(const f of ['index.html','alta.js','sw.js','manifest.webmanifest','avisos.css','icon-192.png','icon-512.png']){
    const src=join(root,f.endsWith('.png')?'../src/web':'permanente/avisos',f);
    await copyFile(src,join(dir,'avisos',f));
  }
  const worker=new URL(vercel.rewrites[0].destination).origin;
  const alerts=['clave','alta'].map(name=>({source:'/avisos/'+name,destination:worker+'/avisos/'+name}));
  await writeFile(join(dir,'_redirects'),netlifyRedirects({rewrites:[...vercel.rewrites,...alerts]}));
  await writeFile(join(dir,'_headers'),netlifyHeaders(vercel));
}else{
  await copyFile(join(import.meta.dir,'vercel.json'),join(dir,'vercel.json'));
}
console.log('Página preparada para '+provider+' en '+name);

export function netlifyRedirects({rewrites}){
  return rewrites.map(({source,destination})=>{
    if(!/^\/[a-z0-9.\/-]+$/.test(source)||!/^https:\/\/[a-z0-9.-]+\/[a-z0-9.\/-]*$/.test(destination))throw Error('Ruta inesperada en vercel.json');
    // 200! = proxy (rewrite) even if a file with that name exists.
    return source+'  '+destination+'  200!';
  }).join('\n')+'\n';
}
export function netlifyHeaders({headers}){
  return headers.map(({source,headers:list})=>{
    const path=source==='/(.*)'?'/*':source;
    if(!/^\/[a-z0-9.\/*-]*$/.test(path))throw Error('Ruta inesperada en vercel.json');
    return path+'\n'+list.map(({key,value})=>'  '+key+': '+value).join('\n');
  }).join('\n')+'\n';
}
