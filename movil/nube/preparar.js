import {join} from 'node:path';
import {mkdir,copyFile} from 'node:fs/promises';
import {constants} from 'node:fs';

const root=join(import.meta.dir,'..');
const dir=join(root,'../data/caja-movil/vivo/publico');
await mkdir(dir,{recursive:true});
for(const f of ['cliente.html','vitrina.js','movil.css','centro.css','horno.jpg','pan.jpg','galleta.jpg','rol.jpg','cuernito.jpg','font-fraunces.woff2','font-inter.woff2']){
  const from=join(root,f.endsWith('.woff2')?'../src/web':'.',f);
  const to=join(dir,f);
  if(await Bun.file(to).exists()){
    const current=Buffer.from(await Bun.file(to).arrayBuffer());
    const source=Buffer.from(await Bun.file(from).arrayBuffer());
    // Seller-only styles at the end are not needed by the public menu.
    if(f==='centro.css'&&source.toString().split('#online{')[0].trimEnd()===current.toString().trimEnd())continue;
    if(!current.equals(source))throw Error('Revisa la copia anterior de '+f);
  }else await copyFile(from,to,constants.COPYFILE_EXCL);
}
console.log('Recursos públicos preparados');
