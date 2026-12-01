// Avisos en vivo: sonido, notificaciones emergentes y contador de pendientes
import { api, sesion } from './api.js';

export const estado = { convAbierta: null, avisos: null, errorAvisos: false, resumenAlEntrar: false };

let ctx = null, consulta = 0;

// Los navegadores solo dejan sonar audio después de que la persona toca la página;
// por eso el audio se prepara en el primer clic o tecla.
function contexto() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
addEventListener('pointerdown', contexto, { once: true });
addEventListener('keydown', contexto, { once: true });

export const sonidoActivo = () => localStorage.sonido !== 'off';
export function alternarSonido() {
  localStorage.sonido = sonidoActivo() ? 'off' : 'on';
  if (sonidoActivo()) sonar('aviso'); // al activarlo suena una vez para comprobar
  return sonidoActivo();
}

// Sonido generado con Web Audio (no hay archivos de audio): dos notas para avisos y una para mensajes
export function sonar(tipo = 'aviso') {
  if (!sonidoActivo()) return;
  const c = contexto();
  if (!c) return;
  const notas = tipo === 'mensaje' ? [740] : [880, 1175];
  const t0 = c.currentTime;
  notas.forEach((hz, i) => {
    const t = t0 + i * 0.14, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(c.destination);
    o.start(t); o.stop(t + 0.4);
  });
}

// Notificación emergente: se cierra sola a los 7 segundos o al tocarla
export function toast(titulo, texto, href) {
  const caja = document.querySelector('#toasts');
  if (!caja) return;
  const a = document.createElement(href ? 'a' : 'div');
  a.className = 'toast';
  if (href) a.href = href;
  const b = document.createElement('b'); b.textContent = titulo;
  const p = document.createElement('span'); p.textContent = texto;
  a.append(b, p);
  const quitar = () => a.remove();
  a.addEventListener('click', quitar);
  caja.append(a);
  while (caja.children.length > 3) caja.firstChild.remove();
  setTimeout(quitar, 7000);
}

export function describirAviso(evento, datos, idSolicitud) {
  const href = `#/solicitudes/${idSolicitud}`;
  if (evento === 'mensaje:nuevo') {
    return { titulo: `${datos.de} te escribió sobre ${datos.nombre_objeto}`, texto: datos.contenido, href };
  }
  if (evento === 'solicitud:nueva') {
    return { titulo: `Nueva solicitud por ${datos.nombre_objeto}`, texto: `${datos.solicitante} solicitó contacto.`, href };
  }
  return { titulo: datos.estado === 'Cerrada' ? 'Entrega confirmada' : 'Solicitud en revisión', texto: datos.nombre_objeto, href };
}

export function pintarBadge() {
  const sinLeer = estado.avisos?.length || 0;
  const b = document.querySelector('#b-sol');
  if (b) { b.textContent = sinLeer; b.hidden = !sinLeer; }
  document.title = sinLeer ? `(${sinLeer}) FindIt School` : 'FindIt School';
}

function avisosCambiaron() {
  pintarBadge();
  dispatchEvent(new Event('avisos-cambio'));
}

export async function cargarAvisos() {
  const token = sesion.token;
  if (!token) return;
  const turno = ++consulta;
  const avisos = await api('/notificaciones').catch(() => null);
  if (token !== sesion.token || turno !== consulta) return;

  estado.errorAvisos = avisos === null;
  if (avisos) {
    estado.avisos = avisos;
    if (estado.resumenAlEntrar && avisos.length) {
      const texto = avisos.length === 1 ? 'Tienes un aviso sin leer.' : `Tienes ${avisos.length} avisos sin leer.`;
      toast('Notificaciones pendientes', texto, '#/');
    }
    estado.resumenAlEntrar = false;
  }
  avisosCambiaron();
}

export async function marcarAvisosLeidos(ids) {
  if (!ids.length) return;
  await api('/notificaciones/leidas', { method: 'PATCH', body: { ids } });
  await cargarAvisos();
}

addEventListener('sesion-cerrada', () => {
  consulta++;
  Object.assign(estado, { convAbierta: null, avisos: null, errorAvisos: false, resumenAlEntrar: false });
  document.querySelector('#toasts')?.replaceChildren();
  avisosCambiaron();
});
