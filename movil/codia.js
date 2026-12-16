// CoDiA local. Clasificador de vecinos por similitud coseno sobre n-gramas
// de caracteres. Las cantidades y los precios se calculan aparte.
export const products = [
  ['Café', 3000, 'cafe|cafes|americano|americanos'],
  ['Concha', 1500, 'concha|conchas'],
  ['Rol de canela', 3200, 'rol|roles|rol de canela|roles de canela'],
  ['Cuernito', 2400, 'cuernito|cuernitos|croissant|croissants'],
  ['Galleta', 1800, 'galleta|galletas'],
  ['Pan de masa madre', 7800, 'pan|panes|pan de masa madre|panes de masa madre']
];
const examples = {
  ventas:['cuánto vendí hoy','cuánto he cobrado','cuánto llevamos','total de hoy','cómo va el día','muéstrame mis ventas','dame el corte de caja','ventas del día','cuántos pedidos llevo'],
  ultimo:['último recibo','ver el último ticket','mi última venta','último pedido','último cobro'],
  menu:['qué vendes','cuánto cuesta','cuánto vale','qué precios tienen','lista de precios','muéstrame el catálogo','menú','productos disponibles'],
  nfc:['cómo cobro sin contacto','aceptas tarjeta','cobrar con el celular','cómo usar nfc','tap to pay','apple pay','google pay','cómo pago con tarjeta'],
  qr:['cómo cobro con qr','qué es codi','escanear código','enviar un link','compartir enlace de pago'],
  hola:['hola','qué puedes hacer','ayúdame','buenos días','qué haces','quién eres','ejemplos','cómo funciona']
};
const clean=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[¿?!¡]/g,'').replace(/\s+/g,' ').trim();
function vector(text){
  const map=new Map();
  for(const word of clean(text).split(' ')){
    const w='^'+word+'$';
    for(let i=0;i<w.length-2;i++){
      const t=w.slice(i,i+3);
      map.set(t,1+(map.get(t)||0));
    }
  }
  const norm=Math.hypot(...map.values())||1;
  return Array.from(map,([key,val])=>[key,val/norm]);
}
const samples=Object.entries(examples).flatMap(([label,phrases])=>phrases.map(s=>[label,vector(s)]));
function classify(text){
  const query=new Map(vector(text));
  const scores=samples.map(([label,v])=>[label,v.reduce((sum,[t,w])=>sum+w*(query.get(t)||0),0)]).sort((a,b)=>b[1]-a[1]);
  if(scores[0][1]<.49)return 'duda';
  const votes={};
  for(const [label,s] of scores.slice(0,3)) votes[label]=(votes[label]||0)+s**3;
  return Object.keys(votes).sort((a,b)=>votes[b]-votes[a])[0];
}
const words=['cero','un','dos','tres','cuatro','cinco','seis','siete','ocho','nueve','diez','once','doce','trece','catorce','quince','dieciseis','diecisiete','dieciocho','diecinueve','veinte'];
const counts=Object.fromEntries(words.map((w,i)=>[w,i]));
for(const [i,n] of ['treinta','cuarenta','cincuenta','sesenta','setenta','ochenta','noventa'].entries()){
  counts[n]=(i+3)*10;
  for(let j=1;j<=9;j++)counts[n+' y '+(j===1?'uno':words[j])]=counts[n]+j;
}
for(let j=1;j<=9;j++)counts['veinti'+(j===1?'uno':words[j])]=20+j;
Object.assign(counts,{una:1,uno:1,cincuenta:50,cien:100,doscientos:200,quinientos:500});
export function cents(value){
  if(!/^\d{1,6}([.,]\d{1,2})?$/.test(value))return 0;
  const [mx,ct='']=value.split(/[.,]/);
  return Number(mx)*100+Number(ct.padEnd(2,'0'));
}
export function ticket(qty,catalog=products){
  const rows=catalog.flatMap(([name,price],i)=>qty[i]?[{name,qty:qty[i],amount:qty[i]*price}]:[]);
  return {rows,total:rows.reduce((v,row)=>v+row.amount,0)};
}
export function understand(input,catalog=products){
  if(input.length>160)return {intent:'duda'};
  const s=clean(input).replace(/[.,]$/,'').replace(/,\s+y\s+/g,' y ');
  if(/^(cuanto (cuesta|vale|sale)|precio de)/.test(s))return {intent:'menu'};
  const request=s.replace(/^(?:por favor )?(?:cobra(?:me|le|r)?|pon(?:me)?|quiero|dame|registra|vend[ií]|anota|prepara|serian|son|un cobro de|agrega)[,:]?\s+/,'').replace(/ por favor$/,'');
  const money=request.match(/^\$?\s*(\d+(?:[.,]\d+)?|[a-z]+(?: y [a-z]+)?)\s*(?:pesos?|mxn)?$/);
  if(money){
    const total=cents(money[1])||100*counts[money[1]];
    if(total>0)return {intent:'ticket',rows:[],total};
  }
  if(/\d,\d/.test(request))return {intent:'duda'};
  const parts=request.split(/\s*(?:,|\+|\by\b|\bmas\b)\s*/);
  const qty=catalog.map(()=>0);
  for(const part of parts){
    const m=catalog.some(([,,names])=>names.split('|').includes(part))?[part,undefined,part]:part.match(/^(?:(\d{1,2}|[a-z]+)\s+)?(.+)$/);
    if(!m)return {intent:'duda'};
    const q=m[1]===undefined?1:(counts[m[1]]??Number(m[1]));
    const i=catalog.findIndex(([,,names])=>names.split('|').includes(m[2]));
    if(i<0 || !Number.isInteger(q) || q<1 || qty[i]+q>99)
      return {intent:parts.length>1?'duda':classify(s)};
    qty[i]+=q;
  }
  return {intent:'ticket',...ticket(qty,catalog)};
}
