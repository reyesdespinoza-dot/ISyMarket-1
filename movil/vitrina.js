export const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export const price=c=>'$'+(c/100).toFixed(2);
export function photo(p){
  if(['cuernito','rol','galleta','pan','horno'].includes(p.photo)||/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.photo)){
    return `<img class="photo" alt="" src="${p.photo.startsWith('data:')?p.photo:'./'+p.photo+'.jpg'}">`;
  }
  const drawing={
    cafe:'M4 9h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6z M17 10h1a3 3 0 0 1 0 6h-1 M8 6c2-2-2-2 0-4 M13 6c2-2-2-2 0-4 M4 22h15',
    concha:'M2 14a10 10 0 0 1 20 0c0 8-20 8-20 0z M2 14Q9 4 20 10 M4 17Q11 9 22 13 M9 20Q12 15 21 16',
    item:'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4M12 11v10M8 5l9 4'
  };
  return `<span class="photo ${p.photo==='cafe'?'coffee':''}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${drawing[p.photo]||drawing.item}"/></svg></span>`;
}
function requestId(){
  return 'sim_'+Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
}
export function storefront(el,shop,submit){
  let id=requestId(), busy=false;
  const qty=shop.items.map(()=>0);
  el.innerHTML=`<div class="cover"><span class="tag">Pedido de práctica</span><h1>${esc(shop.name)}</h1><p>${esc(shop.line)}</p></div>
    <section class="inside"><h2>Para recoger</h2>
    ${shop.items.map((p,i)=>`<div class="line">${photo(p)}<div><b>${esc(p.name)}</b><small>${price(p.price)}</small></div>
      <button class="muted" data-take="${i}" aria-label="Quitar ${esc(p.name)}">−</button><strong>0</strong>
      <button class="muted" data-give="${i}" aria-label="Agregar ${esc(p.name)}">+</button></div>`).join('')||'<p>Por ahora no hay productos disponibles.</p>'}
    <p class="note" role="status">Sin cobros ni datos personales</p></section>
    <div class="checkout"><button class="primary" id="enviar" disabled>Elige tus productos</button></div>`;
  const btn=el.querySelector('#enviar');
  const rows=[...el.querySelectorAll('.line')];
  function update(){
    let total=0;
    rows.forEach((r,i)=>{
      r.querySelector('strong').textContent=qty[i];
      r.querySelector('[data-take]').disabled=busy||!qty[i];
      r.querySelector('[data-give]').disabled=busy||qty[i]>=20;
      total+=qty[i]*shop.items[i].price;
    });
    btn.disabled=busy||!total||total>99999999;
    btn.textContent=busy?'Enviando…':total>99999999?'Reduce la cantidad':total?'Enviar pedido · '+price(total):'Elige tus productos';
  }
  rows.forEach((r,i)=>r.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    qty[i]+=b.hasAttribute('data-give')?1:-1;
    id=requestId();update();
  }));
  btn.onclick=async()=>{
    if(busy)return;
    busy=true;update();
    try{
      const number=await submit({id,qty:[...qty],rev:shop.rev});
      el.innerHTML=`<section class="inside thanks"><h2>Pedido #${Number(number)} recibido</h2><p>Recógelo en el mostrador. Este pedido es de práctica y no se hizo ningún cargo.</p><button class="primary">Volver al menú</button></section>`;
      el.querySelector('button').onclick=()=>storefront(el,shop,submit);
    }catch{
      busy=false;update();
      el.querySelector('[role=status]').textContent='No se pudo confirmar. Revisa tu conexión o pregunta en el mostrador antes de repetir el pedido.';
    }
  };
  update();
}

const client=globalThis.document?.getElementById('cliente');
if(client){
  const load=async()=>{
    const r=await fetch('./menu.json');
    if(r.status===503||r.status===504){
      client.innerHTML='<div class="cover"><span class="tag">ISyMarket · Práctica</span><h1>La tienda está cerrada</h1></div><section class="inside thanks"><p>Vuelve cuando el vendedor abra su tienda. No se recibió ningún pedido.</p><button class="primary">Volver a intentar</button></section>';
      client.querySelector('button').onclick=()=>location.reload();
      return;
    }
    if(!r.ok)throw Error();
    storefront(client,await r.json(),async order=>{
      const res=await fetch('./pedido',{method:'POST',headers:{'Content-Type':'application/json','X-Mostrador':'1'},body:JSON.stringify(order)});
      if(!res.ok)throw Error();
      return (await res.json()).number;
    });
  };
  load().catch(()=>{client.textContent='La tienda no está disponible. Pide al vendedor el QR actual.'});
}
