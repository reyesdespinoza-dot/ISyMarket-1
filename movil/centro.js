import {businessCopy,copyView} from './respaldo.js';
import {mobileAction,publicStore} from './publicar.js';
import {initial,stages,menu,snapshot,changeItem,advance,receive,adopt,key,command,cleanLabel} from './negocio.js';
import {esc,photo,storefront,price} from './vitrina.js';

export function business({app,sheet,icon,action,modal,hide,primary,sales,home,qr,review,paid}){
  const host=mobileAction('tienda');
  let state=initial(), page='inicio', url='', opening=false, message='', locked=false;
  try{
    const prior=JSON.parse(localStorage.getItem(key));
    if(prior&&Array.isArray(prior.items)&&Array.isArray(prior.orders))state=prior;
  }catch{locked=true}
  const pending=()=>state.orders.filter(o=>o.step<3);
  const online=publicStore({action,icon,primary,modal,sheet,qr,
    refresh:()=>{if(page==='inicio'||page==='tienda'||page==='pedidos')render(page,true)},
    count:()=>pending().length,menu:()=>snapshot(state),closeWifi:stop,activeWifi:()=>!!url||opening});
  const btn=(k,t)=>action(k,t,'text');
  const title=(label,k,text)=>`<div class="bar"><h2>${label}</h2>${k?action(k,text):''}</div>`;
  const entry=(label,name,value,max)=>`<label>${label}<input name="${name}" maxlength="${max}" value="${esc(value)}" required></label>`;
  const prompt=()=>`<div class="prompt">${action('chat','<img src="./codia.svg" alt=""><span><b>Pregúntale a CoDiA</b><small>«Dos cafés y una concha»</small></span>','assistant') }
    ${action('hablar',icon('mic'),'speak','Hablar con CoDiA')}</div>`;
  const names={inicio:'Inicio',tienda:'Mi tienda',pedidos:'Pedidos',caja:'Caja',cuenta:'Cuenta'};
  const dock=()=>`<nav class="dock" aria-label="Secciones">${Object.entries(names).map(([k,n])=>action(k,icon(k)+'<span>'+n+(k==='pedidos'&&pending().length?' ('+pending().length+')':'')+'</span>',page===k?'here':'')).join('')}</nav>`;
  const mark=()=>`<div class="brand"><img src="./icon-192.png" alt="">ISyMarket</div><span class="tag">Práctica</span>`;
  const orderLine=o=>action('order'+o.number,`<span class="num">#${o.number}</span><div><b>${stages[o.step]}</b><small>${o.rows.map(r=>r.qty+' × '+esc(r.name)).join(', ')}</small></div><b>${price(o.total)}</b>${icon('right')}`,'line');
  const empty=()=>`<div class="empty">${icon('pedidos')}<div><b>Aún no hay pedidos</b><small>Prueba tu menú como cliente.</small></div>${action('vista','Ver menú')}</div>`;

  const isPhoto=p=>!['item','cafe','concha'].includes(p.photo);
  function dashboard(){
    const {today,total}=sales();
    return `<div class="cover maincover"><nav>${mark()}</nav>
      <h1>${esc(state.name)}</h1>
      ${action('tienda',icon('shop')+(online.live()||online.published()?'Abierta en internet':url?'Abierta en Wi-Fi':'Administrar tienda')+icon('right'),'shoplink')}</div>
      <section class="inside overview">
      <div class="balance"><div><small>Ventas de hoy</small><strong>${price(total)}</strong>
        ${action('ventas',today.length+' '+(today.length===1?'venta':'ventas')+' de práctica'+icon('right'))}</div>
        ${action('caja',icon('plus')+'Cobrar','collect')}</div>
      ${prompt()}
      ${title('Pedidos', 'pedidos','Ver todos')}
      ${pending().slice(0,2).map(orderLine).join('')||empty()}
      ${title('Tus productos','nuevo',icon('plus')+' Agregar')}
      <div class="strip">${state.items.map((p,i)=>({p,i})).sort((a,b)=>Number(isPhoto(b.p))-Number(isPhoto(a.p))).map(({p,i})=>action('editar'+i,photo(p)+'<b>'+esc(p.name)+'</b><small>'+(p.available?price(p.price):'Agotado')+'</small>','tile')).join('')}</div>
      </section>`;
  }
  function store(){
    return `<div class="cover"><nav>${mark()}</nav><h1>${esc(state.name)}</h1><p>${esc(state.line)}</p></div>
      <section class="inside">
      <div class="duo">${action('perfil',icon('edit')+'Editar tienda')+action('vista',icon('shop')+'Ver menú')}</div>
      ${online.button()}
      ${host&&!online.active()?action('red',icon('qr')+(url?'Ver QR de mi tienda':'Compartir por Wi-Fi'),mobileAction('vivo')?'text':'primary'):''}
      ${title('Productos','nuevo',icon('plus')+' Agregar')}
      ${state.items.map((p,i)=>action('editar'+i,photo(p)+'<div><b>'+esc(p.name)+'</b><small>'+(p.available?'Disponible':'Agotado')+'</small></div><b>'+price(p.price)+'</b>'+icon('right'),'line')).join('')}</section>`;
  }
  // This device's profile never goes in snapshot(), the storefront or a signed seller session.
  const notify=mobileAction('avisos');
  let alerts={enabled:false,failed:false},alertMessage='',configuring=false;
  const profileKey='ism.perfil.local.v1';
  let profile={name:'',email:''};
  try{
    const saved=JSON.parse(localStorage.getItem(profileKey));
    if(typeof saved?.name==='string'&&typeof saved.email==='string')profile=saved;
  }catch{}
  window.abrirPedidos=()=>{if(!sheet.open)route('pedidos')};
  window.avisosEstado=(info,message,done)=>{
    const changed=typeof info.enabled==='boolean'&&(alerts.enabled!==info.enabled||alerts.failed!==info.failed);
    if(typeof info.enabled==='boolean')alerts=info;
    if(done){configuring=false;alertMessage=message}
    else if(changed)alertMessage='';
    if((changed||done)&&page==='cuenta')render(page,true);
  };
  const shared = document.documentElement.dataset.identidad === 'sandbox';
  const phone = !shared && mobileAction('cuenta');
  let identity, linked=false, accountNote='';
  const backup=phone && mobileAction('respaldo');
  let copying=false,autoCopy=false,copyNote='',timer,copyOpen=false;
  function scheduleCopy(){
    clearTimeout(timer);
    if(!backup||!autoCopy||!linked||locked)return;
    timer=setTimeout(()=>{
      if(!autoCopy||!linked||locked)return;
      if(copying){scheduleCopy();return}
      try{
        if(!localStorage.getItem(key))return;
        backup('auto',businessCopy(state));
      }catch{copyNote='No se pudo leer el negocio guardado.'}
    },1500);
  }
  if(backup){
    window.respaldoEstado=(active,busy,note,data)=>{
      const started=active&&!autoCopy;
      autoCopy=active;copying=busy;copyNote=note;
      if(started)scheduleCopy();
      if(page==='cuenta')render(page,true);
      if(data&&page==='cuenta'&&linked&&!sheet.open){
        copyOpen=true;
        modal('Tienda y pedidos',copyView(data)+btn('close','Cerrar'));
        sheet.addEventListener('close',()=>{copyOpen=false},{once:true});
      }
    };
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden&&copyOpen)hide();
      if(!document.hidden&&autoCopy)scheduleCopy();
    });
  }
  if(phone){
    window.cuentaEstado=(user,active,note)=>{
      identity=user;linked=active;accountNote=note;
      if(active&&user&&autoCopy)scheduleCopy();
      if(!active){
        autoCopy=false;copyNote='';copying=false;
        clearTimeout(timer);
        if(copyOpen)hide();
      }
      if(page==='cuenta')render(page,true);
    };
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden&&page==='cuenta')phone('me');
    });
  }
  async function refreshIdentity(){
    if(phone)return phone('me');
    if(!shared)return;
    try{
      const response=await fetch('/auth/me',{cache:'no-store'});
      if(!response.ok)throw Error();
      identity=(await response.json()).user;
    }catch{identity=undefined}
    if(page==='cuenta')render(page,true);
  }
  if(shared){
    refreshIdentity();
    window.addEventListener('pageshow',e=>{if(e.persisted)refreshIdentity()});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshIdentity()});
  }
  function account(){
    const current=shared||linked?identity:profile;
    const label=current?.name||(linked?'Cuenta vinculada':shared?'Cuenta ISyMarket':'Mi perfil');
    const subtitle=current?.email||(linked?'Toca para actualizar':shared?(identity===null?'Iniciar sesión o crear cuenta':'Abrir cuenta'):'Agregar nombre y correo');
    const initials=(current?.name||'').split(' ').slice(0,2).map(w=>Array.from(w)[0]).join('').toUpperCase();
    const status=alerts.failed?'Revisa la conexión de Avisos':alerts.enabled?'Activados para la tienda':'Recibe el folio con el teléfono bloqueado';
    const line=(key,pic,text,sub)=>action(key,'<span class="accountIcon">'+icon(pic)+'</span><div><b>'+text+'</b><small>'+esc(sub)+'</small></div>'+icon('right'),'line');
    return '<div class="top accountHead"><nav>'+mark()+'</nav><h1>Cuenta</h1></div>'+
      '<section class="inside profile">'+action(linked?'actualizarCuenta':shared?'cuentaWeb':'datosPerfil','<span class="avatar">'+(initials?esc(initials):icon('cuenta'))+'</span><div><b>'+esc(label)+'</b><small>'+esc(subtitle)+'</small></div>'+icon(shared||linked?'right':'edit'),'line profileCard')+
      '<p class="localOnly">'+(shared||linked?'Cuenta compartida · Modo práctica':'Perfil local · Sin vincular a la web')+'</p>'+
      (phone?((linked?line('salirCuenta','cuenta',window.CajaAndroid?'Cerrar sesión en Android':'Cerrar sesión en el iPhone','Volver a mi perfil local'):
        line('enlazarCuenta','cuenta','Vincular con la web','Usar un código de mi cuenta de práctica'))+
        '<p role="status" class="note">'+esc(accountNote)+'</p>'):'')+
      (backup&&linked&&identity?
        title('Copia privada')+
        line('configCopia','tienda',autoCopy?'Sincronización activada':'Sincronizar tienda y pedidos',
          autoCopy?'Actualizar o pausar la copia':'Guardar en mi cuenta de práctica')+
        line('verCopia','history','Ver mi copia','Consultar la última versión guardada')+
        '<p class="note" role="status">'+esc(copyNote)+'</p>':'')+
      title('Mi negocio')+
      line('tienda','tienda',esc(state.name),online.published()?'Tienda publicada':'Administrar tienda')+
      (notify?line('avisos','bell','Avisos de pedidos',configuring?'Conectando…':status)+
      '<p role="status" class="note">'+esc(alertMessage)+'</p>':'')+
      line('ventas','history','Mis ventas','Historial de práctica de este dispositivo')+
      title('Privacidad')+'<p class="privateNote">'+(backup&&linked?'La copia incluye productos, fotos y pedidos de práctica si la activas. Tus ventas siguen en el teléfono.':shared||linked?'La cuenta se comparte con la web de práctica. Las ventas y la tienda siguen en este dispositivo.':'Tu nombre y correo se guardan solo en este dispositivo. Los clientes no los ven en el menú.')+'</p></section>';
  }
  function editProfile(){
    modal('Mi perfil','<form id="details">'+entry('Nombre','owner',profile.name,50)+
      '<label>Correo electrónico (opcional)<input type="email" name="email" maxlength="160" autocomplete="email" value="'+esc(profile.email)+'"></label>'+
      '<p class="note">Guardar aquí no crea una cuenta en la web.</p><p role="alert"></p><button class="primary">Guardar perfil</button>'+
      (profile.name?btn('olvidarPerfil','Quitar datos del perfil'):'')+'</form>');
    const form=sheet.querySelector('form');
    form.onsubmit=e=>{
      e.preventDefault();
      const name=cleanLabel(form.elements.owner.value),email=form.elements.email.value.trim();
      const error=form.querySelector('[role=alert]');
      if(!name){error.textContent='Escribe tu nombre.';return}
      try{localStorage.setItem(profileKey,JSON.stringify({name,email}))}
      catch{error.textContent='No se pudo guardar en este dispositivo.';return}
      profile={name,email};hide();render('cuenta');
    };
  }
  function configure(){
    if(configuring||!notify)return;
    modal('Avisos de pedidos','<div class="instructions">'+
      '<p>Recibe el folio de cada pedido del enlace permanente, incluso con ISyMarket cerrada.</p>'+
      (window.CajaAndroid?'<ol><li>Te copiaremos un código de un solo uso.</li><li>Abre Avisos en Chrome, pega el código y permite las notificaciones.</li></ol>':
      '<ol><li>Te copiaremos un código temporal y abriremos la página de Avisos.</li><li>En Safari toca <b>Compartir → Agregar a inicio</b>.</li><li>Abre <b>Avisos</b>, pega el código y permite las notificaciones.</li></ol>')+
      '<p class="note">El código dura 10 minutos. No lo compartas. Solo puedes vincular un teléfono a la vez.</p>'+
      primary('activarAvisos',alerts.enabled?'Vincular de nuevo':'Copiar código y abrir Avisos')+
      (alerts.enabled?btn('quitarAvisos','Desactivar avisos'):'')+'</div>');
  }
  function orders(){
    const closed=state.orders.filter(o=>o.step>=3);
    return `<div class="top"><nav>${mark()}</nav><h1>Pedidos</h1><p>Para recoger en el mostrador</p></div>
      <section class="inside">${title('Pendientes · '+pending().length,mobileAction('permanente')?'sincronizar':'','Actualizar')}${online.status()}${pending().map(orderLine).join('')||empty()}
      ${closed.length?title('Anteriores')+closed.map(orderLine).join(''):''}
      <p class="note">La entrega y el cobro se registran por separado.</p></section>`;
  }
  function render(k=page,keep=false){
    const y=keep?app.querySelector('.scroll')?.scrollTop:0;
    page=k;
    app.className=k==='caja'?'':'centro';
    if(k==='caja'){home();return}
    app.innerHTML='<div class="scroll"></div>'+dock();
    const body=app.querySelector('.scroll');
    if(k==='vista'){
      body.innerHTML='<div class="top peek">'+action('tienda',icon('back')+'Volver')+'Vista del cliente</div><div id="menu"></div>';
      storefront(body.querySelector('#menu'),snapshot(state),data=>insert(data));
    }else body.innerHTML=({inicio:dashboard,tienda:store,pedidos:orders,cuenta:account})[k]();
    body.scrollTop=y||0;
  }
  function persist(change){
    if(locked)throw Error('No se puede guardar en este dispositivo.');
    const next=JSON.parse(JSON.stringify(state));
    const result=change(next);
    try{ localStorage.setItem(key,JSON.stringify(next)) }
    catch{throw Error('No se pudo guardar. Libera espacio o usa una foto más pequeña.')}
    if(state.rev!==next.rev){if(url||opening)stop();online.changed()}
    state=next;
    scheduleCopy();
    return result;
  }
  function insert(data,kept=false){
    const n=persist(s=>(kept?adopt:receive)(s,data).number);
    if(page==='vista')app.querySelector('.dock').outerHTML=dock();
    else if(page!=='caja')render(page,true);
    if(sheet.open&&sheet.querySelector('#wifi'))network();
    if((online.live()||online.published())&&sheet.open&&sheet.querySelector('#online'))online.update();
    return n;
  }
  // Orders the permanent link stored while the phone was away. Returns the folio once saved here.
  window.cursorPedidos=()=>state.webCursor||0;
  window.adoptarPedido=text=>{
    try{return insert(JSON.parse(text),true)}catch{return 0}
  };
  window.recibirPedido=text=>{
    if(!url&&!online.live())return 0;
    try{return insert(JSON.parse(text))}catch{return 0}
  };
  function stop(){url='';opening=false;message='';host?.('')}
  window.tiendaLocal=(link,error)=>{
    if(link||error)opening=false;
    url=link;message=error;
    if(page==='inicio'||page==='tienda')render(page,true);
    if(sheet.open&&sheet.querySelector('#wifi'))network();
  };
  function network(){
    const content=url?`<div id="shopqr"></div><p>Escanea desde otro celular en el mismo Wi-Fi. Mantén ISyMarket en pantalla.</p>${btn('pedidos','Ver pedidos ('+pending().length+')')+primary('parar','Dejar de compartir')}`:
      `<p>Quien escanee el QR en tu Wi-Fi podrá ver el menú y pedir de práctica. Usa una red de confianza.</p>
      <p>Al salir de la app, bloquear el teléfono o editar el menú tendrás que compartir un QR nuevo.</p>
      <p class="note">${esc(message)}</p>${opening?'<p>Preparando el QR…</p>':primary('abrir','Crear QR del menú')}`;
    modal('Compartir menú','<div id="wifi">'+content+'</div>');
    if(url)sheet.querySelector('#shopqr').append(qr(url));
  }
  function edit(i,available){
    const p=state.items[i]||{name:'',available:true,photo:'item'};
    const item=i!==undefined;
    const adding=item&&i===state.items.length;
    const content=item?`${entry('Producto','product',p.name,42)}
      <label>Precio en pesos<input name="amount" inputmode="decimal" placeholder="0.00" maxlength="9" required value="${p.price?(p.price/100).toFixed(2):''}"></label>
      <label class="toggle"><input type="checkbox" name="shown" ${(available??p.available)?'checked':''}>Disponible para vender</label>
      <label class="picker">${photo(p)}<span>Elegir foto</span><input type="file" accept="image/*"></label>`:
      entry('Nombre de tu negocio','shop',state.name,48)+entry('Descripción','line',state.line,100);
    modal(item?adding?'Nuevo producto':'Editar producto':'Mi tienda',`<form id="details">${content}
      <p role="alert">${url||opening||online.active()?'Al guardar se cerrará la tienda. Vuelve a abrirla para compartir los cambios.':''}${online.published()?' Tu enlace permanente mostrará el menú anterior hasta que publiques los cambios.':''}</p>
      <button class="primary">Guardar cambios</button></form>`);
    const form=sheet.querySelector('form'),file=form.querySelector('[type=file]'),alert=form.querySelector('[role=alert]');
    let image=p.photo;
    if(file)file.onchange=async()=>{
      const f=file.files[0];if(!f)return;
      form.querySelector('button').disabled=true;
      try{
        if(f.size>15000000)throw Error();
        const img=new Image();
        img.src=await new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=fail;r.readAsDataURL(f)});
        await img.decode();
        const canvas=document.createElement('canvas');
        const scale=Math.min(1,480/Math.max(img.width,img.height));
        canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);
        canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
        const encoded=canvas.toDataURL('image/jpeg',.8);
        if(!encoded.startsWith('data:image/jpeg;'))throw Error();
        image=encoded;
        form.querySelector('.photo').outerHTML=photo({photo:image});
        alert.textContent='';
      }catch{alert.textContent='Prueba con una foto JPG o PNG más pequeña.'}
      finally{form.querySelector('button').disabled=false}
    };
    form.onsubmit=e=>{
      e.preventDefault();
      if(form.querySelector('button').disabled)return;
      const fields=form.elements;
      try{
        persist(s=>{
          if(item)changeItem(s,i,fields.product.value,fields.amount.value,fields.shown.checked,image);
          else{
            const name=cleanLabel(fields.shop.value),line=cleanLabel(fields.line.value);
            if(!name||!line)throw Error('Completa el nombre y la descripción.');
            Object.assign(s,{name,line,rev:s.rev+1});
          }
        });
        hide();render('tienda');
        if(adding)app.querySelector('.scroll').scrollTop=app.querySelector('.scroll').scrollHeight;
      }catch(e){alert.textContent=e.message}
    };
  }
  function detail(n){
    const o=state.orders.find(o=>o.number===n);
    if(!o)return;
    const settled=paid(o.id);
    const items=o.rows.map(r=>`<div class="row"><span>${r.qty} × ${esc(r.name)}</span><b>${price(r.amount)}</b></div>`).join('');
    modal('Pedido #'+n,`<p>${stages[o.step]} · ${new Date(o.at).toLocaleString('es-MX')}</p><div class="receipt">${items}<div class="row"><b>Total</b><b>${price(o.total)}</b></div></div>
      <p class="note">Pedido de práctica · ${settled?'Cobro simulado registrado':'Sin cobro real'}</p>
      ${!settled&&o.step<4?action('cobrarPedido',icon('caja')+'Cobrar '+price(o.total),'text'):''}
      ${o.step<3?primary('siguiente',['Empezar a preparar','Marcar como listo','Entregar pedido'][o.step])+btn('cancelar','Cancelar pedido'):''}`);
    function update(cancel){
      try{persist(s=>advance(s,o.id,o.step,cancel));hide();render('pedidos')}
      catch(e){modal('Revisa el pedido','<p>'+esc(e.message)+'</p>')}
    }
    if(!settled&&o.step<4)sheet.querySelector('[data-act=cobrarPedido]').onclick=()=>review({...o,orderId:o.id},'order'+n);
    if(o.step<3){
      sheet.querySelector('[data-act=siguiente]').onclick=()=>update(false);
      sheet.querySelector('[data-act=cancelar]').onclick=()=>{
        modal('¿Cancelar el pedido #'+n+'?',primary('anular','Sí, cancelar pedido')+btn('order'+n,'Conservar pedido'));
        sheet.querySelector('[data-act=anular]').onclick=()=>update(true);
      };
    }
  }
  function route(k,cmd){
    online.handle(k);
    if(shared&&k==='cuentaWeb'){location.assign('/');return}
    if(k==='cuenta'||k==='actualizarCuenta')refreshIdentity();
    if(phone&&!linked&&k==='enlazarCuenta')phone('pair');
    if(phone&&linked&&k==='salirCuenta')phone('logout');
    if(backup&&linked&&identity&&!copying){
      if(k==='verCopia')backup('read','');
      if(k==='configCopia'){
        if(locked){modal('Copia privada','Revisa el almacenamiento de tu teléfono.');return}
        try{
          if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(state));
          backup('manage',businessCopy(state));
        }catch{modal('Copia privada','No hay espacio para guardar tu tienda.')}
      }
    }
    if(k==='datosPerfil'&&!shared)editProfile();
    if(k==='olvidarPerfil')modal('Quitar perfil local','<p>Se quitarán tu nombre y correo de este dispositivo. Tu tienda y pedidos se conservan.</p>'+primary('confirmarPerfil','Quitar nombre y correo')+btn('close','Cancelar'));
    if(k==='confirmarPerfil'){
      try{localStorage.removeItem(profileKey)}
      catch{modal('Mi perfil','No se pudo actualizar el perfil.');return}
      profile={name:'',email:''};hide();render('cuenta');
    }
    if(k==='avisos')configure();
    if(notify&&!configuring&&['activarAvisos','quitarAvisos'].includes(k)){
      hide();configuring=true;alertMessage='';render('cuenta');notify(k);
    }
    if(k==='nuevo'){edit(state.items.length);return}
    if(/^editar\d+$/.test(k)){edit(+k.slice(6));return}
    if(cmd&&k===cmd.go&&/^stock\d+$/.test(k)){edit(cmd.i,cmd.available);return}
    if(/^order\d+$/.test(k)){detail(+k.slice(5));return}
    if(Object.hasOwn(names,k)||k==='vista'){hide();render(k);return}
    if(k==='perfil')edit();
    if(k==='red'&&host)network();
    if(k==='abrir'&&host&&!opening){opening=true;message='';network();host(JSON.stringify(snapshot(state)))}
    if(k==='parar'){stop();hide();render('tienda')}
  }
  if(backup)refreshIdentity();
  return {render,route,menu:()=>menu(state),name:()=>state.name,command:t=>command(state,t),
    product:i=>state.items[i],refresh:()=>{if(page!=='caja')render(page,true)},
    back:()=>{if(page==='inicio')return false;render(page==='vista'?'tienda':'inicio');return true}};
}
