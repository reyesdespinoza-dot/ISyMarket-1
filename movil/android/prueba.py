"""Verifica firmas y la interfaz del APK. El puente de navegador es simulado."""
from pathlib import Path
from zipfile import ZipFile
import mimetypes, os, subprocess, sys
from playwright.sync_api import sync_playwright, expect

apk = Path(sys.argv[1]).resolve()
root = apk.parent
base = Path(__file__).resolve().parent
origin = "https://appassets.androidplatform.net/"
with ZipFile(apk) as z:
    assert z.testzip() is None
    files = {p[7:]: z.read(p) for p in z.namelist() if p.startswith('assets/')}
for name, content in files.items():
    source = (base if name=='LICENCIAS.txt' else base.parent) / name
    if not source.is_file():
        source = base.parents[1] / 'src/web' / name
    assert source.read_bytes() == content, name

# Verify the actual reduced library used by d8 against the JDK implementation.
cp = os.pathsep.join(str(root / n) for n in ('classes','signer.jar'))
subprocess.run(['javac','-cp',cp,'-d',str(root/'classes'),str(base/'tests/FirmaTest.java')],check=True)
subprocess.run(['java','-cp',cp,'mx.isymarket.caja.demo.FirmaTest'],check=True)

with sync_playwright() as pw:
    chrome=pw.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'))
    page=chrome.new_page(viewport={'width':360,'height':800},is_mobile=True,has_touch=True,locale='es-MX')
    page.set_default_timeout(4500)
    errors=[]
    page.on("pageerror",lambda err: errors.append(str(err)))
    def asset(route):
        url=route.request.url
        assert url.startswith(origin),url
        name=url[len(origin):]
        if name=='favicon.ico':return route.fulfill(status=204)
        route.fulfill(body=files[name],content_type=mimetypes.guess_type(name)[0] or 'application/octet-stream')
    page.route('**/*',asset)
    page.add_init_script("""window.events=[];window.CajaAndroid={
        cancel(){},listen(){},nfc(){return 'none'},
        cuenta(action){
          if(this!==window.CajaAndroid)throw Error('receiver');
          setTimeout(()=>cuentaEstado(action==='logout'?null:{name:'Prueba',email:'test@ejemplo.test'},action!=='logout',''),5);
        },
        respaldo(action,body){
          events.push(action);
          if(action==='manage'){window.shop=JSON.parse(body);respaldoEstado(true,false,'Guardada',null)}
          if(action==='read')respaldoEstado(true,false,'',{shop,updated:Date.now()});
        },
        tienda(menu){if(menu)tiendaLocal('http://192.168.1.2:1555/ejemplo/','')},
        permanente(action){events.push(action);tiendaPermanente({host:'hornodemiga.netlify.app',open:action==='publicar'})},
        vivo(){},avisos(action){events.push(action);avisosEstado({enabled:true},'Listo',true)}
    }""")
    page.goto(origin+'index.html',wait_until='networkidle')
    def tap(key):
        dialog=page.locator("dialog[open]")
        (dialog if dialog.count() else page).locator('[data-act="'+key+'"]').first.click()
    tap("chat")
    page.locator("#ask").fill("Cóbrale dos cafés y una concha")
    expect(page.locator("#preview")).to_contain_text("75.00")
    page.locator("#submit").click()
    tap("qr")
    tap("aprobar")
    expect(page.locator("dialog")).to_contain_text("75.00")
    tap("close")
    tap("tienda")
    tap("nuevo")
    expect(page.locator('.picker')).to_be_visible()
    tap("close")
    tap('red')
    tap('abrir')
    expect(page.locator('#shopqr canvas')).to_be_visible()
    order={'id':'sim_'+'a'*32,'rev':1,'qty':[2,1,0,0,0,0]}
    assert page.evaluate('o=>recibirPedido(JSON.stringify(o))',order)==1
    tap('parar')
    tap('internet')
    tap('permanente')
    expect(page.locator('dialog')).to_contain_text('Tienda publicada')
    tap('close')
    tap('cuenta')
    expect(page.locator('[data-act=configCopia]')).to_be_visible()
    assert page.evaluate('events')==['publicar']
    tap('configCopia')
    tap('verCopia')
    expect(page.locator('dialog')).to_contain_text('Pedidos (1)')
    expect(page.locator('dialog')).to_contain_text('$75.00')
    assert page.evaluate("!('sales' in shop)&&!('email' in shop)")
    tap('close')
    tap('avisos')
    expect(page.locator('dialog')).to_contain_text('Chrome')
    tap('activarAvisos')
    expect(page.locator('[data-act=avisos]')).to_contain_text('Activados')
    tap('salirCuenta')
    expect(page.locator('[data-act=verCopia]')).to_have_count(0)
    assert not errors,errors
    chrome.close()
    print('OK · APK, CoDiA, ticket, menú Wi-Fi, pedido, publicación, cuenta, copia, avisos y salida con puente simulado')
