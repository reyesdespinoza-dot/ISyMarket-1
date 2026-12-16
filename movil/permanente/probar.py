"""Local test only. Starts a private Wrangler fixture of the permanent link with a temporary key.

Signs /control exactly like movil/ios/App/Permanente.swift and hands the stored orders to
negocio.js adopt(), so the phone, the worker and the folio the buyer sees stay in step.
Usage from the repository root: python3 movil/permanente/probar.py node "$WRANGLER_JS"
"""
import sys,subprocess,time,json,hashlib,uuid,base64,requests,os,tempfile
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

key=Ed25519PrivateKey.generate()
pub=key.public_key().public_bytes_raw()
fingerprint=hashlib.sha256(pub).hexdigest()[:32]
base="http://127.0.0.1:18976"
encode=lambda b:base64.b64encode(b).decode()
store=tempfile.mkdtemp(prefix='ism-permanente-')

def control(payload,signer=key,nonce=None,stamp=None):
    body=json.dumps(payload).encode()
    stamp=stamp or str(int(time.time()))
    nonce=nonce or str(uuid.uuid4()).upper()
    text='\n'.join(['ISyMarket/permanente/1',stamp,nonce,hashlib.sha256(body).hexdigest()]).encode()
    head={'Content-Type':'application/json','X-Public':encode(pub),'X-Signature':encode(signer.sign(text)),'X-Date':stamp,'X-Nonce':nonce}
    return requests.post(base+'/control',data=body,headers=head,timeout=10)

def order(rev,qty,origin='https://hornodemiga.netlify.app',oid=None):
    oid=oid or 'sim_'+uuid.uuid4().hex
    head={'Content-Type':'application/json','X-Mostrador':'1','Origin':origin}
    return oid,requests.post(base+'/pedido',json={'id':oid,'rev':rev,'qty':qty},headers=head,timeout=10)

process=subprocess.Popen(sys.argv[1:]+['dev','--local','--ip','127.0.0.1','--port','18976','--persist-to',store,
    '--config','movil/permanente/wrangler.toml','--var','PHONE_ID:'+fingerprint,
    '--var','WEB_PUSH:'+json.dumps({'publicKey':'fixture'})],
    env={**os.environ,'WRANGLER_SEND_METRICS':'false','CI':'1'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for _ in range(80):
        if process.poll()!=None:raise RuntimeError("Wrangler exited")
        try:
            first=requests.get(base+'/menu.json',timeout=2)
            break
        except requests.ConnectionError:time.sleep(.4)
    assert first.status_code==200,first.status_code
    menu=first.json()
    zero=[0]*len(menu['items'])

    # Buyers: only the published hosts, with the storefront header.
    assert requests.post(base+'/pedido',json={},timeout=5).status_code==403
    assert order(menu['rev'],[1]+zero[1:],origin='https://otra.netlify.app')[1].status_code==403
    oid,r=order(menu['rev'],[2,1]+zero[2:])
    assert r.status_code==200 and r.json()['number']==10001,r.text
    assert order(menu['rev'],[2,1]+zero[2:],oid=oid)[1].json()['number']==10001
    assert order(menu['rev'],[1]+zero[1:],origin='https://hornodemiga.vercel.app')[1].json()['number']==10002

    # Phone: signature, replay and stale revision.
    assert control({'action':'consultar'},signer=Ed25519PrivateKey.generate()).status_code==403
    assert control({'action':'consultar'},stamp=str(int(time.time())-600)).status_code==403
    nonce=str(uuid.uuid4()).upper()
    info=control({'action':'consultar'},nonce=nonce).json()
    assert info=={'open':True,'rev':1,'host':'hornodemiga.netlify.app','custom':'','alerts':{'enabled':False,'failed':False}},info
    assert control({'action':'consultar'},nonce=nonce).status_code==409
    # Local fixture: deliberately no VAPID private key, so no push can leave the process.
    assert control({'action':'activarAvisos'},signer=Ed25519PrivateKey.generate()).status_code==403
    code=control({'action':'activarAvisos'}).json()['code']
    sub={'endpoint':'https://web.push.apple.com/fixture','keys':{'auth':'a'*22,'p256dh':'B'+'0'*86}}
    def enroll(value,host='hornodemiga.netlify.app'):
        return requests.post(base+'/avisos/alta',json={'code':value,'subscription':sub},
            headers={'Origin':'https://'+host,'X-Mostrador':'1'},timeout=5)
    assert enroll(code,'hornodemiga.vercel.app').status_code==403
    assert enroll('x').status_code==403
    assert enroll(code).status_code==200
    assert enroll(code).status_code==403
    assert control({'action':'consultar'}).json()['alerts']['enabled']
    assert not control({'action':'quitarAvisos'}).json()['alerts']['enabled']
    print('OK · alta de avisos firmada, origen, código de un uso y revocación')
    mine={'name':'Horno de Miga','line':'Pan de cada mañana.','rev':7,
          'items':[{'name':'Café de olla','price':3500,'photo':'cafe'},{'name':'Concha','price':1500,'photo':'concha'}]}
    assert control({'action':'publicar','menu':mine,'rev':0}).status_code==409
    assert control({'action':'publicar','menu':{**mine,'items':[]},'rev':1}).status_code==422
    info=control({'action':'publicar','menu':mine,'rev':1}).json()
    assert info['open'] and info['rev']==2
    shown=requests.get(base+'/menu.json',timeout=5).json()
    assert shown=={'name':mine['name'],'line':mine['line'],'items':mine['items'],'rev':2},shown
    assert order(1,[1,0])[1].status_code==409
    _,r=order(2,[1,2])
    assert r.json()['number']==10003

    # Phone collects, saves through negocio.adopt and acknowledges with the cursor.
    got=control({'action':'recibir','cursor':0}).json()['orders']
    assert [o['number'] for o in got]==[10001,10002,10003],got
    script="import {initial,adopt} from './movil/negocio.js';const s=initial();"\
           "for(const o of JSON.parse(process.argv[1]))adopt(s,o);adopt(s,JSON.parse(process.argv[1])[0]);"\
           "console.log(JSON.stringify(s.orders.map(o=>[o.number,o.total,o.step])))"
    saved=json.loads(subprocess.run(['bun','--no-env-file','-e',script,json.dumps(got)],capture_output=True,text=True,check=True).stdout)
    assert saved==[[10003,6500,0],[10002,3000,0],[10001,7500,0]],saved
    assert control({'action':'recibir','cursor':got[-1]['seq']}).json()['orders']==[]

    # Pausing closes the link without losing what was saved.
    info=control({'action':'consultar'}).json()
    assert control({'action':'pausar','rev':info['rev']}).json()['open'] is False
    assert requests.get(base+'/menu.json',timeout=5).status_code==503
    assert order(3,[1,0])[1].status_code==503
    print('OK · firma, repetición, menú publicado, pedidos con folio, recepción en el teléfono y pausa')
finally:
    process.terminate()
    process.wait(timeout=8)
