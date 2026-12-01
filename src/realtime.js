// Actualización en vivo con Socket.IO.
// Cada persona entra a dos salas: "general" (novedades de publicaciones) y "usuario:<id>" (avisos solo para ella).
// Los clientes solo escuchan: el servidor es quien emite, después de guardar en la base de datos.
const { Server } = require('socket.io');
const { usuarioActivo } = require('./middleware');

let io = null;

exports.iniciar = servidor => {
  io = new Server(servidor);
  // Solo se conecta quien trae una sesión válida (el mismo JWT del resto de la API)
  io.use(async (socket, next) => {
    try {
      socket.data.user = await usuarioActivo(socket.handshake.auth?.token || '');
      next(socket.data.user ? undefined : new Error('sin sesión'));
    } catch { next(new Error('servicio no disponible')); }
  });
  io.on('connection', socket => {
    socket.join('general');
    socket.join('usuario:' + socket.data.user.id);
    socket.emit('sesion:actualizada', socket.data.user);
  });
};

exports.emitir = (sala, evento, datos) => { if (io) io.to(sala).emit(evento, datos); };

exports.cerrarSesion = id => {
  const sala = `usuario:${id}`;
  io?.to(sala).emit('sesion:eliminada');
  io?.in(sala).disconnectSockets(true);
};
