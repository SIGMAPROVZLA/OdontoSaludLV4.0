import { describe, expect, it } from 'vitest';
import {
  BACKUP_TABLES,
  decryptBackupPayload,
  encryptBackupPayload,
  runProgressiveD1BackupToR2,
} from './scheduledBackup';

function createMemoryKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => {
      store.set(key, value);
    },
    delete: async (key: string) => {
      store.delete(key);
    },
  } as unknown as KVNamespace;
}

function createMemoryR2() {
  const objects = new Map<string, Uint8Array | string>();
  const bucket = {
    put: async (key: string, value: Uint8Array | string) => {
      objects.set(key, value);
      return null;
    },
    get: async (key: string) => objects.get(key) ?? null,
  } as unknown as R2Bucket;
  return { bucket, objects };
}

function createMockDb(tables: Record<string, Array<Record<string, unknown>>>): D1Database {
  return {
    prepare: (sql: string) => {
      const match = sql.match(/FROM\s+([a-z_][a-z0-9_]*)/i);
      const table = match ? match[1] : '';
      return {
        bind: (limit: number, offset: number) => ({
          all: async () => {
            if (!(table in tables)) {
              throw new Error(`no such table: ${table}`);
            }
            const slice = tables[table].slice(offset, offset + limit);
            return { results: slice };
          },
        }),
      };
    },
  } as unknown as D1Database;
}

describe('scheduledBackup (D1 -> R2 E2EE)', () => {
  it('cifra y descifra correctamente con AES-256-GCM', async () => {
    const secret = 'clave-secreta-prueba-2026-odontosalud';
    const sample = JSON.stringify({ table: 'pacientes', rows: [{ id: 'p-1', nombre: 'Ana' }] });
    const encrypted = await encryptBackupPayload(sample, secret);
    expect(encrypted.byteLength).toBeGreaterThan(12);
    const decrypted = await decryptBackupPayload(encrypted, secret);
    expect(decrypted).toBe(sample);
  });

  it('es fail-closed si falta BACKUP_ENCRYPTION_KEY (no sube datos a R2)', async () => {
    const kv = createMemoryKv();
    const { bucket, objects } = createMemoryR2();
    const db = createMockDb({ sedes: [{ id: 'victoria' }] });

    const res = await runProgressiveD1BackupToR2({
      DB: db,
      CACHE: kv,
      STORAGE: bucket,
    });

    expect(res.ok).toBe(false);
    expect(res.status).toBe('waiting_secret');
    expect(objects.size).toBe(0);
  });

  it('avanza por lotes con cursor KV y genera manifest cifrado al completar', async () => {
    const kv = createMemoryKv();
    const { bucket, objects } = createMemoryR2();
    const secret = 'backup-key-segura-odontosalud-2026';
    const rowsPagos = Array.from({ length: 15 }, (_, i) => ({ id: `pg-${i + 1}`, monto_usd: 25 }));
    const db = createMockDb({
      sedes: [{ id: 'victoria' }, { id: 'tovar' }],
      pagos: rowsPagos,
    });
    const fixedNow = new Date('2026-12-29T18:00:00Z');

    // Lote 1: sedes (2 filas < batchSize 10)
    const r1 = await runProgressiveD1BackupToR2(
      { DB: db, CACHE: kv, STORAGE: bucket, BACKUP_ENCRYPTION_KEY: secret },
      { batchSize: 10, now: fixedNow }
    );
    expect(r1.ok).toBe(true);
    expect(r1.tableProcessed).toBe('sedes');
    expect(r1.rowsInBatch).toBe(2);
    expect(r1.status).toBe('in_progress');

    // Lote 2: pagos parte 1 (10 filas)
    const r2 = await runProgressiveD1BackupToR2(
      { DB: db, CACHE: kv, STORAGE: bucket, BACKUP_ENCRYPTION_KEY: secret },
      { batchSize: 10, now: fixedNow }
    );
    expect(r2.ok).toBe(true);
    expect(r2.tableProcessed).toBe('pagos');
    expect(r2.rowsInBatch).toBe(10);
    expect(r2.chunkKey).toContain('pagos_part0001.json.enc');

    // Descifrar chunk de pagos parte 1 para verificar integridad
    const encryptedChunk = objects.get(r2.chunkKey!) as Uint8Array;
    const plainChunk = JSON.parse(await decryptBackupPayload(encryptedChunk, secret));
    expect(plainChunk.rows).toHaveLength(10);
    expect(plainChunk.rows[0].id).toBe('pg-1');

    // Lote 3: pagos parte 2 (5 filas < 10)
    const r3 = await runProgressiveD1BackupToR2(
      { DB: db, CACHE: kv, STORAGE: bucket, BACKUP_ENCRYPTION_KEY: secret },
      { batchSize: 10, now: fixedNow }
    );
    expect(r3.ok).toBe(true);
    expect(r3.tableProcessed).toBe('pagos');
    expect(r3.rowsInBatch).toBe(5);
    expect(r3.chunkKey).toContain('pagos_part0002.json.enc');

    // Lote 4: finaliza todas las tablas restantes vacías/inexistentes y escribe manifest
    const r4 = await runProgressiveD1BackupToR2(
      { DB: db, CACHE: kv, STORAGE: bucket, BACKUP_ENCRYPTION_KEY: secret },
      { batchSize: 10, now: fixedNow }
    );
    expect(r4.ok).toBe(true);
    expect(r4.status).toBe('completed');
    const manifestRaw = objects.get('backups/d1/2026-12-29/manifest.json') as string;
    expect(manifestRaw).toBeTruthy();
    const manifest = JSON.parse(manifestRaw);
    expect(manifest.rowsExported).toBe(17);
    expect(manifest.chunksUploaded).toBe(3);
    expect(manifest.tablesProcessed).toEqual(['sedes', 'pagos']);
  });
});
