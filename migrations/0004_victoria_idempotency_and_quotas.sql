-- Migración 0004: Idempotencia atómica de Telegram y cuotas diarias atómicas de VictorIA
-- Elimina condiciones de carrera sobre Cloudflare KV (eventually consistent) en:
--   1. claimTelegramUpdateId -> victoria_tg_updates (INSERT OR IGNORE)
--   2. consumeVictoriaDailyQuota -> victoria_daily_quotas (UPSERT con WHERE count < maxDaily)

CREATE TABLE IF NOT EXISTS victoria_tg_updates (
  update_id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_victoria_tg_updates_created_at
  ON victoria_tg_updates (created_at);

CREATE TABLE IF NOT EXISTS victoria_daily_quotas (
  bucket TEXT NOT NULL,
  fecha_ve TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (bucket, fecha_ve)
);
