"""Prueba la interfaz del IPA y el canal del menú con un puente de iOS simulado."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from zipfile import ZipFile
import os,sys,json,mimetypes
out=Path(sys.argv[2])
out.mkdir(parents=True,exist_ok=False)
assets={}
with ZipFile(sys.argv[1]) as z:
    for name in z.namelist():
        if name.startswith('Payload/ISyMarket.app/Caja/'):
            assets[name.split('/')[-1]]=z.read(name)
assert all(k in assets for k in ['cliente.html','index.html','caja.js','vitrina.js','centro.css','movil.css'])
def demo(kind):
    browser=kind.launch(executable_path=os.environ.get(kind.name.upper()+'_PATH'))
    errors=[]
    def phone():
        p=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,locale='es-MX')
        p.set_default_timeout(4500)
        p.on('pageerror',lambda error:errors.append(str(error)))
        p.on('console',lambda e:errors.append(e.text) if e.type=='error' else None)
        return p
    shop=phone()
    def asset(route):
        file=route.request.url.split('/')[-1] or 'index.html'
        if file=='favicon.ico':
            route.fulfill(status=204)
            return
        assert file in assets,file
        route.fulfill(body=assets[file],content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream')
    shop.route('**/*',asset)
    bridge=""
    if 'respaldo.css' in assets:
        bridge="""window.enviados=[];
        Object.assign(window.CajaIOS,{
          cuenta(){setTimeout(()=>cuentaEstado({name:'Miga',email:'miga@ejemplo.test'},true,''),10)},
          respaldo(action,data){
            enviados.push(action);
            if(action==='manage'){
              window.copia=JSON.parse(data);
              respaldoEstado(true,false,'Copia guardada en tu cuenta.',null);
            }
            if(action==='read')respaldoEstado(true,false,'',{shop:copia,updated:Date.now()});
          }
        });"""
    shop.add_init_script("""window.CajaIOS={listen(){},nfc(){return 'preview'},cancel(){},
      tienda(data){window.catalog=data;window.tiendaLocal(data?'http://menu.test/prueba/':'','')}};"""+bridge)
    shop.goto('http://localhost/',wait_until='networkidle')
    def tap(key):
        target=shop.locator('dialog[open]') if shop.locator('dialog[open]').count() else shop
        target.locator('[data-act="'+key+'"]').first.click()
    def snap(name,page=shop):
        page.wait_for_timeout(250)
        page.screenshot(path=out/(kind.name+'-'+name+'.png'))
    def sizes(p):
        for width,height in [(320,568),(360,640),(430,932),(390,844)]:
            p.set_viewport_size({'width':width,'height':height})
            assert p.evaluate("document.body.scrollWidth<=innerWidth && document.querySelector('.scroll').scrollWidth<=innerWidth"),width
    expect(shop.locator('h1')).to_have_text('Horno de Miga')
    sizes(shop)
    snap('inicio')
    tap('tienda')
    tap('perfil')
    shop.locator('[name=shop]').fill('Pan & Sol <b>')
    shop.locator('#details button').click()
    expect(shop.locator('h1')).to_have_text('Pan & Sol <b>')
    tap('nuevo')
    shop.locator('[name=product]').fill('Tamal')
    shop.locator('[name=amount]').fill('25.50')
    shop.locator('[type=file]').set_input_files({'name':'foto.jpg','mimeType':'image/jpeg','buffer':assets['pan.jpg']})
    expect(shop.locator('#details img')).to_be_visible()
    shop.locator('#details button').click()
    expect(shop.locator('[data-act=editar6]')).to_contain_text('25.50')
    shop.reload(wait_until='networkidle')
    tap('chat')
    shop.locator('#ask').fill('dos tamales y un café')
    expect(shop.locator('#preview')).to_contain_text('81.00')
    shop.locator('#ask').fill('Se acabaron las conchas')
    shop.locator('#submit').click()
    expect(shop.locator('[name=shown]')).not_to_be_checked()
    shop.locator('#details button').click()
    expect(shop.locator('[data-act=editar1]')).to_contain_text('Agotado')
    tap('vista')
    expect(shop.locator('#menu')).not_to_contain_text('Concha')
    shop.locator('[data-give="0"]').click()
    shop.locator('#enviar').click()
    expect(shop.locator('#menu')).to_contain_text('Pedido #1 recibido')
    tap('pedidos')
    tap('order1')
    tap('siguiente')
    tap('order1')
    tap('siguiente')
    tap('order1')
    tap('siguiente')
    expect(shop.locator('.line')).to_contain_text('Entregado')
    assert not shop.evaluate("localStorage.getItem('ism.practica')")
    tap('tienda')
    tap('red')
    tap('abrir')
    expect(shop.locator('canvas')).to_be_visible()
    menu=shop.evaluate('catalog')
    assert 'orders' not in json.loads(menu)
    visitor=phone()
    def local(route):
        req=route.request
        endpoint=req.url.split('/')[-1]
        if endpoint=='menu.json':
            route.fulfill(body=menu,content_type='application/json')
        elif endpoint=='pedido':
            assert req.headers['origin']=='http://menu.test' and req.headers['x-mostrador']=='1'
            assert set(req.post_data_json)=={'id','qty','rev'}
            n=shop.evaluate('data=>recibirPedido(data)',req.post_data)
            assert n==2
            route.fulfill(json={'number':n})
        elif endpoint=='':
            route.fulfill(body=assets['cliente.html'],content_type='text/html',headers={'Referrer-Policy':'no-referrer'})
        else:
            asset(route)
    visitor.route('**/*',local)
    visitor.goto('http://menu.test/prueba/',wait_until='networkidle')
    sizes(visitor)
    visitor.locator('[data-give="5"]').click()
    snap('cliente',visitor)
    visitor.locator('#enviar').click()
    expect(visitor.locator('body')).to_contain_text('Pedido #2 recibido')
    tap('pedidos')
    snap('pedidos')
    tap('order2')
    tap('cobrarPedido')
    tap('metodos')
    tap('nfc')
    tap('aprobar')
    expect(shop.locator('dialog')).to_contain_text('$25.50')
    tap('close')
    tap('order2')
    expect(shop.locator('dialog')).to_contain_text('Cobro simulado registrado')
    expect(shop.locator('[data-act=cobrarPedido]')).to_have_count(0)
    tap('close')
    tap('tienda')
    tap('red')
    tap('parar')
    assert shop.evaluate("recibirPedido('{}')")==0
    tap('inicio')
    expect(shop.locator('.balance')).to_contain_text('25.50')
    if 'respaldo.css' in assets:
        tap('cuenta')
        expect(shop.locator('[data-act=configCopia]')).to_be_visible()
        assert shop.evaluate('enviados')==[]
        sizes(shop)
        tap('configCopia')
        tap('verCopia')
        expect(shop.locator('dialog .copy')).to_contain_text('Pedidos (2)')
        expect(shop.locator('dialog .copy')).to_contain_text('Tamal')
        assert shop.evaluate('copia.items.some(x=>x.photo.startsWith("data:image/jpeg;base64,"))')
        assert shop.evaluate('document.querySelector("dialog").scrollWidth<=innerWidth')
        snap('copia')
        tap('close')
        for _ in range(40):
            if shop.evaluate("enviados.includes('auto')"):break
            shop.wait_for_timeout(100)
        assert shop.evaluate("enviados.includes('auto')")
        shop.evaluate("cuentaEstado(null,false,'')")
        expect(shop.locator('[data-act=verCopia]')).to_have_count(0)
    assert not errors,errors
    print(kind.name,'OK · IPA web, edición y foto, dictado por texto, disponibilidad, dos pedidos, puente simulado y venta de práctica')
    browser.close()
with sync_playwright() as pw:
    for engine in [pw.webkit,pw.chromium]:
        demo(engine)
