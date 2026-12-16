import {esc,photo,price} from './vitrina.js';
import {stages} from './negocio.js';

// Only the fields the seller sees on the practice menu and order slips.
export function businessCopy({name,line,items,orders}){
  return JSON.stringify({name,line,
    items:items.map(({name,price,available,photo})=>({name,price,available,photo})),
    orders:orders.map(({id,number,at,step,total,rows})=>({id,number,at,step,total,
      rows:rows.map(({name,qty,amount})=>({name,qty,amount}))}))
  });
}

export function copyView({shop,updated},web=false){
  if(!shop)return '<p class="note">Aún no hay una copia. En el iPhone abre Cuenta y toca Sincronizar tienda y pedidos.</p>';
  const date=t=>esc(new Date(t).toLocaleString('es-MX',{dateStyle:'medium',timeStyle:'short'}));
  const pending=shop.orders.filter(o=>o.step<3).length;
  const product=p=>{
    const pic=photo(p);
    return '<div class="copyRow">'+(web?pic.replace('src="./','src="/movil/'):pic)+
      '<span>'+esc(p.name)+(p.available?'':' · Agotado')+'</span><b>'+price(p.price)+'</b></div>';
  };
  const order=o=>'<details><summary><b>#'+o.number+'</b> · '+esc(stages[o.step])+' · '+price(o.total)+'</summary>'+
    '<small>'+date(o.at)+'</small>'+o.rows.map(r=>'<div class="copyRow"><span>'+r.qty+' × '+esc(r.name)+'</span><b>'+
    price(r.amount)+'</b></div>').join('')+'</details>';
  return '<section class="copy"><h2>'+esc(shop.name)+'</h2><p>'+esc(shop.line)+'</p>'+
    '<p class="note">Copia privada del '+date(updated)+' · Solo lectura · Práctica</p>'+
    '<h3>Pedidos ('+shop.orders.length+')</h3><p>Pendientes: '+pending+' · Sin cobros reales</p>'+
    shop.orders.map(order).join('')+'<h3>Productos ('+shop.items.length+')</h3>'+
    shop.items.map(product).join('')+'</section>';
}
