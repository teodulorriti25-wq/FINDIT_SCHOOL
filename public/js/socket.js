// Conexión en vivo con el servidor (Socket.IO) y reparto de eventos
import { guardar, salir, sesion } from './api.js';
import { cargarAvisos, describirAviso, estado, sonar, toast } from './avisos.js';

let socket = null;
const global = [];       // avisos que funcionan en cualquier pantalla: [evento, función]
const vista = new Map(); // lo que hace la pantalla abierta con cada evento (una función por evento)

const PERSONALES = ['solicitud:nueva', 'solicitud:estado', 'mensaje:nuevo'];
const EVENTOS = ['objeto:nuevo', 'objeto:cambio', 'objeto:eliminado', 'solicitudes:cambio', 'notificaciones:leidas',
  'sesion:actualizada', 'sesion:eliminada', ...PERSONALES];
const despachar = (ev, d) => { global.forEach(([e, f]) => e === ev && f(d)); vista.get(ev)?.(d); };

// Cada pantalla dice qué hacer cuando llega un evento; volver a registrar el mismo evento reemplaza la función anterior
export const enVivo = (ev, fn) => vista.set(ev, fn);
export const limpiarVista = () => { vista.clear(); estado.convAbierta = null; };

export function conectar() {
  if (socket || !sesion.token || typeof io === 'undefined') return;
  socket = io({ auth: { token: sesion.token } });
  EVENTOS.forEach(ev => socket.on(ev, d => despachar(ev, d)));
  let primera = true;
  // Si se cae la conexión y vuelve, la pantalla se refresca para recuperar lo que se perdió
  socket.on('connect', () => {
    if (primera) cargarAvisos();
    else despachar('reconectado');
    primera = false;
  });
  socket.on('connect_error', e => { if (e.message === 'sin sesión') salir(); });
  socket.on('disconnect', razon => { if (razon === 'io server disconnect' && sesion.token) salir(); });
}
export function desconectar() { socket?.disconnect(); socket = null; }
addEventListener('sesion-cerrada', desconectar);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && sesion.token) despachar('visible');
});

// ---- Avisos personales: suenan y salen como notificación en cualquier pantalla ----
const siempre = (ev, fn) => global.push([ev, fn]);

PERSONALES.forEach(evento => siempre(evento, datos => {
  cargarAvisos();
  sonar(evento === 'mensaje:nuevo' ? 'mensaje' : 'aviso');
  if (!document.hidden && estado.convAbierta === datos.id_solicitud && location.hash.startsWith('#/solicitudes')) return;
  const aviso = describirAviso(evento, datos, datos.id_solicitud);
  toast(aviso.titulo, aviso.texto, aviso.href);
}));

['notificaciones:leidas', 'objeto:eliminado', 'solicitudes:cambio', 'reconectado', 'visible']
  .forEach(evento => siempre(evento, cargarAvisos));

siempre('sesion:actualizada', usuario => {
  const anterior = sesion.user;
  if (anterior?.id !== usuario.id) return;
  if (['nombre', 'correo', 'rol'].every(campo => anterior[campo] === usuario[campo])) return;
  guardar(sesion.token, usuario);
  dispatchEvent(new Event('sesion-actualizada'));
});
siempre('sesion:eliminada', salir);
