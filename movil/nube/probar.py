"""Local test only. Starts a private Wrangler fixture with a temporary key."""
import sys,subprocess,time,json,hashlib,uuid,base64,requests,os
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from websockets.sync.client import connect
from concurrent.futures import ThreadPoolExecutor

key=Ed25519PrivateKey.generate()
pub=key.public_key().public_bytes_raw()
fingerprint=hashlib.sha256(pub).hexdigest()[:32]
origin="http://127.0.0.1:18975"
url=origin+"/horno-de-miga/"
process=subprocess.Popen(sys.argv[1:]+['dev','--local','--ip','127.0.0.1','--port','18975','--config','movil/nube/wrangler.toml','--var','PHONE_ID:'+fingerprint],env={**os.environ,'WRANGLER_SEND_METRICS':'false','CI':'1'})
try:
    for _ in range(50):
        if process.poll()!=None:raise RuntimeError("Wrangler exited")
        try:
            response=requests.get(url,timeout=2)
            break
        except requests.ConnectionError:time.sleep(.4)
    assert response.status_code==200,response.status_code
    assert requests.get(url+'menu.json').status_code==503
    assert requests.get(url+'caja.js').status_code==404
    assert requests.get(url+'conexion').status_code==403
    stamp=str(int(time.time()))
    nonce=str(uuid.uuid4())
    encode=lambda b:base64.b64encode(b).decode()
    auth={'X-Date':stamp,'X-Public':encode(pub),'X-Nonce':nonce,'X-Signature':encode(key.sign(('ISyMarket/v1\nhorno-de-miga\n'+stamp+'\n'+nonce).encode()))}
    with connect(url.replace('http:','ws:')+'conexion',additional_headers=auth,proxy=None) as socket,ThreadPoolExecutor() as executor:
        assert json.loads(socket.recv(timeout=4))['type']=='ready'
        assert requests.get(origin+'/otra/menu.json').status_code==503
        f=executor.submit(requests.get,url+'menu.json',timeout=10)
        task=json.loads(socket.recv(timeout=4))
        assert task['type']=='menu'
        socket.send(task['id']+'\n{"rev":4}')
        assert f.result().json()=={'rev':4}
        order={'id':'sim_'+uuid.uuid4().hex,'qty':[1,2],'rev':4}
        h={'X-Mostrador':'1','Origin':origin}
        assert requests.post(url+'pedido',json=order).status_code==400
        f=executor.submit(requests.post,url+'pedido',headers=h,json={**order,'paid':True,'total':1},timeout=9)
        task=json.loads(socket.recv(timeout=4))
        assert json.loads(task['body'])==order
        socket.send(task['id']+'\n12')
        assert f.result().json()=={'number':12}
    time.sleep(.5)
    assert requests.get(url+'menu.json').status_code==503
    print('OK · tienda cerrada, firma, menú, pedido, folio y desconexión')
finally:
    process.terminate()
    process.wait(timeout=8)
