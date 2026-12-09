import { afterEach, describe, expect, it, vi } from 'vitest';
import app, { signAuthJwt, type AuthTokenPayload, type Bindings } from '../src/server/index';
import { ApiClient } from '../src/services/api';

type PreparedCall = {
  sql: string;
  params: unknown[];
};

function createMockDb(
  handler: (sql: string, params: unknown[]) => { first?: unknown; all?: unknown[] }
) {
  const calls: PreparedCall[] = [];
  const db = {
    prepare(sql: string) {
      let boundParams: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          boundParams = args;
          return stmt;
        },
        async first<T = unknown>() {
          calls.push({ sql, params: boundParams });
          const res = handler(sql, boundParams);
          return (res.first ?? null) as T;
        },
        async all<T = unknown>() {
          calls.push({ sql, params: boundParams });
          const res = handler(sql, boundParams);
          return { results: (res.all ?? []) as T[] };
        },
        async run() {
          calls.push({ sql, params: boundParams });
          handler(sql, boundParams);
          return { success: true };
        },
      };
      return stmt;
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      for (const s of stmts) {
        await s.run();
      }
      return [];
    },
  } as unknown as D1Database;

  return { db, calls };
}

function createMockEnv(overrides: {
  dbHandler?: (sql: string, params: unknown[]) => { first?: unknown; all?: unknown[] };
  kvStore?: Record<string, string>;
  r2Objects?: Record<string, { body: string; contentType: string; sha256?: string }>;
} = {}) {
  const { db, calls } = createMockDb(overrides.dbHandler || (() => ({ first: null, all: [] })));
  const kv = new Map<string, string>(Object.entries(overrides.kvStore || {}));
  const r2Map = overrides.r2Objects || {};

  const CACHE = {
    async get(key: string) {
      return kv.get(key) ?? null;
    },
    async put(key: string, val: string) {
      kv.set(key, val);
    },
    async delete(key: string) {
      kv.delete(key);
    },
  } as unknown as KVNamespace;

  const STORAGE = {
    async put(key: string) {
      r2Map[key] = { body: 'ok', contentType: 'image/jpeg' };
    },
    async get(key: string) {
      const item = r2Map[key];
      if (!item) return null;
      return {
        body: item.body,
        httpEtag: '"etag-test"',
        customMetadata: item.sha256 ? { sha256Hash: item.sha256 } : {},
        writeHttpMetadata(headers: Headers) {
          headers.set('content-type', item.contentType);
        },
      };
    },
  } as unknown as R2Bucket;

  const env: Bindings = {
    DB: db,
    CACHE,
    STORAGE,
    ENVIRONMENT: 'test',
    JWT_SECRET: 'test-jwt-secret-odontosalud-v4',
  };

  return { env, calls, kv };
}

async function makeToken(
  env: Bindings,
  overrides: Partial<AuthTokenPayload> = {}
): Promise<string> {
  return await signAuthJwt(
    {
      sub: 'usr-6',
      jti: 'jti-test-1',
      nombres: 'Ing. SuperAdmin Test',
      cedula: 'V-15.880.001',
      email: 'admin@odontosalud.ve',
      rol: 'superadmin',
      sedeAsignada: 'ambas',
      permisosModulos: ['dashboard', 'agenda', 'coordinacion', 'odontograma', 'cobros', 'data', 'superadmin', 'reserva'],
      ...overrides,
    },
    env
  );
}

describe('Fase 0: Seguridad Edge, RBAC, CORS, R2 y Blindaje Financiero', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('previene SQL Injection en GET /api/tratamientos-realizados usando .bind()', async () => {
    const { env, calls } = createMockEnv();
    const token = await makeToken(env);
    const malicious = "victoria' OR '1'='1";

    const res = await app.request(
      `/api/tratamientos-realizados?sedeId=${encodeURIComponent(malicious)}`,
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );

    expect(res.status).toBe(200);
    const selectCall = calls.find(
      (c) => c.sql.includes('SELECT') && c.sql.includes('FROM registro_tratamientos_realizados tr')
    );
    expect(selectCall).toBeDefined();
    expect(selectCall?.sql).toContain('tr.sede_id = ?');
    expect(selectCall?.sql).not.toContain("OR '1'='1");
    expect(selectCall?.params).toContain(malicious);
  });

  it('exige JWT válido en rutas protegidas y aplica RBAC + revocación KV', async () => {
    const { env } = createMockEnv();

    const r1 = await app.request('/api/control-data', {}, env);
    expect(r1.status).toBe(401);

    const r2 = await app.request('/api/citas/cita-1', { method: 'DELETE' }, env);
    expect(r2.status).toBe(401);

    const r3 = await app.request(
      '/api/presupuestos/cobro',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      env
    );
    expect(r3.status).toBe(401);

    // Rol higienista no puede borrar citas ni cerrar caja
    const higToken = await makeToken(env, {
      sub: 'usr-4',
      jti: 'jti-hig-1',
      rol: 'higienista',
      permisosModulos: ['dashboard', 'agenda', 'odontograma'],
    });
    const r4 = await app.request(
      '/api/citas/cita-1',
      { method: 'DELETE', headers: { Authorization: `Bearer ${higToken}` } },
      env
    );
    expect(r4.status).toBe(403);

    const r5 = await app.request(
      '/api/cierres-diarios',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${higToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sedeId: 'victoria' }),
      },
      env
    );
    expect(r5.status).toBe(403);

    // Token revocado en KV -> 401
    const revokedEnv = createMockEnv({ kvStore: { 'revoked:jti-rev-1': '1' } });
    const revToken = await makeToken(revokedEnv.env, { jti: 'jti-rev-1' });
    const r6 = await app.request(
      '/api/control-data',
      { headers: { Authorization: `Bearer ${revToken}` } },
      revokedEnv.env
    );
    expect(r6.status).toBe(401);
  });

  it('aplica rate limiting KV estricto contra fuerza bruta en POST /api/auth/login', async () => {
    const { env } = createMockEnv({
      kvStore: { 'login_rl:10.0.0.9:v14.376.191': '10' },
    });

    const res = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '10.0.0.9',
        },
        body: JSON.stringify({ identificador: 'V-14.376.191', pin: '0000' }),
      },
      env
    );

    expect(res.status).toBe(429);
    const body = (await res.json()) as { success: boolean; error: string };
    expect(body.success).toBe(false);
    expect(body.error).toContain('Demasiados intentos');
  });

  it('restringe CORS únicamente a orígenes permitidos', async () => {
    const { env } = createMockEnv();

    const okRes = await app.request(
      '/api/config/palette',
      { headers: { Origin: 'http://localhost:3000' } },
      env
    );
    expect(okRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000');

    const evilRes = await app.request(
      '/api/config/palette',
      { headers: { Origin: 'https://evil.example' } },
      env
    );
    expect(evilRes.headers.get('Access-Control-Allow-Origin')).not.toBe('https://evil.example');
    expect(evilRes.headers.get('Access-Control-Allow-Origin')).not.toBe('*');
  });

  it('protege rutas R2 contra path traversal, MIME no permitido y caché pública de PHI', async () => {
    const { env } = createMockEnv({
      r2Objects: {
        'radiografias/p1/x.jpg': { body: 'fake-jpg-bytes', contentType: 'image/jpeg', sha256: 'abc123' },
      },
    });
    const token = await makeToken(env);

    // Path traversal -> 400
    const badKey = await app.request(
      '/api/storage/r2/..%2Fsecret.jpg',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg' },
        body: 'bytes',
      },
      env
    );
    expect(badKey.status).toBe(400);

    // MIME inválido -> 415
    const badMime = await app.request(
      '/api/storage/r2/radiografias%2Fp1%2Fx.exe',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
        body: 'bytes',
      },
      env
    );
    expect(badMime.status).toBe(415);

    // GET sin auth/firma -> 401
    const unauthGet = await app.request('/api/storage/r2/radiografias%2Fp1%2Fx.jpg', {}, env);
    expect(unauthGet.status).toBe(401);

    // GET autenticado -> 200 con Cache-Control private
    const authGet = await app.request(
      '/api/storage/r2/radiografias%2Fp1%2Fx.jpg',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(authGet.status).toBe(200);
    expect(authGet.headers.get('Cache-Control')).toBe('private, max-age=3600');
  });

  it('previene doble cobro global por referencia, sobrepago y cobros en presupuestos anulados/pagados', async () => {
    const tokenEnv = createMockEnv();
    const token = await makeToken(tokenEnv.env);

    // 1. Referencia bancaria duplicada (de otro presupuesto) -> 409
    const dupRefEnv = createMockEnv({
      dbHandler: (sql) => {
        if (sql.includes('FROM pagos') && sql.includes('LOWER(TRIM(referencia))')) {
          return { first: { id: 'PAG-OLD-1', presupuesto_id: 'pre-otro', monto_usd: 40 } };
        }
        return { first: null, all: [] };
      },
    });
    const dupRes = await app.request(
      '/api/presupuestos/cobro',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          presupuestoId: 'pre-1',
          montoUsd: 50,
          metodo: 'pago_movil',
          referencia: '998877',
        }),
      },
      dupRefEnv.env
    );
    expect(dupRes.status).toBe(409);

    // 2. Sobrepago -> 400
    const overpayEnv = createMockEnv({
      dbHandler: (sql) => {
        if (sql.includes('SELECT * FROM presupuestos WHERE id = ?')) {
          return {
            first: {
              id: 'pre-1',
              codigo: 'PRE-001',
              sede_id: 'victoria',
              monto_total_usd: 100,
              monto_abonado_usd: 70,
              estado: 'aprobado_parcial',
            },
          };
        }
        return { first: null, all: [] };
      },
    });
    const overRes = await app.request(
      '/api/presupuestos/cobro',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          presupuestoId: 'pre-1',
          montoUsd: 50,
          metodo: 'efectivo_usd',
        }),
      },
      overpayEnv.env
    );
    expect(overRes.status).toBe(400);

    // 3. Presupuesto anulado -> 400; pagado -> 409
    const voidEnv = createMockEnv({
      dbHandler: (sql) => {
        if (sql.includes('SELECT * FROM presupuestos WHERE id = ?')) {
          return {
            first: { id: 'pre-2', estado: 'anulado', monto_total_usd: 100, monto_abonado_usd: 0 },
          };
        }
        return { first: null, all: [] };
      },
    });
    const voidRes = await app.request(
      '/api/presupuestos/cobro',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ presupuestoId: 'pre-2', montoUsd: 10, metodo: 'efectivo_usd' }),
      },
      voidEnv.env
    );
    expect(voidRes.status).toBe(400);

    const paidEnv = createMockEnv({
      dbHandler: (sql) => {
        if (sql.includes('SELECT * FROM presupuestos WHERE id = ?')) {
          return {
            first: { id: 'pre-3', estado: 'pagado', monto_total_usd: 100, monto_abonado_usd: 100 },
          };
        }
        return { first: null, all: [] };
      },
    });
    const paidRes = await app.request(
      '/api/presupuestos/cobro',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ presupuestoId: 'pre-3', montoUsd: 10, metodo: 'efectivo_usd' }),
      },
      paidEnv.env
    );
    expect(paidRes.status).toBe(409);
  });

  it('filtra pagos por sedeId y bloquea cierres diarios duplicados en POST /api/cierres-diarios', async () => {
    const tokenEnv = createMockEnv();
    const token = await makeToken(tokenEnv.env);

    // Cierre existente -> 409
    const dupCierreEnv = createMockEnv({
      dbHandler: (sql) => {
        if (sql.includes('FROM cierres_diarios WHERE sede_id = ? AND fecha = ?')) {
          return { first: { id: 'CIE-2026-12-08-0001' } };
        }
        return { first: null, all: [] };
      },
    });
    const rDup = await app.request(
      '/api/cierres-diarios',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sedeId: 'tovar', fecha: '2026-12-08', tasaBcv: 50 }),
      },
      dupCierreEnv.env
    );
    expect(rDup.status).toBe(409);

    // Cierre limpio -> 200 y filtra pagos por sedeId
    const okCierreEnv = createMockEnv();
    const rOk = await app.request(
      '/api/cierres-diarios',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sedeId: 'tovar', fecha: '2026-12-08', tasaBcv: 50 }),
      },
      okCierreEnv.env
    );
    expect(rOk.status).toBe(200);
    const pagosFilterCall = okCierreEnv.calls.find(
      (c) => c.sql.includes('FROM pagos pg') && c.sql.includes('COALESCE(pr.sede_id')
    );
    expect(pagosFilterCall).toBeDefined();
    expect(pagosFilterCall?.params).toEqual(['2026-12-08', 'tovar', 'tovar']);
  });

  it('ApiClient no enmascara errores 500 como { success: true }', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, error: 'Fallo interno' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const pacRes = await ApiClient.guardarPaciente({
      id: 'pac-1',
      nombres: 'Test Paciente',
      cedula: 'V-12.345.678',
      telefono: '04120000000',
      sedeId: 'victoria',
    });
    expect(pacRes.success).toBe(false);

    const delRes = await ApiClient.eliminarCita('cita-1');
    expect(delRes.success).toBe(false);
  });

  it('Bloque C: aplica RBAC en auditoría/control-data, permite cierres por turno y cierra cita con honorarios en batch', async () => {
    const { env, calls } = createMockEnv({
      dbHandler: (sql, params) => {
        if (sql.includes('FROM cierres_diarios') && params[2] === 'manana') {
          return { first: { id: 'CIE-EXISTE' } };
        }
        if (sql.includes('SELECT porcentaje_honorarios')) {
          return { first: { porcentaje_honorarios: 50, nombres: 'Dra. María Alejandra Domínguez' } };
        }
        return { first: null, all: [] };
      },
    });

    const tokenRecepcion = await makeToken(env, {
      rol: 'recepcion',
      permisosModulos: ['dashboard', 'agenda', 'coordinacion', 'cobros'],
    });
    const tokenOdontologo = await makeToken(env, {
      rol: 'odontologo',
      permisosModulos: ['dashboard', 'agenda', 'odontograma'],
    });

    const rAuditDenied = await app.request(
      '/api/auditoria',
      { headers: { Authorization: `Bearer ${tokenRecepcion}` } },
      env
    );
    expect(rAuditDenied.status).toBe(403);

    const rControlDenied = await app.request(
      '/api/control-data/odontologos',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenRecepcion}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombres: 'Test' }),
      },
      env
    );
    expect(rControlDenied.status).toBe(403);

    const rTardeOk = await app.request(
      '/api/cierres-diarios',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenRecepcion}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sedeId: 'victoria', fecha: '2026-12-08', turno: 'tarde', tasaBcv: 50 }),
      },
      env
    );
    expect(rTardeOk.status).toBe(200);

    const rBatch = await app.request(
      '/api/consulta/sincronizar-cita',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenOdontologo}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pacienteId: 'pac-carlos',
          citaId: 'cita-123',
          sedeId: 'victoria',
          doctorNombre: 'Dra. María Alejandra Domínguez',
          piezas: [],
          tratamientosRealizados: [
            {
              odontologoId: 'odo-1',
              tratamientoId: 'trat-1',
              tratamientoNombre: 'Endodoncia',
              costoTotalUsd: 120,
            },
          ],
        }),
      },
      env
    );
    expect(rBatch.status).toBe(200);
    expect(calls.some((c) => c.sql.includes('INSERT INTO registro_tratamientos_realizados'))).toBe(true);
    expect(calls.some((c) => c.sql.includes("UPDATE citas SET estado = 'completada'"))).toBe(true);
  });

  it('OCR 2 Capas + Auditoría Silenciosa: escala a env.AI y registra desviaciones sin bloquear caja', async () => {
    const pendingTasks: Promise<unknown>[] = [];
    const mockCtx = {
      waitUntil(p: Promise<unknown>) {
        pendingTasks.push(p);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    const { env, calls } = createMockEnv({
      dbHandler: (sql) => {
        if (sql.includes('SELECT * FROM presupuestos WHERE id = ?')) {
          return {
            first: {
              id: 'pre-ocr-1',
              codigo: 'PRE-OCR-01',
              sede_id: 'victoria',
              monto_total_usd: 100,
              monto_abonado_usd: 0,
              estado: 'en_espera',
            },
          };
        }
        return { first: null, all: [] };
      },
    });

    const token = await makeToken(env);

    const validFakeJpegDataUrl =
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/';

    // 1) Sin binding AI degrada limpio sin error 500
    const rNoAi = await app.request(
      '/api/ocr/comprobante',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: validFakeJpegDataUrl }),
      },
      env
    );
    expect(rNoAi.status).toBe(200);
    const jsonNoAi = (await rNoAi.json()) as { success: boolean; code?: string };
    expect(jsonNoAi.success).toBe(false);
    expect(jsonNoAi.code).toBe('AI_UNAVAILABLE');

    // 2) Con binding AI simula extracción JSON estructurada (Capa 2)
    const aiMock = {
      run: async () => ({
        response: '{"banco": "Banesco", "referencia": "55443322", "monto": 2500.0, "moneda": "BS", "fecha": "08/12/2026"}',
      }),
    };
    const envWithAi = { ...env, AI: aiMock } as Bindings;

    const rWithAi = await app.request(
      '/api/ocr/comprobante',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: validFakeJpegDataUrl }),
      },
      envWithAi
    );
    expect(rWithAi.status).toBe(200);
    const jsonWithAi = (await rWithAi.json()) as {
      success: boolean;
      capaUsada: string;
      data: { referencia: string; banco: string; monto: number };
    };
    expect(jsonWithAi.success).toBe(true);
    expect(jsonWithAi.capaUsada).toBe('capa2_workers_ai');
    expect(jsonWithAi.data.referencia).toBe('55443322');
    expect(jsonWithAi.data.banco).toBe('Banesco');

    // 3) Cobro con corrección humana frente a Capa 1 dispara Auditoría Silenciosa en waitUntil
    const rCobro = await app.request(
      '/api/presupuestos/cobro',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          presupuestoId: 'pre-ocr-1',
          montoUsd: 50,
          metodo: 'pago_movil',
          referencia: '99887766',
          tasaBcv: 50,
          fotoComprobanteData: validFakeJpegDataUrl,
          ocrMetadata: {
            ocrSugeridoRef: '11223344',
            ocrSugeridoMonto: 2500,
            capaUsada: 'capa1_tesseract',
            confianzaOcr: 'alta',
          },
        }),
      },
      envWithAi,
      mockCtx
    );
    expect(rCobro.status).toBe(200);
    expect(pendingTasks.length).toBeGreaterThan(0);
    await Promise.all(pendingTasks);

    const auditInserts = calls.filter((c) => c.sql.includes('INSERT INTO auditoria_acciones'));
    expect(auditInserts.some((c) => c.params.includes('OCR_DESVIACION_CAPA1'))).toBe(true);
    expect(auditInserts.some((c) => c.params.includes('OCR_AUDITORIA_SILENCIOSA_DISCREPANCIA'))).toBe(true);
  });
});
