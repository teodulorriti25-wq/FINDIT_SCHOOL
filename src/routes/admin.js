const router = require('express').Router();
const bcrypt = require('bcryptjs');
const db = require('../db'), SEL = require('./objetos').SEL, { emitir, cerrarSesion } = require('../realtime');
const { h, auth, soloAdmin, idNumerico } = require('../middleware');
const { normalizarCorreo, correoValido } = require('../usuarios');
router.param('id', idNumerico);

const CAMPOS = 'id_usuario, nombre, correo, rol, fecha_registro';

function datosCuenta(entrada, actual) {
  const { nombre: nombreIngresado = actual?.nombre, correo: correoIngresado = actual?.correo,
    rol = actual?.rol ?? 'estudiante', password = '' } = entrada;
  const nombre = typeof nombreIngresado === 'string' ? nombreIngresado.trim() : '';
  const correo = normalizarCorreo(correoIngresado);
  if (nombre.length < 2 || nombre.length > 100) return { error: 'Escribe un nombre de 2 a 100 caracteres' };
  if (!correoValido(correo)) return { error: 'Escribe un correo válido' };
  if (!['admin', 'estudiante'].includes(rol)) return { error: 'Elige un rol válido' };
  const requiereContrasena = !actual || password !== '';
  if (typeof password !== 'string' || (requiereContrasena && password.length < 6))
    return { error: 'La contraseña debe tener al menos 6 caracteres' };
  return { nombre, correo, rol, password };
}

async function cuentaParaCambiar(tx, admin, id) {
  // Serializa los cambios de rol y las bajas para conservar al menos un administrador.
  const admins = await tx.q("SELECT id_usuario FROM usuarios WHERE rol='admin' ORDER BY id_usuario FOR UPDATE");
  if (!admins.some(u => u.id_usuario === admin)) return { codigo: 403, error: 'Solo administradores' };
  const usuario = await tx.one(`SELECT ${CAMPOS} FROM usuarios WHERE id_usuario=? FOR UPDATE`, [id]);
  if (!usuario) return { codigo: 404, error: 'No encontramos esa cuenta' };
  return { usuario, ultimoAdmin: usuario.rol === 'admin' && admins.length === 1 };
}

router.get('/admin/resumen', auth, soloAdmin, h(async (req, res) => {
  const resumen = await db.one(`SELECT (SELECT COUNT(*) FROM usuarios)::int AS usuarios,
    (SELECT COUNT(*) FROM objetos WHERE estado<>'Recuperado')::int AS activos,
    (SELECT COUNT(*) FROM objetos WHERE estado='Recuperado')::int AS recuperados,
    (SELECT COUNT(*) FROM solicitudes)::int AS solicitudes`);
  const objetos = await db.q(`${SEL} ORDER BY o.id_objeto DESC LIMIT 50`);
  const usuarios = await db.q(`SELECT ${CAMPOS} FROM usuarios ORDER BY id_usuario DESC LIMIT 50`);
  res.json({ resumen, objetos, usuarios });
}));

router.get('/admin/usuarios', auth, soloAdmin, h(async (req, res) => {
  res.json(await db.q(`SELECT ${CAMPOS} FROM usuarios ORDER BY id_usuario DESC`));
}));

router.post('/admin/usuarios', auth, soloAdmin, h(async (req, res) => {
  const datos = datosCuenta(req.body);
  if (datos.error) return res.status(400).json({ error: datos.error });
  const hash = await bcrypt.hash(datos.password, 10);
  const resultado = await db.transaccion(async tx => {
    const admin = await tx.one("SELECT 1 FROM usuarios WHERE id_usuario=? AND rol='admin' FOR UPDATE", [req.user.id]);
    if (!admin) return { codigo: 403, error: 'Solo administradores' };
    const usuario = await tx.one(`INSERT INTO usuarios (nombre,correo,contrasena_hash,rol) VALUES (?,?,?,?)
      ON CONFLICT (correo) DO NOTHING RETURNING ${CAMPOS}`, [datos.nombre, datos.correo, hash, datos.rol]);
    return usuario ? { usuario } : { codigo: 409, error: 'Ese correo ya tiene una cuenta' };
  });
  if (resultado.error) return res.status(resultado.codigo).json({ error: resultado.error });
  res.status(201).json(resultado.usuario);
}));

router.patch('/admin/usuarios/:id', auth, soloAdmin, h(async (req, res) => {
  try {
    const resultado = await db.transaccion(async tx => {
      const cuenta = await cuentaParaCambiar(tx, req.user.id, req.params.id);
      if (cuenta.error) return cuenta;
      const datos = datosCuenta(req.body, cuenta.usuario);
      if (datos.error) return { codigo: 400, error: datos.error };
      if (cuenta.ultimoAdmin && datos.rol !== 'admin')
        return { codigo: 409, error: 'Debe quedar al menos un administrador' };
      const hash = datos.password ? await bcrypt.hash(datos.password, 10) : null;
      const usuario = await tx.one(`UPDATE usuarios SET nombre=?, correo=?, rol=?, contrasena_hash=COALESCE(?,contrasena_hash)
        WHERE id_usuario=? RETURNING ${CAMPOS}`, [datos.nombre, datos.correo, datos.rol, hash, req.params.id]);
      return { usuario };
    });
    if (resultado.error) return res.status(resultado.codigo).json({ error: resultado.error });
    const { id_usuario: id, nombre, correo, rol } = resultado.usuario;
    emitir(`usuario:${id}`, 'sesion:actualizada', { id, nombre, correo, rol });
    res.json(resultado.usuario);
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Ese correo ya tiene una cuenta' });
    throw error;
  }
}));

router.delete('/admin/usuarios/:id', auth, soloAdmin, h(async (req, res) => {
  const resultado = await db.transaccion(async tx => {
    const cuenta = await cuentaParaCambiar(tx, req.user.id, req.params.id);
    if (cuenta.error) return cuenta;
    if (cuenta.ultimoAdmin) return { codigo: 409, error: 'Debe quedar al menos un administrador' };
    const id = cuenta.usuario.id_usuario;
    const objetosEliminados = await tx.q('SELECT id_objeto FROM objetos WHERE id_usuario=?', [id]);
    const solicitudes = await tx.q('SELECT id_objeto FROM solicitudes WHERE id_usuario=?', [id]);
    await tx.run('DELETE FROM usuarios WHERE id_usuario=?', [id]);
    const objetosAbiertos = await tx.q(`UPDATE objetos SET estado='Abierto'
      WHERE id_objeto=ANY(?::int[]) AND estado='En revisión'
        AND NOT EXISTS (SELECT 1 FROM solicitudes s WHERE s.id_objeto=objetos.id_objeto)
      RETURNING id_objeto,id_usuario`, [solicitudes.map(s => s.id_objeto)]);
    return { id, objetosEliminados, objetosAbiertos };
  });
  if (resultado.error) return res.status(resultado.codigo).json({ error: resultado.error });
  cerrarSesion(resultado.id);
  resultado.objetosEliminados.forEach(o => emitir('general', 'objeto:eliminado', o));
  resultado.objetosAbiertos.forEach(o => emitir('general', 'objeto:cambio', o));
  emitir('general', 'solicitudes:cambio');
  res.json({ ok: 1 });
}));

router.delete('/admin/objetos/:id', auth, soloAdmin, h(async (req, res) => {
  await db.run('DELETE FROM objetos WHERE id_objeto=?', [req.params.id]);
  emitir('general', 'objeto:eliminado', { id_objeto: +req.params.id });
  res.json({ ok: 1 });
}));
module.exports = router;
