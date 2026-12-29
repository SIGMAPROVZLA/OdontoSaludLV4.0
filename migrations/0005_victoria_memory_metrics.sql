-- Migración 0005: Métricas de memoria y calidad conversacional de VictorIA Chat
-- Permite medir continuidad de contexto por sesión, tasa de repetición/fallback y satisfacción (👍/👎).
-- Cero PII: no se almacena contenido clínico ni mensajes completos.

ALTER TABLE victoria_conversaciones ADD COLUMN session_id TEXT;
ALTER TABLE victoria_conversaciones ADD COLUMN turn_index INTEGER DEFAULT 1;
ALTER TABLE victoria_conversaciones ADD COLUMN used_context INTEGER DEFAULT 0;
ALTER TABLE victoria_conversaciones ADD COLUMN is_repeat_fallback INTEGER DEFAULT 0;
ALTER TABLE victoria_conversaciones ADD COLUMN feedback INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_victoria_conv_session_id
  ON victoria_conversaciones (session_id);
