import {products,cents} from './codia.js';
export const key='ism.negocio.v1';
export const stages=['Nuevo','En preparación','Listo para recoger','Entregado','Cancelado'];
export const cleanLabel=s=>s.trim().replace(/\s+/g,' ');
const norm=s=>cleanLabel(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
export function initial(){
  return {name:'Horno de Miga',line:'Pan de cada mañana y café recién hecho.',rev:1,seq:0,orders:[],
    items:products.map(([name,price,aliases],i)=>({name,price,aliases,available:true,photo:['cafe','concha','rol','cuernito','galleta','pan'][i]}))};
}
export const active=s=>s.items.filter(p=>p.available);
export const menu=s=>active(s).map(p=>[p.name,p.price,p.aliases]);
export function snapshot(s){
  return {name:s.name,line:s.line,rev:s.rev,items:active(s).map(({name,price,photo})=>({name,price,photo}))};
}
export function changeItem(s,index,name,value,available,photo){
  name=cleanLabel(name);
  const price=cents(value.trim());
  if(!name||name.length>42||!price||price>9999999)throw Error('Escribe un nombre y un precio entre $0.01 y $99,999.99.');
  if(index===s.items.length&&index>=40)throw Error('Puedes guardar hasta 40 productos en esta práctica.');
  const old=s.items[index];
  const n=norm(name);
  const aliases=old&&norm(old.name)===n?old.aliases:[n,n+(/[aeiou]$/.test(n)?'s':'es')].join('|');
  if(!/^[\p{L}\p{N}][\p{L}\p{N} .&’\x27-]*$/u.test(name))throw Error('Usa letras o números en el nombre del producto.');
  if(s.items.some((p,i)=>i!==index&&p.aliases.split('|').some(a=>aliases.split('|').includes(a))))throw Error('Ya tienes un producto con ese nombre.');
  s.items[index]={name,price,aliases,available,photo};
  s.rev++;
}
// The buyer supplies quantities only. Prices and display names come from this device.
export function receive(s,{id,rev,qty}){
  if(typeof id!=='string'||!/^sim_[a-f0-9]{32}$/.test(id))throw Error('Pedido inválido.');
  const prior=s.orders.find(o=>o.id===id);
  if(prior)return prior;
  const items=active(s);
  if(rev!==s.rev||!Array.isArray(qty)||qty.length!==items.length)throw Error('Cambió el menú. Vuelve a abrir la tienda.');
  const rows=[];
  let total=0;
  for(const [i,p] of items.entries()){
    const n=qty[i];
    if(!Number.isInteger(n)||n<0||n>20)throw Error('Revisa las cantidades.');
    if(n){rows.push({name:p.name,qty:n,amount:n*p.price});total+=n*p.price}
  }
  if(total<1||total>99999999)throw Error('Revisa el total del pedido.');
  if(s.orders.filter(o=>o.step<3).length>=30)throw Error('Hay demasiados pedidos en espera.');
  const order={id,number:++s.seq,rows,total,at:Date.now(),step:0};
  s.orders.unshift(order);
  if(s.orders.length>200)s.orders.splice(s.orders.findLastIndex(o=>o.step>=3),1);
  return order;
}
// Orders kept by the permanent link while the phone was away. The server priced them with the menu this
// phone signed; the phone still checks every line and keeps the folio the buyer saw.
export function adopt(s,o){
  if(typeof o?.id!=='string'||!/^sim_[a-f0-9]{32}$/.test(o.id))throw Error('Pedido inválido.');
  if(!Number.isSafeInteger(o.seq)||o.seq<1||!Number.isSafeInteger(o.number)||o.number!==10000+o.seq)throw Error('Folio inválido.');
  const id='web_'+o.id;
  const prior=s.orders.find(p=>p.id===id);
  if(prior&&prior.number===o.number)return prior;
  if(prior||o.seq<=(s.webCursor||0)||s.orders.some(p=>p.number===o.number))throw Error('Folio inválido.');
  if(s.orders.filter(p=>p.step<3).length>=30)throw Error('Hay demasiados pedidos en espera.');
  if(!Array.isArray(o.rows)||!o.rows.length||o.rows.length>40)throw Error('Pedido inválido.');
  let total=0;
  const rows=o.rows.map(r=>{
    const ok=typeof r?.name==='string'&&r.name.trim()&&r.name.length<=42&&Number.isInteger(r.qty)&&r.qty>0&&r.qty<=20&&
      Number.isSafeInteger(r.amount)&&r.amount>0&&r.amount<=r.qty*9999999;
    if(!ok)throw Error('Pedido inválido.');
    total+=r.amount;
    return {name:r.name,qty:r.qty,amount:r.amount};
  });
  if(total!==o.total||total>99999999)throw Error('Revisa el total del pedido.');
  // Persist the cursor and the order in the same localStorage write.
  s.webCursor=o.seq;
  const order={id,number:o.number,rows,total,at:Number.isSafeInteger(o.at)?o.at:Date.now(),step:0};
  s.orders.unshift(order);
  if(s.orders.length>200)s.orders.splice(s.orders.findLastIndex(o=>o.step>=3),1);
  return order;
}
export function advance(s,id,expected,cancel=false){
  const order=s.orders.find(o=>o.id===id);
  if(!order||order.step!==expected||order.step>=3)throw Error('Revisa el estado actual del pedido.');
  order.step=cancel?4:expected+1;
}
export function command(s,text){
  const q=norm(text).replace(/[.?!¿¡]/g,'');
  if(/^(ver|abre|muestra|muestrame|ensename)?\s*(mis |los )?pedidos( pendientes)?$/.test(q))return {go:'pedidos',label:'Ver pedidos'};
  if(/^(abre|ver|muestra|muestrame|ensename) (mi |la )?(pagina|tienda|web)$/.test(q))return {go:'vista',label:'Ver mi tienda'};
  if(/^(agrega|anade|nuevo|crear|crea) (un )?producto$/.test(q))return {go:'nuevo',label:'Agregar producto'};
  const m=q.match(/^(se (?:me )?acab(?:o|aron)|ya no (?:tengo|hay)|agotad[oa]s?|ya (?:tengo|hay)|volvio) (?:el |la |las |los )?(.+)$/);
  if(m){
    const i=s.items.findIndex(p=>p.aliases.split('|').includes(m[2]));
    if(i>=0){
      const available=/^(ya (tengo|hay)|volvio)/.test(m[1]);
      return {go:'stock'+i,label:'Revisar disponibilidad',i,available};
    }
  }
}
