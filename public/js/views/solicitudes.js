import { api, sesion } from '../api.js';
import { $, app, esc } from '../utils.js';
import { enVivo } from '../socket.js';
import { cargarAvisos, estado, marcarAvisosLeidos } from '../avisos.js';

let consulta = 0;
const etiqueta = s => s.estado === 'Cerrada' ? '<span class="pill ok">Resuelto</span>' : '<span class="pill rev">En curso</span>';

export async function solicitudes(id, vivo = false) {
  const turno = ++consulta, hash = location.hash, token = sesion.token;
  const refrescar = () => solicitudes(id, true).catch(() => {});
  ['solicitud:nueva', 'solicitud:estado', 'mensaje:nuevo', 'solicitudes:cambio', 'objeto:eliminado', 'reconectado', 'visible']
    .forEach(ev => enVivo(ev, refrescar));

  const l = await api('/solicitudes');
  if (turno !== consulta || location.hash !== hash || token !== sesion.token) return;
  const seleccion = id ? l.find(s => s.id_solicitud === Number(id)) :
    l.find(s => s.id_solicitud === estado.convAbierta) ?? l[0];
  const sel = seleccion?.id_solicitud;
  const d = seleccion ? await api(`/solicitudes/${sel}/mensajes`) : null;
  if (turno !== consulta || location.hash !== hash || token !== sesion.token) return;

  const previo = vivo && estado.convAbierta === sel ? $('.envio-msg input') : null;
  const borrador = previo?.value || '', enfocado = previo && document.activeElement === previo;
  estado.convAbierta = sel ?? null;
  app.innerHTML = '<h1>Solicitudes y mensajes</h1><p class="sub">Comunícate para facilitar la recuperación de objetos.</p><div id="w"></div>';
  if (!l.length) { $('#w').innerHTML = '<p class="sub">No tienes solicitudes todavía. Encuentra un objeto tuyo en <a href="#/explorar">Explorar</a> y pide contacto.</p>'; return; }
  $('#w').innerHTML = `<div class="chat-wrap"><div class="tarjeta">${l.map(s => `<a class="conv ${sel === s.id_solicitud ? 'on' : ''}" href="#/solicitudes/${s.id_solicitud}" ${sel === s.id_solicitud ? 'aria-current="page"' : ''}>
    <span><b>${esc(s.nombre_objeto)}</b><small>${esc(s.ultimo || 'Solicitud enviada')}</small></span>${etiqueta(s)}</a>`).join('')}</div>
    <div class="tarjeta" id="c"></div></div>`;
  const chat = $('#c');
  if (!d) {
    chat.textContent = 'Esta conversación ya no está disponible.';
    return;
  }

  const yo = sesion.user.id, s = d.solicitud, dueno = s.id_dueno === yo;
  const fechaSolicitud = new Date(s.fecha_solicitud).toLocaleDateString('es-MX', { dateStyle: 'medium' });
  chat.innerHTML = `<div class="chat-cab"><div><h2>${esc(s.nombre_objeto)}</h2><p>Conversación sobre la recuperación del objeto.</p></div>${etiqueta(s)}</div>
  ${dueno ? `<div class="verif"><dl class="datos-solicitante"><dt>Solicitante</dt><dd>${esc(s.solicitante)}</dd>
    ${s.correo_solicitante ? `<dt>Correo</dt><dd>${esc(s.correo_solicitante)}</dd>` : ''}
    <dt>Fecha de solicitud</dt><dd>${esc(fechaSolicitud)}</dd></dl><b>Verificación de propiedad</b><p>${esc(s.mensaje_verificacion)}</p>
    ${s.estado !== 'Cerrada' ? '<div class="acciones"><button class="btn sec" data-estado="En revisión">Marcar en revisión</button><button class="btn" data-estado="Cerrada">Confirmar entrega</button></div>' : ''}</div>` : ''}
  <div class="msgs">${d.mensajes.map(m => `<div class="b ${m.id_remitente === yo ? 'yo' : ''}"><small>${esc(m.nombre)}</small>${esc(m.contenido)}</div>`).join('') || '<p class="hint">Aún no hay mensajes.</p>'}</div>
  ${s.estado !== 'Cerrada' ? `<form class="envio-msg" id="m"><input placeholder="Escribe un mensaje..." required aria-label="Mensaje"><button class="btn">Enviar</button></form>
    <div class="aviso">Por tu seguridad, evita compartir información personal sensible en los mensajes.</div>` : '<p class="msg" style="padding:0 .6rem">Entrega confirmada.</p>'}
  <p class="err" id="error-chat" role="alert" hidden></p>`;
  const msgs = chat.querySelector('.msgs'); msgs.scrollTop = msgs.scrollHeight;
  if (!document.hidden) marcarAvisosLeidos(d.avisos_pendientes).catch(cargarAvisos);

  const error = $('#error-chat');
  async function enviar(peticion) {
    error.hidden = true;
    try {
      await peticion();
      if (location.hash === hash) await solicitudes(id);
    } catch (e) {
      error.hidden = false;
      error.textContent = e.message;
    }
  }

  chat.querySelectorAll('[data-estado]').forEach(b => b.onclick = () => {
    if (b.dataset.estado === 'Cerrada' && !confirm('¿Ya verificaste que es suyo y se entregó el objeto?')) return;
    return enviar(() => api(`/solicitudes/${sel}`, { method: 'PATCH', body: { estado: b.dataset.estado } }));
  });
  const f = $('#m');
  if (f) {
    const campo = f.querySelector('input');
    if (borrador) campo.value = borrador;   // lo que se estaba escribiendo no se pierde
    if (enfocado) campo.focus();
    f.onsubmit = e => {
      e.preventDefault();
      return enviar(() => api(`/solicitudes/${sel}/mensajes`, { method: 'POST', body: { contenido: campo.value } }));
    };
  }
}
