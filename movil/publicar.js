import {esc} from './vitrina.js';

// Two ways to publish. The permanent link (Netlify page + stored catalog) comes first because it keeps
// taking practice orders with the teléfono locked. The live link needs ISyMarket on screen.
// Keep the native receiver when calling a Java @JavascriptInterface method.
export function mobileAction(method){
  const bridge=window.CajaIOS||window.CajaAndroid;
  return typeof bridge?.[method]==='function'?(...args)=>bridge[method](...args):null;
}
export function publicStore({action,icon,primary,modal,sheet,qr,refresh,count,menu,closeWifi,activeWifi}){
  const bridge=mobileAction('vivo');
  const keeper=mobileAction('permanente');
  let address='',opening=false,error='',identity='',slug='';
  const kept={host:'',open:false,busy:false,error:'',identity:'',stale:false};
  let publishedRev=1,sentRev=0;
  try{publishedRev=Number(localStorage.getItem('ism.revisionPublicada'))||1}catch{}
  try{slug=localStorage.getItem('ism.enlace')||''}catch{}
  const normalized=s=>s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'')
    .replace(/[^a-z0-9]+/g,'-').slice(0,40).replace(/^-|-$/g,'');
  function permanent(){
    if(!keeper)return '';
    const link=kept.host||'tu enlace de Netlify';
    const status=`<p class="note" role="status">${esc(kept.error)}</p>
      ${kept.identity&&kept.error?'<small>Identificador de activación</small><code>'+esc(kept.identity)+'</code>':''}`;
    if(kept.busy)return `<h3>Enlace permanente</h3><p>Guardando tu tienda en ${esc(link)}…</p>`;
    if(kept.open)return `<h3>Enlace permanente</h3><div class="liveqr" data-host="${esc(kept.host)}"></div><strong>${esc(kept.host)}</strong>
      <p>Tu tienda sigue abierta aunque bloquees el teléfono. Los pedidos se guardan y llegan cuando abres ISyMarket.</p>
      ${kept.stale?'<p class="note">Tienes cambios sin publicar. El enlace muestra el menú anterior.</p>'+primary('permanente','Publicar cambios'):''}
      ${status}
      ${(kept.stale?action('compartirPermanente',icon('link')+'Compartir enlace','text'):primary('compartirPermanente',icon('link')+'Compartir enlace'))+
        action('pedidos','Ver pedidos ('+count()+')','text')+action('pausarPermanente','Pausar tienda','text')}`;
    return `<h3>Enlace permanente</h3><strong>${esc(link)}</strong>
      <p>Tu menú queda publicado en Netlify. Sigue abierto aunque bloquees el teléfono y los pedidos llegan cuando abres ISyMarket.</p>
      ${status}${primary('permanente','Publicar con enlace permanente')}`;
  }
  function live(){
    if(!bridge)return '';
    const name=normalized(slug||menu().name);
    const head=keeper?'<h3>En vivo desde este teléfono</h3>':'';
    if(address)return `${head}<div class="liveqr" data-host=""></div><strong>${esc(address)}</strong>
        <p>Tu tienda está abierta. Si bloqueas el teléfono o sales de la app, se cerrará.</p>
        ${primary('enviarLink',icon('link')+'Compartir enlace')+action('pedidos','Ver pedidos ('+count()+')','text')+action('apagar','Cerrar tienda','text')}`;
    if(opening)return head+'<p>Conectando tu tienda…</p>'+action('apagar','Cancelar','text');
    const open=keeper?action('publicar','Abrir en vivo','text'):primary('publicar','Abrir mi tienda en internet');
    return `${head}<label>Nombre del enlace<input maxlength="40" id="slug" autocapitalize="none" spellcheck="false" value="${esc(name)}" required></label>
        <p>Quien tenga el enlace podrá ver el menú y enviar pedidos de práctica desde cualquier red.</p>
        <p>La pantalla se mantendrá encendida. Al salir de la app o bloquear el teléfono se cerrará la tienda.</p>
        ${activeWifi()?'<p>Se cerrará el QR de Wi-Fi.</p>':''}
        <p class="note" role="status" data-live>${esc(error)}</p>
        ${identity&&error?'<small>Identificador de activación</small><code>'+esc(identity)+'</code>':''}
        ${open}`;
  }
  function show(){
    const title=kept.open?'Tienda publicada':address?'Tienda en vivo':'Publicar mi tienda';
    modal(title,'<div id="online">'+[permanent(),live()].filter(Boolean).join('<hr>')+'</div>');
    sheet.querySelectorAll('.liveqr').forEach(el=>el.append(qr(el.dataset.host?'https://'+el.dataset.host+'/':address)));
  }
  function update(){
    refresh();
    if(sheet.open&&sheet.querySelector('#online'))show();
  }
  window.enVivo=(url,reason,id)=>{
    address=url;error=reason;identity=id;opening=false;update();
  };
  // Swift reports {host,open,error,identity} after each signed request to the permanent service.
  window.tiendaPermanente=info=>{
    if(!info||typeof info!=='object')return;
    const wasOpen=kept.open;
    kept.busy=false;
    kept.error=typeof info.error==='string'?info.error:'';
    kept.identity=typeof info.identity==='string'?info.identity:'';
    if(typeof info.host==='string'&&/^[a-z0-9.-]{3,80}$/.test(info.host))kept.host=info.host;
    if(typeof info.open==='boolean'){
      kept.open=info.open;
      if(info.published&&sentRev){
        publishedRev=sentRev;
        try{localStorage.setItem('ism.revisionPublicada',String(sentRev))}catch{}
      }
      kept.stale=kept.open&&menu().rev!==publishedRev;
    }
    if(wasOpen!==kept.open||kept.error||!sheet.open)update();
    else if(sheet.open&&sheet.querySelector('#online'))show();
  };
  function stop(){
    if(address||opening)bridge?.('','');
    address='';opening=false;error='';
  }
  function changed(){
    stop();
    if(kept.open){kept.stale=true;update()}
  }
  function send(verb){
    if(kept.busy)return;
    const catalog=menu();
    if(verb==='publicar')sentRev=catalog.rev;
    kept.busy=true;kept.error='';
    if(verb==='consultar')refresh();else show();
    keeper(verb,verb==='publicar'?JSON.stringify(catalog):'');
  }
  function handle(k){
    if(!bridge&&!keeper)return;
    if(k==='internet')show();
    if(k==='sincronizar'&&keeper)send('consultar');
    if(k==='permanente'&&keeper)send('publicar');
    if(k==='pausarPermanente'&&keeper&&kept.open)send('pausar');
    if(k==='compartirPermanente'&&keeper&&kept.open)keeper('@share','');
    if(k==='publicar'&&bridge&&!opening){
      const input=sheet.querySelector('#slug');
      slug=normalized(input.value);
      if(slug.length<3){
        sheet.querySelector('[data-live]').textContent='Escribe al menos tres letras o números.';
        return;
      }
      try{localStorage.setItem('ism.enlace',slug)}catch{}
      if(activeWifi())closeWifi();
      error='';opening=true;show();
      bridge(slug,JSON.stringify(menu()));
    }
    if(k==='enviarLink'&&address)bridge('@share','');
    if(k==='apagar'){stop();update()}
  }
  if(window.CajaIOS)keeper?.('consultar','');
  return {handle,stop,changed,active:()=>!!address||opening,live:()=>!!address,published:()=>kept.open,update,
    status:()=>keeper?'<p class="note" role="status">'+(kept.busy?'Actualizando…':esc(kept.error))+'</p>':'',
    button:()=>bridge||keeper?primary('internet',icon('link')+(address||kept.open?'Ver mi tienda en internet':'Publicar en internet')):''};
}
