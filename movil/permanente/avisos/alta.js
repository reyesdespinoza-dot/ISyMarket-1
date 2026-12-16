const el=id=>document.getElementById(id);
const say=text=>el('message').textContent=text;
const show=id=>{for(const section of ['connect','done','safari'])el(section).hidden=id!==section};
async function start(){
  const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  if(ios&&!navigator.standalone&&!matchMedia('(display-mode: standalone)').matches){
    show('safari');say('El código caduca en 10 minutos. Genera otro desde Cuenta si lo necesitas.');return;
  }
  if(!('serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window)){
    say('Abre esta página desde la pantalla de inicio en un iPhone con iOS 16.4 o posterior.');return;
  }
  await navigator.serviceWorker.register('./sw.js');
  const reg=await navigator.serviceWorker.ready;
  if(location.search.includes('pedidos=1')){show('done');say('');return}
  const res=await fetch('./clave',{cache:'no-store'});
  if(!res.ok)throw Error();
  const {key}=await res.json();
  const applicationServerKey=Uint8Array.from(atob(key.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  const btn=el('activate'),field=el('code');
  show('connect');
  say('Pega el código de un solo uso de ISyMarket → Cuenta. Caduca en 10 minutos.');
  field.oninput=()=>btn.disabled=!/^[0-9a-f]{24}$/.test(field.value);
  btn.onclick=async()=>{
    btn.disabled=true;
    try{
      if(await Notification.requestPermission()!=='granted'){
        say('Permite las notificaciones de Avisos en los ajustes del teléfono y vuelve a intentar.');return;
      }
      const subscription=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
      const response=await fetch('./alta',{method:'POST',headers:{'Content-Type':'application/json','X-Mostrador':'1'},
        body:JSON.stringify({code:field.value,subscription})});
      if(!response.ok){say('No se pudo vincular. Pide un código nuevo en Cuenta y vuelve a pegarlo.');return}
      field.value='';
      show('done');say('Teléfono vinculado. Te enviamos un aviso de prueba.');
    }catch{say('No se pudo conectar. Revisa internet y el permiso de notificaciones.')}
    finally{field.oninput()}
  };
}
start().catch(()=>say('No pudimos preparar los avisos. Comprueba tu conexión y vuelve a abrir Avisos.'));
