import {expect,test} from 'bun:test';
import {understand,cents} from './codia.js';
import {demo} from './servidor.js';
test('dictado en español, con las pausas y cifras de dos teclados',()=>{
  for(const s of ['Cóbrale dos cafés y una concha.','Cóbrale, 2 cafés, y 1 concha','dos cafes, una concha','2 cafes + 1 concha']){
    expect(understand(s).total).toBe(7500);
    expect(understand(s).rows.length).toBe(2);
  }
  expect(understand('cóbrale setenta y cinco pesos').total).toBe(7500);
  expect(understand('cobrar $10.75').total).toBe(1075);
  expect(understand('pan de masa madre').total).toBe(7800);
  expect(cents('0.01')).toBe(1);
});
test('un pedido incierto o incompleto nunca se cobra parcialmente',()=>{
  for(const s of ['un café y algo más','-10','1,000.00','1.234','0','0.00','dos cafés y','cobra 100 cafés','dos cafés y otra cosa','no cobres dos cafés','dos cafés, cancela','un café'+' '.repeat(200)+'y un té'])
    expect(understand(s).total).toBeUndefined();
});
test('consultas y ayuda local no preparan cobros',()=>{
  for(const [q,i] of [['¿Cuánto vendí hoy?','ventas'],['el último recibo','ultimo'],['cuánto cuesta un café','menu'],['cómo cobro sin contacto','nfc'],['cómo cobro con qr','qr']])
    expect(understand(q).intent).toBe(i);
});
const req=(url,method='GET')=>demo(new Request('https://demo.test'+url,{method,headers:{'x-practica':'1'}}));
test('aislamiento de la práctica y enlace idempotente',async()=>{
  for(const path of ['/v1/orders','/v1/capabilities','/servidor.js','/.env','/android/Caja.java'])expect(req(path).status).toBe(404);
  expect(req('/practica/nueva/0','POST').status).toBe(429);
  const {id}=await req('/practica/nueva/7500','POST').json();
  expect((await req('/practica/'+id).json()).paid).toBe(false);
  const paid=await req('/practica/'+id,'POST').json();
  expect(paid.total).toBe(7500);
  expect(paid.paid).toBe(true);
  expect(await req('/practica/'+id,'POST').json()).toEqual(paid);
});
