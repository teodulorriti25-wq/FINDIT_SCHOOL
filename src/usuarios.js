const normalizarCorreo = correo => typeof correo === 'string' ? correo.trim().toLowerCase() : '';
const correoValido = correo => correo.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo);

module.exports = { normalizarCorreo, correoValido };
