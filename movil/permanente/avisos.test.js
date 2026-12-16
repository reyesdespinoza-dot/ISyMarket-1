import {test,expect} from 'bun:test';
import {Database} from 'bun:sqlite';
import {Avisos,subscription,deliver} from './avisos.js';

const fake={endpoint:'https://web.push.apple.com/example',keys:{p256dh:'B'+'0'.repeat(86),auth:'a'.repeat(22)}};
function fixture(){
  const db=new Database(':memory:');
  const sql={exec:(text,...args)=>{
    const result=db.query(text).all(...args);
    const {n}=db.query('SELECT changes() AS n').get();
    return {rowsWritten:n,one:()=>result[0],toArray:()=>result};
  }};
  const alerts=new Avisos({storage:{sql,transactionSync:fn=>db.transaction(fn)()}},{WEB_PUSH:'{}'});
  return {alerts,db};
}

test('Solo una vinculación por código y sin destinos arbitrarios',()=>{
  const {alerts,db}=fixture();
  for(const endpoint of ['https://example.com/x','http://web.push.apple.com/x','https://web.push.apple.com.example.org/path','https://web.push.apple.com@localhost/test']){
    expect(subscription({...fake,endpoint})).toBeUndefined();
  }
  expect(alerts.enqueue(10001)).toBeUndefined();
  const old=alerts.issue();
  db.run('UPDATE alerts SET expires=0');
  expect(alerts.enroll({code:old,subscription:fake})).toBeFalse();
  const code=alerts.issue();
  expect(alerts.enroll({code:old,subscription:fake})).toBeFalse();
  expect(alerts.enroll({code,subscription:fake})).toBeTrue();
  expect(alerts.enroll({code,subscription:fake})).toBeFalse();
  alerts.enqueue(10002);alerts.enqueue(10002);
  expect(db.query('select folio from queue order by folio').all()).toEqual([{folio:0},{folio:10002}]);
  alerts.revoke();
  expect(alerts.state().enabled).toBeFalse();
  expect(db.query('select * from queue').all()).toHaveLength(0);
  db.close();
});

test('Cifrado Web Push y firma VAPID en memoria, sin contactar al servicio',async()=>{
  const b64=data=>Buffer.from(data).toString('base64url');
  const raw=async key=>b64(await crypto.subtle.exportKey('raw',key));
  const server=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  const client=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const vapid={subject:'https://example.org/',publicKey:await raw(server.publicKey),
    privateKey:(await crypto.subtle.exportKey('jwk',server.privateKey)).d};
  const sub={endpoint:fake.endpoint,keys:{auth:b64(crypto.getRandomValues(new Uint8Array(16))),p256dh:await raw(client.publicKey)}};
  expect(subscription(sub)?.endpoint).toBe(fake.endpoint);
  expect(await deliver(sub,10002,vapid,async(url,req)=>{
    expect(url).toBe(fake.endpoint);
    expect(req.headers.authorization.startsWith('vapid t=')).toBeTrue();
    expect(req.headers.topic).toBeUndefined();
    expect(req.headers['content-encoding']).toBe('aes128gcm');
    expect(req.body.byteLength).toBe(4096);
    // Workerd rejects redirect "error" before contacting the push service.
    expect(req.redirect).toBe('manual');
    return {status:201};
  })).toBe(201);
});
