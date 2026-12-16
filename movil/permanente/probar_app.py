"""Prueba la ventana Publicar con un puente de iOS simulado (sin red ni Swift).

Comprueba que el enlace permanente de Netlify aparece primero, que publicar, adoptar pedidos,
marcar cambios sin publicar y pausar llegan al puente, y que el modo en vivo sigue disponible.
Uso desde la raíz del repositorio: python3 movil/permanente/probar_app.py
"""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import mimetypes,os,json

root=Path(__file__).resolve().parents[1]
stub="""
window.__calls=[];
const answer=(a)=>setTimeout(()=>window.tiendaPermanente({host:'hornodemiga.netlify.app',open:a==='publicar',error:'',published:a==='publicar'}),30);
window.CajaIOS=Object.freeze({nfc:()=>'preview',
  vivo:(slug,menu)=>__calls.push(['vivo',slug]),
  avisos:a=>__calls.push(['avisos',a]),
  tienda:menu=>__calls.push(['tienda']),
  permanente:(a,menu)=>{__calls.push(['permanente',a,menu?JSON.parse(menu).items.length:0]);if(a!=='@share')answer(a)},
  listen:()=>{},cancel:()=>{}});
"""
def serve(route):
    name=route.request.url.split('?')[0].split('/')[-1] or 'index.html'
    path=root/name
    if not path.exists():path=root.parent/'src/web'/name
    if not path.exists():
        route.fulfill(status=404);return
    route.fulfill(body=path.read_bytes(),content_type=mimetypes.guess_type(name)[0] or 'application/octet-stream')

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
    page=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,locale='es-MX')
    page.set_default_timeout(4500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script(stub)
    page.route('http://ism.test/**',serve)
    page.goto('http://ism.test/index.html')
    page.locator('.dock [data-act=tienda]').click()
    page.locator('[data-act=internet]').click()
    sheet=page.locator('#online')
    expect(sheet).to_contain_text('hornodemiga.netlify.app')
    text=sheet.inner_text()
    assert text.index('Enlace permanente')<text.index('En vivo desde este iPhone'),text
    sheet.locator('[data-act=permanente]').click()
    expect(sheet.locator('.liveqr')).to_have_count(1)
    expect(sheet).to_contain_text('Pausar tienda')
    page.evaluate("""window.adoptarPedido(JSON.stringify({id:'sim_'+'c'.repeat(32),number:10001,
        rows:[{name:'Café',qty:2,amount:6000},{name:'Concha',qty:1,amount:1500}],total:7500,at:Date.now(),seq:1}))""")
    expect(sheet).to_contain_text('Ver pedidos (1)')
    page.keyboard.press('Escape')
    page.locator('.dock [data-act=inicio]').click()
    expect(page.locator('#app')).to_contain_text('Abierta en internet')
    expect(page.locator('#app')).to_contain_text('#10001')
    page.locator('[data-act=editar0]').click()
    expect(page.locator('#sheet')).to_contain_text('menú anterior hasta que publiques')
    page.locator('#sheet input[name=amount]').fill('31')
    page.locator('#sheet form .primary').click()
    page.locator('.dock [data-act=tienda]').click()
    page.locator('[data-act=internet]').click()
    expect(sheet).to_contain_text('Tienes cambios sin publicar')
    sheet.locator('[data-act=compartirPermanente]').click()
    sheet.locator('[data-act=pausarPermanente]').click()
    expect(sheet).to_contain_text('Publicar con enlace permanente')
    # The live link still works next to it.
    sheet.locator('#slug').fill('x')
    sheet.locator('[data-act=publicar]').click()
    expect(sheet.locator('[data-live]')).to_contain_text('al menos tres')
    sheet.locator('#slug').fill('Horno de Miga')
    sheet.locator('[data-act=publicar]').click()
    expect(sheet).to_contain_text('Conectando tu tienda')
    page.evaluate("window.enVivo('https://isymarket-vivo.example/horno-de-miga/','','')")
    expect(sheet).to_contain_text('Cerrar tienda')
    expect(sheet.locator('.liveqr')).to_have_count(1)
    sheet.locator('[data-act=apagar]').click()
    assert ['vivo','horno-de-miga'] in page.evaluate('__calls')
    calls=page.evaluate('__calls')
    assert [c[1] for c in calls if c[0]=='permanente']==['consultar','publicar','@share','pausar'],calls
    assert calls[1][2]==6,calls
    # A reload must keep the receipt and the local changes even if the app closed offline.
    page.reload()
    expect(page.locator('[data-act=order10001]')).to_have_count(1)
    assert page.evaluate("window.cursorPedidos()")==1
    page.locator('.dock [data-act=pedidos]').click()
    page.locator('[data-act=sincronizar]').click()
    expect(page.locator('.inside [role=status]')).to_be_empty()
    assert page.evaluate("__calls.filter(c=>c[1]==='consultar').length")==2
    page.evaluate("window.tiendaPermanente({host:'hornodemiga.netlify.app',open:true,error:''})")
    page.locator('.dock [data-act=tienda]').click()
    page.locator('[data-act=internet]').click()
    expect(sheet).to_contain_text('Tienes cambios sin publicar')
    page.keyboard.press('Escape')
    page.locator('.dock [data-act=cuenta]').click()
    expect(page.locator('.profile')).to_contain_text('Sin vincular a la web')
    page.locator('[data-act=datosPerfil]').click()
    page.locator('[name=owner]').fill('Demo local')
    page.locator('[name=email]').fill('demo@example.org')
    page.locator('#details .primary').click()
    page.reload()
    page.locator('.dock [data-act=cuenta]').click()
    expect(page.locator('.profileCard')).to_contain_text('demo@example.org')
    assert 'demo@example.org' not in page.evaluate("localStorage.getItem('ism.negocio.v1')")
    page.locator('[data-act=avisos]').click()
    page.locator('[data-act=activarAvisos]').click()
    assert ['avisos','activarAvisos'] in page.evaluate('__calls')
    page.evaluate("window.avisosEstado({enabled:true,failed:false},'',true)")
    expect(page.locator('.profile')).to_contain_text('Activados para la tienda')
    page.locator('[data-act=avisos]').click()
    page.locator('[data-act=quitarAvisos]').click()
    assert ['avisos','quitarAvisos'] in page.evaluate('__calls')
    page.evaluate("window.avisosEstado({enabled:false,failed:false},'',true)")
    page.locator('[data-act=datosPerfil]').click()
    page.locator('[data-act=olvidarPerfil]').click()
    page.locator('[data-act=confirmarPerfil]').click()
    assert page.evaluate("localStorage.getItem('ism.perfil.local.v1')")==None
    assert page.evaluate('window.cursorPedidos()')==1
    print('OK · Cuenta local independiente, avisos, desvincular y conservar los pedidos')
    assert not errors,errors
    print('OK · Netlify primero, publicar, pedido adoptado, cambios sin publicar, compartir y pausa')
    browser.close()
