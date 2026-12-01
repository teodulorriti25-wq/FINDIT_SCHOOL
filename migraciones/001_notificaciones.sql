-- Ejecutar en Supabase al actualizar una instalación existente de FindIt School.
BEGIN;

CREATE TABLE IF NOT EXISTS notificaciones (
  id_notificacion SERIAL PRIMARY KEY,
  id_destinatario INT NOT NULL REFERENCES usuarios(id_usuario) ON DELETE CASCADE,
  id_solicitud INT NOT NULL REFERENCES solicitudes(id_solicitud) ON DELETE CASCADE,
  evento VARCHAR(24) NOT NULL CHECK (evento IN ('solicitud:nueva', 'mensaje:nuevo', 'solicitud:estado')),
  datos JSONB NOT NULL,
  creada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  leida_en TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS notificaciones_pendientes
  ON notificaciones (id_destinatario, id_notificacion DESC) WHERE leida_en IS NULL;
ALTER TABLE notificaciones ENABLE ROW LEVEL SECURITY;

COMMIT;
