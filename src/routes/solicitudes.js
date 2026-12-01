const router = require('express').Router();
const db = require('../db'), { emitir } = require('../realtime');
const { h, auth, idNumerico } = require('../middleware');
router.param('id', idNumerico);

const SOL = `SELECT s.*, o.nombre_objeto, o.id_usuario AS id_dueno, u.nombre AS solicitante,
  (SELECT contenido FROM mensajes m WHERE m.id_solicitud=s.id_solicitud ORDER BY m.id_mensaje DESC LIMIT 1) AS ultimo FROM solicitudes s
  JOIN objetos o ON o.id_objeto=s.id_objeto JOIN usuarios u ON u.id_usuario=s.id_usuario`;

async function guardarAviso(tx, destinatario, id_solicitud, evento, datos) {
  const aviso = await tx.one(`INSERT INTO notificaciones (id_destinatario, id_solicitud, evento, datos)
    VALUES (?,?,?,?) RETURNING id_notificacion`, [destinatario, id_solicitud, evento, datos]);
  return { ...datos, id_solicitud, ...aviso };
}

router.get('/notificaciones', auth, h(async (req, res) => {
  const avisos = await db.q(`SELECT id_notificacion, id_solicitud, evento, datos, creada_en FROM notificaciones
    WHERE id_destinatario=? AND leida_en IS NULL ORDER BY id_notificacion DESC`, [req.user.id]);
  res.json(avisos);
}));

router.patch('/notificaciones/leidas', auth, h(async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || !ids.every(id => Number.isInteger(id) && id > 0 && id <= 2147483647))
    return res.status(400).json({ error: 'Avisos no válidos' });
  const cambios = await db.run(`UPDATE notificaciones SET leida_en=NOW()
    WHERE id_destinatario=? AND leida_en IS NULL AND id_notificacion=ANY(?::int[])`, [req.user.id, ids]);
  if (cambios) emitir(`usuario:${req.user.id}`, 'notificaciones:leidas');
  res.json({ ok: 1 });
}));

// Devuelve la solicitud solo si el usuario es quien reclama o el dueño del objeto
const participante = async (req, res) => {
  const s = await db.one(`${SOL} WHERE s.id_solicitud=?`, [req.params.id]);
  if (!s || (s.id_usuario !== req.user.id && s.id_dueno !== req.user.id)) { res.status(403).json({ error: 'No participas en esta solicitud' }); return null; }
  return s;
};

router.post('/solicitudes', auth, h(async (req, res) => {
  const { id_objeto, mensaje_verificacion } = req.body;
  if (!/^\d+$/.test(String(id_objeto)) || Number(id_objeto) > 2147483647)
    return res.status(404).json({ error: 'Objeto inexistente' });
  const texto = typeof mensaje_verificacion === 'string' ? mensaje_verificacion.trim() : '';
  const resultado = await db.transaccion(async tx => {
    const o = await tx.one('SELECT id_usuario, estado, nombre_objeto FROM objetos WHERE id_objeto=? FOR NO KEY UPDATE', [id_objeto]);
    if (!o) return { codigo: 404, error: 'Objeto inexistente' };
    if (o.id_usuario === req.user.id) return { codigo: 400, error: 'No puedes reclamar tu propia publicación' };
    if (o.estado === 'Recuperado') return { codigo: 400, error: 'Este objeto ya fue recuperado' };
    if (texto.length < 10) return { codigo: 400, error: 'Describe algo que solo el dueño sabría (mínimo 10 caracteres)' };

    const s = await tx.one(`INSERT INTO solicitudes (id_objeto, id_usuario, mensaje_verificacion) VALUES (?,?,?)
      ON CONFLICT (id_objeto, id_usuario) DO NOTHING RETURNING id_solicitud`, [id_objeto, req.user.id, texto]);
    if (!s) return { codigo: 409, error: 'Ya enviaste una solicitud por este objeto' };
    await tx.run("UPDATE objetos SET estado='En revisión' WHERE id_objeto=? AND estado='Abierto'", [id_objeto]);
    const aviso = await guardarAviso(tx, o.id_usuario, s.id_solicitud, 'solicitud:nueva', {
      nombre_objeto: o.nombre_objeto, solicitante: req.user.nombre
    });
    return { destinatario: o.id_usuario, aviso };
  });
  if (resultado.error) return res.status(resultado.codigo).json({ error: resultado.error });
  emitir(`usuario:${resultado.destinatario}`, 'solicitud:nueva', resultado.aviso);
  emitir('general', 'objeto:cambio', { id_objeto: +id_objeto, id_usuario: resultado.destinatario });
  res.json({ id: resultado.aviso.id_solicitud });
}));
router.get('/solicitudes', auth, h(async (req, res) =>
  res.json(await db.q(`${SOL} WHERE s.id_usuario=? OR o.id_usuario=? ORDER BY s.id_solicitud DESC`, [req.user.id, req.user.id]))));
router.get('/solicitudes/:id/mensajes', auth, h(async (req, res) => {
  // Captura los avisos antes de leer el chat, para reconocer solo el contenido que se entregó.
  const avisos = await db.q(`SELECT id_notificacion FROM notificaciones
    WHERE id_destinatario=? AND id_solicitud=? AND leida_en IS NULL`, [req.user.id, req.params.id]);
  const s = await participante(req, res); if (!s) return;
  const m = await db.q('SELECT m.*, u.nombre FROM mensajes m JOIN usuarios u ON u.id_usuario=m.id_remitente WHERE m.id_solicitud=? ORDER BY m.id_mensaje', [s.id_solicitud]);
  const dueno = s.id_dueno === req.user.id;
  const solicitante = dueno ? await db.one('SELECT correo FROM usuarios WHERE id_usuario=?', [s.id_usuario]) : null;
  res.json({
    solicitud: { ...s, mensaje_verificacion: dueno ? s.mensaje_verificacion : null, correo_solicitante: solicitante?.correo || null },
    mensajes: m,
    avisos_pendientes: avisos.map(a => a.id_notificacion)
  });
}));
router.post('/solicitudes/:id/mensajes', auth, h(async (req, res) => {
  const s = await participante(req, res); if (!s) return;
  const texto = typeof req.body.contenido === 'string' ? req.body.contenido.trim() : '';
  if (!texto) return res.status(400).json({ error: 'Escribe un mensaje' });
  const otro = s.id_usuario === req.user.id ? s.id_dueno : s.id_usuario;
  const aviso = await db.transaccion(async tx => {
    await tx.run('INSERT INTO mensajes (id_solicitud,id_remitente,contenido) VALUES (?,?,?)', [s.id_solicitud, req.user.id, texto]);
    return guardarAviso(tx, otro, s.id_solicitud, 'mensaje:nuevo', {
      nombre_objeto: s.nombre_objeto, de: req.user.nombre, contenido: Array.from(texto).slice(0, 90).join('')
    });
  });
  emitir(`usuario:${otro}`, 'mensaje:nuevo', aviso);
  res.json({ ok: 1 });
}));
router.patch('/solicitudes/:id', auth, h(async (req, res) => {
  const s = await participante(req, res); if (!s) return;
  if (s.id_dueno !== req.user.id) return res.status(403).json({ error: 'Solo quien publicó el objeto decide' });
  const { estado } = req.body;
  if (!['En revisión', 'Cerrada'].includes(estado)) return res.status(400).json({ error: 'Estado no válido' });
  const aviso = await db.transaccion(async tx => {
    const cambio = await tx.run('UPDATE solicitudes SET estado=? WHERE id_solicitud=? AND estado<>?', [estado, s.id_solicitud, estado]);
    if (!cambio) return null;
    if (estado === 'Cerrada') await tx.run("UPDATE objetos SET estado='Recuperado' WHERE id_objeto=?", [s.id_objeto]);
    return guardarAviso(tx, s.id_usuario, s.id_solicitud, 'solicitud:estado', { estado, nombre_objeto: s.nombre_objeto });
  });
  if (aviso && estado === 'Cerrada') {
    emitir('general', 'objeto:cambio', { id_objeto: s.id_objeto, id_usuario: s.id_dueno });
  }
  if (aviso) emitir(`usuario:${s.id_usuario}`, 'solicitud:estado', aviso);
  res.json({ ok: 1 });
}));
module.exports = router;
