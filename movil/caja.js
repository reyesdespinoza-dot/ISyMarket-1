import {business} from './centro.js';
import {esc} from './vitrina.js';
import {cents,understand,ticket} from './codia.js';
import {voiceButton,voiceWave} from './voz.js';
import {encodeQR} from './qr.js';

const $=s=>document.querySelector(s);
const app=$('#app'), sheet=$('#sheet');
const native=window.CajaIOS||window.CajaAndroid;
const sound=new Audio('./ISyMarket_02_Alcancia.mp3');
const paths={
  cuenta:'M20 21v-2a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v2 M16 6a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  bell:'M18 9a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8 M10 21h4 M12 2v1',
  inicio:'M3 10l9-7 9 7v11h-6v-7H9v7H3z',
  tienda:'M4 11v10h16V11M2 10l2-7h16l2 7q-2 4-5 1-3 3-5 0-3 3-5 0-3 3-5-1M9 21v-6h6v6',
  pedidos:'M5 3h14v19l-3-2-4 2-4-2-3 2zM9 8h6m-6 5h4',
  caja:'M5 2h14v20H5zM9 6h6M9 11h.1m5 0h.1M9 16h.1m5 0h.1',

  mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11v1a7 7 0 0 0 14 0v-1 M12 19v3',
  history:'M3 5v5h5 M3.7 10a9 9 0 1 1 .6 6 M12 7v5l3 2',
  erase:'M9 5h11q2 0 2 2v10q0 2-2 2H9L2 12z M12 9l6 6m-6 0 6-6',
  close:'M6 6l12 12M18 6 6 18',next:'M4 12h16m-6-6 6 6-6 6',
  nfc:'M5 9q2 3 0 6 M9 7q3 5 0 10 M13 5q4 7 0 14 M17 3q5 9 0 18',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  qr:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h2v2h-2zM20 14v6h-6',
  link:'M10 14l4-4M8 11l-3 3a4 4 0 0 0 6 6l3-3M16 13l3-3a4 4 0 0 0-6-6l-3 3',
  check:'M4 12l5 5L20 6',plus:'M5 12h14M12 5v14',minus:'M5 12h14',
  back:'M20 12H4m6-6-6 6 6 6',right:'M10 6l6 6-6 6',edit:'M4 16 17 3l4 4L8 20l-5 1z M14 6l4 4',
  shop:'M4 11v10h16V11M2 10l2-7h16l2 7q-2 4-5 1-3 3-5 0-3 3-5 0-3 3-5-1M9 21v-6h6v6'
};
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>';
const action=(key,txt,cls='',label='')=>'<button type="button" class="'+cls+'" data-act="'+key+'"'+(label?' aria-label="'+label+'"':'')+'>'+txt+'</button>';
const money=n=>'$'+(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const note='<p class="note">Modo práctica · No se mueve dinero</p>';
const primary=(key,text)=>action(key,text,'primary');
let digits='',draft=null,counts=[],session=0,poll,stopVoice=()=>{},pending=null;
let history=[];
try {history=JSON.parse(localStorage.getItem('ism.practica')||'[]').filter(h=>Number.isSafeInteger(h.total)&&Number.isFinite(h.at)&&['NFC','QR','Enlace'].includes(h.method)).slice(0,200)} catch {}
let products=[];
function home(){
  app.innerHTML=`<header><nav><div class="brand">${action('inicio',icon('back'),'circle','Volver al inicio')}Caja</div><span class="tag">Práctica</span>${action('ventas',icon('history'),'circle','Mis ventas')}</nav>
    <div class="amount"><p>${esc(centre.name())}</p><div><output id="cash" aria-label="Monto en pesos">$0.00</output><small>MXN</small></div>
    ${action('catalogo',icon('grid')+' Productos','catalog')}</div></header>
    <section class="pad"><div class="prompt">
      ${action('chat','<img src="./codia.svg" alt=""><span><b>Pregúntale a CoDiA</b><small>«Dos cafés y una concha»</small></span>','assistant')}
      ${action('hablar',icon('mic'),'speak','Hablar con CoDiA')}</div>
    <div class="keys">${[1,2,3,4,5,6,7,8,9,'.',0].map(i=>action('key'+i,i)).join('')}${action('erase',icon('erase'),'','Borrar dígito')}</div>
    ${primary('revisar','<span id="cta">Revisar cobro</span>'+icon('next'))}</section>`;
  paint();
}
function paint(){
  const [m,f]=digits.split('.');
  const cash=$('#cash');if(!cash)return;
  cash.textContent=digits?'$'+Number(m||0).toLocaleString('en-US')+(f===undefined?'':'.'+f):'$0.00';
  cash.classList.toggle('long',cash.textContent.length>=9);
  $('#cta').textContent=digits?'Revisar cobro':'Cobrar con CoDiA';
}
function digit(k){
  if(k==='erase')digits=digits.slice(0,-1);
  else {
    const next=(digits+k).replace(/^0(?=\d)/,'');
    if(/^\d{0,6}(\.\d{0,2})?$/.test(next))digits=next==='.'?'0.':next;
  }
  paint();
}
function reset(){
  session++;
  stopVoice(); stopVoice=()=>{};
  clearTimeout(poll); pending=null;
}
function hide(){reset();sheet.close()}
sheet.addEventListener('cancel',e=>{e.preventDefault();hide()});
function modal(title,body,back=''){
  reset();
  sheet.innerHTML='<div class="head">'+(back?action(back,icon('back'),'muted','Volver'):'')+'<h2 id="title">'+title+'</h2>'+action('close',icon('close'),'muted','Cerrar')+'</div><div class="body">'+body+'</div>';
  if(!sheet.open)sheet.showModal();
  sheet.scrollTop=0;
}
const row=(a,b)=>'<div class="row"><span>'+a+'</span><b>'+b+'</b></div>';
function summary(t){
  return (t.rows||[]).map(r=>row(r.qty+' × '+esc(r.name),money(r.amount))).join('')+row('<strong>Total</strong>','<strong>'+money(t.total)+' MXN</strong>');
}
function review(t,source){
  if(!t?.total)return;
  if(t.total>99999999){modal('Revisa el total','<p>Reduce la cantidad de productos.</p>');return}
  draft={...t,source};
  modal('Revisar pedido','<div class="receipt">'+summary(t)+'</div>'+note+primary('metodos','Confirmar '+money(t.total)+icon('next'))+action(source,'Corregir pedido','text'));
}
function catalog(){
  if(!sheet.open){products=centre.menu();counts=products.map(()=>0)}
  if(!products.length){modal('Sin productos',primary('nuevo','Agregar producto'));return}
  modal('Productos','<div id="items"></div>'+primary('cart','Revisar pedido'));
  paintItems();
}
function paintItems(){
  $('#items').innerHTML=products.map(([name,c],i)=>'<div class="product"><div><b>'+esc(name)+'</b><small>'+money(c)+'</small></div>'+
    action('sub'+i,icon('minus'),'muted','Quitar '+esc(name))+'<b>'+counts[i]+'</b>'+action('add'+i,icon('plus'),'muted','Agregar '+esc(name))+'</div>').join('');
  const btn=$('[data-act=cart]');
  const sum=ticket(counts,products).total;
  btn.disabled=!sum;btn.textContent='Revisar · '+money(sum);
}
function sales(){
  const today=history.filter(h=>new Date(h.at).toDateString()===new Date().toDateString());
  const total=today.reduce((a,h)=>a+h.total,0);
  return {today,total};
}
function salesPanel(){
  const {today,total}=sales();
  modal('Ventas de hoy','<h3>'+money(total)+'</h3>'+note+
    (today.length?today.map(h=>row(h.method+' · '+new Date(h.at).toLocaleTimeString('es-MX',{hour:'2-digit',minute:'2-digit'}),money(h.total))).join(''):'<p>Aún no hay ventas de práctica.</p>')+
    '<p class="note">En este dispositivo · Últimas 200 prácticas</p>'+primary('close','Volver a Caja'));
}
function assistant(mic){
  products=centre.menu();
  modal('CoDiA',`<p class="intro">Dime qué vendiste o qué quieres cambiar en tu tienda.</p>
    <form><div class="entry"><input id="ask" type="text" enterkeyhint="done" autocomplete="off" maxlength="160" aria-label="Pedido o pregunta" placeholder="Dos cafés y una concha">${action('dictar',icon('mic'),'speak','Dictar pedido')}</div>
    <div id="listening" role="status"></div>
    <div id="preview" aria-live="polite"></div><button class="primary" id="submit">Revisar</button></form>
    <div class="suggest">${['Cóbrale dos cafés y una concha','¿Cuánto vendí hoy?','¿Qué precios tienen?','Ver pedidos','Se acabaron las conchas','Agregar producto'].map((s,i)=>action('sample'+i,s)).join('')}</div>
    <p class="note">CoDiA interpreta el pedido aquí. El dictado usa el servicio de voz de tu dispositivo.</p>`);
  const input=$('#ask'),preview=$('#preview'),status=$('#listening'),btn=$('[data-act=dictar]');
  let listening=false, result=null;
  const wave=voiceWave();
  const answer=()=>{
    const text=input.value.trim();
    const cmd=text?centre.command(text):null;
    result=cmd||(text?understand(text,products):null);
    if(cmd){
      preview.textContent=cmd.i===undefined?cmd.label:centre.product(cmd.i).name+' · '+(cmd.available?'Disponible':'Agotado')+'. Revisa antes de guardar.';
      $('#submit').disabled=false;
      $('#submit').textContent=cmd.label;
      return;
    }
    const {today,total}=sales();
    const replies={
      ventas:'Hoy llevas '+money(total)+' en '+today.length+' ventas de práctica.',
      ultimo:today.length?'Última venta de práctica por '+money(today[0].total)+' con '+today[0].method+'.':'Aún no tienes ventas hoy.',
      menu:products.map(([n,c])=>row(esc(n),money(c))).join(''),
      nfc:'En esta práctica elige «Sin contacto». Para leer tarjetas de verdad hace falta activar un proveedor compatible.',
      qr:'Confirma el total y elige QR o enlace. Otra persona podrá completar el ensayo desde su teléfono.',
      hola:'Puedo preparar un pedido, enseñarte los precios o sumar tus ventas de hoy.',
      duda:'No entendí el pedido completo. Prueba «dos cafés y una concha» o elige Productos.'
    };
    preview.innerHTML=result?.total?summary(result):result?replies[result.intent]:'';
    $('#submit').disabled=!result?.total||result.total>99999999;
    $('#submit').textContent=result?.total?'Confirmar '+money(result.total):'Revisar pedido';
  };
  const live={
    start(){listening=true; status.textContent='Te escucho… ';status.append(wave.el);wave.setLive(true);btn.classList.add('on');btn.setAttribute('aria-label','Detener dictado')},
    result(text,final){if(final)status.textContent='Listo. Revisa tu pedido.'},
    end(error){listening=false;btn.classList.remove('on');btn.setAttribute('aria-label','Dictar pedido');wave.setLive(false);
      status.textContent=error||!input.value.trim()?'Usa el micrófono del teclado o escribe el pedido.':'Puedes corregir el texto antes de seguir.'}
  };
  const rec=voiceButton(input,{live,wave});
  let key;
  if(native)window.dictado=(id,text,stage)=>{
    if(id!==key||key!==String(session))return;
    if(text){input.value=text;answer()}
    if(stage!=='partial')live.end(stage==='error');
  };
  stopVoice=()=>{rec?.cancel();if(native)native.cancel();window.dictado=undefined};
  const start=()=>{
    if(listening){stopCurrent();return}
    if(native){key=String(++session);live.start();native.listen(key)}
    else if(rec && window.isSecureContext)rec.click();
    else{live.end(true);input.focus()}
  };
  function stopCurrent(){key=null;rec?.cancel();if(native)native.cancel();live.end()}
  btn.onclick=start;
  input.onbeforeinput=()=>{if(listening)stopCurrent()};
  input.oninput=answer;
  sheet.querySelector('form').onsubmit=e=>{e.preventDefault();if(result?.go){centre.route(result.go,result);return}if(result?.total&&result.total<=99999999){draft={...result,source:'chat'};methods()}};
  document.querySelectorAll('.suggest button').forEach(b=>b.onclick=()=>{
    if(listening)stopCurrent();input.value=b.textContent;answer();
  });
  answer();
  if(mic)start();else input.focus();
}
function methods(){
  const option=(key,ico,label,hint)=>action(key,icon(ico)+'<span><b>'+label+'</b><small>'+hint+'</small></span>'+icon('right'),'option');
  modal('Cómo cobrar','<h3>'+money(draft.total)+'</h3>'+note+
    option('nfc','nfc','Sin contacto','Ensayar con tarjeta o celular')+
    option('qr','qr','Código QR',native?'Ensayar en esta pantalla':'Escanear con otro teléfono')+
    option('link','link','Enlace',native?'Ensayar en esta pantalla':'Compartir la práctica'),'volver');
}
function contact(){
  const state=native?.nfc();
  const text=({on:'Este Android tiene NFC encendido.',off:'El NFC del teléfono está apagado.',none:'Este dispositivo no tiene NFC.'})[state]||'Vista previa de cobro sin contacto.';
  modal('Sin contacto','<div class="terminal">'+icon('nfc')+'<h3>'+money(draft.total)+'</h3></div>'+
    '<p>'+text+' La demo no lee tarjetas. No acerques una tarjeta real.</p>'+primary('aprobar','Simular pago')+action('rechazar','Simular rechazo','text'),'metodos');
  pending='NFC';
}
function complete(){
  if(!pending||!draft||paid(draft.orderId))return;
  const sale={at:Date.now(),method:pending,total:draft.total,orderId:draft.orderId};
  history.unshift(sale);history=history.slice(0,200);
  let saved=true;
  try{localStorage.setItem('ism.practica',JSON.stringify(history))}catch{saved=false}
  const content=summary(draft);
  digits='';draft=null;paint();centre.refresh();
  modal('Venta de práctica','<div class="success">'+icon('check')+'</div><h3>¡Cayó la lana!</h3><p class="note">Pago simulado · '+sale.method+' · Sin valor fiscal</p><div class="receipt">'+content+'</div>'+
    (saved?'':'<p>Solo se guardó durante esta sesión.</p>')+primary('close','Nueva venta')+action('ventas','Ver ventas de hoy','text'));
  sound.play().catch(()=>{});
}
async function request(path,method='GET'){
  const resp=await fetch('./practica/'+path,{method,headers:{'x-practica':'1'},credentials:'omit',signal:AbortSignal.timeout(5000)});
  if(!resp.ok)throw Error('no disponible');
  return resp.json();
}
function makeQR(value){
      const qr=encodeQR(value,'raw',{ecc:'medium',border:4});
      const canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d');
      canvas.width=canvas.height=qr.length*7;
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#073e35';
      qr.forEach((r,i)=>r.forEach((v,j)=>{if(v)ctx.fillRect(j*7,i*7,7,7)}));
      return canvas;
}
async function remote(kind){
  modal(kind==='qr'?'Código QR':'Enlace de práctica','<h3>'+money(draft.total)+'</h3>'+note+'<div id="remote">Preparando el ensayo…</div>','metodos');
  const generation=session;
  const dest=$('#remote');
  try{
    if(native)throw Error('local');
    const {id}=await request('nueva/'+draft.total,'POST');
    if(generation!==session)return;
    const url=new URL('./',location.href);url.hash='pedido='+id;
    if(kind==='qr'){
      const canvas=makeQR(url.href);
      dest.replaceChildren(canvas);
      dest.append('Escanea con la cámara de otro celular. Este QR solo sirve para la práctica.');
    }else{
      dest.innerHTML='<input readonly aria-label="Enlace de práctica">'+primary('share','Compartir enlace');
      const input=dest.querySelector('input');input.value=url.href;
      dest.querySelector('button').onclick=async()=>{
        try{
          if(navigator.share)await navigator.share({title:'ISyMarket · Práctica',url:url.href});
          else{await navigator.clipboard.writeText(url.href);dest.querySelector('button').textContent='Enlace copiado'}
        }catch{input.select()}
      };
    }
    dest.insertAdjacentHTML('beforeend','<p class="note">Esperando al cliente · 5 minutos</p>');
    pending=kind==='qr'?'QR':'Enlace';
    const tick=async()=>{
      if(generation!==session)return;
      try{
        const result=await request(id);
        if(generation!==session)return;
        if(result.paid&&result.total===draft.total){complete();return}
        poll=setTimeout(tick,1100);
      }catch{if(generation===session)dest.textContent='La práctica venció o se perdió la conexión. Vuelve a elegir el método.'}
    };
    poll=setTimeout(tick,1000);
  }catch{
    if(generation!==session)return;
    pending=kind==='qr'?'QR':'Enlace';
    dest.innerHTML='<p>Sin conexión al segundo celular. Puedes practicar en esta pantalla.</p>'+primary('aprobar','Simular pago aquí');
  }
}
async function buyer(id){
  const body=text=>{app.innerHTML='<section class="buyer"><img src="./icon-192.png" alt="ISyMarket"><h2>Horno de Miga</h2>'+note+text+'</section>'};
  try{
    const r=await request(id);
    if(r.paid){body('La práctica ya terminó.');return}
    body('<h3>'+money(r.total)+'</h3><p>Ensayo de compra. No necesitas tarjeta ni datos bancarios.</p>'+primary('buyer','Simular pago de '+money(r.total)));
    $('[data-act=buyer]').onclick=async e=>{
      e.target.disabled=true;
      try{await request(id,'POST');body('<h3>Pago simulado</h3>Puedes cerrar esta página.')}
      catch{body('No se pudo confirmar la práctica.')}
    };
  }catch{body('Enlace vencido o sin conexión.')}
}
document.addEventListener('click',e=>{
  const k=e.target.closest('[data-act]')?.dataset.act;
  if(!k)return;
  if(k.startsWith('key')||k==='erase'){digit(k.slice(0,3)==='key'?k.slice(3):k);return}
  if(/^(add|sub)\d+$/.test(k)){
    const i=Number(k.slice(3));counts[i]=Math.min(99,Math.max(0,counts[i]+(k.startsWith('add')?1:-1)));paintItems();return;
  }
  const map={ventas:salesPanel,catalogo:catalog,cart:()=>review(ticket(counts,products),'catalogo'),
    revisar:()=>{if(!digits)assistant(true);else if(cents(digits.replace(/\.$/,'')))review({total:cents(digits.replace(/\.$/,'')),rows:[]},'close');else modal('Falta el importe','<p>Escribe una cantidad mayor a cero.</p>'+primary('close','Corregir'))},
    chat:()=>assistant(false),hablar:()=>assistant(true),close:hide,
    volver:()=>review(draft,draft.source),metodos:methods,nfc:contact,
    rechazar:()=>modal('Pago rechazado','<p>La práctica se rechazó. No se registró ninguna venta.</p>'+primary('nfc','Reintentar')+action('metodos','Cambiar método','text')),
    aprobar:complete,qr:()=>remote('qr'),link:()=>remote('link')};
  if(Object.hasOwn(map,k))map[k]();else centre.route(k);
});
window.cerrarModal=()=>{if(!sheet.open)return centre.back();hide();return true};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&sheet.open&&$('#ask')){stopVoice();hide()}});
const link=location.hash.match(/^#pedido=([0-9a-f-]{36})$/);
const paid=id=>Boolean(id&&history.some(s=>s.orderId===id));
const centre=business({review,paid,app,sheet,icon,action,modal,hide,primary,sales,home,qr:makeQR});
const identitySandbox = document.documentElement.dataset.identidad === 'sandbox';
if(link)buyer(link[1]);
else if(identitySandbox && location.hash==='#cuenta')centre.render('cuenta');
else centre.render();
if(!identitySandbox && !native && 'serviceWorker' in navigator && window.isSecureContext)
  navigator.serviceWorker.register('./sw.js').catch(()=>{});
