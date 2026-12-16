const $ = id => document.getElementById(id);
const central = document.documentElement.dataset.central === 'true';
if (central) {
  $('privacy').textContent = 'Prueba por invitación. Usa un alias, un correo ficticio terminado en .test y una contraseña exclusiva. ' +
    (location.hostname === 'localhost' ? 'Esta prueba guarda los datos en la computadora.' : 'Los datos se guardan en la nube.');
}
let register = false, pending = false, activeId;
function message(text, ok = false) {
  $('message').classList.toggle('ok', ok);
  $('message').textContent = text;
}
function passwordVisible(show) {
  $('password').type = show ? 'text' : 'password';
  $('show').textContent = show ? 'Ocultar' : 'Mostrar';
}
function mode(signup) {
  register = signup;
  message('');
  $('title').textContent = register ? 'Crea tu cuenta' : 'Inicia sesión';
  $('submit').textContent = register ? 'Crear cuenta' : 'Entrar';
  $('toggle').textContent = register ? 'Ya tengo una cuenta' : 'Crear una cuenta';
  $('invite-field').hidden = !central || !signup;
  $('access').elements.namedItem('invite').disabled = !central || !signup;
  $('access').elements.namedItem('invite').value = '';
  $('name-field').hidden = $('advice').hidden = !register;
  $('access').elements.namedItem('name').disabled = !register;
  $('password').autocomplete = register ? 'new-password' : 'current-password';
  $('password').value = '';
  passwordVisible(false);
}
let expires;
function clearCode() {
  clearTimeout(expires);
  $('pair').hidden = true;
  $('pair').textContent = '';
}
function show(user) {
  clearCode();
  activeId = user?.id;
  $('loading').hidden = true;
  $('guest').hidden = !!user;
  $('profile').hidden = !user;
  $('access').reset();
  mode(false);
  $('email').textContent = user?.email || '';
  $('method').textContent = user?.method === 'google' ? 'Acceso con Google' : 'Acceso con contraseña · Correo sin verificar';
  $('rename').elements.namedItem('name').value = user?.name || '';
}
async function request(path, body) {
  const r = await fetch('/auth/' + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {});
  const data = await r.json();
  if (!r.ok) {
    if (r.status === 401 && !$('profile').hidden) show(null);
    throw Error(data?.error || 'No pudimos completar la solicitud.');
  }
  return data;
}
async function run(fn) {
  if (pending) return;
  pending = true;
  message('');
  document.querySelector('.account').inert = true;
  try { await fn(); }
  catch (error) { message(error instanceof TypeError ? 'Se perdió la conexión. Vuelve a intentarlo.' : error.message); }
  finally { pending = false; document.querySelector('.account').inert = false; }
}
async function refresh() {
  const { user, google, phone } = await request('me');
  show(user);
  $('phone').hidden = !phone;
  $('google').disabled = !google;
  $('google-note').textContent = google ? 'Solo usamos tu identidad y dirección de correo. No leemos tus mensajes.' : 'Google aún no está configurado en esta prueba.';
}
$('phone').onclick = () => run(async () => {
  clearCode();
  const { code } = await request('phone', { id: activeId });
  $('pair').hidden = false;
  $('pair').textContent = 'En ISyMarket → Cuenta → Vincular con la web, escribe ' +
    code.slice(0, 4) + ' ' + code.slice(4) + '. Solo sirve una vez durante 2 minutos. No lo compartas.';
  expires = setTimeout(clearCode, 120000);
});
window.addEventListener('pagehide', clearCode);
$('show').onclick = () => passwordVisible($('password').type === 'password');
$('toggle').onclick = () => mode(!register);
$('access').onsubmit = event => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  run(async () => {
    await request(register ? 'register' : 'login', body);
    $('password').value = '';
    await refresh();
    if (!activeId) message('Activa las cookies en este navegador y vuelve a entrar.');
  });
};
$('rename').onsubmit = event => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  run(async () => {
    show((await request('name', { ...body, id: activeId })).user);
    message('Nombre guardado en tu cuenta.', true);
  });
};
for (const action of ['logout','logout-all']) {
  $(action).onclick = () => run(async () => {
    await request(action, {});
    show(null);
    message(action === 'logout' ? 'Sesión cerrada.' : 'Cerraste todas tus sesiones.', true);
  });
}
$('google').onclick = () => run(async () => {
  const { url } = await request('google', {});
  location.assign(url);
});
window.addEventListener('pageshow', event => { if (event.persisted) run(refresh); });
run(async () => {
  await refresh();
  if (location.search === '?error=google') {
    history.replaceState(null, '', '/');
    message('No se pudo iniciar sesión con Google. Si ya tienes cuenta, usa tu método original.');
  }
});

if (central) {
  $('business').hidden = false;
  $('business-note').textContent = 'Puedes consultar aquí la copia privada que autorices desde el iPhone. Las ventas siguen en tu dispositivo.';
  const dialog = $('backup');
  let generation = 0;
  function closeCopy() {
    generation++;
    $('copy-view').replaceChildren();
    if (dialog.open) dialog.close();
  }
  async function openCopy() {
    const id = activeId;
    if (!id) return;
    const current = ++generation;
    $('copy-view').textContent = 'Consultando la última copia…';
    if (!dialog.open) dialog.showModal();
    try {
      const [{ copyView }, data] = await Promise.all([import('/movil/respaldo.js'), request('shop',{id})]);
      if (current === generation && id === activeId) $('copy-view').innerHTML = copyView(data,true);
    } catch (e) {
      if (current !== generation) return;
      if (!activeId) closeCopy();
      else $('copy-view').textContent = 'No pudimos consultar la copia. Actualiza para reintentar.';
    }
  }
  $('business').onclick = $('refresh-copy').onclick = openCopy;
  $('close-copy').onclick = closeCopy;
  dialog.addEventListener('cancel',closeCopy);
  window.addEventListener('pagehide',closeCopy);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) closeCopy(); });
}
