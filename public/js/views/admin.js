import { api, guardar, salir, sesion } from '../api.js';
import { $, app, esc, fecha, badge } from '../utils.js';
import { enVivo } from '../socket.js';

async function usuarios(mensaje = '', lista) {
  const hash = location.hash, token = sesion.token;
  const cuentas = lista ?? await api('/admin/usuarios');
  if (location.hash !== hash || token !== sesion.token) return;
  app.innerHTML = `<div class="admin-cab"><h1>Usuarios</h1><button class="btn" id="nuevo-usuario">Agregar usuario</button></div>
  <p class="msg" role="status" ${mensaje ? '' : 'hidden'}>${esc(mensaje)}</p>
  <p class="err" id="error-usuarios" role="alert" hidden></p>
  <div class="tabla-card"><table aria-label="Usuarios registrados"><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Registro</th><th>Acciones</th></tr></thead><tbody>
  ${cuentas.map(u => `<tr><td>${esc(u.nombre)}</td><td>${esc(u.correo)}</td><td>${u.rol === 'admin' ? 'Administrador' : 'Estudiante'}</td>
    <td>${fecha(u.fecha_registro)}</td><td><div class="acciones-usuario">
    <button class="btn sec" data-editar="${u.id_usuario}" aria-label="Editar a ${esc(u.nombre)}">Editar</button>
    <button class="btn peligro" data-eliminar="${u.id_usuario}" aria-label="Eliminar a ${esc(u.nombre)}">Eliminar</button>
    </div></td></tr>`).join('')}</tbody></table></div>
  <dialog id="dialogo-usuario" aria-labelledby="titulo-usuario"><form class="form-usuario" id="form-usuario">
    <h2 id="titulo-usuario">Agregar usuario</h2>
    <label class="campo" for="nombre-usuario">Nombre completo</label><input id="nombre-usuario" name="nombre" minlength="2" maxlength="100" required autofocus>
    <label class="campo" for="correo-usuario">Correo electrónico</label><input id="correo-usuario" name="correo" type="email" maxlength="100" required>
    <label class="campo" for="rol-usuario">Rol</label><select id="rol-usuario" name="rol"><option value="estudiante">Estudiante</option><option value="admin">Administrador</option></select>
    <label class="campo" for="contrasena-usuario">Contraseña</label><input id="contrasena-usuario" name="password" type="password" minlength="6" autocomplete="new-password" aria-describedby="ayuda-contrasena">
    <p class="hint" id="ayuda-contrasena"></p><p id="error-usuario" class="err" role="alert" hidden></p>
    <div class="acciones"><button type="button" class="btn sec" id="cancelar-usuario">Cancelar</button><button type="submit" class="btn">Guardar</button></div>
  </form></dialog>`;

  const dialogo = $('#dialogo-usuario'), formulario = $('#form-usuario');
  const error = $('#error-usuario'), errorLista = $('#error-usuarios');
  const guardarUsuario = formulario.querySelector('[type="submit"]');
  let cuenta = null;

  function abrir(usuario = null) {
    cuenta = usuario;
    formulario.reset();
    formulario.elements.nombre.value = cuenta?.nombre || '';
    formulario.elements.correo.value = cuenta?.correo || '';
    formulario.elements.rol.value = cuenta?.rol || 'estudiante';
    formulario.elements.password.required = !cuenta;
    $('#titulo-usuario').textContent = cuenta ? 'Editar usuario' : 'Agregar usuario';
    $('#ayuda-contrasena').textContent = cuenta ? 'Déjala vacía para conservar la contraseña actual.' : 'Usa al menos 6 caracteres.';
    error.hidden = true;
    dialogo.showModal();
  }

  $('#nuevo-usuario').onclick = () => abrir();
  $('#cancelar-usuario').onclick = () => dialogo.close();
  app.querySelectorAll('[data-editar]').forEach(boton => {
    boton.onclick = () => abrir(cuentas.find(u => u.id_usuario === Number(boton.dataset.editar)));
  });

  formulario.onsubmit = async e => {
    e.preventDefault();
    if (guardarUsuario.disabled) return;
    const id = cuenta?.id_usuario;
    guardarUsuario.disabled = true;
    error.hidden = true;
    try {
      const u = await api(id ? `/admin/usuarios/${id}` : '/admin/usuarios', {
        method: id ? 'PATCH' : 'POST', body: Object.fromEntries(new FormData(formulario))
      });
      if (token !== sesion.token) return;
      if (u.id_usuario === sesion.user?.id) {
        guardar(sesion.token, { id: u.id_usuario, nombre: u.nombre, correo: u.correo, rol: u.rol });
        if (u.rol !== 'admin') { location.hash = '#/'; return; }
      }
      if (dialogo.isConnected) dialogo.close();
      const actualizadas = id ? cuentas.map(c => c.id_usuario === id ? u : c) : [u, ...cuentas];
      if (location.hash === hash) await usuarios(id ? 'Usuario actualizado.' : 'Usuario agregado.', actualizadas);
    } catch (x) {
      error.textContent = x.message;
      error.hidden = false;
    } finally {
      guardarUsuario.disabled = false;
    }
  };

  app.querySelectorAll('[data-eliminar]').forEach(boton => {
    boton.onclick = async () => {
      const u = cuentas.find(c => c.id_usuario === Number(boton.dataset.eliminar));
      if (!confirm(`¿Eliminar la cuenta de ${u.nombre}? Se borrarán sus publicaciones, solicitudes y mensajes.`)) return;
      boton.disabled = true;
      errorLista.hidden = true;
      try {
        await api(`/admin/usuarios/${u.id_usuario}`, { method: 'DELETE' });
        if (token !== sesion.token) return;
        if (u.id_usuario === sesion.user?.id) salir();
        else if (location.hash === hash) await usuarios('Usuario eliminado.', cuentas.filter(c => c.id_usuario !== u.id_usuario));
      } catch (x) {
        errorLista.textContent = x.message;
        errorLista.hidden = false;
      } finally {
        boton.disabled = false;
      }
    };
  });
}

export async function admin(sub = '') {
  if (sesion.user.rol !== 'admin') { app.innerHTML = '<p class="err">Solo administradores.</p>'; return; }
  if (sub === 'usuarios') return usuarios();
  const hash = location.hash;
  // En vivo: el panel se repinta cuando hay publicaciones nuevas, cambios o eliminaciones
  ['objeto:nuevo', 'objeto:cambio', 'objeto:eliminado', 'reconectado'].forEach(ev => enVivo(ev, () => admin(sub)));
  const d = await api('/admin/resumen'), r = d.resumen;
  if (location.hash !== hash) return; // la persona ya cambió de pantalla
  const tablaObjetos = (titulo, lista) => `<div class="tabla-card"><h2>${titulo}</h2><table><tr><th>Objeto</th><th>Tipo</th><th>Usuario</th><th>Estado</th><th>Acción</th></tr>
    ${lista.map(o => `<tr><td>${esc(o.nombre_objeto)}</td><td>${o.tipo}</td><td>${esc(o.autor)}</td><td>${badge(o)}</td><td><a href="#/objeto/${o.id_objeto}">Revisar</a></td></tr>`).join('')}</table></div>`;

  if (sub === 'publicaciones') {
    app.innerHTML = `<h1>Publicaciones</h1><p class="sub">Todas las publicaciones. Entra a Revisar para moderar.</p>${tablaObjetos('Publicaciones', d.objetos)}`;
  } else {
    app.innerHTML = `<h1>Panel de administración</h1><p class="sub">Supervisa publicaciones, usuarios y solicitudes.</p>
    <div class="metricas"><div class="m b"><span>Usuarios</span><b>${r.usuarios}</b></div><div class="m b"><span>Reportes activos</span><b>${r.activos}</b></div>
    <div class="m b"><span>Objetos recuperados</span><b>${r.recuperados}</b></div><div class="m b"><span>Solicitudes</span><b>${r.solicitudes}</b></div></div>
    ${tablaObjetos('Publicaciones recientes', d.objetos.slice(0, 5))}`;
  }
}
