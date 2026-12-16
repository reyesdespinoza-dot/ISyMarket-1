"""Monta la interfaz local de práctica en el IPA de xtool antes de la firma de AppLoader."""
import ipaddress, os, ssl, hashlib, io, plistlib, subprocess, sys, zipfile
from pathlib import Path
from PIL import Image
base=Path(__file__).resolve().parent
web=base.parents[1]/'src/web'
mobile=base.parent
target=Path(sys.argv[1]).resolve()
bundle='Payload/ISyMarket.app/'
app=bundle+'Caja/'
# Un solo script clásico para cargar desde file:// sin imports entre orígenes opacos.
from uuid import uuid4
entry=base/'.build'/('caja-'+uuid4().hex+'.js')
entry.write_text((mobile/'caja.js').read_text().replace("from './qr.js'","from '../../../src/web/qr.js'").replace("from './voz.js'","from '../../../src/web/voz.js'").replace("from './codia.js'","from '../../codia.js'").replace("from './centro.js'","from '../../centro.js'").replace("from './vitrina.js'","from '../../vitrina.js'"))
result=subprocess.run(['bun','--no-env-file','build',str(entry),'--target=browser','--format=iife','--minify'],cwd=mobile,check=True,stdout=subprocess.PIPE)
js=result.stdout
assert b'CajaIOS' in js and b'CoDiA' in js and b'./qr.js' not in js
page=(mobile/'index.html').read_text().replace('type="module" ','defer ').replace('<link rel="manifest" href="./manifest.webmanifest">','')
page=page.replace('<title>', '''<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' file:; connect-src 'none'; img-src 'self' file: data:; font-src 'self' file:; media-src 'self' file:; style-src 'self' file: 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>''')
with zipfile.ZipFile(base/'xtool/ISyMarket.ipa') as orig, zipfile.ZipFile(target,'x',zipfile.ZIP_DEFLATED) as z:
    for entry in orig.infolist():
        body=orig.read(entry)
        if entry.filename==bundle+'Info.plist':
            info=plistlib.loads(body)
            assert info['CFBundleIdentifier']=='mx.isymarket.caja.demo'
            assert info['NSMicrophoneUsageDescription'] and info['NSSpeechRecognitionUsageDescription']
            assert '$(' not in str(info)
        if entry.filename==bundle+'ISyMarket':
            assert body[:8]==bytes.fromhex('cffaedfe0c000001')
            entry.external_attr=0o100755<<16
            entry.create_system=3
        z.writestr(entry,body)
    # Optional sandbox pin lives outside the directory readable by WKWebView.
    if os.environ.get('ISM_CENTRAL') == '1':
        if os.environ.get('ISM_PHONE_IP'):
            raise ValueError('Selecciona solo un servicio de identidad.')
        z.writestr(bundle+'CuentaCentral.txt','https://isymarket-cuentas-practica.danielbaanksyy.workers.dev')
    elif os.environ.get('ISM_PHONE_IP'):
        addr=ipaddress.IPv4Address(os.environ['ISM_PHONE_IP'])
        assert any(addr in ipaddress.ip_network(n) for n in ('10.0.0.0/8','192.168.0.0/16','172.16.0.0/12'))
        pin=ssl.PEM_cert_to_DER_cert(Path(os.environ['ISM_PHONE_CERT']).read_text())
        z.writestr(bundle+'Cuenta.plist',plistlib.dumps({'ip':str(addr),'cert':pin}))
    z.writestr(app+'index.html',page)
    z.writestr(app+'caja.js',js)
    for f in ['movil.css','centro.css','respaldo.css','cliente.html','vitrina.js','horno.jpg','cuernito.jpg','pan.jpg','galleta.jpg','rol.jpg']:
        z.write(mobile/f,app+f)
    for f in ['icon-192.png','codia.svg','font-fraunces.woff2','font-inter.woff2','ISyMarket_02_Alcancia.mp3']:
        z.write(web/f,app+f)
    icon=Image.open(web/'icon-512.png').convert('RGB')
    for factor in [2,3]:
        n=60*factor
        buf=io.BytesIO()
        icon.resize((n,n),Image.Resampling.LANCZOS).save(buf,format='PNG')
        z.writestr(bundle+f'AppIcon60x60@{factor}x.png',buf.getvalue())
with zipfile.ZipFile(target) as z:
    assert not z.testzip() and z.getinfo(bundle+'ISyMarket').external_attr>>16 & 0o111
print(target.name,hashlib.sha256(target.read_bytes()).hexdigest())
