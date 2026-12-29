-- Migración 0006: Historial ligero anonimizado (cero PII) para auditoría IA y auto-ajuste asistido
-- Las preguntas se sanean antes de insertar (cédulas, teléfonos y correos reemplazados por tokens).

ALTER TABLE victoria_conversaciones ADD COLUMN pregunta_redactada TEXT;
ALTER TABLE victoria_conversaciones ADD COLUMN blocked_security INTEGER DEFAULT 0;
