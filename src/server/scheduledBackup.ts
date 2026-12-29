/**
 * Respaldo Progresivo Nativo Cloudflare Workers (D1 -> R2)
 *
 * - Cero servidores externos, cero tokens en GitHub Actions ($0 Free Tier).
 * - Procesa un lote pequeño por invocación Cron usando cursor persistente en KV
 *   para mantenerse estrictamente bajo el límite de CPU de Workers Free (< 10 ms).
 * - Cifrado obligatorio AES-256-GCM vía Web Crypto nativo (crypto.subtle).
 *   Fail-closed: si falta BACKUP_ENCRYPTION_KEY no sube PII sin cifrar a R2.
 */

export const BACKUP_CURSOR_KV_KEY = 'd1_backup_cursor_v1';
export const BACKUP_STATUS_KV_KEY = 'd1_backup_last_status_v1';
export const DEFAULT_BACKUP_BATCH_SIZE = 150;

export const BACKUP_TABLES: readonly string[] = [
  'sedes',
  'staff_odontologos',
  'staff_higienistas',
  'catalogo_tratamientos',
  'catalogo_condiciones_medicas',
  'pacientes',
  'citas',
  'odontogramas',
  'evoluciones_clinicas',
  'presupuestos',
  'pagos',
  'egresos_clinicos',
  'cierres_diarios',
  'registro_tratamientos_realizados',
  'proveedores_fiscales',
  'tasas_cambio',
  'auditoria_acciones',
  'victoria_conversaciones',
  'victoria_daily_quotas',
] as const;

export interface BackupCursorState {
  runDate: string; // YYYY-MM-DD (UTC)
  tableIndex: number;
  offset: number;
  partNumber: number;
  tablesProcessed: string[];
  rowsExported: number;
  chunksUploaded: number;
  status: 'idle' | 'in_progress' | 'completed' | 'waiting_secret' | 'error';
  lastError?: string;
  updatedAt: string;
  completedAt?: string;
}

export interface ScheduledBackupEnv {
  DB?: D1Database;
  CACHE?: KVNamespace;
  STORAGE?: R2Bucket;
  BACKUP_ENCRYPTION_KEY?: string;
}

export interface ScheduledBackupResult {
  ok: boolean;
  status: BackupCursorState['status'];
  runDate: string;
  tableProcessed?: string;
  rowsInBatch: number;
  chunkKey?: string;
  cursor: BackupCursorState;
}

async function deriveAesGcmKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/**
 * Cifra bytes UTF-8 con AES-256-GCM. Formato binario: [IV 12 bytes][ciphertext + tag].
 */
export async function encryptBackupPayload(plaintext: string, secret: string): Promise<Uint8Array> {
  const key = await deriveAesGcmKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const cipherBytes = new Uint8Array(cipherBuffer);

  const out = new Uint8Array(iv.length + cipherBytes.length);
  out.set(iv, 0);
  out.set(cipherBytes, iv.length);
  return out;
}

/**
 * Utilidad simétrica de descifrado (usada en pruebas y restauración controlada).
 */
export async function decryptBackupPayload(envelope: Uint8Array, secret: string): Promise<string> {
  if (envelope.byteLength <= 12) {
    throw new Error('Envelope de respaldo inválido o truncado.');
  }
  const key = await deriveAesGcmKey(secret);
  const iv = envelope.slice(0, 12);
  const ciphertext = envelope.slice(12);
  const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(plainBuffer);
}

function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function buildFreshCursor(runDate: string, nowIso: string): BackupCursorState {
  return {
    runDate,
    tableIndex: 0,
    offset: 0,
    partNumber: 1,
    tablesProcessed: [],
    rowsExported: 0,
    chunksUploaded: 0,
    status: 'in_progress',
    updatedAt: nowIso,
  };
}

export async function getBackupCursorStatus(cache?: KVNamespace): Promise<BackupCursorState | null> {
  if (!cache) return null;
  try {
    const raw = await cache.get(BACKUP_STATUS_KV_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as BackupCursorState;
  } catch {
    return null;
  }
}

async function persistCursor(cache: KVNamespace, cursor: BackupCursorState): Promise<void> {
  const serialized = JSON.stringify(cursor);
  await Promise.all([
    cache.put(BACKUP_CURSOR_KV_KEY, serialized),
    cache.put(BACKUP_STATUS_KV_KEY, serialized),
  ]);
}

function isSafeTableName(name: string): boolean {
  return /^[a-z_][a-z0-9_]*$/.test(name) && BACKUP_TABLES.includes(name);
}

export async function runProgressiveD1BackupToR2(
  env: ScheduledBackupEnv,
  options?: { batchSize?: number; now?: Date }
): Promise<ScheduledBackupResult> {
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const runDate = getUtcDateKey(now);
  const batchSize = Math.max(10, Math.min(500, Math.round(options?.batchSize ?? DEFAULT_BACKUP_BATCH_SIZE)));

  if (!env.DB || !env.CACHE || !env.STORAGE) {
    const cursor: BackupCursorState = {
      ...buildFreshCursor(runDate, nowIso),
      status: 'error',
      lastError: 'Bindings D1/KV/R2 no disponibles.',
    };
    return { ok: false, status: 'error', runDate, rowsInBatch: 0, cursor };
  }

  // Fail-closed: jamás subir datos clínicos/financieros sin cifrado E2EE.
  const encryptionKey = String(env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (encryptionKey.length < 16) {
    const cursor: BackupCursorState = {
      runDate,
      tableIndex: 0,
      offset: 0,
      partNumber: 1,
      tablesProcessed: [],
      rowsExported: 0,
      chunksUploaded: 0,
      status: 'waiting_secret',
      lastError: 'Falta secret BACKUP_ENCRYPTION_KEY (>= 16 caracteres) en el Worker.',
      updatedAt: nowIso,
    };
    await persistCursor(env.CACHE, cursor);
    return { ok: false, status: 'waiting_secret', runDate, rowsInBatch: 0, cursor };
  }

  // Cargar cursor actual o iniciar nuevo ciclo diario
  let cursor: BackupCursorState;
  try {
    const raw = await env.CACHE.get(BACKUP_CURSOR_KV_KEY);
    const parsed = raw ? (JSON.parse(raw) as BackupCursorState) : null;
    if (parsed && parsed.runDate === runDate && parsed.status === 'completed') {
      return { ok: true, status: 'completed', runDate, rowsInBatch: 0, cursor: parsed };
    }
    if (parsed && parsed.runDate === runDate && parsed.status === 'in_progress') {
      cursor = parsed;
    } else {
      cursor = buildFreshCursor(runDate, nowIso);
    }
  } catch {
    cursor = buildFreshCursor(runDate, nowIso);
  }

  // Avanzar tablas vacías/inexistentes de forma segura (máx. 1 lote con datos por invocación)
  while (cursor.tableIndex < BACKUP_TABLES.length) {
    const tableName = BACKUP_TABLES[cursor.tableIndex];
    if (!isSafeTableName(tableName)) {
      cursor.tableIndex += 1;
      cursor.offset = 0;
      cursor.partNumber = 1;
      continue;
    }

    let rows: Record<string, unknown>[] = [];
    try {
      const res = await env.DB.prepare(
        `SELECT * FROM ${tableName} ORDER BY rowid ASC LIMIT ? OFFSET ?`
      )
        .bind(batchSize, cursor.offset)
        .all();
      rows = ((res?.results || []) as Record<string, unknown>[]);
    } catch {
      // Tabla aún no migrada en este entorno: continuar con la siguiente
      cursor.tableIndex += 1;
      cursor.offset = 0;
      cursor.partNumber = 1;
      cursor.updatedAt = nowIso;
      continue;
    }

    if (rows.length === 0) {
      if (!cursor.tablesProcessed.includes(tableName)) {
        cursor.tablesProcessed.push(tableName);
      }
      cursor.tableIndex += 1;
      cursor.offset = 0;
      cursor.partNumber = 1;
      cursor.updatedAt = nowIso;
      continue;
    }

    // Cifrar lote y subirlo a R2
    const partPadded = String(cursor.partNumber).padStart(4, '0');
    const chunkKey = `backups/d1/${runDate}/${tableName}_part${partPadded}.json.enc`;
    const payload = JSON.stringify({
      table: tableName,
      runDate,
      offset: cursor.offset,
      part: cursor.partNumber,
      rowCount: rows.length,
      exportedAt: nowIso,
      rows,
    });
    const encrypted = await encryptBackupPayload(payload, encryptionKey);

    await env.STORAGE.put(chunkKey, encrypted, {
      httpMetadata: { contentType: 'application/octet-stream' },
      customMetadata: {
        table: tableName,
        runDate,
        part: String(cursor.partNumber),
        rowCount: String(rows.length),
        encryption: 'aes-256-gcm',
      },
    });

    cursor.rowsExported += rows.length;
    cursor.chunksUploaded += 1;
    cursor.updatedAt = nowIso;

    if (rows.length < batchSize) {
      if (!cursor.tablesProcessed.includes(tableName)) {
        cursor.tablesProcessed.push(tableName);
      }
      cursor.tableIndex += 1;
      cursor.offset = 0;
      cursor.partNumber = 1;
    } else {
      cursor.offset += rows.length;
      cursor.partNumber += 1;
    }

    // Si con este lote terminamos todas las tablas, cerrar manifest
    if (cursor.tableIndex >= BACKUP_TABLES.length) {
      cursor.status = 'completed';
      cursor.completedAt = nowIso;
      await env.STORAGE.put(
        `backups/d1/${runDate}/manifest.json`,
        JSON.stringify({
          runDate,
          completedAt: nowIso,
          encryption: 'aes-256-gcm',
          tablesCount: cursor.tablesProcessed.length,
          tablesProcessed: cursor.tablesProcessed,
          rowsExported: cursor.rowsExported,
          chunksUploaded: cursor.chunksUploaded,
        }),
        { httpMetadata: { contentType: 'application/json' } }
      );
    }

    await persistCursor(env.CACHE, cursor);
    return {
      ok: true,
      status: cursor.status,
      runDate,
      tableProcessed: tableName,
      rowsInBatch: rows.length,
      chunkKey,
      cursor,
    };
  }

  // Todas las tablas estaban vacías o ya recorridas
  cursor.status = 'completed';
  cursor.completedAt = nowIso;
  cursor.updatedAt = nowIso;
  await env.STORAGE.put(
    `backups/d1/${runDate}/manifest.json`,
    JSON.stringify({
      runDate,
      completedAt: nowIso,
      encryption: 'aes-256-gcm',
      tablesCount: cursor.tablesProcessed.length,
      tablesProcessed: cursor.tablesProcessed,
      rowsExported: cursor.rowsExported,
      chunksUploaded: cursor.chunksUploaded,
    }),
    { httpMetadata: { contentType: 'application/json' } }
  );
  await persistCursor(env.CACHE, cursor);
  return { ok: true, status: 'completed', runDate, rowsInBatch: 0, cursor };
}
