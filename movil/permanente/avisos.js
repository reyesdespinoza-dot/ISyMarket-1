import {buildPushPayload} from '@block65/webcrypto-web-push';

// Sólo el iPhone firmado emite el código. El alcance del navegador termina en recibir avisos.
export function subscription(data){
  const {endpoint,keys}=data||{};
  if(typeof endpoint!=='string'||endpoint.length>1800||
    !/^https:\/\/(?:[a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com)\/[a-zA-Z0-9_:.~\/%=-]+$/.test(endpoint))return;
  if(typeof keys?.auth!=='string'||typeof keys.p256dh!=='string'||
    !/^[\w-]{22}$/.test(keys.auth)||!/^B[\w-]{86}$/.test(keys.p256dh))return;
  return {endpoint,keys:{auth:keys.auth,p256dh:keys.p256dh},expirationTime:null};
}

export async function deliver(sub,number,vapid,send=fetch){
  const payload=await buildPushPayload({data:{number},options:{
    // The service worker's notification tag already coalesces retries by folio.
    ttl:900,urgency:'high'
  }},sub,vapid);
  const res=await send(sub.endpoint,{...payload,redirect:'manual',signal:AbortSignal.timeout(8000)});
  if(res.status>=300){
    let reason='rejected';
    try{
      const value=(await res.json()).reason;
      if(typeof value==='string'&&/^[A-Za-z]{3,45}$/.test(value))reason=value;
    }catch{}
    console.warn('ISM_PUSH HTTP '+res.status+' '+reason);
  }
  return res.status;
}

export class Avisos{
  constructor(ctx,env){
    this.store=ctx.storage;
    this.sql=ctx.storage.sql;
    this.vapid=env.WEB_PUSH?JSON.parse(env.WEB_PUSH):null;
    this.sql.exec('CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY, code TEXT, expires INTEGER, sub TEXT, generation INTEGER DEFAULT 0, last INTEGER)');
    this.sql.exec('INSERT OR IGNORE INTO alerts(id) VALUES(1)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS queue (folio INTEGER PRIMARY KEY, created INTEGER, tries INTEGER DEFAULT 0)');
  }
  state(){
    const r=this.sql.exec('SELECT sub IS NOT NULL AS enabled,last FROM alerts WHERE id=1').one();
    return {enabled:!!r.enabled,failed:r.last>=300};
  }
  issue(){
    if(!this.vapid)return;
    const code=Array.from(crypto.getRandomValues(new Uint8Array(12)),x=>x.toString(16).padStart(2,'0')).join('');
    this.sql.exec('UPDATE alerts SET code=?,expires=? WHERE id=1',code,Date.now()+600000);
    return code;
  }
  revoke(){
    this.sql.exec('UPDATE alerts SET sub=NULL,code=NULL,expires=NULL,last=NULL,generation=generation+1 WHERE id=1');
    this.sql.exec('DELETE FROM queue');
  }
  enroll({code,subscription:input}){
    const sub=subscription(input);
    if(!sub||typeof code!=='string'||!/^[a-f0-9]{24}$/.test(code)||!this.vapid)return false;
    const ok=this.sql.exec('UPDATE alerts SET sub=?,code=NULL,expires=NULL,last=NULL,generation=generation+1 WHERE id=1 AND code=? AND expires>?',JSON.stringify(sub),code,Date.now()).rowsWritten;
    if(!ok)return false;
    this.sql.exec('DELETE FROM queue');
    this.enqueue(0);
    return true;
  }
  enqueue(number){
    if(!this.state().enabled)return;
    this.sql.exec('INSERT OR IGNORE INTO queue(folio,created) VALUES(?,?)',number,Date.now());
    return true;
  }
  async schedule(){
    if(!this.sql.exec('SELECT 1 FROM queue LIMIT 1').toArray().length)return;
    if(await this.store.getAlarm()===null)await this.store.setAlarm(Date.now()+100);
  }
  async alarm(){
    const row=this.sql.exec('SELECT folio,created,tries,sub,generation FROM queue CROSS JOIN alerts ORDER BY created LIMIT 1').toArray()[0];
    if(!row||!row.sub)return;
    const expired=Date.now()-row.created>900000;
    let status=504;
    if(!expired){
      try{status=await deliver(JSON.parse(row.sub),row.folio,this.vapid)}
      catch(e){console.warn('ISM_PUSH exception '+(e instanceof TypeError?'TypeError':e.name||'unknown'))}
    }
    if(status>=200&&status<300)console.info('ISM_PUSH accepted '+status);
    let delay=200;
    this.store.transactionSync(()=>{
      // No confirmar ni borrar el trabajo de una vinculación posterior.
      if(!this.sql.exec('UPDATE alerts SET last=? WHERE generation=?',status,row.generation).rowsWritten)return;
      if(status===404||status===410){this.revoke();return}
      if(!expired&&(status===429||status>=500)&&row.tries<3){
        this.sql.exec('UPDATE queue SET tries=tries+1 WHERE folio=?',row.folio);
        delay=10000*3**row.tries;
      }else this.sql.exec('DELETE FROM queue WHERE folio=?',row.folio);
    });
    if(this.sql.exec('SELECT 1 FROM queue LIMIT 1').toArray().length)await this.store.setAlarm(Date.now()+delay);
  }
}
