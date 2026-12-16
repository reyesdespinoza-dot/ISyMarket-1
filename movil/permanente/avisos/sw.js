self.addEventListener('push',event=>{
  let number;
  try{number=event.data.json().number}catch{}
  const order=Number.isSafeInteger(number)&&number>10000;
  event.waitUntil(self.registration.showNotification(order?'Nuevo pedido #'+number:'Avisos activados',{
    body:order?'Horno de Miga · Pedido de práctica. Abre ISyMarket para revisarlo.':'Recibirás avisos de Horno de Miga en este dispositivo.',
    icon:'./icon-192.png',tag:order?'pedido-'+number:'alta'
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil(clients.openWindow('/avisos/?pedidos=1'));
});
