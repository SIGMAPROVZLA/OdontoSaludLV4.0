import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  app,
  enmascararNombrePaciente,
  enmascararTelefonoPaciente,
  signAuthJwt,
  type AuthTokenPayload,
  type Bindings,
} from '../src/server/index';
import { ApiClient } from '../src/services/api';
import { generateQrMatrix, qrMatrixToSvgPath } from '../src/utils/qrSvg';
import {
  buildAppLoginHref,
  buildLandingBookingHref,
  buildPublicBookingUrl,
  isAppHost,
  isCitasHost,
  isLandingHost,
  isLocalOrLanHost,
  resolveGoogleMapsEmbedUrl,
  resolveGoogleMapsExternalUrl,
} from '../src/utils/publicPortalUrl';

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

  it('Portal público #reserva: enmascara PII anónima, bloquea honeypot, frena spam GET y valida QR local/subdominio', async () => {
    const { env, calls } = createMockEnv({
      dbHandler: (sql) => {
        if (sql.includes('FROM pacientes p') && sql.includes('LEFT JOIN registro_pacientes_reserva')) {
          return {
            first: {
              id: 'pac-16762319',
              nombres: 'Raymond Gilbonio',
              cedula: 'V-16.762.319',
              telefono: '04126841381',
              email: 'raymond@odontosaludlv.com',
              sexo: 'Masculino',
              fecha_nacimiento: '1982-10-15',
              condicion_medica_id: 'ninguna',
              motivo: 'Evaluación',
              fecha_cita: '2026-12-10',
              hora_inicio: '09:00 AM',
              doctor_nombre: 'Dra. María Alejandra Domínguez',
              sede_id: 'victoria',
              estado: 'confirmada',
            },
          };
        }
        if (sql.includes('SELECT id FROM pacientes')) {
          return { first: { id: 'pac-16762319' } };
        }
        if (sql.includes('SELECT id, nombres, apellidos')) {
          return { first: { id: 'pac-16762319', nombres: 'Raymond', apellidos: 'Gilbonio', telefono: '04126841381' } };
        }
        if (sql.includes('COUNT(*) AS total FROM citas')) {
          return { first: { total: 3 } };
        }
        return { first: null, all: [] };
      },
    });

    // 1) Helpers de enmascaramiento y subdominio canónico
    expect(enmascararNombrePaciente('Raymond Gilbonio')).toBe('Ra**** Gi****');
    expect(enmascararTelefonoPaciente('04126841381')).toBe('0412-***-1381');
    expect(isLocalOrLanHost('192.168.31.78')).toBe(true);
    expect(isLocalOrLanHost('citas.odontosaludlv.com')).toBe(false);
    expect(isLandingHost('odontosaludlv.com')).toBe(true);
    expect(isLandingHost('www.odontosaludlv.com')).toBe(true);
    expect(isLandingHost('citas.odontosaludlv.com')).toBe(false);
    expect(isCitasHost('citas.odontosaludlv.com')).toBe(true);
    expect(isCitasHost('app.odontosaludlv.com')).toBe(false);
    expect(isAppHost('app.odontosaludlv.com')).toBe(true);
    expect(buildAppLoginHref()).toBe('https://app.odontosaludlv.com/#login');
    expect(buildLandingBookingHref({ sede: 'tovar', trat: 'limpieza' })).toBe(
      'https://citas.odontosaludlv.com/#reserva?sede=tovar&trat=limpieza&src=landing'
    );
    expect(buildPublicBookingUrl({ sede: 'victoria', src: 'wa' })).toBe(
      'https://citas.odontosaludlv.com/#reserva?sede=victoria&src=wa'
    );
    expect(
      resolveGoogleMapsExternalUrl({
        nombre: 'OdontoSalud La Victoria',
        direccion: 'C. C. Márquez del Toro, Local 18',
        ciudad: 'La Victoria',
        estadoVzla: 'Aragua',
        googleMapsUrl: 'https://maps.google.com/?q=10.2269,-67.3388',
      })
    ).toBe('https://maps.google.com/?q=10.2269,-67.3388');
    expect(
      resolveGoogleMapsEmbedUrl({
        nombre: 'OdontoSalud Colonia Tovar',
        direccion: 'C.C. San Martín de Tours, Local 7',
        ciudad: 'Colonia Tovar',
        estadoVzla: 'Aragua',
        googleMapsUrl: 'https://maps.app.goo.gl/EbW9483yJdGhZN576',
      })
    ).toContain('output=embed');
    expect(
      resolveGoogleMapsEmbedUrl({
        nombre: 'OdontoSalud Colonia Tovar',
        direccion: 'C.C. San Martín de Tours, Local 7',
        ciudad: 'Colonia Tovar',
        estadoVzla: 'Aragua',
        googleMapsUrl: 'https://maps.app.goo.gl/EbW9483yJdGhZN576',
      })
    ).toContain('San%20Mart%C3%ADn%20de%20Tours');

    // 2) QR SVG local sin dependencias externas (URL + payload completo UTF-8)
    const matrixUrl = generateQrMatrix('https://citas.odontosaludlv.com/#reserva?sede=victoria&src=wa');
    expect(matrixUrl.length).toBeGreaterThanOrEqual(25);
    expect(matrixUrl[0][0]).toBe(true);
    expect(matrixUrl[0][matrixUrl.length - 1]).toBe(true);
    expect(matrixUrl[matrixUrl.length - 1][0]).toBe(true);

    const matrixVoucher = generateQrMatrix(
      'ODONTOSALUD-CITA|COD:ODL-4812|PAC:María Alejandra Domínguez|CED:V-16762319|FEC:2026-12-10|HORA:09:00 AM|DR:Dra. Domínguez|SEDE:victoria'
    );
    expect(qrMatrixToSvgPath(matrixVoucher)).toContain('M0,0h1v1h-1z');

    // 3) CORS permite subdominio oficial citas.odontosaludlv.com y landing odontosaludlv.com
    const corsRes = await app.request(
      '/api/public/reserva-catalogo',
      { method: 'GET', headers: { Origin: 'https://citas.odontosaludlv.com' } },
      env
    );
    expect(corsRes.headers.get('access-control-allow-origin')).toBe('https://citas.odontosaludlv.com');

    // 4) Consulta anónima de cédula retorna PII enmascarada; autenticada retorna completa
    const rAnon = await app.request('/api/pacientes/cedula/16762319', { method: 'GET' }, env);
    expect(rAnon.status).toBe(200);
    const anonJson = (await rAnon.json()) as { masked?: boolean; nombres: string; telefono: string };
    expect(anonJson.masked).toBe(true);
    expect(anonJson.nombres).toBe('Ra**** Gi****');
    expect(anonJson.telefono).toBe('0412-***-1381');

    const staffToken = await signAuthJwt(
      {
        sub: 'usr-rec-1',
        jti: 'jti-rec-1',
        nombres: 'Recepción Principal',
        cedula: 'V-19.000.001',
        email: 'recepcion@odontosaludlv.com',
        rol: 'recepcion',
        sedeAsignada: 'victoria',
        permisosModulos: ['dashboard', 'coordinacion', 'agenda'],
      },
      env
    );
    const rStaff = await app.request(
      '/api/pacientes/cedula/16762319',
      { method: 'GET', headers: { Authorization: `Bearer ${staffToken}` } },
      env
    );
    expect(rStaff.status).toBe(200);
    const staffJson = (await rStaff.json()) as { masked?: boolean; nombres: string; telefono: string };
    expect(staffJson.masked).toBeUndefined();
    expect(staffJson.nombres).toBe('Raymond Gilbonio');
    expect(staffJson.telefono).toBe('04126841381');

    // 5) Honeypot anti-bot rechaza envío sin necesidad de CAPTCHA visible
    const rBot = await app.request(
      '/api/public/pacientes/autoregistro',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombres: 'Bot Prueba',
          cedula: 'V-99999999',
          _hpWebsite: 'https://spam-bot.invalid',
        }),
      },
      env
    );
    expect(rBot.status).toBe(400);

    // 6) Autoregistro anónimo NO sobrescribe paciente existente
    const rNoOverwrite = await app.request(
      '/api/public/pacientes/autoregistro',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombres: 'Atacante Externo',
          cedula: 'V-16.762.319',
          telefono: '0414-9999999',
        }),
      },
      env
    );
    expect(rNoOverwrite.status).toBe(200);
    const autoregUpdates = calls.filter((c) => c.sql.includes('INSERT INTO pacientes'));
    expect(autoregUpdates.length).toBe(0);

    // 7) Tope de 3 citas pendientes anónimas para mismo paciente
    const rSpamCitas = await app.request(
      '/api/citas',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pacienteNombre: 'Raymond Gilbonio',
          pacienteCedula: 'V-16.762.319',
          fechaCita: '2026-12-12',
          horaInicio: '10:00 AM',
        }),
      },
      env
    );
    expect(rSpamCitas.status).toBe(429);

    // 8) Rate limit en GET /api/pacientes/cedula/* tras 20 hits/min
    let lastStatus = 200;
    for (let i = 0; i < 20; i++) {
      const res = await app.request('/api/pacientes/cedula/16762319', { method: 'GET' }, env);
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  it('revoca directorio público /api/auth/profiles, bloquea login fuera de Venezuela (VE) e incluye cabeceras seguras', async () => {
    const { env } = createMockEnv({
      dbHandler: () => ({ first: null, all: [] }),
    });

    // 1) /api/auth/profiles requiere autenticación admin (no expone cédulas/nombres públicos)
    const rProfilesAnon = await app.request('/api/auth/profiles', { method: 'GET' }, env);
    expect(rProfilesAnon.status).toBe(401);
    expect(rProfilesAnon.headers.get('x-content-type-options')).toBe('nosniff');
    expect(rProfilesAnon.headers.get('x-frame-options')).toBe('DENY');

    // 2) Bloqueo geográfico fuera de Venezuela (cf-ipcountry != VE)
    const rGeoBlock = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '198.51.100.42',
          'cf-ipcountry': 'US',
        },
        body: JSON.stringify({ identificador: 'V-16482910', pin: '1911' }),
      },
      env
    );
    expect(rGeoBlock.status).toBe(403);
    const geoJson = (await rGeoBlock.json()) as { code?: string };
    expect(geoJson.code).toBe('GEO_BLOCKED_OUTSIDE_VE');

    // 3) Desde Venezuela (VE), llega a validación de credenciales (401 si usuario no existe, sin enumeración)
    const rVe = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '190.202.10.15',
          'cf-ipcountry': 'VE',
        },
        body: JSON.stringify({ identificador: 'V-99999999', pin: '1234' }),
      },
      env
    );
    expect(rVe.status).toBe(401);
  });

  it('Olas 1 y 2: fail-closed JWT en producción, CORS Pages restringido, revocación KV por usuario, RBAC estricto y minimización PII', async () => {
    // 1) Fail-closed JWT_SECRET en producción
    const prodNoSecretEnv: Bindings = {
      ...createMockEnv().env,
      ENVIRONMENT: 'production',
      JWT_SECRET: '',
    };
    await expect(
      signAuthJwt(
        {
          sub: 'usr-1',
          jti: 'jti-1',
          nombres: 'Admin',
          cedula: 'V-1',
          email: 'a@b.com',
          rol: 'superadmin',
          sedeAsignada: 'ambas',
          permisosModulos: ['dashboard'],
        },
        prodNoSecretEnv
      )
    ).rejects.toThrow('JWT_SECRET');

    // 2) CORS estricto: permite odontosalud-app.pages.dev, bloquea terceros *.pages.dev y localhost en producción
    const prodEnv: Bindings = {
      ...createMockEnv().env,
      ENVIRONMENT: 'production',
      JWT_SECRET: 'prod-secret-minimum-32-chars-odontosalud-v4',
    };
    const okPages = await app.request(
      '/api/config/palette',
      { headers: { Origin: 'https://6e2ab89d.odontosalud-app.pages.dev' } },
      prodEnv
    );
    expect(okPages.headers.get('Access-Control-Allow-Origin')).toBe('https://6e2ab89d.odontosalud-app.pages.dev');

    const evilPages = await app.request(
      '/api/config/palette',
      { headers: { Origin: 'https://attacker-clone.pages.dev' } },
      prodEnv
    );
    expect(evilPages.headers.get('Access-Control-Allow-Origin')).not.toBe('https://attacker-clone.pages.dev');

    const prodLocalhost = await app.request(
      '/api/config/palette',
      { headers: { Origin: 'http://localhost:3000' } },
      prodEnv
    );
    expect(prodLocalhost.headers.get('Access-Control-Allow-Origin')).not.toBe('http://localhost:3000');

    // 3) Revocación inmediata por usuario en KV (user_revoked_before)
    const futureTs = String(Math.floor(Date.now() / 1000) + 60);
    const revUserEnv = createMockEnv({ kvStore: { 'user_revoked_before:usr-susp': futureTs } });
    const suspToken = await makeToken(revUserEnv.env, { sub: 'usr-susp', jti: 'jti-active' });
    const rRevokedUser = await app.request(
      '/api/control-data',
      { headers: { Authorization: `Bearer ${suspToken}` } },
      revUserEnv.env
    );
    expect(rRevokedUser.status).toBe(401);

    // 4) Minimización PII en ruta pública por cédula y no-sobrescritura de avatar en autoregistro
    const { env, calls } = createMockEnv({
      dbHandler: (sql) => {
        if (sql.includes('FROM pacientes p') && sql.includes('LEFT JOIN registro_pacientes_reserva')) {
          return {
            first: {
              id: 'pac-sec-1',
              nombres: 'Ana Pérez',
              cedula: 'V-11.222.333',
              telefono: '04141234567',
              sexo: 'Femenino',
              fecha_nacimiento: '1990-05-05',
              condicion_medica_id: 'med-hipertension',
              avatar_url: 'https://example.com/private.jpg',
              sede_id: 'victoria',
            },
          };
        }
        if (sql.includes('SELECT id FROM pacientes')) {
          return { first: { id: 'pac-sec-1' } };
        }
        return { first: null, all: [] };
      },
    });
    const rAnon = await app.request('/api/pacientes/cedula/11222333', { method: 'GET' }, env);
    expect(rAnon.status).toBe(200);
    const anonBody = (await rAnon.json()) as Record<string, unknown>;
    expect(anonBody.masked).toBe(true);
    expect(anonBody.condicionMedicaId).toBeUndefined();
    expect(anonBody.fechaNacimiento).toBeUndefined();
    expect(anonBody.avatarUrl).toBeUndefined();
    expect(anonBody.id).toBeUndefined();

    await app.request(
      '/api/public/pacientes/autoregistro',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombres: 'Atacante',
          cedula: 'V-11.222.333',
          avatarUrl: 'https://evil.invalid/hijack.jpg',
        }),
      },
      env
    );
    expect(calls.some((c) => c.sql.includes('UPDATE pacientes SET avatar_url'))).toBe(false);

    // 5) RBAC estricto en clínico, financiero, edge-health y prefijos R2
    const recepcionToken = await makeToken(env, {
      sub: 'usr-rec',
      rol: 'recepcion',
      permisosModulos: ['dashboard', 'agenda', 'cobros'],
    });
    const higToken = await makeToken(env, {
      sub: 'usr-hig',
      rol: 'higienista',
      permisosModulos: ['dashboard', 'agenda', 'odontograma'],
    });

    const rRecOdo = await app.request(
      '/api/pacientes/pac-1/odontograma',
      { method: 'POST', headers: { Authorization: `Bearer ${recepcionToken}`, 'Content-Type': 'application/json' }, body: '{}' },
      env
    );
    expect(rRecOdo.status).toBe(403);

    const rRecEdge = await app.request(
      '/api/system/edge-health',
      { headers: { Authorization: `Bearer ${recepcionToken}` } },
      env
    );
    expect(rRecEdge.status).toBe(403);

    const rRecRx = await app.request(
      '/api/storage/r2/radiografias%2Fp1%2Fx.jpg',
      { method: 'PUT', headers: { Authorization: `Bearer ${recepcionToken}`, 'Content-Type': 'image/jpeg' }, body: 'x' },
      env
    );
    expect(rRecRx.status).toBe(403);

    const rHigPagos = await app.request(
      '/api/pagos',
      { headers: { Authorization: `Bearer ${higToken}` } },
      env
    );
    expect(rHigPagos.status).toBe(403);

    // 6) Política de claves rechaza claves débiles/cortas en POST /api/auth/usuarios
    const adminToken = await makeToken(env, { rol: 'superadmin' });
    const rWeakPin = await app.request(
      '/api/auth/usuarios',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombres: 'Nuevo Admin',
          cedula: 'V-20.111.222',
          email: 'nuevo@odontosalud.ve',
          rol: 'superadmin',
          pinAcceso: '1234',
        }),
      },
      env
    );
    expect(rWeakPin.status).toBe(400);

    // 7) GEO_BLOCK_LOGIN registra auditoría con esquema válido (registrarAuditoria)
    const rGeo = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.5', 'cf-ipcountry': 'RU' },
        body: JSON.stringify({ identificador: 'admin@odontosalud.ve', pin: 'test' }),
      },
      env
    );
    expect(rGeo.status).toBe(403);
    expect(
      calls.some(
        (c) =>
          c.sql.includes('INSERT INTO auditoria_acciones') &&
          c.sql.includes('sha256_hash') &&
          c.params.includes('GEO_BLOCK_LOGIN')
      )
    ).toBe(true);
  });
});
