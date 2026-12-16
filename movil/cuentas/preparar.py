"""Exporta solo los recursos públicos del sandbox. No copia bases, .env ni IPA."""
from pathlib import Path
import hashlib
base=Path(__file__).resolve().parent
mobile=base.parent
src=mobile.parent/'src'
out=base/'public-08'
files={}
for name in ('index.html','cuenta.js','cuenta.css'):
    files[name]=(src/'identity-ui'/name).read_bytes()
for name in ('icon-192.png','font-inter.woff2','font-fraunces.woff2'):
    files[name]=(src/'web'/name).read_bytes()
for name in ('index.html','caja.js','publicar.js','centro.js','centro.css','respaldo.js','respaldo.css','negocio.js','vitrina.js','horno.jpg','cuernito.jpg','pan.jpg','galleta.jpg','rol.jpg','codia.js','movil.css','manifest.webmanifest'):
    files['movil/'+name]=(mobile/name).read_bytes()
for name in ('codia.svg','icon-192.png','font-inter.woff2','font-fraunces.woff2','voz.js','qr.js','ISyMarket_02_Alcancia.mp3'):
    files['movil/'+name]=(src/'web'/name).read_bytes()
files['movil/index.html']=files['movil/index.html'].replace(b'<html ',b'<html data-identidad="sandbox" ')
files['cuenta.css']+=files['movil/respaldo.css']
files['index.html']=files['index.html'].replace(b'<html ',b'<html data-central="true" ')
if out.is_symlink() or any(p.is_symlink() or (p.is_file() and str(p.relative_to(out)) not in files) for p in out.rglob('*')):
    raise SystemExit('Revisa los archivos adicionales del directorio público.')
for name,data in files.items():
    dest=out/name
    if dest.exists() and dest.read_bytes()!=data:
        raise SystemExit('Recurso anterior diferente. Prepara una nueva carpeta de compilación.')
for name,data in files.items():
    dest=out/name
    dest.parent.mkdir(exist_ok=True,parents=True)
    if not dest.exists():
        with dest.open('xb') as f:f.write(data)
    print(hashlib.sha256(data).hexdigest(),name)
