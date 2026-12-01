// Sesión del usuario y llamadas a la API
export const sesion = { token: localStorage.t || '', user: JSON.parse(localStorage.u || 'null') };

export function guardar(token, user) {
  if (sesion.token && sesion.token !== token) window.dispatchEvent(new Event('sesion-cerrada'));
  sesion.token = token; sesion.user = user;
  localStorage.t = token; localStorage.u = JSON.stringify(user);
}
export function salir() {
  sesion.token = ''; sesion.user = null;
  const sonido = localStorage.sonido; // el ajuste de sonido sobrevive al cierre de sesión
  localStorage.clear();
  if (sonido) localStorage.sonido = sonido;
  window.dispatchEvent(new Event('sesion-cerrada')); // socket.js cierra la conexión en vivo
  location.hash = '#/login';
}
export async function api(url, o = {}) {
  const token = sesion.token;
  const esForm = o.body instanceof FormData;
  const r = await fetch('/api' + url, {
    ...o,
    headers: { ...(esForm ? {} : { 'Content-Type': 'application/json' }), ...(token && { Authorization: 'Bearer ' + token }) },
    body: o.body && !esForm ? JSON.stringify(o.body) : o.body
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && token && token === sesion.token) salir();
    throw new Error(d.error || 'Algo salió mal');
  }
  return d;
}
