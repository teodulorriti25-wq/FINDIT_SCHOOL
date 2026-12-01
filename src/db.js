const { Pool, types } = require('pg');
types.setTypeParser(1082, v => v); // DATE llega como texto "2026-11-09", sin cambios por zona horaria

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
  max: 5 // el pooler gratuito de Supabase tiene pocas conexiones
});
// Las consultas se escriben con ? y aquí se convierten al formato $1, $2 de Postgres
const num = sql => { let i = 0; return sql.replace(/\?/g, () => '$' + (++i)); };

const consultas = conexion => ({
  q: async (sql, p = []) => (await conexion.query(num(sql), p)).rows,
  one: async (sql, p = []) => (await conexion.query(num(sql), p)).rows[0],
  run: async (sql, p = []) => (await conexion.query(num(sql), p)).rowCount
});

module.exports = {
  ...consultas(pool),
  async transaccion(fn) {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const resultado = await fn(consultas(cliente));
      await cliente.query('COMMIT');
      return resultado;
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw error;
    } finally {
      cliente.release();
    }
  }
};
