-- Migración 0003: Módulo Cobros y Gastos (Egresos Clínicos, Proveedores Fiscales, OCR y Conciliación Documental)
-- Estándar: Cloudflare D1 (SQLite) — Cero especulación de API fiscal externa

CREATE TABLE IF NOT EXISTS proveedores_fiscales (
  id TEXT PRIMARY KEY,
  rif TEXT NOT NULL UNIQUE,
  razon_social TEXT NOT NULL,
  tipo_persona TEXT DEFAULT 'PJ',
  retencion_islr_default REAL DEFAULT 0,
  categoria_default TEXT,
  telefono TEXT,
  activo INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS egresos_clinicos (
  id TEXT PRIMARY KEY,
  sede_id TEXT NOT NULL,
  clasificacion TEXT NOT NULL,           -- 'fijo' | 'variable' | 'miscelaneo'
  categoria_codigo TEXT NOT NULL,        -- Ej: HON-COL, INS-CLI, LOC-ARQ, CAJ-CHI
  categoria_nombre TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  proveedor_rif TEXT,
  proveedor_nombre TEXT,
  nro_factura TEXT,
  nro_control TEXT,
  fecha_emision TEXT NOT NULL,           -- ISO YYYY-MM-DD
  moneda_origen TEXT DEFAULT 'USD',      -- 'USD' | 'BS'
  monto_usd REAL NOT NULL,
  monto_bs REAL NOT NULL,
  tasa_bcv REAL NOT NULL,
  base_imponible_bs REAL DEFAULT 0,
  monto_exento_bs REAL DEFAULT 0,
  iva_alicuota REAL DEFAULT 16,
  iva_monto_bs REAL DEFAULT 0,
  es_deducible_islr INTEGER DEFAULT 1,
  es_depreciable INTEGER DEFAULT 0,
  retencion_islr_pct REAL DEFAULT 0,
  retencion_islr_bs REAL DEFAULT 0,
  metodo_pago TEXT NOT NULL,
  pagado_desde_caja INTEGER DEFAULT 1,
  referencia TEXT,
  foto_comprobante_data TEXT,
  sha256_hash TEXT,
  ocr_monto_detectado REAL,
  ocr_confianza TEXT,
  estado_conciliacion TEXT DEFAULT 'pendiente_revision', -- 'sin_soporte' | 'pendiente_revision' | 'conciliado_ok' | 'discrepancia'
  nota_auditoria TEXT,
  registrado_por TEXT,
  rol_registrador TEXT,
  sellado_utc TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_egresos_rif_control_unique
  ON egresos_clinicos (proveedor_rif, nro_control)
  WHERE proveedor_rif IS NOT NULL AND proveedor_rif != '' AND nro_control IS NOT NULL AND nro_control != '';

CREATE INDEX IF NOT EXISTS idx_egresos_sede_fecha ON egresos_clinicos (sede_id, fecha_emision);
CREATE INDEX IF NOT EXISTS idx_egresos_sha256 ON egresos_clinicos (sha256_hash);
