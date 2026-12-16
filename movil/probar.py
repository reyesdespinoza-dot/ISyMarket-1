"""Prueba el sitio aislado de práctica con dos navegadores y un dictado controlado."""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os,sys
url=sys.argv[1].rstrip('/')+'/'
out=Path(os.environ.get('SCREEN_DIR',Path(__file__).resolve().parents[1]/'data/caja-movil'))
out.mkdir(parents=True,exist_ok=True)
def button(p,act):
    return p.locator('[data-act="'+act+'"]')
def run(kind,launch):
    browser=kind.launch(**launch)
    seller=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,locale='es-MX')
    errors=[]
    seller.on('pageerror',lambda exc:errors.append(str(exc)))
    seller.set_default_timeout(8000)
    seller.add_init_script("""window.SpeechRecognition=class {
      start(){window.rec=this}
      stop(){this.onend()}
      abort(){}
      emit(txt,final=false){
        const alternatives=[{transcript:txt},{transcript:'alternativa descartada'}];
        alternatives.isFinal=final;
        this.onresult({results:[alternatives]});
        if(final)this.onend();
      }
    }""")
    seller.goto(url,wait_until='networkidle')
    seller.screenshot(path=out/(kind.name+'-inicio.png'))
    def act(k):button(seller.locator("dialog[open]") if seller.locator("dialog[open]").count() else seller,k).first.click()
    act('hablar')
    latency=seller.evaluate("""async()=>{const t=performance.now();rec.emit('Cóbrale dos cafés');
        await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));return performance.now()-t}""")
    expect(seller.locator('#preview')).to_contain_text('$60.00')
    seller.evaluate("rec.emit('Cóbrale dos cafés y una concha',true)")
    expect(seller.locator('#preview')).to_contain_text('$75.00')
    expect(seller.locator('#ask')).to_have_value('Cóbrale dos cafés y una concha')
    assert seller.evaluate("localStorage.getItem('ism.practica')")==None
    seller.wait_for_timeout(260)
    seller.screenshot(path=out/(kind.name+'-voz.png'))
    seller.locator('#submit').click()
    act('nfc'); act('rechazar')
    assert seller.evaluate("localStorage.getItem('ism.practica')")==None
    act('nfc');act('aprobar')
    expect(seller.locator('dialog')).to_contain_text('Pago simulado')
    seller.wait_for_timeout(250)
    seller.screenshot(path=out/(kind.name+'-ticket.png'))
    act('close');act('caja');act('key1');act('key0');act('revisar');act('metodos');act('link')
    link=seller.locator('#remote input').input_value()
    assert link.startswith(url+'#pedido=')
    buyer=browser.new_page()
    buyer.goto(link)
    expect(buyer.locator('body')).to_contain_text('$10.00')
    button(buyer,'buyer').click()
    expect(buyer.locator('body')).to_contain_text('Pago simulado')
    expect(seller.locator('dialog')).to_contain_text('Pago simulado')
    buyer.reload()
    expect(buyer.locator('body')).to_contain_text('ya terminó')
    act('ventas');expect(seller.locator('dialog')).to_contain_text('$85.00')
    act('close');act('catalogo');act('add0');act('add1');act('cart');act('metodos');act('qr')
    expect(seller.locator('canvas')).to_be_visible()
    act('close');act('hablar')
    seller.evaluate("window.prior=rec")
    act('close');act('chat')
    seller.evaluate("prior.emit('cobrar 250',true)")
    expect(seller.locator('#ask')).to_have_value('')
    seller.locator('#ask').fill('dos cafés y un helicóptero')
    expect(seller.locator('#submit')).to_be_disabled()
    act('close')
    for x,y in [(320,568),(360,640),(390,844),(430,932)]:
        seller.set_viewport_size({'width':x,'height':y})
        assert seller.evaluate("document.body.scrollWidth<=innerWidth"),x
    assert seller.evaluate("JSON.parse(localStorage.getItem('ism.practica')).length")==2
    android=browser.new_page(viewport={'width':360,'height':740})
    android.on('pageerror',lambda exc:errors.append(str(exc)))
    android.add_init_script('window.CajaAndroid={listen(id){window.listenID=id},cancel(){},nfc(){return "off"}}')
    android.goto(url,wait_until='networkidle')
    button(android,'hablar').click()
    android.evaluate("window.dictado(listenID,'dos cafés','partial')")
    expect(android.locator('#preview')).to_contain_text('$60.00')
    android.evaluate("window.dictado(listenID,'dos cafés y una concha','final')")
    expect(android.locator('#preview')).to_contain_text('$75.00')
    android.locator('#submit').click()
    button(android,'nfc').click()
    expect(android.locator('dialog')).to_contain_text('apagado')
    assert not errors,errors
    print(kind.name,'dictado parcial simulado hasta dos repintados (ms)',round(latency,1),'OK')
    browser.close()

with sync_playwright() as pw:
    for kind in [pw.webkit,pw.chromium]:
        exe=os.environ.get(kind.name.upper()+'_PATH')
        run(kind,{'executable_path':exe} if exe else {})
