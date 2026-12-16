import {test,expect} from 'bun:test';
import {initial,menu,snapshot,receive,adopt,advance,command,changeItem} from './negocio.js';
import {understand} from './codia.js';
const order={id:'sim_'+'1'.repeat(32),qty:[2,1,0,0,0,0],rev:1};

test('El vendedor calcula el pedido y los reintentos conservan el folio',()=>{
  const s=initial();
  const one=receive(s,{...order,paid:true,total:1,step:3});
  expect(one.total).toBe(7500);
  expect(one.step).toBe(0);
  expect(one.paid).toBeUndefined();
  expect(receive(s,order)).toBe(one);
  expect(s.orders.length).toBe(1);
  expect(snapshot(s).orders).toBeUndefined();
  expect(snapshot(s).items[0].aliases).toBeUndefined();
  advance(s,one.id,0);
  expect(()=>advance(s,one.id,0)).toThrow();
  advance(s,one.id,1);
  advance(s,one.id,2);
  expect(()=>advance(s,one.id,3)).toThrow();
  expect(one.paid).toBeUndefined();
});
test('Menú vencido, cantidades inválidas y confirmación de cambios',()=>{
  const s=initial();
  for(const qty of [[],null,[-1,1,0,0,0,0],[21,1,0,0,0,0],[0,0,0,0,0,0],[1.1,1,0,0,0,0],['1',1,0,0,0,0]])
    expect(()=>receive(s,{...order,qty})).toThrow();
  const cmd=command(s,'Se acabaron las conchas');
  expect(cmd.available).toBe(false);
  expect(understand('dos cafés y una concha',menu(s)).total).toBe(7500);
  changeItem(s,cmd.i,'Concha','15',cmd.available,'concha');
  expect(()=>receive(s,order)).toThrow();
  expect(understand('dos cafés y una concha',menu(s)).total).toBeUndefined();
  expect(snapshot(s).items.length).toBe(5);
  expect(command(s,'Ya hay conchas').available).toBe(true);
  expect(s.orders.length).toBe(0);
});
test('Un catálogo alimenta el dictado y el menú sin cambiar pedidos anteriores',()=>{
  const s=initial(),prior=receive(s,order);
  changeItem(s,0,'Café','31,75',true,'cafe');
  changeItem(s,6,'Tamal','22',true,'item');
  expect(understand('un café y dos tamales',menu(s)).total).toBe(7575);
  expect(prior.total).toBe(7500);
  expect(()=>changeItem(s,7,'cafe','1',true,'item')).toThrow();
  expect(()=>changeItem(s,7,'<b>','1',true,'item')).toThrow();
  expect(()=>changeItem(s,7,'té','-2',true,'item')).toThrow();
  advance(s,prior.id,0,true);
  expect(prior.step).toBe(4);
  expect(()=>advance(s,prior.id,4)).toThrow();
});
test('Límite de pedidos pendientes con cancelación y reintento',()=>{
  const s=initial();
  for(let i=0;i<30;i++)receive(s,{...order,id:'sim_'+String(i).padStart(32,'0')});
  expect(()=>receive(s,order)).toThrow();
  advance(s,s.orders[0].id,0,true);
  expect(receive(s,order).step).toBe(0);
});

test('Los pedidos del enlace permanente conservan su folio y no se duplican',()=>{
  const s=initial();
  const kept={id:'sim_'+'a'.repeat(32),number:10001,rows:[{name:'Café',qty:2,amount:6000},{name:'Concha',qty:1,amount:1500}],total:7500,at:5,step:2,seq:1,paid:true};
  const one=adopt(s,kept);
  expect(one).toEqual({id:'web_'+kept.id,number:10001,rows:kept.rows,total:7500,at:5,step:0});
  expect(adopt(s,{...kept,total:1})).toBe(one);
  expect(s.orders.length).toBe(1);
  expect(s.seq).toBe(0);
  expect(s.webCursor).toBe(1);
  const other={...kept,id:'sim_'+'b'.repeat(32),number:10002,seq:2};
  expect(()=>adopt(s,{...other,number:10001})).toThrow();
  expect(()=>adopt(s,{...other,total:7501})).toThrow();
  expect(()=>adopt(s,{...other,rows:[]})).toThrow();
  expect(()=>adopt(s,{...other,rows:[{name:'Café',qty:0,amount:0}],total:0})).toThrow();
  expect(()=>adopt(s,{...other,id:'x'})).toThrow();
  expect(s.orders.length).toBe(1);
  // A local order with the same client identifier cannot shadow a cloud order.
  expect(receive(s,{...order,id:other.id}).number).toBe(1);
  for(let i=0;i<28;i++)receive(s,{...order,id:'sim_'+String(i).padStart(32,'0')});
  expect(()=>adopt(s,other)).toThrow();
  expect(s.webCursor).toBe(1);
  advance(s,s.orders[0].id,0,true);
  expect(adopt(s,other).number).toBe(10002);
  expect(s.webCursor).toBe(2);
});
