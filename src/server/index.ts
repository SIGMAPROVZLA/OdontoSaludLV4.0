import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { SignJWT, jwtVerify } from 'jose';
import { getFechaHoyVenezuelaIso, normalizarFechaCitaIso } from '../utils/dateNormalization';
import {
  buildClinicExecutiveReport,
  resolveReportPeriod,
  type RawCitaRow,
  type RawEgresoRow,
  type RawHonorarioRow,
  type RawPagoRow,
  type RawPresupuestoRow,
} from '../utils/clinicReportEngine';
import {
  generateVictoriaChatAuditReport,
  generateVictoriaExecutiveAnalysis,
  getVictoriaRuntimeConfig,
  handleVictoriaPatientChat,
  redactPiiForChatHistory,
  saveVictoriaRuntimeConfig,
} from './victoriaCore';
import {
  acquireWhatsAppBurstLock,
  claimTelegramUpdateId,
  handleTelegramCommand,
  isTelegramChatAllowed,
  notifyTelegramCierreCaja,
  sendTelegramMessage,
  sendWhatsAppTextMessage,
  timingSafeStringEqual,
  verifyMetaWebhookSignature,
} from './victoriaMessaging';
import {
  getBackupCursorStatus,
  runProgressiveD1BackupToR2,
} from './scheduledBackup';
import type { InformeSedeFiltro, SedeId } from '../types/clinical';

export type RolUsuarioSistema =
  | 'superadmin'
  | 'directora_clinica'
  | 'odontologo'
  | 'higienista'
  | 'recepcion';

export interface AuthTokenPayload {
  sub: string;
  jti: string;
  nombres: string;
  cedula: string;
  email: string;
  rol: RolUsuarioSistema;
  sedeAsignada: string;
  permisosModulos: string[];
  iat?: number;
}

export type Bindings = {
  DB: D1Database;
  CACHE: KVNamespace;
  STORAGE: R2Bucket;
  AI?: { run: (model: string, input: Record<string, unknown>) => Promise<any> };
  ENVIRONMENT: string;
  JWT_SECRET?: string;
  R2_SIGNING_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  BOOTSTRAP_ADMIN_PIN?: string;
  BOOTSTRAP_ADMIN_CEDULA?: string;
  BOOTSTRAP_ADMIN_NOMBRES?: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ALLOWED_CHAT_IDS?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  BACKUP_ENCRYPTION_KEY?: string;
};

type Variables = {
  sedeId: string;
  authUser?: AuthTokenPayload;
};

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.onError((err, c) => {
  console.error('Worker unhandled error:', err);
  return c.json({ success: false, error: 'Error interno en el borde de Cloudflare' }, 500);
});

function isAllowedCorsOrigin(origin: string, env?: Bindings): boolean {
  if (!origin) return false;
  if (
    env?.ENVIRONMENT !== 'production' &&
    (origin === 'http://localhost:3000' ||
      origin === 'http://127.0.0.1:3000' ||
      origin === 'http://localhost:5173' ||
      origin === 'http://127.0.0.1:5173')
  ) {
    return true;
  }
  if (/^https:\/\/([a-z0-9-]+\.)?odontosalud-app\.pages\.dev$/i.test(origin)) {
    return true;
  }
  if (/^https:\/\/([a-z0-9-]+\.)?odontosaludlv\.com$/i.test(origin)) {
    return true;
  }
  if (/^https:\/\/([a-z0-9-]+\.)?odontosaludlavictoria\.com(\.ve)?$/i.test(origin)) {
    return true;
  }
  const extra = (env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return extra.includes(origin);
}

export function enmascararNombrePaciente(fullName: string): string {
  const words = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'Paciente Verificado';
  return words
    .map((w) => (w.length <= 2 ? `${w[0] || '*'}***` : `${w.slice(0, 2)}****`))
    .join(' ');
}

export function enmascararTelefonoPaciente(tel: string): string {
  const digits = String(tel || '').replace(/\D/g, '');
  if (digits.length < 7) return '***-****';
  const prefix = digits.startsWith('58') ? `+58 ${digits.slice(2, 5)}` : digits.slice(0, 4);
  return `${prefix}-***-${digits.slice(-4)}`;
}

function validarAntiBotPublico(
  body: Record<string, unknown> | null | undefined,
  authUser?: AuthTokenPayload
): { ok: true } | { ok: false; status: 400 | 429; error: string } {
  if (authUser) return { ok: true };
  const hp = typeof body?._hpWebsite === 'string' ? body._hpWebsite.trim() : typeof body?.website === 'string' ? body.website.trim() : '';
  if (hp.length > 0) {
    return { ok: false, status: 400, error: 'Solicitud rechazada por validación anti-bot.' };
  }
  const startedAt = Number(body?._formStartedAt || 0);
  if (startedAt > 0 && Date.now() - startedAt < 1200) {
    return {
      ok: false,
      status: 429,
      error: 'Por favor tómate un segundo para verificar tus datos antes de enviar.',
    };
  }
  return { ok: true };
}

async function checkKvRateLimit(
  cache: KVNamespace | undefined,
  key: string,
  maxHits: number
): Promise<boolean> {
  if (!cache) return true;
  try {
    const currentHits = Number((await cache.get(key)) || '0');
    if (currentHits >= maxHits) return false;
    await cache.put(key, String(currentHits + 1), { expirationTtl: 65 });
  } catch {
    // Continuar sin bloquear si KV local está en modo efímero
  }
  return true;
}

// Middleware CORS con lista blanca explícita (OWASP A05)
app.use(
  '*',
  cors({
    origin: (origin, c) => (isAllowedCorsOrigin(origin, c.env) ? origin : ''),
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'x-sede-id', 'x-forensic-sha256', 'x-forensic-doctor'],
    exposeHeaders: ['X-Edge-Latency-Ms', 'X-Edge-SLA-Target', 'X-Forensic-SHA256'],
  })
);

// Middleware Multisede + Rate Limiting en KV + Medición de Latencia Anycast (< 50ms SLA)
app.use('/api/*', async (c, next) => {
  const startMs = Date.now();
  const sedeHeader = c.req.header('x-sede-id') || 'victoria';
  c.set('sedeId', sedeHeader);

  const clientIp = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || '127.0.0.1';
  const minuteBucket = Math.floor(Date.now() / 60000);
  const path = c.req.path;
  const hasBearer = (c.req.header('authorization') || '').startsWith('Bearer ');

  // Rate Limiting granular en KV para consultas públicas (anti-enumeración de cédulas)
  if (c.req.method === 'GET' && path.startsWith('/api/pacientes/cedula/')) {
    const allowed = await checkKvRateLimit(c.env.CACHE, `rl_pub_ced:${clientIp}:${minuteBucket}`, 20);
    if (!allowed) {
      return c.json(
        { success: false, error: 'Demasiadas consultas de cédula en 1 minuto. Intente nuevamente.' },
        429
      );
    }
  } else if (c.req.method === 'GET' && path.startsWith('/api/public/')) {
    const allowed = await checkKvRateLimit(c.env.CACHE, `rl_pub_cat:${clientIp}:${minuteBucket}`, 60);
    if (!allowed) {
      return c.json(
        { success: false, error: 'Límite temporal de consultas públicas excedido. Intente en 60 segundos.' },
        429
      );
    }
  }

  // Rate Limiting general para mutaciones y estricto para altas públicas anónimas (AGENTS.md §1)
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
    const allowedGlobal = await checkKvRateLimit(c.env.CACHE, `rate_limit:${clientIp}:${minuteBucket}`, 181);
    if (!allowedGlobal) {
      return c.json(
        { success: false, error: 'Límite de tasa excedido en el borde (Rate Limit KV). Intente en 60 segundos.' },
        429
      );
    }

    const isPublicBookingWrite =
      path === '/api/public/pacientes/autoregistro' || (path === '/api/citas' && !hasBearer);
    if (isPublicBookingWrite) {
      const allowedPublic = await checkKvRateLimit(c.env.CACHE, `rl_pub_write:${clientIp}:${minuteBucket}`, 10);
      if (!allowedPublic) {
        return c.json(
          { success: false, error: 'Demasiadas solicitudes de reserva desde esta red (Rate Limit KV). Intente en 60 segundos.' },
          429
        );
      }
    }
  }

  await next();
  const elapsedMs = Date.now() - startMs;
  c.header('X-Edge-Latency-Ms', String(elapsedMs));
  c.header('X-Edge-SLA-Target', '50ms');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
});

// =========================================================================
// CRIPTOGRAFÍA EN EL BORDE (JWT jose, PBKDF2, HMAC R2) Y MIDDLEWARE AUTH/RBAC
// =========================================================================
const DEFAULT_DEV_JWT_SECRET = 'odontosalud-local-edge-jwt-secret-v4';
let warnedMissingJwtSecret = false;

function getJwtSecretKey(env?: Bindings): Uint8Array {
  const secret = env?.JWT_SECRET?.trim();
  if (!secret) {
    if (env?.ENVIRONMENT === 'production') {
      throw new Error('SECURITY_MISCONFIGURATION: JWT_SECRET obligatorio en producción.');
    }
    if (!warnedMissingJwtSecret) {
      warnedMissingJwtSecret = true;
      console.warn('Advertencia: JWT_SECRET no definido en entorno local; usando clave de desarrollo.');
    }
    return new TextEncoder().encode(DEFAULT_DEV_JWT_SECRET);
  }
  if (env?.ENVIRONMENT === 'production' && secret.length < 24) {
    throw new Error('SECURITY_MISCONFIGURATION: JWT_SECRET debe tener al menos 24 caracteres en producción.');
  }
  return new TextEncoder().encode(secret);
}

function getR2SigningSecretKey(env?: Bindings): Uint8Array {
  const r2Secret = env?.R2_SIGNING_SECRET?.trim();
  if (r2Secret && r2Secret.length >= 24) {
    return new TextEncoder().encode(r2Secret);
  }
  return getJwtSecretKey(env);
}

async function revokeUserSessions(cache: KVNamespace | undefined, userId: string): Promise<void> {
  if (!cache || !userId) return;
  try {
    await cache.put(`user_revoked_before:${userId}`, String(Math.floor(Date.now() / 1000)), {
      expirationTtl: 43200,
    });
  } catch {
    // Continuar si KV local no está disponible
  }
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex: string): Uint8Array {
  const clean = (hex || '').trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPinPbkdf2(pin: string, providedSaltHex?: string): Promise<{ hashHex: string; saltHex: string }> {
  const saltBytes = providedSaltHex
    ? fromHex(providedSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));
  const saltHex = providedSaltHex || toHex(saltBytes);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return { hashHex: toHex(new Uint8Array(bits)), saltHex };
}

async function verifyPinPbkdf2(pin: string, storedHashHex: string, saltHex: string): Promise<boolean> {
  if (!pin || !storedHashHex || !saltHex) return false;
  const { hashHex } = await hashPinPbkdf2(pin, saltHex);
  return constantTimeEqual(hashHex, storedHashHex);
}

export async function signAuthJwt(payload: AuthTokenPayload, env?: Bindings): Promise<string> {
  return await new SignJWT({
    nombres: payload.nombres,
    cedula: payload.cedula,
    email: payload.email,
    rol: payload.rol,
    sedeAsignada: payload.sedeAsignada,
    permisosModulos: payload.permisosModulos,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('12h')
    .setSubject(payload.sub)
    .setJti(payload.jti)
    .sign(getJwtSecretKey(env));
}

export async function verifyAuthJwt(token: string, env?: Bindings): Promise<AuthTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey(env), { algorithms: ['HS256'] });
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string' ||
      typeof payload.rol !== 'string' ||
      typeof payload.nombres !== 'string'
    ) {
      return null;
    }
    return {
      sub: payload.sub,
      jti: payload.jti,
      nombres: payload.nombres,
      cedula: typeof payload.cedula === 'string' ? payload.cedula : '',
      email: typeof payload.email === 'string' ? payload.email : '',
      rol: payload.rol as RolUsuarioSistema,
      sedeAsignada: typeof payload.sedeAsignada === 'string' ? payload.sedeAsignada : 'victoria',
      permisosModulos: Array.isArray(payload.permisosModulos)
        ? payload.permisosModulos.filter((m): m is string => typeof m === 'string')
        : ['dashboard'],
      iat: typeof payload.iat === 'number' ? payload.iat : undefined,
    };
  } catch {
    return null;
  }
}

async function computeHmacHex(message: string, env?: Bindings): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    getR2SigningSecretKey(env) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return toHex(new Uint8Array(sig));
}

async function signR2AccessUrl(rawKey: string, env?: Bindings, ttlSeconds = 3600): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = await computeHmacHex(`${rawKey}|${exp}`, env);
  return `/api/storage/r2/${encodeURIComponent(rawKey)}?exp=${exp}&sig=${sig}`;
}

async function verifyR2AccessSignature(
  rawKey: string,
  expStr: string | undefined,
  sig: string | undefined,
  env?: Bindings
): Promise<boolean> {
  if (!expStr || !sig) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = await computeHmacHex(`${rawKey}|${exp}`, env);
  return constantTimeEqual(expected, sig);
}

function isAdminRole(user?: AuthTokenPayload): boolean {
  return Boolean(user && (user.rol === 'superadmin' || user.rol === 'directora_clinica'));
}

function requireRoles(c: Context<{ Bindings: Bindings; Variables: Variables }>, allowed: RolUsuarioSistema[]) {
  const user = c.get('authUser');
  if (!user || (!isAdminRole(user) && !allowed.includes(user.rol))) {
    return c.json({ success: false, error: 'Permisos insuficientes para esta operación.' }, 403);
  }
  return null;
}

function requireBillingAccess(c: Context<{ Bindings: Bindings; Variables: Variables }>) {
  const user = c.get('authUser');
  if (!user || (!isAdminRole(user) && user.rol !== 'recepcion' && !user.permisosModulos.includes('cobros'))) {
    return c.json({ success: false, error: 'Permisos insuficientes para operaciones financieras.' }, 403);
  }
  return null;
}

function isPublicApiRoute(method: string, path: string): boolean {
  if (method === 'OPTIONS') return true;
  if (method === 'POST' && path === '/api/auth/login') return true;
  if (method === 'GET' && path === '/api/tasas/bcv') return true;
  if (method === 'GET' && path === '/api/config/palette') return true;
  if (method === 'GET' && path === '/api/config/sedes') return true;
  if (method === 'GET' && path === '/api/public/reserva-catalogo') return true;
  if (method === 'POST' && path === '/api/public/metrics') return true;
  if (method === 'POST' && path === '/api/public/confirmar-cita') return true;
  if (method === 'POST' && path === '/api/public/pacientes/autoregistro') return true;
  if (method === 'POST' && path === '/api/public/victoria/chat') return true;
  if (method === 'POST' && path === '/api/webhooks/telegram') return true;
  if ((method === 'GET' || method === 'POST') && path === '/api/webhooks/whatsapp') return true;
  if (method === 'GET' && path.startsWith('/api/pacientes/cedula/')) return true;
  if (method === 'POST' && path === '/api/citas') return true;
  if (method === 'GET' && path.startsWith('/api/storage/r2/')) return true;
  return false;
}

// Middleware de Autenticación JWT + Revocación KV en /api/*
app.use('/api/*', async (c, next) => {
  const authHeader = c.req.header('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const payload = await verifyAuthJwt(token, c.env);
    if (payload) {
      let revoked = false;
      if (c.env.CACHE) {
        try {
          const [jtiRevoked, userRevokedBeforeRaw] = await Promise.all([
            c.env.CACHE.get(`revoked:${payload.jti}`),
            c.env.CACHE.get(`user_revoked_before:${payload.sub}`),
          ]);
          if (jtiRevoked) {
            revoked = true;
          } else if (userRevokedBeforeRaw) {
            const revokedBefore = Number(userRevokedBeforeRaw);
            if (Number.isFinite(revokedBefore) && (!payload.iat || payload.iat <= revokedBefore)) {
              revoked = true;
            }
          }
        } catch {}
      }
      if (!revoked) {
        c.set('authUser', payload);
      }
    }
  }

  if (!c.get('authUser') && !isPublicApiRoute(c.req.method, c.req.path)) {
    return c.json({ success: false, error: 'Autenticación requerida. Inicia sesión clínica.' }, 401);
  }

  await next();
});

// Utilidad criptográfica SHA-256 en el borde (Web Crypto API nativa)
async function computeServerSha256(payload: string): Promise<string> {
  const data = new TextEncoder().encode(payload);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

interface OcrEdgeExtractionResult {
  referencia: string | null;
  monto: number | null;
  moneda: 'USD' | 'BS' | null;
  banco: string | null;
  fechaTexto: string | null;
  confianza: 'alta' | 'media' | 'baja';
  textoCompleto?: string;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  try {
    const base64Part = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const bin = atob(base64Part);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function consumeDailyAiQuota(
  cache: KVNamespace | undefined,
  bucketKey: string,
  maxDaily: number
): Promise<boolean> {
  if (!cache) return true;
  try {
    const hoyVe = getFechaHoyVenezuelaIso();
    const kvKey = `ocr_ai_quota:${bucketKey}:${hoyVe}`;
    const raw = await cache.get(kvKey);
    const current = raw ? parseInt(raw, 10) || 0 : 0;
    if (current >= maxDaily) return false;
    await cache.put(kvKey, String(current + 1), { expirationTtl: 86400 });
    return true;
  } catch {
    return true;
  }
}

async function extractBankReceiptWithWorkersAi(
  ai: Bindings['AI'],
  cache: KVNamespace | undefined,
  imageDataUrl: string,
  quotaBucket: 'live' | 'audit',
  maxDailyCalls: number
): Promise<{ ok: boolean; code?: string; data?: OcrEdgeExtractionResult }> {
  if (!ai || typeof ai.run !== 'function') {
    return { ok: false, code: 'AI_UNAVAILABLE' };
  }
  const bytes = dataUrlToUint8Array(imageDataUrl);
  if (!bytes || bytes.length < 32) {
    return { ok: false, code: 'INVALID_IMAGE' };
  }
  const withinQuota = await consumeDailyAiQuota(cache, quotaBucket, maxDailyCalls);
  if (!withinQuota) {
    return { ok: false, code: 'QUOTA_GUARD' };
  }

  try {
    const res = await ai.run('@cf/meta/llama-3.2-11b-vision-instruct', {
      messages: [
        {
          role: 'user',
          content:
            'Extrae de este comprobante bancario venezolano SOLO un JSON estricto con claves: {"banco": string|null, "referencia": string|null, "monto": number|null, "moneda": "BS"|"USD"|null, "fecha": string|null}. No incluyas teléfonos 0414/0424/0412 en referencia.',
        },
      ],
      image: Array.from(bytes),
      max_tokens: 110,
    });

    const rawOutput = String(res?.response || res?.result?.response || JSON.stringify(res || ''));
    const jsonMatch = rawOutput.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { ok: false, code: 'PARSE_ERROR' };
    }
    const parsed = JSON.parse(jsonMatch[0]);
    const refStr = parsed?.referencia ? String(parsed.referencia).replace(/[^0-9]/g, '') : '';
    const referencia = refStr.length >= 4 ? refStr : null;
    const montoVal = parsed?.monto !== null && parsed?.monto !== undefined ? Number(parsed.monto) : null;
    const monto = montoVal && !isNaN(montoVal) && montoVal > 0 ? montoVal : null;
    const moneda = parsed?.moneda === 'USD' || parsed?.moneda === 'BS' ? parsed.moneda : monto ? 'BS' : null;
    const banco = parsed?.banco ? String(parsed.banco).trim() : null;

    return {
      ok: true,
      data: {
        referencia,
        monto,
        moneda,
        banco,
        fechaTexto: parsed?.fecha ? String(parsed.fecha) : null,
        confianza: referencia && monto ? 'alta' : referencia || monto ? 'media' : 'baja',
        textoCompleto: rawOutput,
      },
    };
  } catch {
    return { ok: false, code: 'AI_ERROR' };
  }
}

// Registro Inmutable de Auditoría y Seguridad en Cloudflare D1 (AGENTS.md §3.4 y §7.2)
async function registrarAuditoria(
  db: D1Database,
  params: {
    modulo: 'odontograma' | 'presupuesto' | 'cobros' | 'cierre_caja' | 'paleta_corporativa' | 'seguridad_forense';
    accion: string;
    actor?: string;
    sedeId?: string;
    entidadId?: string;
    detalle: string;
    sha256Hash?: string;
    ipCliente?: string;
  }
): Promise<void> {
  try {
    const id = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const timestampUtc = new Date().toISOString();
    const actor = params.actor || 'Dra. María Alejandra Domínguez';
    const sedeId = params.sedeId || 'victoria';
    const sealHash =
      params.sha256Hash ||
      (await computeServerSha256(`${id}|${params.modulo}|${params.accion}|${actor}|${params.detalle}|${timestampUtc}`));

    await db
      .prepare(
        `INSERT INTO auditoria_acciones (
          id, modulo, accion, actor, sede_id, entidad_id, detalle, sha256_hash, ip_cliente, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
      )
      .bind(
        id,
        params.modulo,
        params.accion,
        actor,
        sedeId,
        params.entidadId || null,
        params.detalle,
        sealHash,
        params.ipCliente || '127.0.0.1'
      )
      .run();
  } catch (err) {
    console.warn('Advertencia al escribir en auditoria_acciones:', err);
  }
}

// Ruta Raíz Informativa (Evita 404 al abrir port 8787 en el navegador)
app.get('/', (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html lang="es">
      <head>
        <meta charset="utf-8">
        <title>OdontoSaludLV 4.0 • API Backend</title>
        <style>
          body { font-family: system-ui, -apple-system, sans-serif; background: #f8f9ff; color: #0b1c30; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
          .card { background: white; padding: 2.5rem; border-radius: 1.5rem; box-shadow: 0 10px 30px rgba(15,43,72,0.08); text-align: center; max-width: 480px; border: 1px solid #e2e8f0; }
          .btn { display: inline-block; margin-top: 1.5rem; padding: 0.85rem 1.75rem; background: #005bb3; color: white; text-decoration: none; border-radius: 0.85rem; font-weight: bold; font-size: 1rem; transition: background 0.2s; }
          .btn:hover { background: #00468c; }
          .badge { display: inline-block; background: #e0f2fe; color: #0284c7; padding: 0.25rem 0.75rem; border-radius: 9999px; font-size: 0.8rem; font-weight: bold; margin-bottom: 1rem; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="badge">API Backend Activa (Cloudflare Hono)</div>
          <h1 style="margin: 0 0 0.5rem; font-size: 1.5rem;">🦷 OdontoSaludLV 4.0</h1>
          <p style="color: #64748b; font-size: 0.95rem; margin-bottom: 1.5rem;">
            El servidor de servicios y base de datos D1 está funcionando correctamente en el puerto 8787.
          </p>
          <a class="btn" href="http://localhost:3000">👉 Abrir Interfaz Visual en http://localhost:3000</a>
        </div>
      </body>
    </html>
  `);
});

// Utilidad canónica para normalización de cédulas venezolanas (V, E, J, G)
export function formatearCedulaVenezolana(raw: string): { canonical: string; cleanDigits: string; tipo: 'V' | 'E' | 'J' | 'G' } {
  const trimmed = (raw || '').trim().toUpperCase();
  let tipo: 'V' | 'E' | 'J' | 'G' = 'V';
  if (trimmed.startsWith('E')) tipo = 'E';
  else if (trimmed.startsWith('J')) tipo = 'J';
  else if (trimmed.startsWith('G')) tipo = 'G';

  const cleanDigits = trimmed.replace(/[^0-9]/g, '');
  const formattedNumber = cleanDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return {
    canonical: `${tipo}-${formattedNumber}`,
    cleanDigits,
    tipo,
  };
}

// Servicio Resiliente de Tasa de Cambio BCV (Multi-capa: En línea -> D1 Caché -> Contingencia)
async function getOrFetchBcvRate(
  db: D1Database,
  cache?: KVNamespace,
  forceRefresh = false
): Promise<{
  tasa: number;
  fuente: string;
  fechaActualizacion: string;
  esManual: boolean;
  origen: 'live_network' | 'manual_override' | 'fallback_d1' | 'contingency';
}> {
  // Asegurar tabla de persistencia en D1
  try {
    await db
      .prepare(
        `
      CREATE TABLE IF NOT EXISTS configuraciones_tasas (
        id TEXT PRIMARY KEY,
        tasa REAL NOT NULL,
        fuente TEXT NOT NULL,
        fecha_valor TEXT,
        es_manual INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `
      )
      .run();
  } catch (e) {
    console.warn('Error verificando tabla configuraciones_tasas:', e);
  }

  // 1. Verificar si existe una tasa fijada manualmente por administración (override)
  if (!forceRefresh) {
    try {
      const manualRecord = await db
        .prepare(`SELECT * FROM configuraciones_tasas WHERE id = 'bcv_usd' AND es_manual = 1`)
        .first<any>();

      if (manualRecord && manualRecord.tasa) {
        return {
          tasa: Number(manualRecord.tasa),
          fuente: manualRecord.fuente || 'Manual (Administración)',
          fechaActualizacion: manualRecord.updated_at || new Date().toISOString(),
          esManual: true,
          origen: 'manual_override',
        };
      }
    } catch {
      // Continuar al intento en línea si falla la lectura manual
    }
  }

  // 2. Consulta en vivo a API Comunitaria del BCV (DolarApi oficial) con timeout de 3.5 segundos
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    const res = await fetch('https://ve.dolarapi.com/v1/dolares/oficial', {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = (await res.json()) as any;
      const tasaNum = Number(data.promedio || data.venta || data.compra);

      if (tasaNum && !isNaN(tasaNum) && tasaNum > 0) {
        const fechaActualizacion = data.fechaActualizacion || new Date().toISOString();
        const fuente = 'BCV Oficial (DolarApi)';

        // Persistir en SQLite D1 para respaldo local
        try {
          await db
            .prepare(
              `
            INSERT INTO configuraciones_tasas (id, tasa, fuente, fecha_valor, es_manual, updated_at)
            VALUES ('bcv_usd', ?, ?, ?, 0, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET
              tasa = excluded.tasa,
              fuente = excluded.fuente,
              fecha_valor = excluded.fecha_valor,
              es_manual = 0,
              updated_at = CURRENT_TIMESTAMP
          `
            )
            .bind(tasaNum, fuente, fechaActualizacion)
            .run();
        } catch (dbErr) {
          console.warn('No se pudo guardar la tasa en D1:', dbErr);
        }

        if (cache) {
          try {
            await cache.put('bcv_rate_usd', tasaNum.toString());
          } catch {
            // Ignorar si KV local no está configurado
          }
        }

        return {
          tasa: tasaNum,
          fuente,
          fechaActualizacion,
          esManual: false,
          origen: 'live_network',
        };
      }
    }
  } catch (fetchErr) {
    console.warn('Fallo al obtener tasa BCV en vivo, activando fallback local:', fetchErr);
  }

  // 3. Fallback: Buscar último valor registrado en SQLite D1
  try {
    const saved = await db
      .prepare(`SELECT * FROM configuraciones_tasas WHERE id = 'bcv_usd'`)
      .first<any>();

    if (saved && saved.tasa) {
      return {
        tasa: Number(saved.tasa),
        fuente: saved.fuente ? `${saved.fuente} (Respaldo D1)` : 'BCV Oficial (Caché Local)',
        fechaActualizacion: saved.updated_at || new Date().toISOString(),
        esManual: Boolean(saved.es_manual),
        origen: 'fallback_d1',
      };
    }
  } catch {
    // Continuar al valor de contingencia
  }

  // 4. Contingencia de Seguridad
  const contingencia = 875.65;
  return {
    tasa: contingencia,
    fuente: 'BCV Oficial (Tasa de Contingencia OdontoSalud)',
    fechaActualizacion: new Date().toISOString(),
    esManual: false,
    origen: 'contingency',
  };
}

// 1. Pulso Clínico y Ocupación en Vivo
app.get('/api/dashboard/pulse', async (c) => {
  const db = c.env.DB;
  const cache = c.env.CACHE;
  const sedeId = c.get('sedeId');

  // Obtener tasa BCV resiliente
  const tasaData = await getOrFetchBcvRate(db, cache);
  const tasaBcv = tasaData.tasa;

  // Citas del día filtradas por sede
  const citasHoy = await db
    .prepare(
      `
      SELECT c.*, p.nombres as paciente_nombres, p.apellidos as paciente_apellidos, p.cedula as paciente_cedula, p.telefono as paciente_telefono
      FROM citas c
      JOIN pacientes p ON c.paciente_id = p.id
      WHERE c.sede_id = ? AND c.fecha_cita = date('now', '-4 hours')
      ORDER BY c.hora_inicio ASC
    `
    )
    .bind(sedeId)
    .all();

  // Boxes ocupados
  const boxesOcupados = await db
    .prepare(
      `
      SELECT box_numero, estado, doctor_nombre
      FROM citas
      WHERE sede_id = ? AND fecha_cita = date('now', '-4 hours') AND estado = 'en_sillon'
    `
    )
    .bind(sedeId)
    .all();

  // Mapear citas a formato frontend Cita
  const citasMapped = (citasHoy.results || []).map((c: any) => ({
    id: c.id,
    sedeId: c.sede_id,
    pacienteId: c.paciente_id,
    pacienteNombre: `${c.paciente_nombres || ''} ${c.paciente_apellidos || ''}`.trim() || 'Paciente',
    pacienteCedula: c.paciente_cedula || '',
    pacienteTelefono: c.paciente_telefono || '',
    doctorNombre: c.doctor_nombre || 'Dra. María Alejandra Domínguez',
    boxNumero: c.box_numero || 1,
    fechaCita: c.fecha_cita,
    horaInicio: c.hora_inicio,
    motivo: c.motivo || 'Consulta General',
    estado: c.estado || 'pendiente',
    esUrgencia: Boolean(c.es_urgencia),
    minutosTranscurridos: c.estado === 'en_sillon' ? 20 : undefined,
  }));

  // Generar estado de Boxes según la capacidad de la sede (La Victoria: 2 Boxes, Colonia Tovar: 1 Box)
  const totalBoxes = sedeId === 'victoria' ? 2 : 1;
  const boxes = Array.from({ length: totalBoxes }, (_, i) => {
    const num = i + 1;
    const ocupado = (boxesOcupados.results || []).find((b: any) => b.box_numero === num);
    if (ocupado) {
      return {
        boxNumero: num,
        estado: 'ocupado',
        doctorNombre: ocupado.doctor_nombre || 'Dra. María Alejandra Domínguez',
        pacienteNombre: 'En atención',
      };
    }
    return {
      boxNumero: num,
      estado: 'disponible',
    };
  });

  // Métricas financieras reales de D1 filtradas por sede (cero valores inventados)
  const [pendientesSedeRes, cobradoHoySedeRes]: any = await Promise.all([
    db
      .prepare(
        `SELECT COALESCE(SUM(monto_total_usd - monto_abonado_usd), 0) AS pendientes_usd
         FROM presupuestos
         WHERE estado IN ('en_espera', 'aprobado_parcial') AND sede_id = ?`
      )
      .bind(sedeId)
      .first(),
    db
      .prepare(
        `SELECT COALESCE(SUM(pg.monto_usd), 0) AS cobrado_usd
         FROM pagos pg
         JOIN presupuestos pr ON pg.presupuesto_id = pr.id
         WHERE date(pg.fecha_pago) = date('now', '-4 hours') AND pr.sede_id = ?`
      )
      .bind(sedeId)
      .first(),
  ]);

  const boxesOcupadosCount = (boxesOcupados.results || []).length;
  const ocupacionPorcentaje =
    totalBoxes > 0 ? Math.min(100, Math.round((boxesOcupadosCount / totalBoxes) * 100)) : 0;

  return c.json({
    sede: sedeId,
    tasaBcv,
    metricas: {
      citasTotal: citasMapped.length,
      enEspera: citasMapped.filter((c: any) => c.estado === 'pendiente' || c.estado === 'confirmada').length,
      ocupacionPorcentaje,
      presupuestosPendientesUsd: Number(Number(pendientesSedeRes?.pendientes_usd || 0).toFixed(2)),
      cobradoHoyUsd: Number(Number(cobradoHoySedeRes?.cobrado_usd || 0).toFixed(2)),
    },
    citasHoy: citasMapped,
    boxes,
    timestamp: new Date().toISOString(),
  });
});

// 2. Consulta y Creación de Citas
app.get('/api/citas', async (c) => {
  const db = c.env.DB;
  const sedeHeader = c.get('sedeId');
  const sedeQuery = c.req.query('sedeId');
  const sedeId = sedeQuery || sedeHeader;
  const fecha = c.req.query('fecha');
  const estado = c.req.query('estado');
  const doctor = c.req.query('doctorNombre');
  const paciente = c.req.query('pacienteId');
  const motivo = c.req.query('motivo');

  let query = `
    SELECT c.*, p.nombres, p.apellidos, p.telefono, p.cedula, p.email, p.sexo, p.fecha_nacimiento, p.condicion_medica_id
    FROM citas c
    LEFT JOIN pacientes p ON c.paciente_id = p.id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (sedeId && sedeId !== 'all' && sedeId !== 'ambas') {
    query += ` AND c.sede_id = ?`;
    params.push(sedeId);
  }

  if (fecha && fecha !== 'all') {
    query += ` AND c.fecha_cita = ?`;
    params.push(fecha);
  }

  if (estado && estado !== 'all') {
    query += ` AND c.estado = ?`;
    params.push(estado);
  }

  if (doctor && doctor !== 'all') {
    query += ` AND c.doctor_nombre LIKE '%' || ? || '%'`;
    params.push(doctor);
  }

  if (paciente) {
    query += ` AND (c.paciente_id = ? OR p.cedula LIKE '%' || ? || '%' OR p.nombres LIKE '%' || ? || '%')`;
    params.push(paciente, paciente, paciente);
  }

  if (motivo && motivo !== 'all') {
    query += ` AND c.motivo LIKE '%' || ? || '%'`;
    params.push(motivo);
  }

  query += ` ORDER BY c.fecha_cita DESC, c.hora_inicio ASC`;

  const results = await db
    .prepare(query)
    .bind(...params)
    .all();

  const mapped = (results.results || []).map((row: any) => ({
    id: row.id,
    sedeId: row.sede_id,
    pacienteId: row.paciente_id,
    pacienteNombre: `${row.nombres || ''} ${row.apellidos || ''}`.trim() || 'Paciente',
    pacienteCedula: row.cedula || '',
    pacienteTelefono: row.telefono || '',
    pacienteEmail: row.email || '',
    pacienteSexo: row.sexo || 'Femenino',
    pacienteFechaNacimiento: row.fecha_nacimiento || '',
    condicionMedicaId: row.condicion_medica_id || 'ninguna',
    doctorNombre: row.doctor_nombre || 'Dra. María Alejandra Domínguez',
    boxNumero: row.box_numero || 1,
    fechaCita: row.fecha_cita,
    horaInicio: row.hora_inicio,
    motivo: row.motivo || 'Consulta General',
    estado: row.estado || 'pendiente',
    esUrgencia: Boolean(row.es_urgencia),
  }));

  return c.json(mapped);
});

app.delete('/api/citas/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  const { id } = c.req.param();
  await db.prepare(`DELETE FROM citas WHERE id = ?`).bind(id).run();
  return c.json({ success: true, id });
});

app.post('/api/citas', async (c) => {
  const db = c.env.DB;
  const sedeId = c.get('sedeId');
  const authUser = c.get('authUser');
  const body = await c.req.json();

  const botCheck = validarAntiBotPublico(body, authUser);
  if (!botCheck.ok) {
    return c.json({ success: false, error: botCheck.error }, botCheck.status);
  }

  // 1. Normalización estricta de cédula y resolución de paciente canónico
  const rawCedula = body.pacienteCedula || '';
  const { canonical: cedulaCanonica, cleanDigits } = formatearCedulaVenezolana(rawCedula);
  if (!authUser && cleanDigits.length < 5) {
    return c.json({ success: false, error: 'Cédula de identidad inválida para reserva pública.' }, 400);
  }

  let pacienteId = body.pacienteId;

  // Buscar si el paciente ya existe en D1 por su número de cédula limpio o ID
  const pacienteExistente: any = await db
    .prepare(
      `SELECT id, nombres, apellidos, telefono, email, sexo, fecha_nacimiento, condicion_medica_id 
       FROM pacientes 
       WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
          OR id = ?`
    )
    .bind(cleanDigits, body.pacienteId || '')
    .first();

  if (pacienteExistente) {
    pacienteId = pacienteExistente.id;
    // Solo personal autenticado actualiza directamente la ficha maestra del paciente existente
    if (authUser) {
      await db
        .prepare(
          `UPDATE pacientes SET 
            cedula = ?,
            telefono = COALESCE(NULLIF(?, ''), telefono),
            email = COALESCE(NULLIF(?, ''), email),
            sexo = COALESCE(NULLIF(?, ''), sexo),
            fecha_nacimiento = COALESCE(NULLIF(?, ''), fecha_nacimiento),
            condicion_medica_id = COALESCE(NULLIF(?, ''), condicion_medica_id)
          WHERE id = ?`
        )
        .bind(
          cedulaCanonica,
          body.pacienteTelefono || '',
          body.pacienteEmail || '',
          body.pacienteSexo || '',
          body.pacienteFechaNacimiento || '',
          body.pacienteCondicionMedicaId || '',
          pacienteId
        )
        .run();
    }
  } else if (cleanDigits && body.pacienteNombre) {
    // Si es un paciente completamente nuevo, crearlo con ID único
    pacienteId = pacienteId || `pac-${Date.now()}`;
    const parts = body.pacienteNombre.trim().split(' ');
    const nombres = parts[0] || '';
    const apellidos = parts.slice(1).join(' ') || '';

    await db
      .prepare(
        `INSERT INTO pacientes (id, cedula, nombres, apellidos, telefono, email, sexo, fecha_nacimiento, condicion_medica_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        pacienteId,
        cedulaCanonica,
        nombres,
        apellidos,
        body.pacienteTelefono || '',
        body.pacienteEmail || '',
        body.pacienteSexo || 'Femenino',
        body.pacienteFechaNacimiento || null,
        body.pacienteCondicionMedicaId || 'ninguna'
      )
      .run();
  } else {
    pacienteId = pacienteId || `pac-${Date.now()}`;
  }

  // Evitar spam de múltiples citas pendientes simultáneas en portal anónimo
  if (!authUser) {
    const pendingCountRow: any = await db
      .prepare(`SELECT COUNT(*) AS total FROM citas WHERE paciente_id = ? AND estado = 'pendiente'`)
      .bind(pacienteId)
      .first();
    if (Number(pendingCountRow?.total || 0) >= 3) {
      return c.json(
        {
          success: false,
          code: 'MAX_PENDING_BOOKINGS',
          error:
            'Ya cuentas con 3 solicitudes de cita pendientes por confirmar. Por favor comunícate por WhatsApp con recepción.',
        },
        429
      );
    }
  }

  // Sincronizar también con registro_pacientes_reserva de forma controlada
  try {
    await db
      .prepare(
        `INSERT INTO registro_pacientes_reserva (id, nombres, cedula, telefono, email, sexo, fecha_nacimiento, condicion_medica_id, motivo, fecha_cita, hora_inicio, doctor_nombre, sede_id, estado, es_urgencia)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', ?)
         ON CONFLICT(id) DO UPDATE SET
           motivo = excluded.motivo,
           fecha_cita = excluded.fecha_cita,
           hora_inicio = excluded.hora_inicio,
           doctor_nombre = excluded.doctor_nombre,
           sede_id = excluded.sede_id`
      )
      .bind(
        pacienteId,
        body.pacienteNombre || 'Paciente',
        cedulaCanonica,
        body.pacienteTelefono || '',
        body.pacienteEmail || '',
        body.pacienteSexo || 'Femenino',
        body.pacienteFechaNacimiento || '',
        body.pacienteCondicionMedicaId || 'ninguna',
        body.motivo || 'Consulta General',
        normalizarFechaCitaIso(body.fechaCita),
        body.horaInicio || '09:00 AM',
        body.doctorNombre || 'Dra. María Alejandra Domínguez',
        sedeId,
        body.esUrgencia ? 1 : 0
      )
      .run();
  } catch (_) {}

  const fechaCita = normalizarFechaCitaIso(body.fechaCita);
  const horaInicio = body.horaInicio || '09:00 AM';

  // 2. Control anti-duplicados estricto de citas:
  // Comprobar si el paciente ya tiene una cita activa para esa misma fecha y hora
  const citaExistente: any = await db
    .prepare(
      `SELECT id, estado, doctor_nombre, box_numero 
       FROM citas 
       WHERE paciente_id = ? AND fecha_cita = ? AND hora_inicio = ? AND estado != 'cancelada'`
    )
    .bind(pacienteId, fechaCita, horaInicio)
    .first();

  if (citaExistente) {
    return c.json({
      success: true,
      id: citaExistente.id,
      isDuplicate: true,
      message: `El paciente ya cuenta con una cita agendada en este horario con ${citaExistente.doctor_nombre}.`,
    });
  }

  const doctorNombre = body.doctorNombre || 'Dra. María Alejandra Domínguez';

  // 3. Control anti-colisión de Doctor en el mismo bloque horario
  const doctorOcupado: any = await db
    .prepare(
      `SELECT id FROM citas
       WHERE sede_id = ? AND fecha_cita = ? AND hora_inicio = ?
         AND LOWER(doctor_nombre) = LOWER(?)
         AND estado IN ('pendiente', 'confirmada', 'en_sillon')`
    )
    .bind(sedeId, fechaCita, horaInicio, doctorNombre)
    .first();

  if (doctorOcupado) {
    return c.json(
      {
        success: false,
        code: 'DOCTOR_CONFLICT',
        error: `${doctorNombre} ya tiene una cita agendada el ${fechaCita} a las ${horaInicio}.`,
      },
      409
    );
  }

  // 4. Validar disponibilidad de Box/Unidad en la sede sin permitir colisión de sillones
  const sedeRow: any = await db
    .prepare(`SELECT total_boxes FROM sedes WHERE id = ?`)
    .bind(sedeId)
    .first();
  const totalBoxes = Math.max(1, Number(sedeRow?.total_boxes) || 2);

  let boxNumero = Math.min(Math.max(1, Number(body.boxNumero) || 1), totalBoxes);
  const ocupadosRows: any = await db
    .prepare(
      `SELECT box_numero FROM citas
       WHERE sede_id = ? AND fecha_cita = ? AND hora_inicio = ?
         AND estado IN ('pendiente', 'confirmada', 'en_sillon')`
    )
    .bind(sedeId, fechaCita, horaInicio)
    .all();

  const boxesOcupados = new Set<number>(
    (ocupadosRows?.results || []).map((r: any) => Number(r.box_numero))
  );

  if (boxesOcupados.has(boxNumero)) {
    let freeBox: number | null = null;
    for (let b = 1; b <= totalBoxes; b++) {
      if (!boxesOcupados.has(b)) {
        freeBox = b;
        break;
      }
    }
    if (freeBox === null) {
      return c.json(
        {
          success: false,
          code: 'BOX_CONFLICT',
          error: `Todos los sillones de la sede están ocupados el ${fechaCita} a las ${horaInicio}.`,
        },
        409
      );
    }
    boxNumero = freeBox;
  }

  const id = `cita-${Date.now()}`;

  const estadoCita = authUser ? body.estado || 'pendiente' : 'pendiente';

  // Insertar Cita Única
  await db
    .prepare(
      `INSERT INTO citas (id, sede_id, paciente_id, doctor_nombre, box_numero, fecha_cita, hora_inicio, motivo, estado, es_urgencia)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      sedeId,
      pacienteId,
      doctorNombre,
      boxNumero,
      fechaCita,
      horaInicio,
      body.motivo || 'Consulta General',
      estadoCita,
      body.esUrgencia ? 1 : 0
    )
    .run();

  return c.json({ success: true, id, boxNumero, isDuplicate: false });
});

// Actualizar estado de una cita (Aprobar, Pasar a sillón, Cancelar, Ajustar Horario)
app.patch('/api/citas/:id/estado', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista', 'recepcion']);
  if (denied) return denied;
  const db = c.env.DB;
  const { id } = c.req.param();
  const { estado, boxNumero, horaInicio, fechaCita, doctorNombre } = await c.req.json();

  let query = 'UPDATE citas SET estado = ?';
  const params: any[] = [estado];

  if (boxNumero) {
    query += ', box_numero = ?';
    params.push(boxNumero);
  }
  if (horaInicio) {
    query += ', hora_inicio = ?';
    params.push(horaInicio);
  }
  if (fechaCita) {
    query += ', fecha_cita = ?';
    params.push(normalizarFechaCitaIso(fechaCita));
  }
  if (doctorNombre) {
    query += ', doctor_nombre = ?';
    params.push(doctorNombre);
  }

  query += ' WHERE id = ?';
  params.push(id);

  await db.prepare(query).bind(...params).run();

  return c.json({ success: true, id, estado, boxNumero, horaInicio });
});

// Aprobación de citas en lote (Bulk action)
app.post('/api/citas/aprobar-lote', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista', 'recepcion']);
  if (denied) return denied;
  const db = c.env.DB;
  const { ids } = await c.req.json();

  if (Array.isArray(ids) && ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',');
    await db
      .prepare(`UPDATE citas SET estado = 'confirmada' WHERE id IN (${placeholders})`)
      .bind(...ids)
      .run();
  }

  return c.json({ success: true, count: ids?.length || 0 });
});

// Endpoint directo de consulta de paciente por Cédula con perfil integral (sexo, nacimiento, patología)
app.get('/api/pacientes/cedula/:cedula', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const rawCedula = c.req.param('cedula');
  const cleanCedula = rawCedula.replace(/[^0-9]/g, '');

  const row: any = await db.prepare(`
    SELECT 
      p.id,
      TRIM(p.nombres || ' ' || COALESCE(p.apellidos, '')) AS nombres,
      p.cedula,
      p.telefono,
      COALESCE(p.email, r.email, '') AS email,
      COALESCE(p.sexo, r.sexo, 'Femenino') AS sexo,
      COALESCE(p.fecha_nacimiento, r.fecha_nacimiento, '') AS fecha_nacimiento,
      COALESCE(p.condicion_medica_id, r.condicion_medica_id, 'ninguna') AS condicion_medica_id,
      COALESCE(p.avatar_url, '') AS avatar_url,
      COALESCE(r.motivo, 'Evaluación Integral Odontológica') AS motivo,
      COALESCE(r.fecha_cita, '2024-10-25') AS fecha_cita,
      COALESCE(r.hora_inicio, '09:00 AM') AS hora_inicio,
      COALESCE(r.doctor_nombre, 'Dra. María Alejandra Domínguez') AS doctor_nombre,
      COALESCE(r.sede_id, 'victoria') AS sede_id,
      COALESCE(r.estado, 'confirmada') AS estado
    FROM pacientes p
    LEFT JOIN registro_pacientes_reserva r 
      ON REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(p.cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = 
         REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(r.cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '')
    WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(p.cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
    UNION
    SELECT 
      r.id,
      r.nombres,
      r.cedula,
      r.telefono,
      COALESCE(r.email, '') AS email,
      COALESCE(r.sexo, 'Femenino') AS sexo,
      COALESCE(r.fecha_nacimiento, '') AS fecha_nacimiento,
      COALESCE(r.condicion_medica_id, 'ninguna') AS condicion_medica_id,
      '' AS avatar_url,
      r.motivo,
      r.fecha_cita,
      r.hora_inicio,
      r.doctor_nombre,
      r.sede_id,
      r.estado
    FROM registro_pacientes_reserva r
    WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(r.cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
    LIMIT 1
  `).bind(cleanCedula, cleanCedula).first();

  if (!row) {
    return c.json({ error: 'Paciente no encontrado' }, 404);
  }

  if (!c.get('authUser')) {
    return c.json({
      masked: true,
      nombres: enmascararNombrePaciente(row.nombres || 'Paciente'),
      cedula: row.cedula,
      telefono: enmascararTelefonoPaciente(row.telefono || ''),
      sedeId: row.sede_id,
    });
  }

  // Consultar presupuestos con saldo deudor en D1 (solo para usuarios autenticados)
  const deudasRes: any = await db
    .prepare(`
      SELECT
        pr.id,
        pr.codigo,
        pr.paciente_id,
        pr.sede_id,
        pr.monto_total_usd,
        COALESCE(pr.monto_abonado_usd, 0) AS monto_abonado_usd,
        ROUND(MAX(0, pr.monto_total_usd - COALESCE(pr.monto_abonado_usd, 0)), 2) AS saldo_pendiente_usd,
        COALESCE(pr.tasa_bcv_referencia, 0) AS tasa_bcv_referencia,
        pr.procedimiento,
        pr.odontologo_id,
        pr.odontologo_nombre,
        pr.higienista_id,
        pr.higienista_nombre,
        pr.estado,
        pr.created_at
      FROM presupuestos pr
      LEFT JOIN pacientes pac ON pr.paciente_id = pac.id
      WHERE (
        pr.paciente_id = ?
        OR REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(COALESCE(pac.cedula, '')), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
      )
        AND pr.estado NOT IN ('anulado', 'pagado')
        AND ROUND(pr.monto_total_usd - COALESCE(pr.monto_abonado_usd, 0), 2) > 0
      ORDER BY pr.created_at DESC
    `)
    .bind(row.id, cleanCedula)
    .all();

  const presupuestosPendientes = (deudasRes?.results || []).map((pr: any) => ({
    id: pr.id,
    codigo: pr.codigo,
    pacienteId: pr.paciente_id,
    pacienteNombre: row.nombres,
    pacienteCedula: row.cedula,
    sedeId: pr.sede_id || row.sede_id || 'victoria',
    montoTotalUsd: Number(pr.monto_total_usd || 0),
    montoAbonadoUsd: Number(pr.monto_abonado_usd || 0),
    saldoPendienteUsd: Number(pr.saldo_pendiente_usd || 0),
    tasaBcvReferencia: Number(pr.tasa_bcv_referencia || 0),
    procedimiento: pr.procedimiento || 'Tratamiento Odontológico',
    odontologoId: pr.odontologo_id || undefined,
    odontologoNombre: pr.odontologo_nombre || undefined,
    doctorTratante: pr.odontologo_nombre || undefined,
    higienistaId: pr.higienista_id || undefined,
    higienistaNombre: pr.higienista_nombre || undefined,
    estado: pr.estado,
    createdAt: pr.created_at || '',
  }));

  const saldoDeudorTotalUsd = Number(
    presupuestosPendientes.reduce((acc: number, p: any) => acc + Number(p.saldoPendienteUsd || 0), 0).toFixed(2)
  );

  return c.json({
    id: row.id,
    nombres: row.nombres,
    cedula: row.cedula,
    telefono: row.telefono,
    email: row.email || '',
    sexo: row.sexo || 'Femenino',
    fechaNacimiento: row.fecha_nacimiento || '',
    condicionMedicaId: row.condicion_medica_id || 'ninguna',
    avatarUrl: row.avatar_url || undefined,
    motivo: row.motivo,
    fechaCita: row.fecha_cita,
    horaInicio: row.hora_inicio,
    doctorNombre: row.doctor_nombre,
    sedeId: row.sede_id,
    estado: row.estado,
    saldoDeudorTotalUsd,
    presupuestosPendientes,
  });
});

// 3. Odontograma FDI: Consulta y Actualización Atómica de 5 Caras
app.get('/api/pacientes/:id/odontograma', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
  if (denied) return denied;
  const db = c.env.DB;
  const { id } = c.req.param();
  await ensureControlDataTables(db);

  const results = await db
    .prepare(
      `
      SELECT * FROM odontograma_piezas
      WHERE paciente_id = ?
      ORDER BY numero_fdi ASC
    `
    )
    .bind(id)
    .all();

  const mapped = (results?.results || []).map((r: any) => ({
    numeroFdi: Number(r.numero_fdi),
    nombre: `Pieza ${r.numero_fdi}`,
    surfaces: {
      V: r.cara_vestibular || 'sano',
      M: r.cara_mesial || 'sano',
      O: r.cara_oclusal || 'sano',
      D: r.cara_distal || 'sano',
      L: r.cara_palatino_lingual || 'sano',
    },
    isAbsent: r.estado_general === 'ausente',
    procedimientoGeneral:
      r.procedimiento_general ||
      (r.estado_general === 'endodoncia'
        ? 'endodoncia'
        : r.estado_general === 'exodoncia'
        ? 'exodoncia'
        : 'ninguno'),
    diagnostico: r.diagnostico || '',
    actualizadoPor: r.actualizado_por || 'Dra. María Alejandra Domínguez',
    updatedAt: r.updated_at,
  }));

  return c.json(mapped);
});

app.post('/api/pacientes/:id/odontograma', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
  if (denied) return denied;
  const db = c.env.DB;
  const { id: pacienteId } = c.req.param();

  try {
    await ensureControlDataTables(db);

    const body = await c.req.json();
    const numeroFdi = Number(body.numeroFdi || body.toothNumber || body.numero_fdi);
    if (!numeroFdi || isNaN(numeroFdi)) {
      return c.json({ success: false, error: 'numeroFdi es obligatorio' }, 400);
    }

    const caras = body.caras || body.surfaces || {};
    const isAbsent = Boolean(body.isAbsent);
    const procedimientoGeneral = body.procedimientoGeneral || body.procedimiento_general || 'ninguno';
    const diagnostico = body.diagnostico || '';
    const actualizadoPor = body.actualizadoPor || body.actualizado_por || 'Dra. María Alejandra Domínguez';

    const recordId = `${pacienteId}-${numeroFdi}`;
    const estadoGen = isAbsent
      ? 'ausente'
      : procedimientoGeneral === 'endodoncia'
      ? 'endodoncia'
      : procedimientoGeneral === 'exodoncia'
      ? 'exodoncia'
      : procedimientoGeneral === 'protesis'
      ? 'protesis'
      : procedimientoGeneral === 'implante'
      ? 'implante'
      : 'presente';

    await db
      .prepare(
        `
        INSERT INTO odontograma_piezas (
          id, paciente_id, numero_fdi, cara_vestibular, cara_mesial,
          cara_oclusal, cara_distal, cara_palatino_lingual, estado_general,
          procedimiento_general, diagnostico, actualizado_por, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          cara_vestibular = excluded.cara_vestibular,
          cara_mesial = excluded.cara_mesial,
          cara_oclusal = excluded.cara_oclusal,
          cara_distal = excluded.cara_distal,
          cara_palatino_lingual = excluded.cara_palatino_lingual,
          estado_general = excluded.estado_general,
          procedimiento_general = excluded.procedimiento_general,
          diagnostico = excluded.diagnostico,
          actualizado_por = excluded.actualizado_por,
          updated_at = CURRENT_TIMESTAMP
      `
      )
      .bind(
        recordId,
        pacienteId,
        numeroFdi,
        caras?.V || 'sano',
        caras?.M || 'sano',
        caras?.O || 'sano',
        caras?.D || 'sano',
        caras?.L || 'sano',
        estadoGen,
        procedimientoGeneral,
        diagnostico,
        actualizadoPor
      )
      .run();

    return c.json({ success: true, message: `Pieza FDI ${numeroFdi} guardada exitosamente` });
  } catch (err: any) {
    console.error('Error guardando pieza de odontograma:', err);
    return c.json({ success: false, error: err?.message || String(err) }, 500);
  }
});

// 3.1. Evoluciones Clínicas del Paciente (Política Append-Only Inmutable + Sello Forense SHA-256)
app.get('/api/pacientes/:id/evoluciones', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
  if (denied) return denied;
  const db = c.env.DB;
  const { id } = c.req.param();
  await ensureControlDataTables(db);

  const res = await db
    .prepare(
      `
    SELECT * FROM evoluciones_clinicas
    WHERE paciente_id = ?
    ORDER BY created_at DESC
  `
    )
    .bind(id)
    .all();

  return c.json(
    (res?.results || []).map((r: any) => ({
      id: r.id,
      pacienteId: r.paciente_id,
      citaId: r.cita_id,
      odontologoId: r.odontologo_id,
      odontologoNombre: r.odontologo_nombre || 'Odontólogo',
      piezaFdi: r.pieza_fdi,
      texto: r.texto,
      indicacionesReceta: r.indicaciones_receta,
      fotoPrescripcionData: r.foto_prescripcion_data,
      tipoAdjunto: r.tipo_adjunto || 'receta',
      sha256Hash: r.sha256_hash || null,
      selladoUtc: r.sellado_utc || r.created_at,
      esNotaComplementaria: Boolean(r.es_nota_complementaria),
      evolucionPadreId: r.evolucion_padre_id || null,
      createdAt: r.created_at,
    }))
  );
});

app.post('/api/pacientes/:id/evoluciones', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
  if (denied) return denied;
  const db = c.env.DB;
  const { id: pacienteId } = c.req.param();
  await ensureControlDataTables(db);
  const b = await c.req.json();
  const evoId = `evo-${Date.now()}`;
  const doctorNombre = b.odontologoNombre || 'Dra. María Alejandra Domínguez';
  const selladoUtc = b.selladoUtc || new Date().toISOString();
  const textoNota = b.texto || '';
  const fotoPrescripcion = b.fotoPrescripcionData || b.foto_prescripcion_data || null;
  const esComplementaria = b.esNotaComplementaria ? 1 : 0;

  // Calcular o verificar Sello Forense SHA-256 (AGENTS.md §7.2)
  const sha256Hash =
    b.sha256Hash ||
    (await computeServerSha256(
      `ODONTOSALUD-FORENSIC-V4|evolucion_clinica|${pacienteId}|${doctorNombre}|${selladoUtc}|${textoNota}|${fotoPrescripcion || ''}`
    ));

  await db
    .prepare(
      `
    INSERT INTO evoluciones_clinicas (
      id, paciente_id, cita_id, odontologo_id, odontologo_nombre, pieza_fdi,
      texto, indicaciones_receta, foto_prescripcion_data, tipo_adjunto,
      sha256_hash, sellado_utc, es_nota_complementaria, evolucion_padre_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `
    )
    .bind(
      evoId,
      pacienteId,
      b.citaId || null,
      b.odontologoId || null,
      doctorNombre,
      b.piezaFdi || null,
      textoNota,
      b.indicacionesReceta || '',
      fotoPrescripcion,
      b.tipoAdjunto || b.tipo_adjunto || 'receta',
      sha256Hash,
      selladoUtc,
      esComplementaria,
      b.evolucionPadreId || null
    )
    .run();

  await registrarAuditoria(db, {
    modulo: 'seguridad_forense',
    accion: esComplementaria ? 'NOTA_COMPLEMENTARIA_SELLADA' : 'EVOLUCION_CLINICA_SELLADA',
    actor: doctorNombre,
    sedeId: c.get('sedeId'),
    entidadId: evoId,
    detalle: `Evolución inmutable registrada para paciente ${pacienteId} (${textoNota.slice(0, 48)})`,
    sha256Hash,
  });

  return c.json({
    success: true,
    id: evoId,
    sha256Hash,
    selladoUtc,
    fecha: selladoUtc,
  });
});

// 3.2. Radiografías Digitales e Imágenes Intraorales del Paciente (Cloudflare R2 + Sello SHA-256)
app.get('/api/pacientes/:id/radiografias', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
  if (denied) return denied;
  const db = c.env.DB;
  const { id } = c.req.param();
  await ensureControlDataTables(db);

  const res = await db
    .prepare(
      `
    SELECT * FROM radiografias
    WHERE paciente_id = ?
    ORDER BY fecha_toma DESC
  `
    )
    .bind(id)
    .all();

  const items = await Promise.all(
    (res?.results || []).map(async (r: any) => {
      let r2Url = r.r2_storage_url as string;
      if (typeof r2Url === 'string' && r2Url.startsWith('/api/storage/r2/')) {
        const rawKeyPart = r2Url.slice('/api/storage/r2/'.length).split('?')[0];
        try {
          r2Url = await signR2AccessUrl(decodeURIComponent(rawKeyPart), c.env);
        } catch {}
      }
      return {
        id: r.id,
        pacienteId: r.paciente_id,
        piezaFdi: r.pieza_fdi,
        tipo: r.tipo || 'periapical_rvg',
        r2StorageUrl: r2Url,
        imagenData: r.imagen_data,
        observaciones: r.observaciones,
        sha256Hash: r.sha256_hash || null,
        selladoUtc: r.sellado_utc || r.fecha_toma,
        doctorFirmante: r.doctor_firmante || 'Dra. María Alejandra Domínguez',
        fechaToma: r.fecha_toma,
      };
    })
  );

  return c.json(items);
});

app.post('/api/pacientes/:id/radiografias', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
  if (denied) return denied;
  const db = c.env.DB;
  const { id: pacienteId } = c.req.param();
  const authUser = c.get('authUser');

  try {
    await ensureControlDataTables(db);
    const b = await c.req.json();
    const rxId = `rx-${Date.now()}`;
    const tipoValido = ['periapical_rvg', 'panoramica', 'foto_intraoral'].includes(b.tipo)
      ? b.tipo
      : 'periapical_rvg';
    const r2Key = typeof b.r2Key === 'string' && b.r2Key ? b.r2Key : `radiografias/${pacienteId}/${rxId}.jpg`;
    let r2Url = typeof b.r2StorageUrl === 'string' && b.r2StorageUrl ? b.r2StorageUrl : `r2://odontosalud-media/${r2Key}`;
    if (r2Url.startsWith('/api/storage/r2/')) {
      r2Url = r2Url.split('?')[0];
    }
    const observaciones = b.notasDiagnosticas || b.observaciones || 'Captura Sensor RVG 2.0 en sillón';
    const doctorFirmante = authUser?.nombres || b.doctorFirmante || 'Dra. María Alejandra Domínguez';
    const selladoUtc = b.selladoUtc || new Date().toISOString();
    const hasR2Url = typeof b.r2StorageUrl === 'string' && b.r2StorageUrl.startsWith('/api/storage/r2/');
    const imagenData = hasR2Url ? null : b.imagenData || null;

    if (!hasR2Url && typeof imagenData === 'string' && imagenData.length > 700_000) {
      return c.json(
        { success: false, error: 'Imagen excede límite sin streaming R2. Usa PUT /api/storage/r2.' },
        413
      );
    }

    // Sello Forense SHA-256 (AGENTS.md §7.2)
    const sha256Hash =
      b.sha256Hash ||
      (await computeServerSha256(
        `ODONTOSALUD-FORENSIC-V4|radiografia_rvg|${pacienteId}|${doctorFirmante}|${selladoUtc}|${r2Url}|${imagenData || ''}`
      ));

    await db
      .prepare(
        `
      INSERT INTO radiografias (
        id, paciente_id, pieza_fdi, tipo, r2_storage_url, imagen_data, observaciones,
        sha256_hash, sellado_utc, doctor_firmante, fecha_toma
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `
      )
      .bind(
        rxId,
        pacienteId,
        b.piezaFdi || null,
        tipoValido,
        r2Url,
        imagenData,
        observaciones,
        sha256Hash,
        selladoUtc,
        doctorFirmante
      )
      .run();

    await registrarAuditoria(db, {
      modulo: 'seguridad_forense',
      accion: 'RADIOGRAFIA_RVG_SELLADA_SHA256',
      actor: doctorFirmante,
      sedeId: c.get('sedeId'),
      entidadId: rxId,
      detalle: `Imagen clínica (${tipoValido}) sellada con SHA-256 para paciente ${pacienteId}`,
      sha256Hash,
    });

    const signedUrl = r2Url.startsWith('/api/storage/r2/')
      ? await signR2AccessUrl(decodeURIComponent(r2Url.slice('/api/storage/r2/'.length)), c.env)
      : r2Url;

    return c.json({
      success: true,
      id: rxId,
      r2StorageUrl: signedUrl,
      sha256Hash,
      selladoUtc,
      fecha: selladoUtc,
    });
  } catch (err: any) {
    console.error('Error guardando radiografía:', err);
    return c.json({ success: false, error: 'Error al registrar radiografía clínica' }, 500);
  }
});

// 4. Módulo de Presupuestos Clínicos y Cobros en Box (Cloudflare D1)
app.get('/api/presupuestos', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'recepcion']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const sedeId = c.req.query('sedeId') || c.get('sedeId');
  const estado = c.req.query('estado');
  const pacienteId = c.req.query('pacienteId');

  let query = `
    SELECT p.*,
           TRIM(pac.nombres || ' ' || COALESCE(pac.apellidos, '')) AS paciente_nombre,
           pac.cedula AS paciente_cedula,
           pac.telefono AS paciente_telefono,
           pac.email AS paciente_email
    FROM presupuestos p
    JOIN pacientes pac ON p.paciente_id = pac.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (sedeId && sedeId !== 'all' && sedeId !== 'ambas') {
    query += ` AND p.sede_id = ?`;
    params.push(sedeId);
  }
  if (estado && estado !== 'all') {
    query += ` AND p.estado = ?`;
    params.push(estado);
  }
  if (pacienteId) {
    query += ` AND (p.paciente_id = ? OR pac.cedula LIKE '%' || ? || '%')`;
    params.push(pacienteId, pacienteId);
  }
  query += ` ORDER BY p.created_at DESC`;

  const res = await db.prepare(query).bind(...params).all();
  const mapped = (res?.results || []).map((row: any) => ({
    id: row.id,
    codigo: row.codigo,
    pacienteId: row.paciente_id,
    pacienteNombre: row.paciente_nombre || 'Paciente',
    pacienteCedula: row.paciente_cedula || '',
    pacienteTelefono: row.paciente_telefono || '',
    pacienteEmail: row.paciente_email || '',
    sedeId: row.sede_id,
    montoTotalUsd: Number(row.monto_total_usd || 0),
    montoAbonadoUsd: Number(row.monto_abonado_usd || 0),
    saldoPendienteUsd: Math.max(0, Number(row.monto_total_usd || 0) - Number(row.monto_abonado_usd || 0)),
    tasaBcvReferencia: Number(row.tasa_bcv_referencia || 0),
    procedimiento: row.procedimiento || 'Tratamiento Odontológico General',
    estado: row.estado || 'en_espera',
    createdAt: row.created_at,
  }));
  return c.json(mapped);
});

app.get('/api/presupuestos/:id/pagos', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const presupuestoId = c.req.param('id');
  const res: any = await db
    .prepare(
      `SELECT
        pg.id,
        pg.presupuesto_id,
        pg.monto_usd,
        pg.monto_bs,
        pg.tasa_bcv,
        pg.metodo,
        pg.referencia,
        pg.tipo_pago,
        pg.sha256_hash,
        pg.sellado_utc,
        pg.estado,
        pg.fecha_pago
       FROM pagos pg
       WHERE pg.presupuesto_id = ?
       ORDER BY COALESCE(pg.sellado_utc, pg.fecha_pago) DESC`
    )
    .bind(presupuestoId)
    .all();

  const items = (res?.results || []).map((r: any) => ({
    id: r.id,
    presupuestoId: r.presupuesto_id,
    montoUsd: Number(r.monto_usd || 0),
    montoBs: Number(r.monto_bs || 0),
    tasaBcv: Number(r.tasa_bcv || 0),
    metodo: r.metodo,
    referencia: r.referencia || '',
    tipoPago: r.tipo_pago || 'abono',
    sha256Hash: r.sha256_hash || undefined,
    selladoUtc: r.sellado_utc || r.fecha_pago,
    estado: r.estado || 'confirmado',
    fechaPago: r.fecha_pago,
  }));

  return c.json({ success: true, presupuestoId, total: items.length, pagos: items });
});

app.get('/api/presupuestos/resumen', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;
  const db = c.env.DB;
  const cache = c.env.CACHE;
  await ensureControlDataTables(db);
  const sedeIdParam = c.req.query('sedeId') || c.get('sedeId');

  // Obtener tasa actual del BCV
  let currentTasa = 49.85;
  try {
    const tasaData = await getOrFetchBcvRate(db, cache);
    if (tasaData?.tasa && !isNaN(tasaData.tasa) && tasaData.tasa > 0) {
      currentTasa = tasaData.tasa;
    }
  } catch (_) {}

  // Consulta por sede: La Victoria
  const victoriaRes: any = await db.prepare(`
    SELECT 
      COALESCE(SUM(pg.monto_usd), 0) as total_usd,
      COALESCE(SUM(CASE WHEN pg.metodo IN ('efectivo_usd', 'divisas_efectivo') THEN pg.monto_usd ELSE 0 END), 0) as efectivo_usd,
      COALESCE(SUM(CASE WHEN pg.metodo = 'efectivo_bs' THEN COALESCE(pg.monto_bs, pg.monto_usd * ?) ELSE 0 END), 0) as efectivo_bs,
      COALESCE(SUM(CASE WHEN pg.metodo NOT IN ('efectivo_usd', 'divisas_efectivo', 'efectivo_bs') THEN pg.monto_usd ELSE 0 END), 0) as digital_usd
    FROM pagos pg
    JOIN presupuestos pr ON pg.presupuesto_id = pr.id
    WHERE date(pg.fecha_pago) = date('now', '-4 hours') AND pr.sede_id = 'victoria'
  `).bind(currentTasa).first();

  // Consulta por sede: Colonia Tovar
  const tovarRes: any = await db.prepare(`
    SELECT 
      COALESCE(SUM(pg.monto_usd), 0) as total_usd,
      COALESCE(SUM(CASE WHEN pg.metodo IN ('efectivo_usd', 'divisas_efectivo') THEN pg.monto_usd ELSE 0 END), 0) as efectivo_usd,
      COALESCE(SUM(CASE WHEN pg.metodo = 'efectivo_bs' THEN COALESCE(pg.monto_bs, pg.monto_usd * ?) ELSE 0 END), 0) as efectivo_bs,
      COALESCE(SUM(CASE WHEN pg.metodo NOT IN ('efectivo_usd', 'divisas_efectivo', 'efectivo_bs') THEN pg.monto_usd ELSE 0 END), 0) as digital_usd
    FROM pagos pg
    JOIN presupuestos pr ON pg.presupuesto_id = pr.id
    WHERE date(pg.fecha_pago) = date('now', '-4 hours') AND pr.sede_id = 'tovar'
  `).bind(currentTasa).first();

  // Presupuestos pendientes por cobrar en general
  const pendientesRes: any = await db.prepare(`
    SELECT 
      COALESCE(SUM(monto_total_usd - monto_abonado_usd), 0) as pendientes_usd,
      COUNT(*) as total_presupuestos
    FROM presupuestos
    WHERE estado IN ('en_espera', 'aprobado_parcial')
  `).first();

  const vicUsd = Number(victoriaRes?.total_usd || 0);
  const vicBs = vicUsd * currentTasa;
  const tovUsd = Number(tovarRes?.total_usd || 0);
  const tovBs = tovUsd * currentTasa;

  const totalUsdConsolidado = vicUsd + tovUsd;
  const totalBsConsolidado = totalUsdConsolidado * currentTasa;
  const efecDivisasUsd = Number(victoriaRes?.efectivo_usd || 0) + Number(tovarRes?.efectivo_usd || 0);
  const efecBs = Number(victoriaRes?.efectivo_bs || 0) + Number(tovarRes?.efectivo_bs || 0);
  const digUsd = Number(victoriaRes?.digital_usd || 0) + Number(tovarRes?.digital_usd || 0);

  // Determinar según parámetro de sede
  let cobradoHoyUsd = totalUsdConsolidado;
  let cobradoHoyBs = totalBsConsolidado;
  let efectivoDivisasUsd = efecDivisasUsd;
  let efectivoBs = efecBs;
  let digitalUsd = digUsd;

  if (sedeIdParam === 'victoria') {
    cobradoHoyUsd = vicUsd;
    cobradoHoyBs = vicBs;
    efectivoDivisasUsd = Number(victoriaRes?.efectivo_usd || 0);
    efectivoBs = Number(victoriaRes?.efectivo_bs || 0);
    digitalUsd = Number(victoriaRes?.digital_usd || 0);
  } else if (sedeIdParam === 'tovar') {
    cobradoHoyUsd = tovUsd;
    cobradoHoyBs = tovBs;
    efectivoDivisasUsd = Number(tovarRes?.efectivo_usd || 0);
    efectivoBs = Number(tovarRes?.efectivo_bs || 0);
    digitalUsd = Number(tovarRes?.digital_usd || 0);
  }

  return c.json({
    success: true,
    tasaBcv: currentTasa,
    cobradoHoyUsd,
    cobradoHoyBs,
    efectivoDivisasUsd,
    efectivoBs,
    digitalUsd,
    presupuestosPendientesUsd: Number(pendientesRes?.pendientes_usd || 0),
    totalPresupuestosActivos: Number(pendientesRes?.total_presupuestos || 0),
    consolidado: {
      cobradoHoyUsd: totalUsdConsolidado,
      cobradoHoyBs: totalBsConsolidado,
      efectivoDivisasUsd: efecDivisasUsd,
      efectivoBs: efecBs,
      digitalUsd: digUsd,
      presupuestosPendientesUsd: Number(pendientesRes?.pendientes_usd || 0),
      totalPresupuestosActivos: Number(pendientesRes?.total_presupuestos || 0),
    },
    victoria: {
      cobradoHoyUsd: vicUsd,
      cobradoHoyBs: vicBs,
      efectivoDivisasUsd: Number(victoriaRes?.efectivo_usd || 0),
      efectivoBs: Number(victoriaRes?.efectivo_bs || 0),
      digitalUsd: Number(victoriaRes?.digital_usd || 0),
    },
    tovar: {
      cobradoHoyUsd: tovUsd,
      cobradoHoyBs: tovBs,
      efectivoDivisasUsd: Number(tovarRes?.efectivo_usd || 0),
      efectivoBs: Number(tovarRes?.efectivo_bs || 0),
      digitalUsd: Number(tovarRes?.digital_usd || 0),
    },
  });
});

app.post('/api/presupuestos', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'recepcion']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const body = await c.req.json();
  const id = body.id || `pre-${Date.now()}`;
  const codigo = body.codigo || `PRE-2026-${Date.now().toString().slice(-4)}`;
  const sedeId = body.sedeId || 'victoria';
  const montoTotalUsd = Number(body.montoTotalUsd || 0);
  const procedimiento = body.procedimiento || 'Evaluación Integral Odontológica';

  // Verificar que el paciente exista
  const paciente = await db.prepare(`SELECT id FROM pacientes WHERE id = ?`).bind(body.pacienteId).first();
  if (!paciente) {
    return c.json({ success: false, error: 'Paciente no encontrado en el padrón' }, 404);
  }

  await db.prepare(`
    INSERT INTO presupuestos (id, codigo, paciente_id, sede_id, monto_total_usd, monto_abonado_usd, tasa_bcv_referencia, procedimiento, estado)
    VALUES (?, ?, ?, ?, ?, 0.0, ?, ?, 'en_espera')
  `).bind(
    id,
    codigo,
    body.pacienteId,
    sedeId,
    montoTotalUsd,
    body.tasaBcvReferencia || 49.85,
    procedimiento
  ).run();

  await registrarAuditoria(db, {
    modulo: 'presupuesto',
    accion: 'PRESUPUESTO_CLINICO_CREADO',
    actor: body.doctorNombre || 'Dra. María Alejandra Domínguez',
    sedeId,
    entidadId: id,
    detalle: `Presupuesto ${codigo} ($${montoTotalUsd.toFixed(2)} USD) fijado para paciente ${body.pacienteId}: ${procedimiento}`,
  });

  return c.json({ success: true, id, codigo });
});

// Registro de Pagos y Conciliación Multimoneda con Prevención de Doble Cobro, Sello SHA-256 y Foto Comprobante
app.post('/api/presupuestos/cobro', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;

  const db = c.env.DB;
  await ensureControlDataTables(db);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ success: false, error: 'Payload JSON inválido para cobro' }, 400);
  }

  const {
    presupuestoId,
    montoUsd,
    metodo,
    referencia,
    tasaBcv,
    tipoPago,
    fotoComprobanteData,
    sha256Hash: clientHash,
    selladoUtc: clientUtc,
    ocrMetadata,
    higienistaId: bodyHigienistaId,
    higienistaNombre: bodyHigienistaNombre,
  } = body || {};

  if (!presupuestoId || typeof presupuestoId !== 'string') {
    return c.json({ success: false, error: 'presupuestoId es obligatorio' }, 400);
  }

  const montoNum = Number(montoUsd);
  if (!montoNum || isNaN(montoNum) || montoNum <= 0) {
    return c.json({ success: false, error: 'El monto ingresado para el cobro debe ser mayor a 0' }, 400);
  }

  // 1. Control estricto anti-duplicados global por referencia bancaria (Pago Móvil, Punto de Venta, Transferencia)
  const esEfectivo = metodo === 'efectivo_usd' || metodo === 'efectivo_bs' || metodo === 'divisas_efectivo';
  const refClean = typeof referencia === 'string' ? referencia.trim() : '';
  if (refClean && !esEfectivo) {
    const existingPago: any = await db
      .prepare(
        `SELECT id, presupuesto_id, monto_usd, fecha_pago FROM pagos
         WHERE LOWER(TRIM(referencia)) = LOWER(?)
           AND metodo NOT IN ('efectivo_usd', 'efectivo_bs', 'divisas_efectivo')`
      )
      .bind(refClean)
      .first();

    if (existingPago) {
      return c.json(
        {
          success: false,
          error: `Riesgo de cobro duplicado: La referencia bancaria "${refClean}" ya fue procesada en el recibo ${existingPago.id}.`,
          reciboExistenteId: existingPago.id,
        },
        409
      );
    }
  }

  // 2. Obtener presupuesto actual y validar estado / saldo pendiente
  const pre: any = await db.prepare(`SELECT * FROM presupuestos WHERE id = ?`).bind(presupuestoId).first();
  if (!pre) {
    return c.json({ success: false, error: 'Presupuesto no encontrado en el sistema' }, 404);
  }
  if (pre.estado === 'anulado') {
    return c.json({ success: false, error: 'No se pueden registrar cobros en un presupuesto anulado' }, 400);
  }
  if (pre.estado === 'pagado') {
    return c.json({ success: false, error: 'Este presupuesto ya se encuentra totalmente pagado' }, 409);
  }

  const totalUsd = Number(pre.monto_total_usd || 0);
  const abonadoActual = Number(pre.monto_abonado_usd || 0);
  const saldoPendiente = Number((totalUsd - abonadoActual).toFixed(2));
  if (montoNum > saldoPendiente + 0.01) {
    return c.json(
      {
        success: false,
        error: `El monto ($${montoNum.toFixed(2)}) excede el saldo pendiente ($${saldoPendiente.toFixed(2)}).`,
      },
      400
    );
  }

  const pagoId = `PAG-${Date.now()}`;
  const clientTasa = Number(tasaBcv);
  let tasa = clientTasa;
  if (!clientTasa || isNaN(clientTasa) || clientTasa <= 0) {
    const tasaInfo = await getOrFetchBcvRate(db, c.env.CACHE);
    tasa = tasaInfo.tasa;
  }
  const montoBs = Number((montoNum * tasa).toFixed(2));
  const tipo = tipoPago || 'completo';
  const selladoUtc = clientUtc || new Date().toISOString();
  const sha256Hash =
    clientHash ||
    (await computeServerSha256(
      `ODONTOSALUD-FORENSIC-V4|comprobante_pago|${presupuestoId}|${montoNum}|${metodo}|${refClean || 'EFECTIVO'}|${selladoUtc}`
    ));

  const nuevoAbonado = Number((abonadoActual + montoNum).toFixed(2));
  const nuevoEstado = nuevoAbonado >= totalUsd ? 'pagado' : 'aprobado_parcial';

  const higienistaIdClean = typeof bodyHigienistaId === 'string' ? bodyHigienistaId.trim() : '';
  const higienistaNombreClean = typeof bodyHigienistaNombre === 'string' ? bodyHigienistaNombre.trim() : '';

  // Transacción atómica por lotes (env.DB.batch) con incremento atómico SQL según AGENTS.md §1
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO pagos (
            id, presupuesto_id, monto_usd, monto_bs, tasa_bcv, metodo, referencia,
            tipo_pago, foto_comprobante_data, sha256_hash, sellado_utc, higienista_id, higienista_nombre, estado
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmado')`
        )
        .bind(
          pagoId,
          presupuestoId,
          montoNum,
          montoBs,
          tasa,
          metodo,
          refClean,
          tipo,
          fotoComprobanteData || null,
          sha256Hash,
          selladoUtc,
          higienistaIdClean || null,
          higienistaNombreClean || null
        ),
      db
        .prepare(
          `UPDATE presupuestos
           SET monto_abonado_usd = ROUND(COALESCE(monto_abonado_usd, 0) + ?, 2),
               higienista_id = COALESCE(NULLIF(?, ''), higienista_id),
               higienista_nombre = COALESCE(NULLIF(?, ''), higienista_nombre),
               estado = CASE
                 WHEN ROUND(COALESCE(monto_abonado_usd, 0) + ?, 2) >= ROUND(monto_total_usd, 2) THEN 'pagado'
                 ELSE 'aprobado_parcial'
               END
           WHERE id = ? AND estado NOT IN ('anulado', 'pagado')`
        )
        .bind(montoNum, higienistaIdClean, higienistaNombreClean, montoNum, presupuestoId),
    ]);
  } catch (err: any) {
    const msg = String(err?.message || err);
    if (msg.toLowerCase().includes('unique')) {
      return c.json(
        { success: false, error: 'Riesgo de cobro duplicado (restricción única de referencia bancaria).' },
        409
      );
    }
    throw err;
  }

  const actor = c.get('authUser')?.nombres || 'Caja Clínico-Financiera';
  const sedeAudit = pre.sede_id || c.get('sedeId');
  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: nuevoEstado === 'pagado' ? 'LIQUIDACION_TOTAL_PRESUPUESTO' : 'ABONO_REGISTRADO_BOX',
    actor,
    sedeId: sedeAudit,
    entidadId: pagoId,
    detalle: `Cobro ${pagoId} por $${montoNum.toFixed(2)} USD (Bs. ${montoBs.toFixed(2)}) en ${pre.codigo} [${metodo}]`,
    sha256Hash,
  });

  // Auditoría Silenciosa de OCR No-Bloqueante (executionCtx.waitUntil): 0ms de demora en caja
  if (ocrMetadata && !esEfectivo) {
    const refSugerida = typeof ocrMetadata.ocrSugeridoRef === 'string' ? ocrMetadata.ocrSugeridoRef.trim() : '';
    const desviacionRef = Boolean(refSugerida && refClean && refSugerida.toLowerCase() !== refClean.toLowerCase());
    const capaUsada = String(ocrMetadata.capaUsada || 'capa1_tesseract');

    const runSilentOcrAudit = async () => {
      try {
        // 1) Telemetría humana Cero-Costo (100%): detecta correcciones reales de cajera contra Capa 1
        if (desviacionRef || (ocrMetadata.confianzaOcr === 'baja' && refClean)) {
          await registrarAuditoria(db, {
            modulo: 'seguridad_forense',
            accion: 'OCR_DESVIACION_CAPA1',
            actor,
            sedeId: sedeAudit,
            entidadId: pagoId,
            detalle: `Desviación OCR (${capaUsada}, conf=${ocrMetadata.confianzaOcr || 'n/a'}): sugerido="${refSugerida || 'ninguno'}" vs aprobado="${refClean}"`,
          });
        }

        // 2) Muestreo selectivo en Capa 2 (env.AI) para pagos resueltos en Capa 1 (10% aleatorio o 100% si hubo desviación; tope 20/día en KV)
        const shouldSampleAi =
          Boolean(fotoComprobanteData) &&
          capaUsada !== 'capa2_workers_ai' &&
          (desviacionRef || Math.random() < 0.1);

        if (shouldSampleAi) {
          const aiAudit = await extractBankReceiptWithWorkersAi(
            c.env.AI,
            c.env.CACHE,
            fotoComprobanteData,
            'audit',
            20
          );
          if (aiAudit.ok && aiAudit.data) {
            const aiRef = aiAudit.data.referencia || '';
            const mismatch = Boolean(aiRef && refClean && aiRef.toLowerCase() !== refClean.toLowerCase());
            await registrarAuditoria(db, {
              modulo: 'seguridad_forense',
              accion: mismatch ? 'OCR_AUDITORIA_SILENCIOSA_DISCREPANCIA' : 'OCR_AUDITORIA_SILENCIOSA_OK',
              actor,
              sedeId: sedeAudit,
              entidadId: pagoId,
              detalle: `Audit ${capaUsada} vs WorkersAI: cajero="${refClean}", capa1="${refSugerida || 'n/a'}", workersAI="${aiRef || 'n/a'}" (banco=${aiAudit.data.banco || 'n/a'})`,
            });
          }
        }
      } catch {
        // Auditoría silenciosa nunca debe romper flujo de respuesta
      }
    };

    try {
      c.executionCtx.waitUntil(runSilentOcrAudit());
    } catch {
      // Entorno de test o runtime sin executionCtx: ejecutar de forma segura en background
      void runSilentOcrAudit();
    }
  }

  return c.json({
    success: true,
    reciboId: pagoId,
    presupuestoCodigo: pre.codigo,
    montoUsd: montoNum,
    montoBs,
    tasaBcv: tasa,
    tipoPago: tipo,
    sha256Hash,
    selladoUtc,
    nuevoAbonadoUsd: nuevoAbonado,
    saldoPendienteUsd: Math.max(0, Number((totalUsd - nuevoAbonado).toFixed(2))),
    estadoPresupuesto: nuevoEstado,
  });
});

// Triangulación ligera de Sede (La Victoria vs Colonia Tovar) por IP/Edge
app.get('/api/public/sede-ubicacion', (c) => {
  const cfCity = String((c.req.raw as any)?.cf?.city || '').toLowerCase();
  const headerSede = String(c.req.header('X-Sede-Id') || '').toLowerCase();
  const sedeId = cfCity.includes('tovar') || headerSede === 'tovar' ? 'tovar' : 'victoria';
  return c.json({
    sedeId,
    metodo: 'wifi_ip',
    ciudad: cfCity || (sedeId === 'tovar' ? 'Colonia Tovar' : 'La Victoria'),
  });
});

// Endpoint Atómico de Cobranza Xpress en Recepción (Paciente + Presupuesto Liquidado + Pago + Auditoría OCR)
app.post('/api/cobros/xpress', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;

  const db = c.env.DB;
  await ensureControlDataTables(db);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ success: false, error: 'Payload JSON inválido para Cobranza Xpress' }, 400);
  }

  const {
    pacienteNombre,
    pacienteCedula,
    pacienteTelefono,
    tratamiento,
    odontologoId,
    odontologoNombre,
    higienistaId,
    higienistaNombre,
    montoUsd,
    tipoPago,
    montoTotalTratamientoUsd,
    metodo,
    referencia,
    tasaBcv,
    fotoComprobanteData,
    sha256Hash: clientHash,
    selladoUtc: clientUtc,
    fechaRegistroSilenciosa,
    ocrMetadata,
    ubicacionMetodo,
    sedeId: bodySedeId,
  } = body || {};

  const nombreClean = typeof pacienteNombre === 'string' ? pacienteNombre.trim() : '';
  const cedulaRaw = typeof pacienteCedula === 'string' ? pacienteCedula.trim().toUpperCase() : '';
  const telefonoClean =
    typeof pacienteTelefono === 'string'
      ? pacienteTelefono.replace(/[^0-9+\-\s()]/g, '').trim().slice(0, 24)
      : '';
  const tratamientoClean = typeof tratamiento === 'string' ? tratamiento.trim() : '';

  if (nombreClean.length < 3) {
    return c.json({ success: false, error: 'Nombre y apellido del paciente es obligatorio (mín. 3 caracteres)' }, 400);
  }
  if (!cedulaRaw || cedulaRaw.replace(/[^0-9A-Z]/g, '').length < 5) {
    return c.json({ success: false, error: 'Número de cédula válido es obligatorio' }, 400);
  }
  if (tratamientoClean.length < 2) {
    return c.json({ success: false, error: 'El tratamiento realizado es obligatorio' }, 400);
  }
  const odontologoIdClean = typeof odontologoId === 'string' ? odontologoId.trim() : '';
  if (!odontologoIdClean) {
    return c.json({ success: false, error: 'Selecciona el odontólogo responsable del tratamiento' }, 400);
  }
  const docRow: any = await db
    .prepare(`SELECT id, nombres FROM staff_odontologos WHERE id = ? LIMIT 1`)
    .bind(odontologoIdClean)
    .first();
  const odontologoNombreClean =
    (docRow?.nombres && String(docRow.nombres).trim()) ||
    (typeof odontologoNombre === 'string' ? odontologoNombre.trim() : '') ||
    odontologoIdClean;

  const higienistaIdClean = typeof higienistaId === 'string' ? higienistaId.trim() : '';
  let higienistaNombreClean = typeof higienistaNombre === 'string' ? higienistaNombre.trim() : '';
  if (higienistaIdClean) {
    const higRow: any = await db
      .prepare(`SELECT id, nombres FROM staff_higienistas WHERE id = ? LIMIT 1`)
      .bind(higienistaIdClean)
      .first();
    if (higRow?.nombres) {
      higienistaNombreClean = String(higRow.nombres).trim();
    }
  }

  const montoNum = Number(montoUsd);
  if (!montoNum || isNaN(montoNum) || montoNum <= 0) {
    return c.json({ success: false, error: 'El monto a cobrar en USD debe ser mayor a 0' }, 400);
  }

  const esAbonoParcial = tipoPago === 'abono';
  const costoTotalNum = esAbonoParcial
    ? Number(montoTotalTratamientoUsd || 0)
    : montoNum;
  if (esAbonoParcial && (!costoTotalNum || isNaN(costoTotalNum) || costoTotalNum < montoNum)) {
    return c.json(
      {
        success: false,
        error: 'En Abono Parcial, el Costo Total del Tratamiento debe ser mayor o igual al monto a cobrar.',
      },
      400
    );
  }
  const saldoPendienteUsd = Number(Math.max(0, costoTotalNum - montoNum).toFixed(2));
  const estadoPresupuesto = saldoPendienteUsd > 0 ? 'aprobado_parcial' : 'pagado';
  const tipoPagoFinal = saldoPendienteUsd > 0 ? 'abono' : 'completo';

  const esEfectivo = metodo === 'efectivo_usd' || metodo === 'efectivo_bs' || metodo === 'divisas_efectivo';
  const refClean = typeof referencia === 'string' ? referencia.trim() : '';
  if (!esEfectivo && !refClean) {
    return c.json({ success: false, error: 'Se requiere número de referencia para pagos electrónicos' }, 400);
  }

  if (refClean && !esEfectivo) {
    const existingPago: any = await db
      .prepare(
        `SELECT id FROM pagos
         WHERE LOWER(TRIM(referencia)) = LOWER(?)
           AND metodo NOT IN ('efectivo_usd', 'efectivo_bs', 'divisas_efectivo')`
      )
      .bind(refClean)
      .first();

    if (existingPago) {
      return c.json(
        {
          success: false,
          error: `Riesgo de cobro duplicado: La referencia "${refClean}" ya fue registrada en el recibo ${existingPago.id}.`,
          reciboExistenteId: existingPago.id,
        },
        409
      );
    }
  }

  const sedeDestino = bodySedeId === 'tovar' ? 'tovar' : c.get('sedeId') === 'tovar' ? 'tovar' : 'victoria';
  const ubicacionMetodoClean =
    ubicacionMetodo === 'gps' || ubicacionMetodo === 'wifi_ip' ? ubicacionMetodo : 'manual';
  const cedulaCompacta = cedulaRaw.replace(/[^0-9A-Z]/g, '');
  const existingPac: any = await db
    .prepare(
      `SELECT id, cedula, nombres, apellidos FROM pacientes
       WHERE REPLACE(REPLACE(UPPER(TRIM(cedula)), '.', ''), '-', '') = ?
       LIMIT 1`
    )
    .bind(cedulaCompacta)
    .first();

  const ts = Date.now();
  const pacienteId = existingPac?.id || `pac-xpr-${ts}`;
  const presupuestoId = `pre-xpr-${ts}`;
  const presupuestoCodigo = `XPR-${String(ts).slice(-6)}`;
  const pagoId = `PAG-XPR-${ts}`;

  const partesNombre = nombreClean.split(/\s+/);
  const nombres = partesNombre[0] || nombreClean;
  const apellidos = partesNombre.slice(1).join(' ') || '';

  const clientTasa = Number(tasaBcv);
  let tasa = clientTasa;
  if (!clientTasa || isNaN(clientTasa) || clientTasa <= 0) {
    const tasaInfo = await getOrFetchBcvRate(db, c.env.CACHE);
    tasa = tasaInfo.tasa;
  }
  const montoBs = Number((montoNum * tasa).toFixed(2));
  const selladoUtc = fechaRegistroSilenciosa || clientUtc || new Date().toISOString();
  const sha256Hash =
    clientHash ||
    (await computeServerSha256(
      `ODONTOSALUD-XPRESS-V4|${presupuestoCodigo}|${cedulaRaw}|${montoNum}|${metodo}|${refClean || 'EFECTIVO'}|${selladoUtc}`
    ));

  const statements: D1PreparedStatement[] = [];
  if (!existingPac) {
    statements.push(
      db
        .prepare(
          `INSERT INTO pacientes (id, cedula, nombres, apellidos, telefono, email, sexo, fecha_nacimiento, condicion_medica_id)
           VALUES (?, ?, ?, ?, ?, '', 'Femenino', '', 'ninguna')`
        )
        .bind(pacienteId, cedulaRaw, nombres, apellidos, telefonoClean)
    );
  } else if (telefonoClean) {
    statements.push(
      db
        .prepare(`UPDATE pacientes SET telefono = ? WHERE id = ?`)
        .bind(telefonoClean, pacienteId)
    );
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO presupuestos (
          id, codigo, paciente_id, sede_id, monto_total_usd, monto_abonado_usd,
          tasa_bcv_referencia, procedimiento, odontologo_id, odontologo_nombre,
          higienista_id, higienista_nombre, estado
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        presupuestoId,
        presupuestoCodigo,
        pacienteId,
        sedeDestino,
        costoTotalNum,
        montoNum,
        tasa,
        tratamientoClean,
        odontologoIdClean,
        odontologoNombreClean,
        higienistaIdClean || null,
        higienistaNombreClean || null,
        estadoPresupuesto
      ),
    db
      .prepare(
        `INSERT INTO pagos (
          id, presupuesto_id, monto_usd, monto_bs, tasa_bcv, metodo, referencia,
          tipo_pago, foto_comprobante_data, sha256_hash, sellado_utc, ubicacion_sede,
          ubicacion_metodo, higienista_id, higienista_nombre, estado
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmado')`
      )
      .bind(
        pagoId,
        presupuestoId,
        montoNum,
        montoBs,
        tasa,
        metodo,
        refClean,
        tipoPagoFinal,
        fotoComprobanteData || null,
        sha256Hash,
        selladoUtc,
        sedeDestino,
        ubicacionMetodoClean,
        higienistaIdClean || null,
        higienistaNombreClean || null
      )
  );

  try {
    await db.batch(statements);
  } catch (err: any) {
    const msg = String(err?.message || err);
    if (msg.toLowerCase().includes('unique')) {
      return c.json(
        { success: false, error: 'Riesgo de cobro duplicado (restricción única de referencia bancaria).' },
        409
      );
    }
    throw err;
  }

  const actor = c.get('authUser')?.nombres || 'Recepción Xpress';
  const ocrTag = ocrMetadata?.confianzaOcr ? ` • OCR=${ocrMetadata.confianzaOcr} (${ocrMetadata.capaUsada || 'capa1'})` : '';
  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: 'COBRANZA_XPRESS_RECEPCION',
    actor,
    sedeId: sedeDestino,
    entidadId: pagoId,
    detalle: `Xpress ${pagoId} (${presupuestoCodigo}): ${nombreClean} (${cedulaRaw}) • ${tratamientoClean} • Dr(a). ${odontologoNombreClean}${higienistaNombreClean ? ` • Asist/Hig: ${higienistaNombreClean}` : ''} • $${montoNum.toFixed(2)} USD [${metodo}]${ocrTag}`,
    sha256Hash,
  });

  return c.json({
    success: true,
    reciboId: pagoId,
    presupuestoId,
    presupuestoCodigo,
    pacienteId,
    odontologoId: odontologoIdClean,
    odontologoNombre: odontologoNombreClean,
    higienistaId: higienistaIdClean || undefined,
    higienistaNombre: higienistaNombreClean || undefined,
    montoUsd: montoNum,
    montoBs,
    tasaBcv: tasa,
    tipoPago: tipoPagoFinal,
    sha256Hash,
    selladoUtc,
    nuevoAbonadoUsd: montoNum,
    saldoPendienteUsd,
    montoTotalTratamientoUsd: costoTotalNum,
    estadoPresupuesto,
    xpress: true,
  });
});

// Endpoint de Historial de Pagos Realizados en Box
app.get('/api/pagos', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const sedeId = c.req.query('sedeId') || c.get('sedeId');
  const limit = parseInt(c.req.query('limit') || '60', 10);

  let query = `
    SELECT 
      pg.id,
      pg.presupuesto_id,
      pg.monto_usd,
      pg.monto_bs,
      pg.tasa_bcv,
      pg.metodo,
      pg.referencia,
      pg.tipo_pago,
      pg.foto_comprobante_data,
      pg.sha256_hash,
      pg.sellado_utc,
      pg.estado,
      pg.fecha_pago,
      pr.codigo as presupuesto_codigo,
      pr.procedimiento,
      pr.odontologo_id,
      COALESCE(pr.odontologo_nombre, o.nombres) as odontologo_nombre,
      COALESCE(pg.higienista_id, pr.higienista_id) as higienista_id,
      COALESCE(pg.higienista_nombre, pr.higienista_nombre, h.nombres) as higienista_nombre,
      COALESCE(pg.ubicacion_sede, pr.sede_id, 'victoria') as sede_id,
      COALESCE(pg.ubicacion_metodo, 'manual') as ubicacion_metodo,
      TRIM(pac.nombres || ' ' || COALESCE(pac.apellidos, '')) as paciente_nombre,
      pac.cedula as paciente_cedula
    FROM pagos pg
    LEFT JOIN presupuestos pr ON pg.presupuesto_id = pr.id
    LEFT JOIN pacientes pac ON pr.paciente_id = pac.id
    LEFT JOIN staff_odontologos o ON pr.odontologo_id = o.id
    LEFT JOIN staff_higienistas h ON COALESCE(pg.higienista_id, pr.higienista_id) = h.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (sedeId && sedeId !== 'ambas' && sedeId !== 'all') {
    query += ` AND COALESCE(pg.ubicacion_sede, pr.sede_id, 'victoria') = ?`;
    params.push(sedeId);
  }
  query += ` ORDER BY pg.fecha_pago DESC LIMIT ?`;
  params.push(limit);

  const res = await db.prepare(query).bind(...params).all();
  const mapped = (res?.results || []).map((row: any) => ({
    id: row.id,
    presupuestoId: row.presupuesto_id,
    presupuestoCodigo: row.presupuesto_codigo || 'PRE-2026',
    pacienteNombre: row.paciente_nombre || 'Paciente',
    pacienteCedula: row.paciente_cedula || '',
    procedimiento: row.procedimiento || 'Tratamiento Odontológico',
    odontologoId: row.odontologo_id || undefined,
    odontologoNombre: row.odontologo_nombre || undefined,
    higienistaId: row.higienista_id || undefined,
    higienistaNombre: row.higienista_nombre || undefined,
    sedeId: row.sede_id || 'victoria',
    ubicacionMetodo: row.ubicacion_metodo || 'manual',
    montoUsd: Number(row.monto_usd || 0),
    montoBs: Number(row.monto_bs || 0),
    tasaBcv: Number(row.tasa_bcv || 0),
    metodo: row.metodo || 'pago_movil',
    referencia: row.referencia || '',
    tipoPago: row.tipo_pago || 'completo',
    fotoComprobanteData: row.foto_comprobante_data || null,
    sha256Hash: row.sha256_hash || null,
    selladoUtc: row.sellado_utc || row.fecha_pago,
    estado: row.estado || 'confirmado',
    fechaPago: row.fecha_pago,
  }));

  return c.json(mapped);
});

// Edición de Pago en D1 (Exclusivo SuperAdmin desde #Data)
app.patch('/api/pagos/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();

  const existing: any = await db.prepare(`SELECT * FROM pagos WHERE id = ?`).bind(id).first();
  if (!existing) {
    return c.json({ success: false, error: 'Pago no encontrado en D1' }, 404);
  }

  let body: any = {};
  try {
    body = await c.req.json();
  } catch {
    return c.json({ success: false, error: 'JSON inválido' }, 400);
  }

  const montoUsd = body.montoUsd !== undefined ? Number(body.montoUsd) : Number(existing.monto_usd);
  const tasaBcv = body.tasaBcv !== undefined ? Number(body.tasaBcv) : Number(existing.tasa_bcv || 0);
  const metodo = typeof body.metodo === 'string' && body.metodo.trim() ? body.metodo.trim() : existing.metodo;
  const referencia = body.referencia !== undefined ? String(body.referencia || '').trim() : existing.referencia;

  if (!montoUsd || isNaN(montoUsd) || montoUsd <= 0) {
    return c.json({ success: false, error: 'El monto en USD debe ser mayor a 0' }, 400);
  }
  const tasaFinal = tasaBcv > 0 ? tasaBcv : Number(existing.tasa_bcv || 1);
  const montoBs = Number((montoUsd * tasaFinal).toFixed(2));

  await db
    .prepare(
      `UPDATE pagos SET monto_usd = ?, monto_bs = ?, tasa_bcv = ?, metodo = ?, referencia = ? WHERE id = ?`
    )
    .bind(montoUsd, montoBs, tasaFinal, metodo, referencia, id)
    .run();

  if (existing.presupuesto_id) {
    const sumRow: any = await db
      .prepare(`SELECT COALESCE(SUM(monto_usd), 0) as total FROM pagos WHERE presupuesto_id = ?`)
      .bind(existing.presupuesto_id)
      .first();
    const prRow: any = await db
      .prepare(`SELECT monto_total_usd, codigo FROM presupuestos WHERE id = ?`)
      .bind(existing.presupuesto_id)
      .first();
    if (prRow) {
      const nuevoAbonado = Number(sumRow?.total || 0);
      const totalPre = String(prRow.codigo || '').startsWith('XPR-') ? montoUsd : Number(prRow.monto_total_usd || 0);
      const nuevoEstado = nuevoAbonado >= totalPre ? 'pagado' : nuevoAbonado > 0 ? 'aprobado_parcial' : 'en_espera';
      await db
        .prepare(`UPDATE presupuestos SET monto_total_usd = ?, monto_abonado_usd = ?, estado = ? WHERE id = ?`)
        .bind(totalPre, nuevoAbonado, nuevoEstado, existing.presupuesto_id)
        .run();
    }
  }

  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: 'PAGO_EDITADO_SUPERADMIN',
    actor: c.get('authUser')?.nombres || 'SuperAdmin',
    sedeId: c.get('sedeId'),
    entidadId: id,
    detalle: `SuperAdmin editó pago ${id}: $${montoUsd.toFixed(2)} USD • Tasa ${tasaFinal.toFixed(2)} Bs/$ • ${metodo} (Ref: ${referencia || 'N/A'})`,
  });

  return c.json({ success: true, id, montoUsd, montoBs, tasaBcv: tasaFinal, metodo, referencia });
});

// Eliminación de Pago en D1 (Exclusivo SuperAdmin desde #Data)
app.delete('/api/pagos/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();

  const existing: any = await db.prepare(`SELECT * FROM pagos WHERE id = ?`).bind(id).first();
  if (!existing) {
    return c.json({ success: false, error: 'Pago no encontrado en D1' }, 404);
  }

  await db.prepare(`DELETE FROM pagos WHERE id = ?`).bind(id).run();

  if (existing.presupuesto_id) {
    const sumRow: any = await db
      .prepare(`SELECT COALESCE(SUM(monto_usd), 0) as total, COUNT(*) as cnt FROM pagos WHERE presupuesto_id = ?`)
      .bind(existing.presupuesto_id)
      .first();
    const prRow: any = await db
      .prepare(`SELECT monto_total_usd, codigo FROM presupuestos WHERE id = ?`)
      .bind(existing.presupuesto_id)
      .first();
    if (prRow) {
      const cnt = Number(sumRow?.cnt || 0);
      if (cnt === 0 && String(prRow.codigo || '').startsWith('XPR-')) {
        await db.prepare(`DELETE FROM presupuestos WHERE id = ?`).bind(existing.presupuesto_id).run();
      } else {
        const nuevoAbonado = Number(sumRow?.total || 0);
        const totalPre = Number(prRow.monto_total_usd || 0);
        const nuevoEstado = nuevoAbonado >= totalPre ? 'pagado' : nuevoAbonado > 0 ? 'aprobado_parcial' : 'en_espera';
        await db
          .prepare(`UPDATE presupuestos SET monto_abonado_usd = ?, estado = ? WHERE id = ?`)
          .bind(nuevoAbonado, nuevoEstado, existing.presupuesto_id)
          .run();
      }
    }
  }

  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: 'PAGO_ELIMINADO_SUPERADMIN',
    actor: c.get('authUser')?.nombres || 'SuperAdmin',
    sedeId: c.get('sedeId'),
    entidadId: id,
    detalle: `SuperAdmin eliminó pago ${id} ($${Number(existing.monto_usd || 0).toFixed(2)} USD)`,
  });

  return c.json({ success: true, id });
});

// =========================================================================
// MÓDULO COBROS Y GASTOS (EGRESOS CLÍNICOS, OCR Y CONCILIACIÓN DOCUMENTAL)
// =========================================================================

app.get('/api/proveedores-fiscales', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const res = await db
    .prepare(`SELECT * FROM proveedores_fiscales WHERE activo = 1 ORDER BY razon_social ASC LIMIT 200`)
    .all();
  const mapped = (res?.results || []).map((r: any) => ({
    id: r.id,
    rif: r.rif,
    razonSocial: r.razon_social,
    tipoPersona: r.tipo_persona || 'PJ',
    retencionIslrDefault: Number(r.retencion_islr_default || 0),
    categoriaDefault: r.categoria_default || '',
    telefono: r.telefono || '',
  }));
  return c.json(mapped);
});

app.get('/api/egresos', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const sedeId = c.req.query('sedeId') || c.get('sedeId');
  const clasificacion = c.req.query('clasificacion');

  let query = `SELECT * FROM egresos_clinicos WHERE 1=1`;
  const params: any[] = [];
  if (sedeId && sedeId !== 'ambas' && sedeId !== 'all') {
    query += ` AND (sede_id = ? OR sede_id = 'ambas')`;
    params.push(sedeId);
  }
  if (clasificacion && ['fijo', 'variable', 'miscelaneo'].includes(clasificacion)) {
    query += ` AND clasificacion = ?`;
    params.push(clasificacion);
  }
  query += ` ORDER BY fecha_emision DESC, created_at DESC LIMIT 250`;

  const res = await db.prepare(query).bind(...params).all();
  const mapped = (res?.results || []).map((r: any) => ({
    id: r.id,
    sedeId: r.sede_id,
    clasificacion: r.clasificacion,
    categoriaCodigo: r.categoria_codigo,
    categoriaNombre: r.categoria_nombre,
    descripcion: r.descripcion,
    proveedorRif: r.proveedor_rif || undefined,
    proveedorNombre: r.proveedor_nombre || undefined,
    nroFactura: r.nro_factura || undefined,
    nroControl: r.nro_control || undefined,
    fechaEmision: r.fecha_emision,
    monedaOrigen: r.moneda_origen || 'USD',
    montoUsd: Number(r.monto_usd || 0),
    montoBs: Number(r.monto_bs || 0),
    tasaBcv: Number(r.tasa_bcv || 0),
    baseImponibleBs: Number(r.base_imponible_bs || 0),
    montoExentoBs: Number(r.monto_exento_bs || 0),
    ivaAlicuota: Number(r.iva_alicuota ?? 16),
    ivaMontoBs: Number(r.iva_monto_bs || 0),
    esDeducibleIslr: Boolean(r.es_deducible_islr),
    esDepreciable: Boolean(r.es_depreciable),
    retencionIslrPct: Number(r.retencion_islr_pct || 0),
    retencionIslrBs: Number(r.retencion_islr_bs || 0),
    metodoPago: r.metodo_pago,
    pagadoDesdeCaja: Boolean(r.pagado_desde_caja),
    referencia: r.referencia || undefined,
    fotoComprobanteData: r.foto_comprobante_data || undefined,
    sha256Hash: r.sha256_hash || undefined,
    ocrMontoDetectado: r.ocr_monto_detectado != null ? Number(r.ocr_monto_detectado) : null,
    ocrConfianza: r.ocr_confianza || undefined,
    estadoConciliacion: r.estado_conciliacion || 'pendiente_revision',
    notaAuditoria: r.nota_auditoria || undefined,
    registradoPor: r.registrado_por || undefined,
    rolRegistrador: r.rol_registrador || undefined,
    selladoUtc: r.sellado_utc || r.created_at,
    createdAt: r.created_at,
  }));
  return c.json(mapped);
});

app.post('/api/egresos', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);

  const body = await c.req.json();
  const authUser = c.get('authUser');
  const sedeId = body.sedeId || c.get('sedeId') || 'victoria';
  const clasificacion = ['fijo', 'variable', 'miscelaneo'].includes(body.clasificacion)
    ? body.clasificacion
    : 'variable';
  const categoriaCodigo = String(body.categoriaCodigo || 'CAJ-CHI').trim().toUpperCase();
  const categoriaNombre = String(body.categoriaNombre || 'Gasto Operativo').trim();
  const descripcion = String(body.descripcion || '').trim();
  if (!descripcion) {
    return c.json({ success: false, error: 'La descripción del gasto es obligatoria.' }, 400);
  }

  let tasaBcv = Number(body.tasaBcv);
  if (!tasaBcv || isNaN(tasaBcv) || tasaBcv <= 0) {
    const tasaInfo = await getOrFetchBcvRate(db, c.env.CACHE);
    tasaBcv = tasaInfo.tasa;
  }

  const montoUsd = Number(body.montoUsd || 0);
  if (!Number.isFinite(montoUsd) || montoUsd <= 0) {
    return c.json({ success: false, error: 'El monto del gasto debe ser mayor a 0.' }, 400);
  }
  const montoBs = Number(body.montoBs || montoUsd * tasaBcv);
  const monedaOrigen = body.monedaOrigen === 'BS' ? 'BS' : 'USD';
  const metodoPago = String(body.metodoPago || '').trim();
  if (!metodoPago) {
    return c.json({ success: false, error: 'Debe seleccionar el método de pago del gasto.' }, 400);
  }

  const proveedorRif = body.proveedorRif
    ? String(body.proveedorRif).trim().toUpperCase().replace(/\s+/g, '')
    : null;
  const proveedorNombre = body.proveedorNombre ? String(body.proveedorNombre).trim() : null;
  const nroFactura = body.nroFactura ? String(body.nroFactura).trim() : null;
  const nroControl = body.nroControl ? String(body.nroControl).trim() : null;
  const sha256Hash = body.sha256Hash ? String(body.sha256Hash).trim() : null;

  // Anti-duplicado fiscal por RIF + N° de Control
  if (proveedorRif && nroControl) {
    const dupControl: any = await db
      .prepare(`SELECT id FROM egresos_clinicos WHERE proveedor_rif = ? AND nro_control = ?`)
      .bind(proveedorRif, nroControl)
      .first();
    if (dupControl) {
      return c.json(
        {
          success: false,
          error: `Factura duplicada: ya existe el gasto ${dupControl.id} con RIF ${proveedorRif} y N° Control ${nroControl}.`,
        },
        409
      );
    }
  }

  // Anti-duplicado de imagen exacta por SHA-256
  if (sha256Hash) {
    const dupHash: any = await db
      .prepare(`SELECT id FROM egresos_clinicos WHERE sha256_hash = ?`)
      .bind(sha256Hash)
      .first();
    if (dupHash) {
      return c.json(
        {
          success: false,
          error: `Comprobante duplicado: esta misma imagen ya fue asociada al gasto ${dupHash.id}.`,
        },
        409
      );
    }
  }

  const ocrMontoDetectado =
    body.ocrMontoDetectado != null && Number.isFinite(Number(body.ocrMontoDetectado))
      ? Number(body.ocrMontoDetectado)
      : null;

  let estadoConciliacion = 'pendiente_revision';
  if (!body.fotoComprobanteData) {
    estadoConciliacion = 'sin_soporte';
  } else if (ocrMontoDetectado && ocrMontoDetectado > 0) {
    const refAmount = monedaOrigen === 'BS' ? montoBs : montoUsd;
    const diffRatio = Math.abs(ocrMontoDetectado - refAmount) / Math.max(refAmount, 0.01);
    if (diffRatio > 0.015) {
      estadoConciliacion = 'discrepancia';
    }
  }

  const id = `EGR-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
  const fechaEmision = normalizarFechaCitaIso(body.fechaEmision);
  const selladoUtc = new Date().toISOString();
  const baseImponibleBs = Number(body.baseImponibleBs || 0);
  const montoExentoBs = Number(body.montoExentoBs || 0);
  const ivaAlicuota = Number(body.ivaAlicuota ?? 16);
  const ivaMontoBs = Number(body.ivaMontoBs || 0);
  const esDeducibleIslr = body.esDeducibleIslr === false ? 0 : 1;
  const esDepreciable = body.esDepreciable === true || categoriaCodigo === 'ACT-DEP' ? 1 : 0;
  const retencionIslrPct = Number(body.retencionIslrPct || 0);
  const retencionIslrBs = Number(
    body.retencionIslrBs || (retencionIslrPct > 0 ? (montoBs * retencionIslrPct) / 100 : 0)
  );
  const pagadoDesdeCaja = body.pagadoDesdeCaja === false ? 0 : 1;
  const registradoPor = authUser?.nombres || body.registradoPor || 'Caja / Recepción';
  const rolRegistrador = authUser?.rol || 'recepcion';

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO egresos_clinicos (
          id, sede_id, clasificacion, categoria_codigo, categoria_nombre, descripcion,
          proveedor_rif, proveedor_nombre, nro_factura, nro_control, fecha_emision,
          moneda_origen, monto_usd, monto_bs, tasa_bcv, base_imponible_bs, monto_exento_bs,
          iva_alicuota, iva_monto_bs, es_deducible_islr, es_depreciable, retencion_islr_pct,
          retencion_islr_bs, metodo_pago, pagado_desde_caja, referencia, foto_comprobante_data,
          sha256_hash, ocr_monto_detectado, ocr_confianza, estado_conciliacion,
          registrado_por, rol_registrador, sellado_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        sedeId,
        clasificacion,
        categoriaCodigo,
        categoriaNombre,
        descripcion,
        proveedorRif,
        proveedorNombre,
        nroFactura,
        nroControl,
        fechaEmision,
        monedaOrigen,
        montoUsd,
        montoBs,
        tasaBcv,
        baseImponibleBs,
        montoExentoBs,
        ivaAlicuota,
        ivaMontoBs,
        esDeducibleIslr,
        esDepreciable,
        retencionIslrPct,
        retencionIslrBs,
        metodoPago,
        pagadoDesdeCaja,
        body.referencia ? String(body.referencia).trim() : null,
        body.fotoComprobanteData || null,
        sha256Hash,
        ocrMontoDetectado,
        body.ocrConfianza || null,
        estadoConciliacion,
        registradoPor,
        rolRegistrador,
        selladoUtc
      ),
  ];

  if (proveedorRif && proveedorNombre) {
    const provId = `PRV-${proveedorRif.replace(/[^A-Z0-9]/g, '')}`;
    stmts.push(
      db
        .prepare(
          `INSERT INTO proveedores_fiscales (id, rif, razon_social, retencion_islr_default, categoria_default, activo)
           VALUES (?, ?, ?, ?, ?, 1)
           ON CONFLICT(rif) DO UPDATE SET
             razon_social = excluded.razon_social,
             categoria_default = excluded.categoria_default`
        )
        .bind(provId, proveedorRif, proveedorNombre, retencionIslrPct, categoriaCodigo)
    );
  }

  await db.batch(stmts);

  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: 'EGRESO_REGISTRADO',
    actor: registradoPor,
    sedeId,
    entidadId: id,
    detalle: `Gasto ${categoriaCodigo} (${clasificacion}) $${montoUsd.toFixed(2)} USD • Estado: ${estadoConciliacion}`,
  });

  return c.json({
    success: true,
    egreso: {
      id,
      sedeId,
      clasificacion,
      categoriaCodigo,
      categoriaNombre,
      descripcion,
      proveedorRif: proveedorRif || undefined,
      proveedorNombre: proveedorNombre || undefined,
      nroFactura: nroFactura || undefined,
      nroControl: nroControl || undefined,
      fechaEmision,
      monedaOrigen,
      montoUsd,
      montoBs,
      tasaBcv,
      baseImponibleBs,
      montoExentoBs,
      ivaAlicuota,
      ivaMontoBs,
      esDeducibleIslr: Boolean(esDeducibleIslr),
      esDepreciable: Boolean(esDepreciable),
      retencionIslrPct,
      retencionIslrBs,
      metodoPago,
      pagadoDesdeCaja: Boolean(pagadoDesdeCaja),
      referencia: body.referencia || undefined,
      fotoComprobanteData: body.fotoComprobanteData || undefined,
      sha256Hash: sha256Hash || undefined,
      ocrMontoDetectado,
      ocrConfianza: body.ocrConfianza || undefined,
      estadoConciliacion,
      registradoPor,
      rolRegistrador,
      selladoUtc,
    },
  });
});

app.patch('/api/egresos/:id/conciliar', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  const body = await c.req.json();
  const estado = ['sin_soporte', 'pendiente_revision', 'conciliado_ok', 'discrepancia'].includes(
    body.estadoConciliacion
  )
    ? body.estadoConciliacion
    : 'conciliado_ok';
  const nota = body.notaAuditoria ? String(body.notaAuditoria).trim() : null;

  await db
    .prepare(`UPDATE egresos_clinicos SET estado_conciliacion = ?, nota_auditoria = COALESCE(?, nota_auditoria) WHERE id = ?`)
    .bind(estado, nota, id)
    .run();

  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: 'EGRESO_CONCILIADO',
    actor: c.get('authUser')?.nombres || 'SuperAdmin',
    sedeId: c.get('sedeId'),
    entidadId: id,
    detalle: `Conciliación documental actualizada a ${estado}${nota ? ` (${nota})` : ''}`,
  });

  return c.json({ success: true, id, estadoConciliacion: estado });
});

app.delete('/api/egresos/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();

  const existing: any = await db.prepare(`SELECT id, monto_usd, categoria_codigo FROM egresos_clinicos WHERE id = ?`).bind(id).first();
  if (!existing) {
    return c.json({ success: false, error: 'Gasto no encontrado en D1' }, 404);
  }
  await db.prepare(`DELETE FROM egresos_clinicos WHERE id = ?`).bind(id).run();

  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: 'EGRESO_ELIMINADO_SUPERADMIN',
    actor: c.get('authUser')?.nombres || 'SuperAdmin',
    sedeId: c.get('sedeId'),
    entidadId: id,
    detalle: `SuperAdmin eliminó egreso ${id} (${existing.categoria_codigo}, $${Number(existing.monto_usd || 0).toFixed(2)} USD)`,
  });

  return c.json({ success: true, id });
});

// Endpoints de Cierres Diarios de Caja en Cloudflare D1
app.get('/api/cierres-diarios', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const sedeId = c.req.query('sedeId') || c.get('sedeId');

  let query = `SELECT * FROM cierres_diarios WHERE 1=1`;
  const params: any[] = [];
  if (sedeId && sedeId !== 'ambas' && sedeId !== 'all') {
    query += ` AND (sede_id = ? OR sede_id = 'ambas')`;
    params.push(sedeId);
  }
  query += ` ORDER BY fecha DESC, created_at DESC LIMIT 50`;

  const res = await db.prepare(query).bind(...params).all();
  const mapped = (res?.results || []).map((r: any) => ({
    id: r.id,
    sedeId: r.sede_id,
    fecha: r.fecha,
    totalUsd: Number(r.total_usd || 0),
    totalBs: Number(r.total_bs || 0),
    tasaBcv: Number(r.tasa_bcv || 0),
    totalVictoriaUsd: Number(r.total_victoria_usd || 0),
    totalVictoriaBs: Number(r.total_victoria_bs || 0),
    totalTovarUsd: Number(r.total_tovar_usd || 0),
    totalTovarBs: Number(r.total_tovar_bs || 0),
    totalEfectivoUsd: Number(r.total_efectivo_usd || 0),
    totalEfectivoBs: Number(r.total_efectivo_bs || 0),
    totalPagoMovilBs: Number(r.total_pago_movil_bs || 0),
    totalPuntoVentaBs: Number(r.total_punto_venta_bs || 0),
    totalTransferenciaBs: Number(r.total_transferencia_bs || 0),
    cantidadPagos: Number(r.cantidad_pagos || 0),
    cerradoPor: r.cerrado_por || 'Caja Central',
    observaciones: r.observaciones || '',
    createdAt: r.created_at,
  }));
  return c.json(mapped);
});

app.post('/api/cierres-diarios', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;

  const db = c.env.DB;
  await ensureControlDataTables(db);
  const body = await c.req.json();
  const sedeId = body.sedeId || 'ambas';
  const fecha = normalizarFechaCitaIso(body.fecha);
  const turno = (body.turno === 'manana' || body.turno === 'tarde' || body.turno === 'dia_completo')
    ? body.turno
    : 'dia_completo';

  const existingCierre: any = await db
    .prepare(`SELECT id FROM cierres_diarios WHERE sede_id = ? AND fecha = ? AND COALESCE(turno, 'dia_completo') = ?`)
    .bind(sedeId, fecha, turno)
    .first();
  if (existingCierre) {
    return c.json(
      { success: false, error: `Ya existe un cierre registrado para ${sedeId} en la fecha ${fecha} (turno: ${turno}).` },
      409
    );
  }

  let tasaBcv = Number(body.tasaBcv);
  if (!tasaBcv || isNaN(tasaBcv) || tasaBcv <= 0) {
    const tasaInfo = await getOrFetchBcvRate(db, c.env.CACHE);
    tasaBcv = tasaInfo.tasa;
  }
  const authUser = c.get('authUser');
  const cerradoPor = authUser?.nombres || body.cerradoPor || 'Recepción / Caja';
  const observaciones = body.observaciones || 'Cierre de caja de la jornada';

  // Obtener pagos del día especificado filtrados por sede si no es consolidado ('ambas')
  const pagosHoy: any = await db
    .prepare(
      `SELECT 
        pg.*,
        COALESCE(pr.sede_id, 'victoria') as pr_sede_id
      FROM pagos pg
      LEFT JOIN presupuestos pr ON pg.presupuesto_id = pr.id
      WHERE date(pg.fecha_pago) = date(?)
        AND (? = 'ambas' OR COALESCE(pr.sede_id, 'victoria') = ?)`
    )
    .bind(fecha, sedeId, sedeId)
    .all();

  const lista = pagosHoy?.results || [];
  let totalUsd = 0;
  let totalVictoriaUsd = 0;
  let totalTovarUsd = 0;
  let totalEfectivoUsd = 0;
  let totalEfectivoBs = 0;
  let totalPagoMovilBs = 0;
  let totalPuntoVentaBs = 0;
  let totalTransferenciaBs = 0;

  for (const p of lista) {
    const usd = Number(p.monto_usd || 0);
    const bs = Number(p.monto_bs || usd * tasaBcv);
    totalUsd += usd;
    if (p.pr_sede_id === 'tovar') {
      totalTovarUsd += usd;
    } else {
      totalVictoriaUsd += usd;
    }

    if (p.metodo === 'efectivo_usd' || p.metodo === 'divisas_efectivo') {
      totalEfectivoUsd += usd;
    } else if (p.metodo === 'efectivo_bs') {
      totalEfectivoBs += bs;
    } else if (p.metodo === 'pago_movil') {
      totalPagoMovilBs += bs;
    } else if (p.metodo === 'punto_venta') {
      totalPuntoVentaBs += bs;
    } else if (p.metodo === 'transferencia') {
      totalTransferenciaBs += bs;
    }
  }

  const totalBs = totalUsd * tasaBcv;
  const totalVictoriaBs = totalVictoriaUsd * tasaBcv;
  const totalTovarBs = totalTovarUsd * tasaBcv;

  const cierreId = `CIE-${fecha}-${Date.now().toString().slice(-4)}`;

  try {
    await db
      .prepare(
        `INSERT INTO cierres_diarios (
          id, sede_id, fecha, turno, total_usd, total_bs, tasa_bcv,
          total_victoria_usd, total_victoria_bs, total_tovar_usd, total_tovar_bs,
          total_efectivo_usd, total_efectivo_bs, total_pago_movil_bs, total_punto_venta_bs, total_transferencia_bs,
          cantidad_pagos, cerrado_por, observaciones
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        cierreId,
        sedeId,
        fecha,
        turno,
        totalUsd,
        totalBs,
        tasaBcv,
        totalVictoriaUsd,
        totalVictoriaBs,
        totalTovarUsd,
        totalTovarBs,
        totalEfectivoUsd,
        totalEfectivoBs,
        totalPagoMovilBs,
        totalPuntoVentaBs,
        totalTransferenciaBs,
        lista.length,
        cerradoPor,
        observaciones
      )
      .run();
  } catch (err: any) {
    const msg = String(err?.message || err);
    if (msg.toLowerCase().includes('unique')) {
      return c.json(
        { success: false, error: `Ya existe un cierre registrado para ${sedeId} en la fecha ${fecha} (${turno}).` },
        409
      );
    }
    throw err;
  }

  await registrarAuditoria(db, {
    modulo: 'cierre_caja',
    accion: 'CIERRE_DIARIO_REGISTRADO',
    actor: cerradoPor,
    sedeId,
    entidadId: cierreId,
    detalle: `Cierre diario ${fecha} (${sedeId}): $${totalUsd.toFixed(2)} USD / Bs. ${totalBs.toFixed(2)} (${lista.length} pagos)`,
  });

  // Notificación push asíncrona a Telegram SuperAdmin (si está configurado y activo en Admin)
  const tgNotifyTask = (async () => {
    const vCfg = await getVictoriaRuntimeConfig(c.env.CACHE);
    if (!vCfg.enabled || !vCfg.telegramEnabled) return;
    await notifyTelegramCierreCaja(c.env, {
      id: cierreId,
      sedeLabel: sedeId === 'ambas' ? 'Ambas Sedes' : sedeId === 'tovar' ? 'Colonia Tovar' : 'La Victoria',
      fecha,
      turno,
      totalUsd,
      totalBs,
      tasaBcv,
      cerradoPor,
    });
  })();
  try {
    c.executionCtx.waitUntil(tgNotifyTask);
  } catch {
    await tgNotifyTask;
  }

  const cierre = {
    id: cierreId,
    sedeId,
    fecha,
    totalUsd,
    totalBs,
    tasaBcv,
    totalVictoriaUsd,
    totalVictoriaBs,
    totalTovarUsd,
    totalTovarBs,
    totalEfectivoUsd,
    totalEfectivoBs,
    totalPagoMovilBs,
    totalPuntoVentaBs,
    totalTransferenciaBs,
    cantidadPagos: lista.length,
    cerradoPor,
    observaciones,
    createdAt: new Date().toISOString(),
  };

  return c.json({ success: true, cierre });
});

// Endpoint Analítico (Optimización 5): Rendimiento y Rentabilidad por Sillón / Box
app.get('/api/analytics/box-productivity', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const sede = c.req.query('sede') || 'victoria';
  const periodo = c.req.query('periodo') || 'mes';

  try {
    const filtroFechaPagos =
      periodo === 'hoy'
        ? `date(pg.fecha_pago) = date('now', '-4 hours')`
        : periodo === 'semana'
        ? `date(pg.fecha_pago) >= date('now', '-4 hours', '-6 days')`
        : `strftime('%Y-%m', pg.fecha_pago) = strftime('%Y-%m', 'now', '-4 hours')`;

    const filtroFechaCitas =
      periodo === 'hoy'
        ? `c.fecha_cita = date('now', '-4 hours')`
        : periodo === 'semana'
        ? `c.fecha_cita >= date('now', '-4 hours', '-6 days')`
        : `strftime('%Y-%m', c.fecha_cita) = strftime('%Y-%m', 'now', '-4 hours')`;

    const [pagosRes, citasRes, staffRes]: any = await Promise.all([
      db
        .prepare(
          `SELECT COALESCE(SUM(pg.monto_usd), 0) AS total_usd, COUNT(*) AS cnt
           FROM pagos pg
           JOIN presupuestos pr ON pg.presupuesto_id = pr.id
           WHERE pr.sede_id = ? AND ${filtroFechaPagos}`
        )
        .bind(sede)
        .first(),
      db
        .prepare(
          `SELECT box_numero, COUNT(*) AS citas_cnt,
                  SUM(CASE WHEN estado IN ('completada', 'en_sillon', 'confirmada') THEN 1 ELSE 0 END) AS activas_cnt
           FROM citas c
           WHERE c.sede_id = ? AND c.estado != 'cancelada' AND ${filtroFechaCitas}
           GROUP BY box_numero`
        )
        .bind(sede)
        .all(),
      db
        .prepare(
          `SELECT nombres, especialidad, box_asignado FROM staff_odontologos
           WHERE estado = 'activo' AND (sede_id = ? OR sede_id = 'ambas')
           ORDER BY box_asignado ASC`
        )
        .bind(sede)
        .all(),
    ]);

    const totalBoxes = sede === 'tovar' ? 1 : 2;
    const totalFacturacionSede = Number(Number(pagosRes?.total_usd || 0).toFixed(2));
    const totalPagosSede = Number(pagosRes?.cnt || 0);
    const citasByBox = new Map<number, { citas: number; activas: number }>();
    for (const row of citasRes?.results || []) {
      citasByBox.set(Number(row.box_numero || 1), {
        citas: Number(row.citas_cnt || 0),
        activas: Number(row.activas_cnt || 0),
      });
    }
    const totalCitasSede = Array.from(citasByBox.values()).reduce((s, v) => s + v.citas, 0);
    const horasDisponibles = periodo === 'hoy' ? 8 : periodo === 'semana' ? 44 : 176;

    const boxes = Array.from({ length: totalBoxes }, (_, idx) => {
      const boxNumero = idx + 1;
      const docMatch = (staffRes?.results || []).find((d: any) => Number(d.box_asignado || 1) === boxNumero);
      const boxCitas = citasByBox.get(boxNumero) || { citas: 0, activas: 0 };
      const pesoBox =
        totalCitasSede > 0
          ? boxCitas.citas / totalCitasSede
          : boxNumero === 1
          ? 1
          : 0;
      const facturacionBox = Number((totalFacturacionSede * pesoBox).toFixed(2));
      const procedimientosBox = Math.round(totalPagosSede * pesoBox) || boxCitas.activas;
      const horasOcupadas = Math.min(horasDisponibles, Math.round((boxCitas.citas * 45) / 60));
      const ocupacionPorcentaje =
        horasDisponibles > 0 ? Math.min(100, Math.round((horasOcupadas / horasDisponibles) * 100)) : 0;

      return {
        boxNumero,
        nombre:
          sede === 'tovar'
            ? 'Box 01 (Atención Integral)'
            : boxNumero === 1
            ? 'Box 01 (Principal / Rx)'
            : 'Box 02 (Ortodoncia & Integral)',
        especialidad: docMatch?.especialidad || 'Odontología Integral',
        doctorAsignado: docMatch?.nombres || 'Sin asignar',
        ocupacionPorcentaje,
        horasOcupadas,
        horasDisponibles,
        facturacionTotalUsd: facturacionBox,
        ingresoPorHoraUsd: horasOcupadas > 0 ? Number((facturacionBox / horasOcupadas).toFixed(2)) : 0,
        procedimientosAtendidos: procedimientosBox,
        estado: 'operativo',
      };
    });

    const ocupacionPromedio =
      boxes.length > 0 ? Math.round(boxes.reduce((acc, b) => acc + b.ocupacionPorcentaje, 0) / boxes.length) : 0;

    return c.json({
      success: true,
      sede,
      periodo,
      ocupacionPromedio,
      facturacionTotalUsd: totalFacturacionSede,
      boxes,
    });
  } catch (err: any) {
    return c.json({ success: false, error: err?.message || 'Error calculando productividad de boxes' }, 500);
  }
});

// 5. Endpoint de Consulta en Línea de Tasa Oficial BCV
app.get('/api/tasas/bcv', async (c) => {
  const db = c.env.DB;
  const cache = c.env.CACHE;
  const forceRefresh = c.req.query('refresh') === 'true';

  const tasaInfo = await getOrFetchBcvRate(db, cache, forceRefresh);
  return c.json({
    success: true,
    ...tasaInfo,
  });
});

// 6. Endpoint para Modificación / Override Manual de Tasa por Administración
app.post('/api/tasas/bcv', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;

  const db = c.env.DB;
  const cache = c.env.CACHE;
  const body = await c.req.json();
  const actor = c.get('authUser')?.nombres || 'Administración OdontoSalud';

  if (body.resetearAutomatico) {
    // Volver a modo automático consultando en vivo
    await db
      .prepare(`UPDATE configuraciones_tasas SET es_manual = 0 WHERE id = 'bcv_usd'`)
      .run();

    const nuevaTasa = await getOrFetchBcvRate(db, cache, true);
    await registrarAuditoria(db, {
      modulo: 'cobros',
      accion: 'TASA_BCV_MODO_AUTOMATICO',
      actor,
      sedeId: c.get('sedeId'),
      entidadId: 'bcv_usd',
      detalle: `Tasa BCV restaurada a modo automático (${nuevaTasa.tasa} Bs/USD)`,
    });
    return c.json({
      success: true,
      mensaje: 'Tasa restaurada al modo automático en línea BCV',
      ...nuevaTasa,
    });
  }

  const tasaNum = Number(body.tasa);
  if (!tasaNum || isNaN(tasaNum) || tasaNum <= 0) {
    return c.json({ success: false, error: 'Monto de tasa inválido' }, 400);
  }

  const motivo = body.motivo || 'Fijación por Administración de Sede';
  const fijadoPor = c.get('authUser')?.nombres || body.fijadoPor || 'Administración OdontoSalud';
  const fuente = `Manual (${fijadoPor}: ${motivo})`;
  const fechaActualizacion = new Date().toISOString();

  await db
    .prepare(
      `
    INSERT INTO configuraciones_tasas (id, tasa, fuente, fecha_valor, es_manual, updated_at)
    VALUES ('bcv_usd', ?, ?, ?, 1, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      tasa = excluded.tasa,
      fuente = excluded.fuente,
      fecha_valor = excluded.fecha_valor,
      es_manual = 1,
      updated_at = CURRENT_TIMESTAMP
  `
    )
    .bind(tasaNum, fuente, fechaActualizacion)
    .run();

  if (cache) {
    try {
      await cache.put('bcv_rate_usd', tasaNum.toString());
    } catch {
      // Ignorar si KV no está inicializado
    }
  }

  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: 'TASA_BCV_OVERRIDE_MANUAL',
    actor: fijadoPor,
    sedeId: c.get('sedeId'),
    entidadId: 'bcv_usd',
    detalle: `Tasa BCV fijada manualmente en ${tasaNum} Bs/USD (${motivo})`,
  });

  return c.json({
    success: true,
    tasa: tasaNum,
    fuente,
    fechaActualizacion,
    esManual: true,
    origen: 'manual_override',
  });
});

// 7. Saneamiento Riguroso de Base de Datos (idempotente, se ejecuta una sola vez y NO sobrescribe ediciones reales en D1)
async function sanearBaseDeDatos(db: D1Database) {
  try {
    const yaAplicado = (await db
      .prepare(`SELECT valor FROM configuracion_clinica WHERE clave = 'saneamiento_v4_aplicado'`)
      .first()) as { valor?: string } | null;
    if (yaAplicado?.valor === '1') {
      return;
    }

    // A. Eliminar referencias y citas de prueba basura
    await db.prepare(`DELETE FROM citas WHERE paciente_id = 'pac-1793413900848' OR paciente_id LIKE '%16762318%'`).run();
    await db.prepare(`DELETE FROM registro_tratamientos_realizados WHERE paciente_id = 'pac-1793413900848'`).run();
    await db.prepare(`DELETE FROM presupuestos WHERE paciente_id = 'pac-1793413900848'`).run();
    await db.prepare(`DELETE FROM odontograma_piezas WHERE paciente_id = 'pac-1793413900848'`).run();
    await db.prepare(`DELETE FROM radiografias WHERE paciente_id = 'pac-1793413900848'`).run();
    await db.prepare(`DELETE FROM pacientes WHERE cedula LIKE '%16762318%' OR id = 'pac-1793413900848'`).run();
    await db.prepare(`DELETE FROM registro_pacientes_reserva WHERE cedula LIKE '%16762318%' OR id = 'pac-1793413900848'`).run();

    // B. Re-vincular o limpiar citas de personal clínico insertado por error como pacientes
    const staffAsPacs: any = await db.prepare(`
      SELECT id FROM pacientes 
      WHERE id IN (SELECT id FROM staff_odontologos UNION SELECT id FROM staff_higienistas)
         OR id LIKE 'odo-%' OR id LIKE 'hig-%'
    `).all();
    if (staffAsPacs?.results && staffAsPacs.results.length > 0) {
      for (const sp of staffAsPacs.results) {
        await db.prepare(`DELETE FROM citas WHERE paciente_id = ?`).bind(sp.id).run();
        await db.prepare(`DELETE FROM registro_tratamientos_realizados WHERE paciente_id = ?`).bind(sp.id).run();
        await db.prepare(`DELETE FROM presupuestos WHERE paciente_id = ?`).bind(sp.id).run();
        await db.prepare(`DELETE FROM odontograma_piezas WHERE paciente_id = ?`).bind(sp.id).run();
        await db.prepare(`DELETE FROM radiografias WHERE paciente_id = ?`).bind(sp.id).run();
        await db.prepare(`DELETE FROM pacientes WHERE id = ?`).bind(sp.id).run();
        await db.prepare(`DELETE FROM registro_pacientes_reserva WHERE id = ?`).bind(sp.id).run();
      }
    }

    // C. Deduplicación inteligente de citas (sin sembrar PII ni pacientes ficticios en código)
    const citasRepetidasRes: any = await db.prepare(`
      SELECT paciente_id, fecha_cita, hora_inicio, COUNT(*) as cnt
      FROM citas
      GROUP BY paciente_id, fecha_cita, hora_inicio
      HAVING cnt > 1
    `).all();

    if (citasRepetidasRes?.results && citasRepetidasRes.results.length > 0) {
      for (const rep of citasRepetidasRes.results) {
        const todas: any = await db.prepare(`
          SELECT id, estado, created_at FROM citas
          WHERE paciente_id = ? AND fecha_cita = ? AND hora_inicio = ?
          ORDER BY CASE WHEN estado = 'confirmada' THEN 1 ELSE 2 END, created_at DESC
        `).bind(rep.paciente_id, rep.fecha_cita, rep.hora_inicio).all();

        if (todas?.results && todas.results.length > 1) {
          const [, ...aBorrar] = todas.results;
          for (const b of aBorrar) {
            await db.prepare(`DELETE FROM citas WHERE id = ?`).bind(b.id).run();
          }
        }
      }
    }

    await db.prepare(`
      INSERT INTO configuracion_clinica (clave, valor)
      VALUES ('saneamiento_v4_aplicado', '1')
      ON CONFLICT(clave) DO UPDATE SET valor = '1', updated_at = CURRENT_TIMESTAMP
    `).run();
  } catch (err) {
    console.error('Error durante saneamiento de base de datos:', err);
  }
}

// 8. Endpoints de Control de Data (Odontólogos, Higienistas y Catálogo de Tratamientos)
let controlTablesInitPromise: Promise<void> | null = null;

async function ensureControlDataTables(db: D1Database, env?: Bindings) {
  if (controlTablesInitPromise) {
    return controlTablesInitPromise;
  }
  controlTablesInitPromise = (async () => {
    try {
      await _initControlDataTablesInternal(db, env);
    } catch (err) {
      controlTablesInitPromise = null;
      throw err;
    }
  })();
  return controlTablesInitPromise;
}

async function _initControlDataTablesInternal(db: D1Database, env?: Bindings) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS staff_odontologos (
        id TEXT PRIMARY KEY,
        nombres TEXT NOT NULL,
        cedula TEXT NOT NULL,
        cov TEXT,
        especialidad TEXT,
        telefono TEXT,
        email TEXT,
        sede_id TEXT DEFAULT 'victoria',
        box_asignado INTEGER DEFAULT 1,
        turno TEXT DEFAULT 'Completo',
        porcentaje_honorarios REAL DEFAULT 40,
        estado TEXT DEFAULT 'activo',
        dias_victoria TEXT,
        dias_tovar TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  try { await db.prepare("ALTER TABLE staff_odontologos ADD COLUMN dias_victoria TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE staff_odontologos ADD COLUMN dias_tovar TEXT").run(); } catch (_) {}

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS staff_higienistas (
        id TEXT PRIMARY KEY,
        nombres TEXT NOT NULL,
        cedula TEXT NOT NULL,
        registro_mpps TEXT,
        area_especialidad TEXT,
        telefono TEXT,
        sede_id TEXT DEFAULT 'victoria',
        box_apoyo INTEGER DEFAULT 1,
        doctor_asignado TEXT,
        turno TEXT DEFAULT 'Completo',
        estado TEXT DEFAULT 'activo',
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS catalogo_tratamientos (
        id TEXT PRIMARY KEY,
        codigo TEXT NOT NULL,
        nombre TEXT NOT NULL,
        categoria TEXT NOT NULL,
        descripcion TEXT,
        duracion_minutos INTEGER DEFAULT 45,
        costo_usd REAL NOT NULL,
        costo_insumos_usd REAL DEFAULT 0,
        requiere_rx INTEGER DEFAULT 0,
        activo INTEGER DEFAULT 1,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS registro_pacientes_reserva (
        id TEXT PRIMARY KEY,
        nombres TEXT NOT NULL,
        cedula TEXT NOT NULL,
        telefono TEXT NOT NULL,
        email TEXT,
        sexo TEXT DEFAULT 'Femenino',
        fecha_nacimiento TEXT,
        condicion_medica_id TEXT DEFAULT 'ninguna',
        motivo TEXT,
        fecha_cita TEXT,
        hora_inicio TEXT,
        doctor_nombre TEXT,
        sede_id TEXT DEFAULT 'victoria',
        estado TEXT DEFAULT 'pendiente',
        es_urgencia INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  // Migración defensiva en D1 para asegurar sexo, fecha_nacimiento, condicion_medica_id y email
  try { await db.prepare("ALTER TABLE pacientes ADD COLUMN sexo TEXT DEFAULT 'Femenino'").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pacientes ADD COLUMN condicion_medica_id TEXT DEFAULT 'ninguna'").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pacientes ADD COLUMN fecha_nacimiento TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pacientes ADD COLUMN email TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pacientes ADD COLUMN avatar_url TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE staff_odontologos ADD COLUMN avatar TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE staff_higienistas ADD COLUMN avatar TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE staff_higienistas ADD COLUMN email TEXT").run(); } catch (_) {}

  try { await db.prepare("ALTER TABLE registro_pacientes_reserva ADD COLUMN sexo TEXT DEFAULT 'Femenino'").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE registro_pacientes_reserva ADD COLUMN fecha_nacimiento TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE registro_pacientes_reserva ADD COLUMN condicion_medica_id TEXT DEFAULT 'ninguna'").run(); } catch (_) {}

  // Migraciones defensivas de presupuestos y pagos
  try { await db.prepare("ALTER TABLE presupuestos ADD COLUMN procedimiento TEXT DEFAULT 'Tratamiento Odontológico General'").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE presupuestos ADD COLUMN odontologo_id TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE presupuestos ADD COLUMN odontologo_nombre TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE presupuestos ADD COLUMN higienista_id TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE presupuestos ADD COLUMN higienista_nombre TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN tasa_bcv REAL").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN tipo_pago TEXT DEFAULT 'completo'").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN foto_comprobante_data TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN higienista_id TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN higienista_nombre TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN estado TEXT DEFAULT 'confirmado'").run(); } catch (_) {}

  // Asegurar que la tabla pagos permita cualquier método de pago sin restricciones de CHECK obsoletas
  try {
    const tableInfo: any = await db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='pagos'").first();
    if (tableInfo?.sql && tableInfo.sql.includes("CHECK(metodo IN")) {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS pagos_v2_migration (
          id TEXT PRIMARY KEY,
          presupuesto_id TEXT NOT NULL,
          monto_usd REAL NOT NULL,
          monto_bs REAL,
          tasa_bcv REAL,
          metodo TEXT NOT NULL,
          referencia TEXT,
          tipo_pago TEXT DEFAULT 'completo',
          foto_comprobante_data TEXT,
          estado TEXT DEFAULT 'confirmado',
          fecha_pago DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();
      await db.prepare(`
        INSERT OR IGNORE INTO pagos_v2_migration (id, presupuesto_id, monto_usd, monto_bs, tasa_bcv, metodo, referencia, fecha_pago)
        SELECT id, presupuesto_id, monto_usd, monto_bs, tasa_bcv, metodo, referencia, fecha_pago FROM pagos
      `).run();
      await db.prepare("DROP TABLE pagos").run();
      await db.prepare("ALTER TABLE pagos_v2_migration RENAME TO pagos").run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_pagos_presupuesto ON pagos(presupuesto_id)").run();
    }
  } catch (err) {
    console.error('Verificación de esquema pagos:', err);
  }

  // Tabla D1 de Cierres Diarios de Caja
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS cierres_diarios (
        id TEXT PRIMARY KEY,
        sede_id TEXT NOT NULL,
        fecha TEXT NOT NULL,
        total_usd REAL NOT NULL,
        total_bs REAL NOT NULL,
        tasa_bcv REAL NOT NULL,
        total_victoria_usd REAL DEFAULT 0,
        total_victoria_bs REAL DEFAULT 0,
        total_tovar_usd REAL DEFAULT 0,
        total_tovar_bs REAL DEFAULT 0,
        total_efectivo_usd REAL DEFAULT 0,
        total_efectivo_bs REAL DEFAULT 0,
        total_pago_movil_bs REAL DEFAULT 0,
        total_punto_venta_bs REAL DEFAULT 0,
        total_transferencia_bs REAL DEFAULT 0,
        cantidad_pagos INTEGER DEFAULT 0,
        cerrado_por TEXT,
        observaciones TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  // Migraciones defensivas de odontograma y radiografías + Sellado Forense SHA-256
  try { await db.prepare("ALTER TABLE odontograma_piezas ADD COLUMN diagnostico TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE odontograma_piezas ADD COLUMN procedimiento_general TEXT DEFAULT 'ninguno'").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE radiografias ADD COLUMN imagen_data TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE radiografias ADD COLUMN sha256_hash TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE radiografias ADD COLUMN sellado_utc TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE radiografias ADD COLUMN doctor_firmante TEXT DEFAULT 'Dra. María Alejandra Domínguez'").run(); } catch (_) {}

  try { await db.prepare("ALTER TABLE pagos ADD COLUMN sha256_hash TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN sellado_utc TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN ubicacion_sede TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE pagos ADD COLUMN ubicacion_metodo TEXT DEFAULT 'manual'").run(); } catch (_) {}

  // Tablas del Módulo Cobros y Gastos (Egresos Clínicos, Proveedores Fiscales y Conciliación Documental)
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS proveedores_fiscales (
        id TEXT PRIMARY KEY,
        rif TEXT NOT NULL UNIQUE,
        razon_social TEXT NOT NULL,
        tipo_persona TEXT DEFAULT 'PJ',
        retencion_islr_default REAL DEFAULT 0,
        categoria_default TEXT,
        telefono TEXT,
        activo INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS egresos_clinicos (
        id TEXT PRIMARY KEY,
        sede_id TEXT NOT NULL,
        clasificacion TEXT NOT NULL,
        categoria_codigo TEXT NOT NULL,
        categoria_nombre TEXT NOT NULL,
        descripcion TEXT NOT NULL,
        proveedor_rif TEXT,
        proveedor_nombre TEXT,
        nro_factura TEXT,
        nro_control TEXT,
        fecha_emision TEXT NOT NULL,
        moneda_origen TEXT DEFAULT 'USD',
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
        estado_conciliacion TEXT DEFAULT 'pendiente_revision',
        nota_auditoria TEXT,
        registrado_por TEXT,
        rol_registrador TEXT,
        sellado_utc TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();
  try {
    await db
      .prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_egresos_rif_control_unique
         ON egresos_clinicos (proveedor_rif, nro_control)
         WHERE proveedor_rif IS NOT NULL AND proveedor_rif != '' AND nro_control IS NOT NULL AND nro_control != ''`
      )
      .run();
  } catch (_) {}

  // Tabla D1 de Evoluciones Clínicas en Sillón (Inmutable Append-Only + SHA-256)
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS evoluciones_clinicas (
        id TEXT PRIMARY KEY,
        paciente_id TEXT NOT NULL,
        cita_id TEXT,
        odontologo_id TEXT,
        odontologo_nombre TEXT,
        pieza_fdi INTEGER,
        texto TEXT NOT NULL,
        indicaciones_receta TEXT,
        foto_prescripcion_data TEXT,
        tipo_adjunto TEXT DEFAULT 'receta',
        sha256_hash TEXT,
        sellado_utc TEXT,
        es_nota_complementaria INTEGER DEFAULT 0,
        evolucion_padre_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  try { await db.prepare("ALTER TABLE evoluciones_clinicas ADD COLUMN foto_prescripcion_data TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE evoluciones_clinicas ADD COLUMN tipo_adjunto TEXT DEFAULT 'receta'").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE evoluciones_clinicas ADD COLUMN sha256_hash TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE evoluciones_clinicas ADD COLUMN sellado_utc TEXT").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE evoluciones_clinicas ADD COLUMN es_nota_complementaria INTEGER DEFAULT 0").run(); } catch (_) {}
  try { await db.prepare("ALTER TABLE evoluciones_clinicas ADD COLUMN evolucion_padre_id TEXT").run(); } catch (_) {}

  // Tabla D1 Inmutable de Auditoría de Acciones y Seguridad (AGENTS.md §3.4)
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS auditoria_acciones (
        id TEXT PRIMARY KEY,
        modulo TEXT NOT NULL,
        accion TEXT NOT NULL,
        actor TEXT NOT NULL,
        sede_id TEXT DEFAULT 'victoria',
        entidad_id TEXT,
        detalle TEXT NOT NULL,
        sha256_hash TEXT NOT NULL,
        ip_cliente TEXT DEFAULT '127.0.0.1',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  // Tabla D1 de Configuración Clínica y Paleta Corporativa (Respaldo de KV)
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS configuracion_clinica (
        clave TEXT PRIMARY KEY,
        valor TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  // Ejecutar saneamiento integral de pacientes, citas y presupuestos
  await sanearBaseDeDatos(db);

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS catalogo_condiciones_medicas (
        id TEXT PRIMARY KEY,
        codigo_cie TEXT NOT NULL,
        nombre TEXT NOT NULL,
        categoria TEXT NOT NULL,
        nivel_riesgo TEXT DEFAULT 'Moderado',
        manifestacion_bucal TEXT,
        protocolo_dental TEXT,
        anestesico_contraindicado TEXT,
        requiere_profilaxis_antibiotica INTEGER DEFAULT 0,
        activo INTEGER DEFAULT 1,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  // Semilla de staff_odontologos si está vacío y normalización de disponibilidad multisede
  try {
    const oCount = (await db.prepare(`SELECT COUNT(*) as count FROM staff_odontologos`).first()) as any;
    if (!oCount || oCount.count === 0) {
      const initialOdo = [
        ['odo-1', 'Dra. María Alejandra Domínguez', 'V-16.482.910', 'C.O.V. 24.891', 'Directora Clínica • Odontología General & Estética', '+58 414-5550101', 'dra.dominguez@odontosalud.ve', 'ambas', 1, 'Completo', 50, 'activo', JSON.stringify(['LUN', 'MAR', 'MIÉ', 'JUE']), JSON.stringify(['VIE', 'SÁB'])],
        ['odo-julianny', 'Dra. Julianny Ramos', 'V-20.418.920', 'C.O.V. 27.310', 'Odontología Integral, Estética & Rehabilitación Oral', '+58 414-7782310', 'j.ramos@odontosalud.ve', 'ambas', 2, 'Completo', 45, 'activo', JSON.stringify(['MAR', 'JUE', 'SÁB']), JSON.stringify(['LUN', 'MIÉ', 'VIE'])],
        ['odo-2', 'Dra. Carmen Elena Silva', 'V-18.329.110', 'C.O.V. 19.450', 'Ortodoncia & Ortopedia Dentofacial', '+58 412-8891234', 'c.silva@odontosalud.ve', 'victoria', 2, 'Mañana', 45, 'activo', JSON.stringify(['LUN', 'MIÉ', 'VIE']), JSON.stringify([])],
        ['odo-3', 'Dra. Valeria Hernández', 'V-21.054.672', 'C.O.V. 22.108', 'Endodoncia Avanzada & Microcirugía Apical', '+58 424-3349011', 'v.hernandez@odontosalud.ve', 'victoria', 1, 'Tarde', 45, 'en_guardia', JSON.stringify(['MAR', 'JUE', 'SÁB']), JSON.stringify([])],
      ];
      for (const o of initialOdo) {
        await db.prepare(`
          INSERT OR IGNORE INTO staff_odontologos (
            id, nombres, cedula, cov, especialidad, telefono, email, sede_id, box_asignado, turno, porcentaje_honorarios, estado, dias_victoria, dias_tovar
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(...o).run();
      }
    } else {
      // Asegurar que la Dra. Julianny Ramos esté registrada en la plantilla multisede
      const juliannyCheck = await db
        .prepare(`SELECT id FROM staff_odontologos WHERE LOWER(nombres) LIKE '%julianny%'`)
        .first();
      if (!juliannyCheck) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO staff_odontologos (
              id, nombres, cedula, cov, especialidad, telefono, email, sede_id, box_asignado, turno, porcentaje_honorarios, estado, dias_victoria, dias_tovar
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            'odo-julianny',
            'Dra. Julianny Ramos',
            'V-20.418.920',
            'C.O.V. 27.310',
            'Odontología Integral, Estética & Rehabilitación Oral',
            '+58 414-7782310',
            'j.ramos@odontosalud.ve',
            'ambas',
            2,
            'Completo',
            45,
            'activo',
            JSON.stringify(['MAR', 'JUE', 'SÁB']),
            JSON.stringify(['LUN', 'MIÉ', 'VIE'])
          )
          .run();
      }
    }
  } catch (err) {
    console.error('Error inicializando staff_odontologos:', err);
  }

  // Semilla de Catálogo de Condiciones Médicas si está vacío
  try {
    const cCount = (await db.prepare(`SELECT COUNT(*) as count FROM catalogo_condiciones_medicas`).first()) as any;
    if (!cCount || cCount.count === 0) {
      const initialCond = [
        ['med-1', 'I10', 'Hipertensión Arterial Sistémica (HAS)', 'Cardiovascular', 'Moderado', 'Xerostomía farmacológica, hiperplasia gingival por nifedipino/amlodipino.', 'Monitorear tensión arterial previa. Citas cortas matutinas. Máx. 2 carpules con epinefrina 1:100.000.', 'Contraindicada Norepinefrina. Evitar epinefrina en crisis (>160/100 mmHg).', 0, 1],
        ['med-2', 'E11.9', 'Diabetes Mellitus Tipo 2 (No Insulinodependiente)', 'Endocrina & Metabólica', 'Moderado', 'Periodontitis acelerada con pérdida ósea, cicatrización retardada y candidiasis bucal.', 'Verificar glucemia capilar y HbA1c (< 7.5%). Citas matutinas post-ingesta y medicación.', 'Técnica troncular con aspiración obligatoria.', 0, 1],
        ['med-3', 'Z88.0', 'Alergia Severa a Penicilinas y Betalactámicos', 'Alergias & Farmacología', 'Crítico', 'Riesgo de angioedema de labios, lengua y shock anafiláctico agudo.', 'ALERTA ROJA EN FICHA. Prohibido amoxicilina o ampicilina. Usar Azitromicina o Clindamicina.', 'Evitar anestésicos con sulfitos o parabenos.', 1, 1],
        ['med-4', 'D68.9', 'Paciente Anticoagulado (Warfarina / Rivaroxabán / AAS)', 'Hematológica & Coagulación', 'Alto', 'Hemorragias gingivales espontáneas, petequias en mucosa yugal, hematomas submucosos.', 'Solicitar INR reciente (< 72 hrs, ideal 2.0-3.0). Hemostáticos locales obligatorios.', 'Evitar bloqueo troncular profundo sin hemostasia previa.', 0, 1],
        ['med-5', 'O00-O9A', 'Embarazo en Segundo Trimestre (Semanas 14 a 28)', 'Especial & Gestación', 'Bajo', 'Gingivitis gravídica hormonal, tumor del embarazo (épulis angiomatoso sangrante).', 'Período idóneo para profilaxis y tratamientos. Posición semi-sentada con almohada derecha.', 'PROHIBIDA Prilocaína con Felipresina (induce contracciones uterinas).', 0, 1],
      ];
      for (const cond of initialCond) {
        await db.prepare(`
          INSERT OR IGNORE INTO catalogo_condiciones_medicas (
            id, codigo_cie, nombre, categoria, nivel_riesgo, manifestacion_bucal, protocolo_dental, anestesico_contraindicado, requiere_profilaxis_antibiotica, activo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(...cond).run();
      }
    }
  } catch (err) {
    console.error('Error inicializando catalogo_condiciones_medicas:', err);
  }

  // Tabla D1 de Registro y Cruce de Tratamientos Realizados (Historial Clínico + Liquidación de Honorarios)
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS registro_tratamientos_realizados (
        id TEXT PRIMARY KEY,
        paciente_id TEXT NOT NULL,
        odontologo_id TEXT NOT NULL,
        tratamiento_id TEXT NOT NULL,
        presupuesto_id TEXT,
        cita_id TEXT,
        diente_numero INTEGER,
        superficie TEXT,
        diagnostico_cie TEXT,
        observaciones TEXT,
        costo_total_usd REAL NOT NULL,
        porcentaje_honorario REAL NOT NULL DEFAULT 40.0,
        monto_honorario_usd REAL NOT NULL,
        tasa_bcv_aplicada REAL,
        monto_honorario_bs REAL,
        estado_pago_honorario TEXT NOT NULL DEFAULT 'pendiente',
        fecha_liquidacion TEXT,
        referencia_liquidacion TEXT,
        box_numero INTEGER DEFAULT 1,
        sede_id TEXT NOT NULL DEFAULT 'victoria',
        fecha_realizacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  await db
    .prepare(`CREATE INDEX IF NOT EXISTS idx_tr_paciente ON registro_tratamientos_realizados(paciente_id, fecha_realizacion DESC)`)
    .run();
  await db
    .prepare(`CREATE INDEX IF NOT EXISTS idx_tr_odontologo ON registro_tratamientos_realizados(odontologo_id, estado_pago_honorario)`)
    .run();
  await db
    .prepare(`CREATE INDEX IF NOT EXISTS idx_tr_fecha ON registro_tratamientos_realizados(fecha_realizacion DESC)`)
    .run();

  try {
    await db.prepare(`ALTER TABLE registro_tratamientos_realizados ADD COLUMN comprobante_liquidacion TEXT`).run();
  } catch (err) {
    // Columna ya existente
  }

  try {
    await db.prepare(`ALTER TABLE registro_tratamientos_realizados ADD COLUMN sha256_hash_liquidacion TEXT`).run();
  } catch (err) {
    // Columna ya existente
  }

  // Semilla de Catálogo de Tratamientos si está vacío
  try {
    const tCount = (await db.prepare(`SELECT COUNT(*) as count FROM catalogo_tratamientos`).first()) as any;
    if (!tCount || tCount.count === 0) {
      const initialTrat = [
        ['trat-1', 'OD-101', 'Evaluación Integral & Diagnóstico Digital RVG', 'Diagnóstico & RX', 'Inspección FDI de 5 caras, odontograma digital y radiografía periapical.', 45, 25, 4, 1],
        ['trat-2', 'PR-102', 'Profilaxis Ultrasónica & Pulido Coronario', 'Prevención & Profilaxis', 'Destartraje ultrasónico completo, eliminación de cálculo y aplicación de flúor.', 40, 35, 6, 0],
        ['trat-3', 'OP-201', 'Restauración Estética en Resina Nanohíbrida (Simple)', 'Operatoria & Estética', 'Obturación adhesiva fotocurada 3M Z350 XT en 1 superficie.', 45, 40, 9, 0],
        ['trat-4', 'OP-202', 'Restauración Compuesta Compleja (2 o más caras)', 'Operatoria & Estética', 'Reconstrucción anatómica mesio-ocluso-distal con aislamiento absoluto.', 60, 55, 13, 1],
        ['trat-5', 'EN-301', 'Endodoncia Birradicular / Multirradicular (Molar)', 'Endodoncia', 'Instrumentación rotatoria, irrigación ultrasónica y obturación termoplástica.', 75, 160, 38, 1],
        ['trat-6', 'OR-401', 'Control Mensual de Ortodoncia (Brackets MBT / Autoligado)', 'Ortodoncia', 'Cambio de arcos NiTi, ligaduras, cadenas elásticas y ajuste oclusal.', 30, 40, 7, 0],
        ['trat-7', 'CI-501', 'Exodoncia Quirúrgica / Tercer Molar Impactado', 'Cirugía & Exodoncia', 'Cirugía menor con osteotomía, odontosección y sutura reabsorbible.', 60, 120, 25, 1],
      ];
      for (const t of initialTrat) {
        await db.prepare(
          `INSERT OR IGNORE INTO catalogo_tratamientos (id, codigo, nombre, categoria, descripcion, duracion_minutos, costo_usd, costo_insumos_usd, requiere_rx, activo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        ).bind(...t).run();
      }
    }
  } catch (err) {
    console.error('Error inicializando catalogo_tratamientos:', err);
  }

  // Sin auto-sembrado ficticio en registro_tratamientos_realizados (solo registros clínicos reales)

  // 10. Tabla D1 de Configuración Maestra de Sedes, Horarios, Boxes y Redes (Fuente de la Verdad)
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS configuraciones_sedes (
        id TEXT PRIMARY KEY,
        nombre TEXT NOT NULL,
        subtitulo TEXT,
        ciudad TEXT,
        estado_vzla TEXT,
        direccion TEXT NOT NULL,
        google_maps_url TEXT,
        telefono TEXT,
        whatsapp TEXT,
        horario_apertura TEXT DEFAULT '08:00',
        horario_cierre TEXT DEFAULT '17:00',
        turno_manana TEXT DEFAULT '08:00 - 12:00',
        turno_tarde TEXT DEFAULT '13:00 - 17:00',
        dias_atencion TEXT DEFAULT 'Lunes a Sábado',
        total_boxes INTEGER NOT NULL,
        boxes_json TEXT NOT NULL,
        instagram_url TEXT,
        facebook_url TEXT,
        tiktok_url TEXT,
        web_url TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  // Semilla de sedes maestra (Capacidad estricta: Victoria 2 Boxes, Colonia Tovar 1 Box)
  try {
    const sCount = (await db.prepare(`SELECT COUNT(*) as count FROM configuraciones_sedes`).first()) as any;
    if (!sCount || sCount.count === 0) {
      const victoriaBoxes = JSON.stringify([
        {
          numero: 1,
          nombre: 'Box 01 (Principal / Rx)',
          especialidad: 'Operatoria, Diagnóstico & Radiología RVG',
          doctorDefault: 'Dra. María Alejandra Domínguez',
        },
        {
          numero: 2,
          nombre: 'Box 02 (Ortodoncia & Integral)',
          especialidad: 'Ortodoncia, Prótesis & Estética',
          doctorDefault: 'Dra. Carmen Elena Silva',
        },
      ]);

      const tovarBoxes = JSON.stringify([
        {
          numero: 1,
          nombre: 'Box 01 (Atención Integral)',
          especialidad: 'Odontología General, Prótesis & Operatoria',
          doctorDefault: 'Dra. María Alejandra Domínguez',
        },
      ]);

      await db
        .prepare(
          `INSERT OR REPLACE INTO configuraciones_sedes (
            id, nombre, subtitulo, ciudad, estado_vzla, direccion, google_maps_url,
            telefono, whatsapp, horario_apertura, horario_cierre, turno_manana, turno_tarde,
            dias_atencion, total_boxes, boxes_json, instagram_url, facebook_url, tiktok_url, web_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          'victoria',
          'Sede Principal La Victoria',
          'Centro de Especialidades & Cirugía Odontológica',
          'La Victoria',
          'Estado Aragua',
          'Av. Francisco de Miranda, Centro Profesional La Victoria, Piso 2, Consultorio 2-A, La Victoria, Edo. Aragua',
          'https://maps.google.com/?q=La+Victoria+Aragua+OdontoSalud',
          '+58 244-3221144',
          '+58 412-1234567',
          '08:00',
          '17:00',
          '08:00 - 12:00',
          '13:00 - 17:00',
          'Lunes a Sábado',
          2,
          victoriaBoxes,
          'https://instagram.com/odontosaludlv',
          'https://facebook.com/odontosaludlv',
          'https://tiktok.com/@odontosaludlv',
          'https://odontosaludlv.com'
        )
        .run();

      await db
        .prepare(
          `INSERT OR REPLACE INTO configuraciones_sedes (
            id, nombre, subtitulo, ciudad, estado_vzla, direccion, google_maps_url,
            telefono, whatsapp, horario_apertura, horario_cierre, turno_manana, turno_tarde,
            dias_atencion, total_boxes, boxes_json, instagram_url, facebook_url, tiktok_url, web_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          'tovar',
          'Sede Colonia Tovar',
          'Unidad Clínica Odontológica Integral de Montaña',
          'Colonia Tovar',
          'Estado Aragua',
          'Calle Principal Codazzi, C.C. El Molino, Nivel 1, Local 4, Colonia Tovar, Edo. Aragua',
          'https://maps.google.com/?q=Colonia+Tovar+OdontoSalud',
          '+58 244-9876543',
          '+58 414-7654321',
          '08:30',
          '16:00',
          '08:30 - 12:00',
          '13:00 - 16:00',
          'Lunes a Viernes',
          1,
          tovarBoxes,
          'https://instagram.com/odontosaludtovar',
          'https://facebook.com/odontosaludtovar',
          'https://tiktok.com/@odontosaludtovar',
          'https://odontosaludlv.com'
        )
        .run();
    }
  } catch (err) {
    console.error('Error inicializando configuraciones_sedes:', err);
  }

  // 11. Tabla D1 de Usuarios del Sistema y Control RBAC (Sin PINs en texto plano)
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS usuarios_sistema (
        id TEXT PRIMARY KEY,
        nombres TEXT NOT NULL,
        cedula TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE NOT NULL,
        telefono TEXT,
        rol TEXT NOT NULL,
        sede_asignada TEXT DEFAULT 'victoria',
        pin_hash TEXT NOT NULL,
        pin_salt TEXT NOT NULL,
        avatar TEXT,
        activo INTEGER DEFAULT 1,
        permisos_modulos TEXT NOT NULL,
        ultimo_acceso TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    )
    .run();

  // Bootstrap seguro de administrador inicial EXCLUSIVAMENTE desde variables secretas de entorno (cero credenciales hardcodeadas)
  try {
    const usrCount = (await db.prepare(`SELECT COUNT(*) AS total FROM usuarios_sistema`).first()) as any;
    const bootEmail = env?.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
    const bootPin = env?.BOOTSTRAP_ADMIN_PIN?.trim();
    if (usrCount && Number(usrCount.total) === 0 && bootEmail && bootPin && bootPin.length >= 8) {
      const bootCedula = formatearCedulaVenezolana(env?.BOOTSTRAP_ADMIN_CEDULA || 'V-00.000.001').canonical;
      const bootNombres = env?.BOOTSTRAP_ADMIN_NOMBRES?.trim() || 'Administrador Clínico';
      const { hashHex, saltHex } = await hashPinPbkdf2(bootPin);
      await db
        .prepare(
          `INSERT OR IGNORE INTO usuarios_sistema (
            id, nombres, cedula, email, telefono, rol, sede_asignada,
            pin_hash, pin_salt, avatar, activo, permisos_modulos, ultimo_acceso
          ) VALUES (?, ?, ?, ?, ?, 'superadmin', 'ambas', ?, ?, NULL, 1, ?, ?)`
        )
        .bind(
          'usr-bootstrap-admin',
          bootNombres,
          bootCedula,
          bootEmail,
          '',
          hashHex,
          saltHex,
          JSON.stringify(['dashboard', 'agenda', 'coordinacion', 'odontograma', 'cobros', 'data', 'superadmin', 'reserva']),
          'Bootstrap Seguro'
        )
        .run();
    }
  } catch (err) {
    console.warn('Advertencia inicializando usuarios_sistema:', err);
  }

  // 12. Índices únicos financieros para prevención de doble cobro y doble cierre diario
  try {
    await db
      .prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_referencia_unique
         ON pagos(LOWER(TRIM(referencia)))
         WHERE referencia IS NOT NULL
           AND TRIM(referencia) != ''
           AND metodo NOT IN ('efectivo_usd', 'efectivo_bs', 'divisas_efectivo')`
      )
      .run();
  } catch (err) {
    console.warn('No se pudo crear índice único idx_pagos_referencia_unique (posibles datos previos duplicados):', err);
  }

  try {
    await db.prepare(`ALTER TABLE cierres_diarios ADD COLUMN turno TEXT DEFAULT 'dia_completo'`).run();
  } catch (_) {}

  try {
    await db.prepare(`DROP INDEX IF EXISTS idx_cierres_sede_fecha_unique`).run();
    await db
      .prepare(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_cierres_sede_fecha_turno_unique
         ON cierres_diarios(sede_id, fecha, turno)`
      )
      .run();
  } catch (err) {
    console.warn('No se pudo actualizar índice único idx_cierres_sede_fecha_turno_unique:', err);
  }
}

// =========================================================================
// 7B. AUTENTICACIÓN EN EL BORDE (JWT jose + PBKDF2 + KV + RBAC) Y CATÁLOGO PÚBLICO
// =========================================================================
function mapUsuarioDbRow(r: any) {
  let permisos: string[] = ['dashboard'];
  try {
    const parsed = JSON.parse(r.permisos_modulos || '["dashboard"]');
    if (Array.isArray(parsed)) permisos = parsed.filter((p) => typeof p === 'string');
  } catch {}
  return {
    id: r.id,
    nombres: r.nombres,
    cedula: r.cedula,
    email: r.email,
    telefono: r.telefono || '',
    rol: r.rol as RolUsuarioSistema,
    sedeAsignada: r.sede_asignada || 'victoria',
    avatar: r.avatar || undefined,
    activo: Boolean(r.activo),
    permisosModulos: permisos,
    ultimoAcceso: r.ultimo_acceso || undefined,
  };
}

app.get('/api/auth/profiles', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const res: any = await db
    .prepare(
      `SELECT id, nombres, cedula, rol, sede_asignada, avatar
       FROM usuarios_sistema
       WHERE activo = 1
       ORDER BY id ASC`
    )
    .all();

  return c.json({
    success: true,
    profiles: (res?.results || []).map((r: any) => ({
      id: r.id,
      nombres: r.nombres,
      cedula: r.cedula,
      rol: r.rol,
      sedeAsignada: r.sede_asignada || 'victoria',
      avatar: r.avatar || undefined,
    })),
  });
});

app.post('/api/auth/login', async (c) => {
  const db = c.env.DB;
  const cache = c.env.CACHE;
  await ensureControlDataTables(db, c.env);

  const clientIp = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || '127.0.0.1';
  const cfCountry = (
    c.req.header('cf-ipcountry') ||
    ((c.req.raw as any)?.cf?.country as string | undefined) ||
    ''
  )
    .toUpperCase()
    .trim();

  // Geocerca Venezuela (VE): en producción exige país VE; en local/tests solo bloquea si viene país explícito != VE
  const isLocalReq = clientIp === '127.0.0.1' || clientIp === '::1' || !c.req.header('cf-connecting-ip');
  const requireVe = c.env?.ENVIRONMENT === 'production' || (cfCountry !== '' && cfCountry !== 'XX' && cfCountry !== 'T1');
  if (requireVe && (!isLocalReq || cfCountry !== '') && cfCountry !== 'VE') {
    await registrarAuditoria(db, {
      modulo: 'seguridad_forense',
      accion: 'GEO_BLOCK_LOGIN',
      actor: 'Acceso Bloqueado Geo',
      sedeId: c.get('sedeId'),
      entidadId: 'auth-login',
      detalle: `Intento de login bloqueado fuera de VE (país=${cfCountry || 'DESCONOCIDO'})`,
      ipCliente: clientIp,
    });
    return c.json(
      {
        success: false,
        code: 'GEO_BLOCKED_OUTSIDE_VE',
        error: 'Acceso denegado: el inicio de sesión clínico solo está permitido desde Venezuela (VE).',
      },
      403
    );
  }

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ success: false, error: 'Payload inválido' }, 400);
  }

  const identificador = String(body?.identificador || '').trim();
  const pin = String(body?.pin || '').trim();
  if (!identificador || !pin) {
    return c.json({ success: false, error: 'Ingresa tu cédula/correo y PIN clínico.' }, 400);
  }

  const idNorm = identificador.toLowerCase().replace(/[^a-z0-9@.]/g, '');
  const loginRlKey = `login_rl:${clientIp}:${idNorm}`;
  const loginIpRlKey = `login_rl_ip:${clientIp}`;

  if (cache) {
    try {
      const [fails, ipFails] = await Promise.all([
        cache.get(loginRlKey).then((v) => Number(v || '0')),
        cache.get(loginIpRlKey).then((v) => Number(v || '0')),
      ]);
      if (fails >= 5 || ipFails >= 12) {
        return c.json(
          { success: false, error: 'Demasiados intentos fallidos. Bloqueo preventivo de 15 minutos.' },
          429
        );
      }
    } catch {}
  }

  const recordFailedLogin = async () => {
    if (!cache) return;
    try {
      const [prev, prevIp] = await Promise.all([
        cache.get(loginRlKey).then((v) => Number(v || '0')),
        cache.get(loginIpRlKey).then((v) => Number(v || '0')),
      ]);
      await Promise.all([
        cache.put(loginRlKey, String(prev + 1), { expirationTtl: 900 }),
        cache.put(loginIpRlKey, String(prevIp + 1), { expirationTtl: 900 }),
      ]);
    } catch {}
  };

  const cleanDigits = identificador.replace(/[^0-9]/g, '');
  const cleanLower = identificador.toLowerCase();

  const row: any = await db
    .prepare(
      `SELECT * FROM usuarios_sistema
       WHERE LOWER(email) = ?
          OR (? != '' AND REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), ' ', '') = ?)
       LIMIT 1`
    )
    .bind(cleanLower, cleanDigits, cleanDigits)
    .first();

  if (!row) {
    // Mitiga enumeración por tiempo ejecutando PBKDF2 ficticio
    await verifyPinPbkdf2(pin, '0'.repeat(64), '0'.repeat(32));
    await recordFailedLogin();
    return c.json({ success: false, error: 'Credenciales inválidas. Verifica tu identificador y PIN.' }, 401);
  }

  if (!row.activo) {
    await recordFailedLogin();
    return c.json({ success: false, error: 'Credenciales inválidas. Verifica tu identificador y PIN.' }, 401);
  }

  const pinOk = await verifyPinPbkdf2(pin, row.pin_hash, row.pin_salt);
  if (!pinOk) {
    await recordFailedLogin();
    return c.json({ success: false, error: 'Credenciales inválidas. Verifica tu identificador y PIN.' }, 401);
  }

  if (cache) {
    try {
      await cache.delete(loginRlKey);
    } catch {}
  }

  const user = mapUsuarioDbRow(row);
  const jti = `ses-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const token = await signAuthJwt(
    {
      sub: user.id,
      jti,
      nombres: user.nombres,
      cedula: user.cedula,
      email: user.email,
      rol: user.rol,
      sedeAsignada: user.sedeAsignada,
      permisosModulos: user.permisosModulos,
    },
    c.env
  );

  const accesoLabel = `Hoy • ${new Date().toISOString().slice(11, 16)} UTC`;
  try {
    await db
      .prepare(`UPDATE usuarios_sistema SET ultimo_acceso = ? WHERE id = ?`)
      .bind(accesoLabel, user.id)
      .run();
  } catch {}

  if (cache) {
    try {
      await cache.put(
        `session:${jti}`,
        JSON.stringify({ userId: user.id, rol: user.rol, sede: user.sedeAsignada }),
        { expirationTtl: 43200 }
      );
    } catch {}
  }

  await registrarAuditoria(db, {
    modulo: 'seguridad_forense',
    accion: 'LOGIN_EXITOSO',
    actor: user.nombres,
    sedeId: c.get('sedeId'),
    entidadId: user.id,
    detalle: `Inicio de sesión autenticado con JWT Edge (${user.rol})`,
    ipCliente: clientIp,
  });

  return c.json({
    success: true,
    token,
    user: { ...user, ultimoAcceso: accesoLabel },
  });
});

app.get('/api/auth/me', async (c) => {
  const authUser = c.get('authUser');
  if (!authUser) {
    return c.json({ success: false, error: 'No autenticado' }, 401);
  }
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const row: any = await db.prepare(`SELECT * FROM usuarios_sistema WHERE id = ?`).bind(authUser.sub).first();
  if (!row || !row.activo) {
    return c.json({ success: false, error: 'Usuario inválido o suspendido' }, 401);
  }
  return c.json({ success: true, user: mapUsuarioDbRow(row) });
});

app.post('/api/auth/logout', async (c) => {
  const authUser = c.get('authUser');
  if (!authUser) {
    return c.json({ success: false, error: 'No autenticado' }, 401);
  }
  const cache = c.env.CACHE;
  if (cache) {
    try {
      await cache.put(`revoked:${authUser.jti}`, '1', { expirationTtl: 43200 });
      await cache.delete(`session:${authUser.jti}`);
    } catch {}
  }
  await registrarAuditoria(c.env.DB, {
    modulo: 'seguridad_forense',
    accion: 'LOGOUT_SESION',
    actor: authUser.nombres,
    sedeId: c.get('sedeId'),
    entidadId: authUser.sub,
    detalle: `Cierre de sesión y revocación de JWT (${authUser.jti})`,
  });
  return c.json({ success: true });
});

app.get('/api/auth/usuarios', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const res: any = await db.prepare(`SELECT * FROM usuarios_sistema ORDER BY created_at ASC`).all();
  return c.json({
    success: true,
    usuarios: (res?.results || []).map(mapUsuarioDbRow),
  });
});

app.post('/api/auth/usuarios', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);

  const b = await c.req.json();
  if (!b?.nombres || !b?.cedula || !b?.email) {
    return c.json({ success: false, error: 'nombres, cedula y email son obligatorios' }, 400);
  }

  const id = b.id || `usr-${Date.now()}`;
  const existing: any = await db.prepare(`SELECT * FROM usuarios_sistema WHERE id = ?`).bind(id).first();
  const rawPin = typeof b.pinAcceso === 'string' ? b.pinAcceso.trim() : '';
  const targetRol: RolUsuarioSistema = (b.rol || 'odontologo') as RolUsuarioSistema;
  const minPinLen = targetRol === 'superadmin' || targetRol === 'directora_clinica' ? 8 : 6;
  const weakPins = new Set(['0000', '000000', '1111', '111111', '1234', '123456', '12345678', '2025', '2026', 'admin', 'password', 'odontosalud']);
  const cedulaDigits = String(b.cedula || '').replace(/\D/g, '');
  const cedulaLast4 = cedulaDigits.length >= 4 ? cedulaDigits.slice(-4) : '';

  if (!existing && rawPin.length < minPinLen) {
    return c.json(
      {
        success: false,
        error: `La clave clínica para ${targetRol} debe tener al menos ${minPinLen} caracteres.`,
      },
      400
    );
  }
  if (rawPin.length > 0) {
    if (rawPin.length < minPinLen) {
      return c.json(
        {
          success: false,
          error: `La nueva clave clínica para ${targetRol} debe tener al menos ${minPinLen} caracteres.`,
        },
        400
      );
    }
    if (weakPins.has(rawPin.toLowerCase()) || (cedulaLast4 && rawPin === cedulaLast4)) {
      return c.json(
        {
          success: false,
          error: 'Clave demasiado débil o predecible (evita secuencias simples o dígitos de tu cédula).',
        },
        400
      );
    }
  }

  let pinHash = existing?.pin_hash || '';
  let pinSalt = existing?.pin_salt || '';
  if (rawPin.length >= minPinLen) {
    const hashed = await hashPinPbkdf2(rawPin);
    pinHash = hashed.hashHex;
    pinSalt = hashed.saltHex;
  }

  const permisos = Array.isArray(b.permisosModulos) && b.permisosModulos.length > 0 ? b.permisosModulos : ['dashboard'];
  const { canonical: cedulaCanonica } = formatearCedulaVenezolana(b.cedula);

  await db
    .prepare(
      `INSERT INTO usuarios_sistema (
        id, nombres, cedula, email, telefono, rol, sede_asignada,
        pin_hash, pin_salt, avatar, activo, permisos_modulos, ultimo_acceso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        nombres = excluded.nombres,
        cedula = excluded.cedula,
        email = excluded.email,
        telefono = excluded.telefono,
        rol = excluded.rol,
        sede_asignada = excluded.sede_asignada,
        pin_hash = excluded.pin_hash,
        pin_salt = excluded.pin_salt,
        avatar = COALESCE(excluded.avatar, usuarios_sistema.avatar),
        activo = excluded.activo,
        permisos_modulos = excluded.permisos_modulos`
    )
    .bind(
      id,
      String(b.nombres).trim(),
      cedulaCanonica,
      String(b.email).trim().toLowerCase(),
      String(b.telefono || '').trim(),
      b.rol || 'odontologo',
      b.sedeAsignada || 'victoria',
      pinHash,
      pinSalt,
      b.avatar || null,
      b.activo === false ? 0 : 1,
      JSON.stringify(permisos),
      existing ? existing.ultimo_acceso : 'Recién registrado'
    )
    .run();

  const saved: any = await db.prepare(`SELECT * FROM usuarios_sistema WHERE id = ?`).bind(id).first();
  if (existing && (rawPin.length > 0 || b.activo === false || existing.rol !== targetRol || existing.permisos_modulos !== JSON.stringify(permisos))) {
    await revokeUserSessions(c.env.CACHE, id);
  }
  await registrarAuditoria(db, {
    modulo: 'seguridad_forense',
    accion: existing ? 'USUARIO_RBAC_ACTUALIZADO' : 'USUARIO_RBAC_CREADO',
    actor: c.get('authUser')?.nombres || 'SuperAdmin',
    sedeId: c.get('sedeId'),
    entidadId: id,
    detalle: `${existing ? 'Actualizado' : 'Creado'} usuario ${b.nombres} (${b.rol || 'odontologo'})`,
  });

  return c.json({ success: true, user: mapUsuarioDbRow(saved) });
});

app.patch('/api/auth/usuarios/:id/estado', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  const body = await c.req.json();
  const activo = body?.activo ? 1 : 0;

  if (id === c.get('authUser')?.sub && activo === 0) {
    return c.json({ success: false, error: 'No puedes suspender tu propia sesión activa.' }, 400);
  }

  await db.prepare(`UPDATE usuarios_sistema SET activo = ? WHERE id = ?`).bind(activo, id).run();
  if (activo === 0) {
    await revokeUserSessions(c.env.CACHE, id);
  }
  await registrarAuditoria(db, {
    modulo: 'seguridad_forense',
    accion: activo ? 'USUARIO_REACTIVADO' : 'USUARIO_SUSPENDIDO',
    actor: c.get('authUser')?.nombres || 'SuperAdmin',
    sedeId: c.get('sedeId'),
    entidadId: id,
    detalle: `Estado de acceso de usuario ${id} cambiado a ${activo ? 'activo' : 'suspendido'}`,
  });

  return c.json({ success: true, id, activo: Boolean(activo) });
});

app.delete('/api/auth/usuarios/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();

  if (id === c.get('authUser')?.sub) {
    return c.json({ success: false, error: 'No puedes eliminar tu propio usuario activo.' }, 400);
  }

  const admins: any = await db
    .prepare(
      `SELECT COUNT(*) AS total FROM usuarios_sistema
       WHERE activo = 1 AND rol IN ('superadmin', 'directora_clinica') AND id != ?`
    )
    .bind(id)
    .first();
  if (!admins || Number(admins.total) < 1) {
    return c.json({ success: false, error: 'Debe permanecer al menos un administrador activo.' }, 400);
  }

  await db.prepare(`DELETE FROM usuarios_sistema WHERE id = ?`).bind(id).run();
  await revokeUserSessions(c.env.CACHE, id);
  await registrarAuditoria(db, {
    modulo: 'seguridad_forense',
    accion: 'USUARIO_RBAC_ELIMINADO',
    actor: c.get('authUser')?.nombres || 'SuperAdmin',
    sedeId: c.get('sedeId'),
    entidadId: id,
    detalle: `Usuario ${id} eliminado del padrón RBAC`,
  });

  return c.json({ success: true, id });
});

app.post('/api/public/confirmar-cita', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ success: false, error: 'Payload inválido' }, 400);
  }

  const citaId = typeof body?.citaId === 'string' ? body.citaId.trim() : '';
  const cedulaRaw = typeof body?.cedula === 'string' ? body.cedula.trim().toUpperCase() : '';
  const cedulaCompacta = cedulaRaw.replace(/[^0-9A-Z]/g, '');

  if (!citaId || cedulaCompacta.length < 5) {
    return c.json({ success: false, error: 'Faltan datos de verificación de la cita.' }, 400);
  }

  const citaRow: any = await db
    .prepare(
      `SELECT c.id, c.sede_id, c.doctor_nombre, c.fecha_cita, c.hora_inicio, c.estado,
              p.nombres, p.apellidos, p.cedula
       FROM citas c
       LEFT JOIN pacientes p ON p.id = c.paciente_id
       WHERE c.id = ?
       LIMIT 1`
    )
    .bind(citaId)
    .first();

  if (!citaRow) {
    return c.json({ success: false, error: 'No se encontró la cita solicitada.' }, 404);
  }

  const dbCedulaCompacta = String(citaRow.cedula || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (dbCedulaCompacta && dbCedulaCompacta !== cedulaCompacta) {
    return c.json({ success: false, error: 'La cédula no coincide con la reserva.' }, 403);
  }

  await db.prepare(`UPDATE citas SET estado = 'confirmada' WHERE id = ?`).bind(citaId).run();

  const pacienteNombre = `${citaRow.nombres || ''} ${citaRow.apellidos || ''}`.trim() || 'Paciente';
  await registrarAuditoria(db, {
    modulo: 'seguridad_forense',
    accion: 'CONFIRMACION_PACIENTE_LINK',
    actor: pacienteNombre,
    sedeId: citaRow.sede_id || 'victoria',
    entidadId: citaId,
    detalle: `Paciente Citado vía enlace (${citaRow.fecha_cita} ${citaRow.hora_inicio}) • Notificado a ${citaRow.doctor_nombre || 'Odontólogo'} y app.odontosaludlv.com`,
  });

  return c.json({
    success: true,
    cita: {
      id: citaRow.id,
      pacienteNombre,
      doctorNombre: citaRow.doctor_nombre || 'Odontólogo',
      fechaCita: citaRow.fecha_cita,
      horaInicio: citaRow.hora_inicio,
      sedeId: citaRow.sede_id || 'victoria',
      estado: 'confirmada',
    },
  });
});

app.get('/api/public/reserva-catalogo', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);

  const [odontologosRes, tratamientosRes, condicionesRes, citasRes]: any = await Promise.all([
    db.prepare(`SELECT * FROM staff_odontologos ORDER BY updated_at DESC`).all(),
    db.prepare(`SELECT * FROM catalogo_tratamientos WHERE activo = 1 ORDER BY codigo ASC`).all(),
    db.prepare(`SELECT * FROM catalogo_condiciones_medicas WHERE activo = 1 ORDER BY codigo_cie ASC`).all(),
    db
      .prepare(
        `SELECT id, sede_id, doctor_nombre, box_numero, fecha_cita, hora_inicio, estado
         FROM citas
         WHERE estado IN ('pendiente', 'confirmada', 'en_sillon')
         ORDER BY fecha_cita DESC, hora_inicio ASC`
      )
      .all(),
  ]);

  const odontologosSigned = await Promise.all(
    (odontologosRes?.results || []).map(async (r: any) => {
      let diasVictoria: string[] = [];
      let diasTovar: string[] = [];
      try {
        if (r.dias_victoria) diasVictoria = JSON.parse(r.dias_victoria);
      } catch {}
      try {
        if (r.dias_tovar) diasTovar = JSON.parse(r.dias_tovar);
      } catch {}
      const rawAvatar = typeof r.avatar === 'string' ? r.avatar : '';
      const resolvedAvatar = rawAvatar.startsWith('/api/storage/r2/')
        ? await signR2AccessUrl(decodeURIComponent(rawAvatar.slice('/api/storage/r2/'.length).split('?')[0]), c.env)
        : rawAvatar || undefined;
      return {
        id: r.id,
        nombres: r.nombres,
        cov: r.cov,
        especialidad: r.especialidad,
        sedeId: r.sede_id,
        boxAsignado: Number(r.box_asignado || 1),
        turno: r.turno,
        estado: r.estado,
        diasVictoria,
        diasTovar,
        avatar: resolvedAvatar,
      };
    })
  );

  // Datos vivos de #Data: nunca servir desde caché de navegador/CDN
  c.header('Cache-Control', 'no-store');
  return c.json({
    odontologos: odontologosSigned,
    tratamientos: (tratamientosRes?.results || []).map((r: any) => ({
      id: r.id,
      codigo: r.codigo,
      nombre: r.nombre,
      categoria: r.categoria,
      descripcion: r.descripcion,
      duracionMinutos: Number(r.duracion_minutos),
      costoUsd: Number(r.costo_usd),
      requiereRx: Boolean(r.requiere_rx),
      activo: Boolean(r.activo),
    })),
    condicionesMedicas: (condicionesRes?.results || []).map((r: any) => ({
      id: r.id,
      codigoCie: r.codigo_cie,
      nombre: r.nombre,
      categoria: r.categoria,
      nivelRiesgo: r.nivel_riesgo,
      activo: Boolean(r.activo),
    })),
    citas: (citasRes?.results || []).map((r: any) => ({
      id: r.id,
      sedeId: r.sede_id,
      doctorNombre: r.doctor_nombre,
      boxNumero: Number(r.box_numero || 1),
      fechaCita: r.fecha_cita,
      horaInicio: r.hora_inicio,
      estado: r.estado,
    })),
  });
});

app.post('/api/public/pacientes/autoregistro', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const authUser = c.get('authUser');
  const b = await c.req.json();

  const botCheck = validarAntiBotPublico(b, authUser);
  if (!botCheck.ok) {
    return c.json({ success: false, error: botCheck.error }, botCheck.status);
  }

  if (!b?.nombres || !b?.cedula || String(b.nombres).trim().length < 2) {
    return c.json({ success: false, error: 'nombres y cedula son obligatorios' }, 400);
  }
  const { canonical: cedulaCanonica, cleanDigits } = formatearCedulaVenezolana(b.cedula);
  if (cleanDigits.length < 5) {
    return c.json({ success: false, error: 'Cédula de identidad inválida' }, 400);
  }

  const existing: any = await db
    .prepare(
      `SELECT id FROM pacientes
       WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
       LIMIT 1`
    )
    .bind(cleanDigits)
    .first();

  if (existing && !authUser) {
    return c.json({ success: true, id: existing.id, cedula: cedulaCanonica, existing: true });
  }

  const id = existing ? existing.id : b.id || `pac-${Date.now()}`;
  const parts = String(b.nombres).trim().split(' ');
  const nom = parts[0] || '';
  const ape = parts.slice(1).join(' ') || '';

  await db
    .prepare(
      `INSERT INTO pacientes (id, cedula, nombres, apellidos, telefono, email, sexo, fecha_nacimiento, condicion_medica_id, avatar_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         telefono = COALESCE(NULLIF(excluded.telefono, ''), pacientes.telefono),
         email = COALESCE(NULLIF(excluded.email, ''), pacientes.email),
         avatar_url = COALESCE(NULLIF(excluded.avatar_url, ''), pacientes.avatar_url)`
    )
    .bind(
      id,
      cedulaCanonica,
      nom,
      ape,
      b.telefono || '',
      b.email || '',
      b.sexo || 'Femenino',
      b.fechaNacimiento || null,
      b.condicionMedicaId || 'ninguna',
      b.avatarUrl || null
    )
    .run();

  return c.json({ success: true, id, cedula: cedulaCanonica, existing: Boolean(existing) });
});

// Endpoints de Configuración Maestra de Sedes (Fuente de la Verdad OdontoSalud)
app.get('/api/config/sedes', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);
  c.header('Cache-Control', 'no-store');

  try {
    const result: any = await db.prepare(`SELECT * FROM configuraciones_sedes ORDER BY id ASC`).all();
    const sedes = (result.results || []).map((row: any) => {
      let boxes = [];
      try {
        boxes = JSON.parse(row.boxes_json || '[]');
      } catch (_) {
        boxes = [];
      }
      return {
        id: row.id,
        nombre: row.nombre,
        subtitulo: row.subtitulo,
        ciudad: row.ciudad,
        estadoVzla: row.estado_vzla,
        direccion: row.direccion,
        googleMapsUrl: row.google_maps_url,
        telefono: row.telefono,
        whatsapp: row.whatsapp,
        horarioApertura: row.horario_apertura,
        horarioCierre: row.horario_cierre,
        turnoManana: row.turno_manana,
        turnoTarde: row.turno_tarde,
        diasAtencion: row.dias_atencion,
        totalBoxes: row.total_boxes,
        boxes,
        instagramUrl: row.instagram_url,
        facebookUrl: row.facebook_url,
        tiktokUrl: row.tiktok_url,
        webUrl: row.web_url,
        updatedAt: row.updated_at,
      };
    });

    return c.json({ success: true, sedes });
  } catch (err: any) {
    return c.json({ success: false, error: err?.message || 'Error obteniendo configuraciones de sedes' }, 500);
  }
});

app.put('/api/config/sedes/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  const body = await c.req.json();

  try {
    const totalBoxes = Number(body.totalBoxes) || (id === 'victoria' ? 2 : 1);
    const boxesJson = Array.isArray(body.boxes) ? JSON.stringify(body.boxes) : '[]';

    await db
      .prepare(
        `INSERT OR REPLACE INTO configuraciones_sedes (
          id, nombre, subtitulo, ciudad, estado_vzla, direccion, google_maps_url,
          telefono, whatsapp, horario_apertura, horario_cierre, turno_manana, turno_tarde,
          dias_atencion, total_boxes, boxes_json, instagram_url, facebook_url, tiktok_url, web_url, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(
        id,
        body.nombre || (id === 'victoria' ? 'Sede Principal La Victoria' : 'Sede Colonia Tovar'),
        body.subtitulo || '',
        body.ciudad || (id === 'victoria' ? 'La Victoria' : 'Colonia Tovar'),
        body.estadoVzla || 'Estado Aragua',
        body.direccion || '',
        body.googleMapsUrl || '',
        body.telefono || '',
        body.whatsapp || '',
        body.horarioApertura || '08:00',
        body.horarioCierre || '17:00',
        body.turnoManana || '08:00 - 12:00',
        body.turnoTarde || '13:00 - 17:00',
        body.diasAtencion || 'Lunes a Sábado',
        totalBoxes,
        boxesJson,
        body.instagramUrl || '',
        body.facebookUrl || '',
        body.tiktokUrl || '',
        body.webUrl || ''
      )
      .run();

    // Registro inmutable en auditoria_acciones (AGENTS.md §3.4)
    try {
      await registrarAuditoria(db, {
        modulo: 'seguridad_forense',
        accion: 'ACTUALIZACION_SEDE',
        actor: 'SuperAdmin',
        sedeId: id,
        entidadId: id,
        detalle: `Configuración de ${body.nombre || id} actualizada. Capacidad: ${totalBoxes} boxes. Horario: ${body.horarioApertura || '08:00'} a ${body.horarioCierre || '17:00'}`,
      });
    } catch (_) {}

    return c.json({ success: true, message: 'Configuración de sede actualizada con éxito', id });
  } catch (err: any) {
    return c.json({ success: false, error: err?.message || 'Error guardando configuración de sede' }, 500);
  }
});

app.get('/api/control-data', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);

  const [odontologosRes, higienistasRes, tratamientosRes, pacientesRes, condicionesRes, citasRes]: any = await Promise.all([
    db.prepare(`SELECT * FROM staff_odontologos ORDER BY updated_at DESC`).all(),
    db.prepare(`SELECT * FROM staff_higienistas ORDER BY updated_at DESC`).all(),
    db.prepare(`SELECT * FROM catalogo_tratamientos ORDER BY codigo ASC`).all(),
    db.prepare(`
      SELECT 
        p.id,
        TRIM(p.nombres || ' ' || COALESCE(p.apellidos, '')) AS nombres,
        p.cedula,
        p.telefono,
        COALESCE(p.email, '') AS email,
        COALESCE(p.sexo, 'Femenino') AS sexo,
        COALESCE(p.fecha_nacimiento, '') AS fecha_nacimiento,
        COALESCE(p.condicion_medica_id, 'ninguna') AS condicion_medica_id
      FROM pacientes p
      ORDER BY p.nombres ASC
    `).all(),
    db.prepare(`SELECT * FROM catalogo_condiciones_medicas ORDER BY codigo_cie ASC`).all(),
    db.prepare(`
      SELECT 
        c.*, 
        TRIM(p.nombres || ' ' || COALESCE(p.apellidos, '')) AS paciente_nombre,
        p.cedula AS paciente_cedula,
        p.telefono AS paciente_telefono,
        p.email AS paciente_email,
        p.sexo AS paciente_sexo,
        p.fecha_nacimiento AS paciente_fecha_nacimiento,
        p.condicion_medica_id
      FROM citas c
      LEFT JOIN pacientes p ON c.paciente_id = p.id
      ORDER BY c.fecha_cita DESC, c.hora_inicio ASC
    `).all(),
  ]);

  const authUser = c.get('authUser');
  const canViewClinicalPhi = Boolean(
    authUser &&
      (isAdminRole(authUser) ||
        authUser.rol === 'odontologo' ||
        authUser.rol === 'higienista' ||
        authUser.permisosModulos.includes('odontograma') ||
        authUser.permisosModulos.includes('data'))
  );

  return c.json({
    odontologos: (odontologosRes.results || []).map((r: any) => {
      let diasVictoria: string[] | undefined;
      let diasTovar: string[] | undefined;
      try {
        if (r.dias_victoria) diasVictoria = JSON.parse(r.dias_victoria);
      } catch (_) {}
      try {
        if (r.dias_tovar) diasTovar = JSON.parse(r.dias_tovar);
      } catch (_) {}

      const nombreLower = (r.nombres || '').toLowerCase();
      const esMaria = nombreLower.includes('maría') || nombreLower.includes('maria') || nombreLower.includes('domínguez');
      const esJulianny = nombreLower.includes('julianny');

      if (!Array.isArray(diasVictoria) && !Array.isArray(diasTovar)) {
        if (esMaria) {
          diasVictoria = ['JUE', 'VIE', 'SÁB'];
          diasTovar = ['MAR', 'MIÉ'];
        } else if (esJulianny) {
          diasVictoria = ['LUN', 'MAR', 'MIÉ', 'SÁB'];
          diasTovar = ['JUE'];
        } else if (r.sede_id === 'victoria') {
          diasVictoria = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];
          diasTovar = [];
        } else if (r.sede_id === 'tovar') {
          diasVictoria = [];
          diasTovar = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];
        } else {
          diasVictoria = ['JUE', 'VIE', 'SÁB'];
          diasTovar = ['MAR', 'MIÉ'];
        }
      }

      return {
        id: r.id,
        nombres: r.nombres,
        cedula: r.cedula,
        cov: r.cov,
        especialidad: r.especialidad,
        telefono: r.telefono,
        email: r.email,
        sedeId: r.sede_id,
        boxAsignado: Number(r.box_asignado),
        turno: r.turno,
        porcentajeHonorarios: Number(r.porcentaje_honorarios),
        estado: r.estado,
        diasVictoria: diasVictoria || [],
        diasTovar: diasTovar || [],
        avatar: r.avatar || undefined,
      };
    }),
    higienistas: (higienistasRes.results || []).map((r: any) => ({
      id: r.id,
      nombres: r.nombres,
      cedula: r.cedula,
      registroMpps: r.registro_mpps,
      areaEspecialidad: r.area_especialidad,
      telefono: r.telefono,
      email: r.email || '',
      sedeId: r.sede_id,
      boxApoyo: r.box_apoyo !== undefined && r.box_apoyo !== null ? Number(r.box_apoyo) : 1,
      doctorAsignado: r.doctor_asignado,
      turno: r.turno,
      estado: r.estado,
      avatar: r.avatar || undefined,
    })),
    tratamientos: (tratamientosRes.results || []).map((r: any) => ({
      id: r.id,
      codigo: r.codigo,
      nombre: r.nombre,
      categoria: r.categoria,
      descripcion: r.descripcion,
      duracionMinutos: Number(r.duracion_minutos),
      costoUsd: Number(r.costo_usd),
      costoInsumosUsd: Number(r.costo_insumos_usd),
      requiereRx: Boolean(r.requiere_rx),
      activo: Boolean(r.activo),
    })),
    pacientes: (pacientesRes?.results || []).map((r: any) => ({
      id: r.id,
      nombres: r.nombres,
      cedula: r.cedula,
      telefono: r.telefono || '',
      email: canViewClinicalPhi ? r.email || '' : '',
      sexo: canViewClinicalPhi ? r.sexo || 'Femenino' : 'Femenino',
      fechaNacimiento: canViewClinicalPhi ? r.fecha_nacimiento || '' : '',
      condicionMedicaId: canViewClinicalPhi ? r.condicion_medica_id || 'ninguna' : 'ninguna',
      avatarUrl: canViewClinicalPhi ? r.avatar_url || undefined : undefined,
    })),
    citas: (citasRes?.results || []).map((r: any) => ({
      id: r.id,
      sedeId: r.sede_id,
      pacienteId: r.paciente_id,
      pacienteNombre: r.paciente_nombre || 'Paciente',
      pacienteCedula: r.paciente_cedula || '',
      pacienteTelefono: r.paciente_telefono || '',
      pacienteEmail: canViewClinicalPhi ? r.paciente_email || '' : '',
      pacienteSexo: canViewClinicalPhi ? r.paciente_sexo || 'Femenino' : 'Femenino',
      pacienteFechaNacimiento: canViewClinicalPhi ? r.paciente_fecha_nacimiento || '' : '',
      condicionMedicaId: canViewClinicalPhi ? r.condicion_medica_id || 'ninguna' : 'ninguna',
      doctorNombre: r.doctor_nombre || 'Dra. María Alejandra Domínguez',
      boxNumero: Number(r.box_numero || 1),
      fechaCita: r.fecha_cita,
      horaInicio: r.hora_inicio,
      motivo: r.motivo || 'Consulta General',
      estado: r.estado || 'pendiente',
      esUrgencia: Boolean(r.es_urgencia),
    })),
    condicionesMedicas: (condicionesRes?.results || []).map((r: any) => ({
      id: r.id,
      codigoCie: r.codigo_cie,
      nombre: r.nombre,
      categoria: r.categoria,
      nivelRiesgo: r.nivel_riesgo,
      manifestacionBucal: r.manifestacion_bucal,
      protocoloDental: r.protocolo_dental,
      anestesicoContraindicado: r.anestesico_contraindicado,
      requiereProfilaxisAntibiotica: Boolean(r.requiere_profilaxis_antibiotica),
      activo: Boolean(r.activo),
    })),
  });
});

app.post('/api/control-data/odontologos', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const b = await c.req.json();
  const id = b.id || `odo-${Date.now()}`;

  // Comprobar si ya existe por cédula o ID para evitar duplicados
  const { canonical: cedulaDoc, cleanDigits: cleanDoc } = formatearCedulaVenezolana(b.cedula);
  const docExistente: any = await db
    .prepare(
      `SELECT id FROM staff_odontologos 
       WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
          OR id = ?`
    )
    .bind(cleanDoc, id)
    .first();

  const finalId = docExistente ? docExistente.id : id;

  const diasVictoriaJson = JSON.stringify(Array.isArray(b.diasVictoria) ? b.diasVictoria : []);
  const diasTovarJson = JSON.stringify(Array.isArray(b.diasTovar) ? b.diasTovar : []);

  await db
    .prepare(
      `INSERT INTO staff_odontologos (
        id, nombres, cedula, cov, especialidad, telefono, email, sede_id, box_asignado, turno, porcentaje_honorarios, estado, dias_victoria, dias_tovar, avatar, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        nombres = excluded.nombres,
        cedula = excluded.cedula,
        cov = excluded.cov,
        especialidad = excluded.especialidad,
        telefono = excluded.telefono,
        email = excluded.email,
        sede_id = excluded.sede_id,
        box_asignado = excluded.box_asignado,
        turno = excluded.turno,
        porcentaje_honorarios = excluded.porcentaje_honorarios,
        estado = excluded.estado,
        dias_victoria = excluded.dias_victoria,
        dias_tovar = excluded.dias_tovar,
        avatar = COALESCE(excluded.avatar, staff_odontologos.avatar),
        updated_at = CURRENT_TIMESTAMP`
    )
    .bind(
      finalId,
      b.nombres,
      cedulaDoc,
      b.cov || '',
      b.especialidad || 'Odontología General',
      b.telefono || '',
      b.email || '',
      b.sedeId || 'victoria',
      b.boxAsignado || 1,
      b.turno || 'Completo',
      b.porcentajeHonorarios ?? 40,
      b.estado || 'activo',
      diasVictoriaJson,
      diasTovarJson,
      b.avatar || null
    )
    .run();

  return c.json({ success: true, id: finalId });
});

app.delete('/api/control-data/odontologos/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  await db.prepare(`DELETE FROM staff_odontologos WHERE id = ?`).bind(id).run();
  return c.json({ success: true, id });
});

app.post('/api/control-data/higienistas', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const b = await c.req.json();
  const id = b.id || `hig-${Date.now()}`;

  // Comprobar si ya existe por cédula o ID para evitar duplicados en el staff
  const { canonical: cedulaHig, cleanDigits: cleanHig } = formatearCedulaVenezolana(b.cedula);
  const higExistente: any = await db
    .prepare(
      `SELECT id FROM staff_higienistas 
       WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
          OR id = ?`
    )
    .bind(cleanHig, id)
    .first();

  const finalId = higExistente ? higExistente.id : id;

  const boxApoyoNum =
    b.boxApoyo !== undefined && b.boxApoyo !== null && !isNaN(Number(b.boxApoyo))
      ? Number(b.boxApoyo)
      : 1;

  await db
    .prepare(
      `INSERT INTO staff_higienistas (
        id, nombres, cedula, registro_mpps, area_especialidad, telefono, email, sede_id, box_apoyo, doctor_asignado, turno, estado, avatar, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        nombres = excluded.nombres,
        cedula = excluded.cedula,
        registro_mpps = excluded.registro_mpps,
        area_especialidad = excluded.area_especialidad,
        telefono = excluded.telefono,
        email = excluded.email,
        sede_id = excluded.sede_id,
        box_apoyo = excluded.box_apoyo,
        doctor_asignado = excluded.doctor_asignado,
        turno = excluded.turno,
        estado = excluded.estado,
        avatar = COALESCE(excluded.avatar, staff_higienistas.avatar),
        updated_at = CURRENT_TIMESTAMP`
    )
    .bind(
      finalId,
      b.nombres,
      cedulaHig,
      b.registroMpps || '',
      b.areaEspecialidad || 'Asistencia Clínica & Bioseguridad',
      b.telefono || '',
      b.email || '',
      b.sedeId || 'victoria',
      boxApoyoNum,
      b.doctorAsignado || 'Todos los Odontólogos',
      b.turno || 'Completo',
      b.estado || 'activo',
      b.avatar || null
    )
    .run();

  return c.json({ success: true, id: finalId });
});

app.delete('/api/control-data/higienistas/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  await db.prepare(`DELETE FROM staff_higienistas WHERE id = ?`).bind(id).run();
  return c.json({ success: true, id });
});

app.post('/api/control-data/tratamientos', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const b = await c.req.json();
  const id = b.id || `trat-${Date.now()}`;
  const codigoUpper = (b.codigo || '').trim().toUpperCase();

  // Control estricto anti-duplicados por código de tratamiento
  const tratExistente: any = await db
    .prepare(`SELECT id FROM catalogo_tratamientos WHERE UPPER(codigo) = ?`)
    .bind(codigoUpper)
    .first();

  const finalId = tratExistente ? tratExistente.id : id;

  await db
    .prepare(
      `INSERT INTO catalogo_tratamientos (
        id, codigo, nombre, categoria, descripcion, duracion_minutos, costo_usd, costo_insumos_usd, requiere_rx, activo, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        codigo = excluded.codigo,
        nombre = excluded.nombre,
        categoria = excluded.categoria,
        descripcion = excluded.descripcion,
        duracion_minutos = excluded.duracion_minutos,
        costo_usd = excluded.costo_usd,
        costo_insumos_usd = excluded.costo_insumos_usd,
        requiere_rx = excluded.requiere_rx,
        activo = excluded.activo,
        updated_at = CURRENT_TIMESTAMP`
    )
    .bind(
      finalId,
      codigoUpper,
      b.nombre,
      b.categoria || 'Operatoria & Estética',
      b.descripcion || '',
      b.duracionMinutos || 45,
      b.costoUsd || 0,
      b.costoInsumosUsd || 0,
      b.requiereRx ? 1 : 0,
      b.activo !== false ? 1 : 0
    )
    .run();

  return c.json({ success: true, id: finalId });
});

app.delete('/api/control-data/tratamientos/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  await db.prepare(`DELETE FROM catalogo_tratamientos WHERE id = ?`).bind(id).run();
  return c.json({ success: true, id });
});

app.post('/api/control-data/pacientes', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista', 'recepcion']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const b = await c.req.json();

  // 1. Normalización estricta de la cédula venezolana
  const { canonical: cedulaCanonica, cleanDigits } = formatearCedulaVenezolana(b.cedula);

  // 2. Control anti-duplicados: verificar si ya existe un paciente con esa cédula o ID
  const pacienteExistente: any = await db
    .prepare(
      `SELECT id FROM pacientes 
       WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
          OR id = ?`
    )
    .bind(cleanDigits, b.id || '')
    .first();

  const id = pacienteExistente ? pacienteExistente.id : (b.id || `pac-${Date.now()}`);

  const parts = (b.nombres || '').trim().split(' ');
  const nom = parts[0] || '';
  const ape = parts.slice(1).join(' ') || '';

  // 3. Upsert atómico en la tabla maestra pacientes
  await db
    .prepare(
      `INSERT INTO pacientes (id, cedula, nombres, apellidos, telefono, email, sexo, fecha_nacimiento, condicion_medica_id, avatar_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         cedula = excluded.cedula,
         nombres = excluded.nombres,
         apellidos = excluded.apellidos,
         telefono = excluded.telefono,
         email = excluded.email,
         sexo = excluded.sexo,
         fecha_nacimiento = excluded.fecha_nacimiento,
         condicion_medica_id = excluded.condicion_medica_id,
         avatar_url = COALESCE(NULLIF(excluded.avatar_url, ''), pacientes.avatar_url)`
    )
    .bind(
      id,
      cedulaCanonica,
      nom,
      ape,
      b.telefono || '',
      b.email || '',
      b.sexo || 'Femenino',
      b.fechaNacimiento || null,
      b.condicionMedicaId || 'ninguna',
      b.avatarUrl || null
    )
    .run();

  // 4. Sincronizar en registro_pacientes_reserva
  try {
    const reservaExistente: any = await db
      .prepare(
        `SELECT id FROM registro_pacientes_reserva 
         WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(cedula), '.', ''), '-', ''), 'v', ''), 'e', ''), 'j', ''), 'g', ''), ' ', '') = ?
            OR id = ?`
      )
      .bind(cleanDigits, id)
      .first();
    const reservaId = reservaExistente ? reservaExistente.id : id;

    await db
      .prepare(
        `INSERT INTO registro_pacientes_reserva (
          id, nombres, cedula, telefono, email, sexo, fecha_nacimiento, condicion_medica_id, motivo, fecha_cita, hora_inicio, doctor_nombre, sede_id, estado, es_urgencia, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          nombres = excluded.nombres,
          cedula = excluded.cedula,
          telefono = excluded.telefono,
          email = excluded.email,
          sexo = excluded.sexo,
          fecha_nacimiento = excluded.fecha_nacimiento,
          condicion_medica_id = excluded.condicion_medica_id,
          updated_at = CURRENT_TIMESTAMP`
      )
      .bind(
        reservaId,
        b.nombres,
        cedulaCanonica,
        b.telefono || '',
        b.email || '',
        b.sexo || 'Femenino',
        b.fechaNacimiento || '',
        b.condicionMedicaId || 'ninguna',
        b.motivo || 'Consulta General',
        normalizarFechaCitaIso(b.fechaCita),
        b.horaInicio || '09:00 AM',
        b.doctorNombre || 'Dra. María Alejandra Domínguez',
        b.sedeId || 'victoria',
        b.estado || 'pendiente',
        b.esUrgencia ? 1 : 0
      )
      .run();
  } catch (_) {}

  return c.json({ success: true, id, cedula: cedulaCanonica });
});

app.delete('/api/control-data/pacientes/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  await db.prepare(`DELETE FROM pacientes WHERE id = ?`).bind(id).run();
  await db.prepare(`DELETE FROM registro_pacientes_reserva WHERE id = ?`).bind(id).run();
  return c.json({ success: true, id });
});

app.post('/api/control-data/condiciones-medicas', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const b = await c.req.json();
  const id = b.id || `cond-${Date.now()}`;

  await db
    .prepare(
      `INSERT INTO catalogo_condiciones_medicas (
        id, codigo_cie, nombre, categoria, nivel_riesgo, manifestacion_bucal, protocolo_dental, anestesico_contraindicado, requiere_profilaxis_antibiotica, activo, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        codigo_cie = excluded.codigo_cie,
        nombre = excluded.nombre,
        categoria = excluded.categoria,
        nivel_riesgo = excluded.nivel_riesgo,
        manifestacion_bucal = excluded.manifestacion_bucal,
        protocolo_dental = excluded.protocolo_dental,
        anestesico_contraindicado = excluded.anestesico_contraindicado,
        requiere_profilaxis_antibiotica = excluded.requiere_profilaxis_antibiotica,
        activo = excluded.activo,
        updated_at = CURRENT_TIMESTAMP`
    )
    .bind(
      id,
      b.codigoCie,
      b.nombre,
      b.categoria || 'Cardiovascular',
      b.nivelRiesgo || 'Moderado',
      b.manifestacionBucal || '',
      b.protocoloDental || '',
      b.anestesicoContraindicado || '',
      b.requiereProfilaxisAntibiotica ? 1 : 0,
      b.activo !== false ? 1 : 0
    )
    .run();

  return c.json({ success: true, id });
});

app.delete('/api/control-data/condiciones-medicas/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  await db.prepare(`DELETE FROM catalogo_condiciones_medicas WHERE id = ?`).bind(id).run();
  return c.json({ success: true, id });
});

// =========================================================================
// 8. ENDPOINTS DE TRATAMIENTOS REALIZADOS (HISTORIAL CLÍNICO Y HONORARIOS)
// =========================================================================

// GET /api/tratamientos-realizados/paciente/:id
app.get('/api/tratamientos-realizados/paciente/:id', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();

  const query = `
    SELECT 
      tr.id,
      tr.paciente_id AS pacienteId,
      TRIM(p.nombres || ' ' || COALESCE(p.apellidos, '')) AS pacienteNombre,
      p.cedula AS pacienteCedula,
      tr.odontologo_id AS odontologoId,
      COALESCE(o.nombres, 'Odontólogo Asignado') AS odontologoNombre,
      tr.tratamiento_id AS tratamientoId,
      t.codigo AS tratamientoCodigo,
      COALESCE(t.nombre, 'Procedimiento Odontológico') AS tratamientoNombre,
      tr.presupuesto_id AS presupuestoId,
      tr.cita_id AS citaId,
      tr.diente_numero AS dienteNumero,
      tr.superficie,
      tr.diagnostico_cie AS diagnosticoCie,
      tr.observaciones,
      tr.costo_total_usd AS costoTotalUsd,
      tr.porcentaje_honorario AS porcentajeHonorario,
      tr.monto_honorario_usd AS montoHonorarioUsd,
      tr.tasa_bcv_aplicada AS tasaBcvAplicada,
      tr.monto_honorario_bs AS montoHonorarioBs,
      tr.estado_pago_honorario AS estadoPagoHonorario,
      tr.fecha_liquidacion AS fechaLiquidacion,
      tr.referencia_liquidacion AS referenciaLiquidacion,
      tr.comprobante_liquidacion AS comprobanteLiquidacion,
      tr.sha256_hash_liquidacion AS sha256HashLiquidacion,
      tr.box_numero AS boxNumero,
      tr.sede_id AS sedeId,
      tr.fecha_realizacion AS fechaRealizacion,
      tr.created_at AS createdAt
    FROM registro_tratamientos_realizados tr
    LEFT JOIN pacientes p ON p.id = tr.paciente_id
    LEFT JOIN staff_odontologos o ON o.id = tr.odontologo_id
    LEFT JOIN catalogo_tratamientos t ON t.id = tr.tratamiento_id
    WHERE tr.paciente_id = ? 
       OR p.cedula = ?
       OR REPLACE(REPLACE(LOWER(p.cedula), '.', ''), '-', '') = REPLACE(REPLACE(LOWER(?), '.', ''), '-', '')
    ORDER BY tr.fecha_realizacion DESC
  `;

  const results = await db.prepare(query).bind(id, id, id).all();
  return c.json({
    success: true,
    pacienteId: id,
    total: results.results?.length || 0,
    tratamientos: results.results || [],
  });
});

// GET /api/tratamientos-realizados/odontologo/:id
app.get('/api/tratamientos-realizados/odontologo/:id', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  const estado = c.req.query('estado');

  let query = `
    SELECT 
      tr.id,
      tr.paciente_id AS pacienteId,
      TRIM(p.nombres || ' ' || COALESCE(p.apellidos, '')) AS pacienteNombre,
      p.cedula AS pacienteCedula,
      tr.odontologo_id AS odontologoId,
      COALESCE(o.nombres, 'Odontólogo Asignado') AS odontologoNombre,
      tr.tratamiento_id AS tratamientoId,
      t.codigo AS tratamientoCodigo,
      COALESCE(t.nombre, 'Procedimiento Odontológico') AS tratamientoNombre,
      tr.presupuesto_id AS presupuestoId,
      tr.cita_id AS citaId,
      tr.diente_numero AS dienteNumero,
      tr.superficie,
      tr.diagnostico_cie AS diagnosticoCie,
      tr.observaciones,
      tr.costo_total_usd AS costoTotalUsd,
      tr.porcentaje_honorario AS porcentajeHonorario,
      tr.monto_honorario_usd AS montoHonorarioUsd,
      tr.tasa_bcv_aplicada AS tasaBcvAplicada,
      tr.monto_honorario_bs AS montoHonorarioBs,
      tr.estado_pago_honorario AS estadoPagoHonorario,
      tr.fecha_liquidacion AS fechaLiquidacion,
      tr.referencia_liquidacion AS referenciaLiquidacion,
      tr.comprobante_liquidacion AS comprobanteLiquidacion,
      tr.sha256_hash_liquidacion AS sha256HashLiquidacion,
      tr.box_numero AS boxNumero,
      tr.sede_id AS sedeId,
      tr.fecha_realizacion AS fechaRealizacion,
      tr.created_at AS createdAt
    FROM registro_tratamientos_realizados tr
    LEFT JOIN pacientes p ON p.id = tr.paciente_id
    LEFT JOIN staff_odontologos o ON o.id = tr.odontologo_id
    LEFT JOIN catalogo_tratamientos t ON t.id = tr.tratamiento_id
    WHERE tr.odontologo_id = ?
  `;

  const queryParams: any[] = [id];
  if (estado && (estado === 'pendiente' || estado === 'liquidado')) {
    query += ` AND tr.estado_pago_honorario = ?`;
    queryParams.push(estado);
  }
  query += ` ORDER BY tr.fecha_realizacion DESC`;

  const results = await db.prepare(query).bind(...queryParams).all();
  const rows = (results.results || []) as any[];

  const totalProduccionUsd = rows.reduce((acc: number, r: any) => acc + (r.costoTotalUsd || 0), 0);
  const totalHonorariosPendientesUsd = rows
    .filter((r: any) => r.estadoPagoHonorario === 'pendiente')
    .reduce((acc: number, r: any) => acc + (r.montoHonorarioUsd || 0), 0);
  const totalHonorariosLiquidadosUsd = rows
    .filter((r: any) => r.estadoPagoHonorario === 'liquidado')
    .reduce((acc: number, r: any) => acc + (r.montoHonorarioUsd || 0), 0);

  return c.json({
    success: true,
    odontologoId: id,
    resumen: {
      totalProcedimientos: rows.length,
      totalProduccionUsd,
      totalHonorariosPendientesUsd,
      totalHonorariosLiquidadosUsd,
    },
    tratamientos: rows,
  });
});

// GET /api/tratamientos-realizados (lista general con filtros)
app.get('/api/tratamientos-realizados', async (c) => {
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const sedeId = c.req.query('sedeId');
  const estado = c.req.query('estado');

  let query = `
    SELECT 
      tr.id,
      tr.paciente_id AS pacienteId,
      TRIM(p.nombres || ' ' || COALESCE(p.apellidos, '')) AS pacienteNombre,
      p.cedula AS pacienteCedula,
      tr.odontologo_id AS odontologoId,
      COALESCE(o.nombres, 'Odontólogo Asignado') AS odontologoNombre,
      tr.tratamiento_id AS tratamientoId,
      t.codigo AS tratamientoCodigo,
      COALESCE(t.nombre, 'Procedimiento Odontológico') AS tratamientoNombre,
      tr.presupuesto_id AS presupuestoId,
      tr.cita_id AS citaId,
      tr.diente_numero AS dienteNumero,
      tr.superficie,
      tr.diagnostico_cie AS diagnosticoCie,
      tr.observaciones,
      tr.costo_total_usd AS costoTotalUsd,
      tr.porcentaje_honorario AS porcentajeHonorario,
      tr.monto_honorario_usd AS montoHonorarioUsd,
      tr.tasa_bcv_aplicada AS tasaBcvAplicada,
      tr.monto_honorario_bs AS montoHonorarioBs,
      tr.estado_pago_honorario AS estadoPagoHonorario,
      tr.fecha_liquidacion AS fechaLiquidacion,
      tr.referencia_liquidacion AS referenciaLiquidacion,
      tr.comprobante_liquidacion AS comprobanteLiquidacion,
      tr.sha256_hash_liquidacion AS sha256HashLiquidacion,
      tr.box_numero AS boxNumero,
      tr.sede_id AS sedeId,
      tr.fecha_realizacion AS fechaRealizacion,
      tr.created_at AS createdAt
    FROM registro_tratamientos_realizados tr
    LEFT JOIN pacientes p ON p.id = tr.paciente_id
    LEFT JOIN staff_odontologos o ON o.id = tr.odontologo_id
    LEFT JOIN catalogo_tratamientos t ON t.id = tr.tratamiento_id
    WHERE 1=1
  `;

  const queryParams: any[] = [];
  if (sedeId && sedeId !== 'ambas') {
    query += ` AND tr.sede_id = ?`;
    queryParams.push(sedeId);
  }
  if (estado && (estado === 'pendiente' || estado === 'liquidado')) {
    query += ` AND tr.estado_pago_honorario = ?`;
    queryParams.push(estado);
  }
  query += ` ORDER BY tr.fecha_realizacion DESC LIMIT 100`;

  const results = await db.prepare(query).bind(...queryParams).all();
  return c.json({
    success: true,
    total: results.results?.length || 0,
    tratamientos: results.results || [],
  });
});

// POST /api/tratamientos-realizados
app.post('/api/tratamientos-realizados', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
  if (denied) return denied;
  const db = c.env.DB;
  const cache = c.env.CACHE;
  await ensureControlDataTables(db);
  const b = await c.req.json();

  if (!b.pacienteId || !b.odontologoId || !b.tratamientoId) {
    return c.json({ success: false, error: 'pacienteId, odontologoId y tratamientoId son obligatorios' }, 400);
  }

  const id = b.id || `tr-${Date.now()}`;
  const costoTotalUsd = Number(b.costoTotalUsd) || 0;

  // Porcentaje de honorarios del facultativo
  let porcentajeHonorario = Number(b.porcentajeHonorario);
  if (isNaN(porcentajeHonorario) || porcentajeHonorario <= 0) {
    const docRow = (await db.prepare(`SELECT porcentaje_honorarios FROM staff_odontologos WHERE id = ?`).bind(b.odontologoId).first()) as any;
    porcentajeHonorario = docRow?.porcentaje_honorarios || 40;
  }

  const montoHonorarioUsd = Number((costoTotalUsd * (porcentajeHonorario / 100)).toFixed(2));

  // Tasa BCV para estimación en Bs
  const tasaInfo = await getOrFetchBcvRate(db, cache);
  const tasaBcv = Number(b.tasaBcvAplicada) || tasaInfo.tasa || 42.50;
  const montoHonorarioBs = Number((montoHonorarioUsd * tasaBcv).toFixed(2));

  await db.prepare(`
    INSERT INTO registro_tratamientos_realizados (
      id, paciente_id, odontologo_id, tratamiento_id, presupuesto_id, cita_id,
      diente_numero, superficie, diagnostico_cie, observaciones, costo_total_usd,
      porcentaje_honorario, monto_honorario_usd, tasa_bcv_aplicada, monto_honorario_bs,
      estado_pago_honorario, box_numero, sede_id, fecha_realizacion, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', ?, ?, COALESCE(?, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)
  `).bind(
    id,
    b.pacienteId,
    b.odontologoId,
    b.tratamientoId,
    b.presupuestoId || null,
    b.citaId || null,
    b.dienteNumero || null,
    b.superficie || null,
    b.diagnosticoCie || null,
    b.observaciones || '',
    costoTotalUsd,
    porcentajeHonorario,
    montoHonorarioUsd,
    tasaBcv,
    montoHonorarioBs,
    b.boxNumero || 1,
    b.sedeId || 'victoria',
    b.fechaRealizacion || null
  ).run();

  return c.json({
    success: true,
    id,
    montoHonorarioUsd,
    montoHonorarioBs,
    tasaBcv,
    mensaje: 'Procedimiento clínico y honorarios registrados con éxito en Cloudflare D1',
  });
});

// PATCH /api/tratamientos-realizados/liquidar-lote
app.patch('/api/tratamientos-realizados/liquidar-lote', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;

  const db = c.env.DB;
  await ensureControlDataTables(db);
  const b = await c.req.json();

  const ids: string[] = b.ids;
  if (!Array.isArray(ids) || ids.length === 0) {
    return c.json({ success: false, error: 'Se requiere una lista de IDs de procedimientos a liquidar' }, 400);
  }

  const referencia = b.referencia || `LIQ-${Date.now().toString().slice(-6)}`;
  const fechaLiquidacion = normalizarFechaCitaIso(b.fechaLiquidacion);
  const comprobanteData = b.comprobanteData || null;
  const sha256Hash = b.sha256Hash || null;

  const stmts = ids.map((id) =>
    db.prepare(`
      UPDATE registro_tratamientos_realizados
      SET estado_pago_honorario = 'liquidado',
          fecha_liquidacion = ?,
          referencia_liquidacion = ?,
          comprobante_liquidacion = COALESCE(?, comprobante_liquidacion),
          sha256_hash_liquidacion = COALESCE(?, sha256_hash_liquidacion)
      WHERE id = ?
    `).bind(fechaLiquidacion, referencia, comprobanteData, sha256Hash, id)
  );

  await db.batch(stmts);

  await registrarAuditoria(db, {
    modulo: 'cobros',
    accion: 'LIQUIDACION_HONORARIOS_LOTE',
    actor: c.get('authUser')?.nombres || 'Caja / Dirección Clínica',
    sedeId: c.get('sedeId'),
    entidadId: referencia,
    detalle: `Liquidados ${ids.length} honorarios profesionales (Ref: ${referencia})`,
    sha256Hash: sha256Hash || undefined,
  });

  return c.json({
    success: true,
    liquidados: ids.length,
    referencia,
    fechaLiquidacion,
    comprobanteData,
    sha256Hash,
    mensaje: `Se liquidaron ${ids.length} honorarios profesionales con referencia ${referencia}`,
  });
});

// DELETE /api/tratamientos-realizados/:id
app.delete('/api/tratamientos-realizados/:id', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const { id } = c.req.param();
  await db.prepare(`DELETE FROM registro_tratamientos_realizados WHERE id = ?`).bind(id).run();
  return c.json({ success: true, id });
});

// =========================================================================
// 9. GOBERNANZA EDGE ZERO-SERVER: STREAMING R2, BATCH ATÓMICO, PALETAS Y TELEMETRÍA
// =========================================================================

const ALLOWED_R2_KEY_REGEX = /^(radiografias|comprobantes|avatares)\/[a-zA-Z0-9._/-]+$/;
const ALLOWED_R2_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_R2_UPLOAD_BYTES = 5 * 1024 * 1024;

function isValidR2Key(rawKey: string): boolean {
  if (!rawKey || rawKey.includes('..') || rawKey.startsWith('/')) return false;
  return ALLOWED_R2_KEY_REGEX.test(rawKey);
}

// 9.1. Streaming Binario Directo a Cloudflare R2 sin retener en RAM (AGENTS.md §1)
app.put('/api/storage/r2/:key', async (c) => {
  const storage = c.env.STORAGE;
  let rawKey = '';
  try {
    rawKey = decodeURIComponent(c.req.param('key'));
  } catch {
    return c.json({ success: false, error: 'Clave R2 malformada' }, 400);
  }

  if (!isValidR2Key(rawKey)) {
    return c.json({ success: false, error: 'Ruta R2 no permitida' }, 400);
  }

  if (rawKey.startsWith('radiografias/')) {
    const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
    if (denied) return denied;
  } else if (rawKey.startsWith('comprobantes/') || rawKey.startsWith('egresos/')) {
    const denied = requireBillingAccess(c);
    if (denied) return denied;
  }

  const rawContentType = (c.req.header('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_R2_MIME_TYPES.has(rawContentType)) {
    return c.json({ success: false, error: 'Tipo MIME no permitido para almacenamiento clínico' }, 415);
  }

  const contentLengthHeader = c.req.header('content-length');
  if (contentLengthHeader !== undefined) {
    const sizeBytes = Number(contentLengthHeader);
    if (!Number.isFinite(sizeBytes) || sizeBytes > MAX_R2_UPLOAD_BYTES) {
      return c.json({ success: false, error: 'Archivo excede el límite máximo de 5 MB' }, 413);
    }
  }

  const sha256Header = c.req.header('x-forensic-sha256') || '';
  const doctorHeader = c.get('authUser')?.nombres || c.req.header('x-forensic-doctor') || 'Dra. María Alejandra Domínguez';

  if (!storage) {
    const signedUrl = await signR2AccessUrl(rawKey, c.env);
    return c.json({
      success: true,
      mode: 'd1_hybrid_fallback',
      key: rawKey,
      url: signedUrl,
      sha256Hash: sha256Header,
    });
  }

  try {
    // Transmisión directa ReadableStream -> env.STORAGE.put()
    await storage.put(rawKey, c.req.raw.body, {
      httpMetadata: { contentType: rawContentType },
      customMetadata: {
        sha256Hash: sha256Header,
        doctorFirmante: doctorHeader,
        selladoUtc: new Date().toISOString(),
      },
    });

    const signedUrl = await signR2AccessUrl(rawKey, c.env);
    return c.json({
      success: true,
      mode: 'r2_readablestream',
      key: rawKey,
      url: signedUrl,
      sha256Hash: sha256Header,
    });
  } catch (err: any) {
    console.error('Error en streaming R2:', err);
    return c.json({ success: false, error: 'Error en streaming R2' }, 500);
  }
});

app.get('/api/storage/r2/:key', async (c) => {
  const storage = c.env.STORAGE;
  let rawKey = '';
  try {
    rawKey = decodeURIComponent(c.req.param('key'));
  } catch {
    return c.json({ error: 'Clave R2 malformada' }, 400);
  }

  if (!isValidR2Key(rawKey)) {
    return c.json({ error: 'Ruta R2 no permitida' }, 400);
  }

  const authUser = c.get('authUser');
  const hasAuthUser = Boolean(authUser);
  if (hasAuthUser) {
    if (rawKey.startsWith('radiografias/')) {
      const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
      if (denied) return denied;
    } else if (rawKey.startsWith('comprobantes/') || rawKey.startsWith('egresos/')) {
      const denied = requireBillingAccess(c);
      if (denied) return denied;
    }
  }
  const hasValidSig = hasAuthUser
    ? true
    : await verifyR2AccessSignature(rawKey, c.req.query('exp'), c.req.query('sig'), c.env);

  if (!hasValidSig) {
    return c.json({ success: false, error: 'Autenticación o firma temporal requerida para acceder al archivo R2' }, 401);
  }

  if (!storage) {
    return c.json({ error: 'Bucket R2 no disponible en modo local desconectado' }, 404);
  }
  const obj = await storage.get(rawKey);
  if (!obj) {
    return c.json({ error: 'Objeto multimedia no encontrado en R2' }, 404);
  }
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('Cache-Control', 'private, max-age=3600');
  if (obj.customMetadata?.sha256Hash) {
    headers.set('X-Forensic-SHA256', obj.customMetadata.sha256Hash);
  }
  return new Response(obj.body, { headers });
});

// 9.2. Sincronización Transaccional por Lote en Consulta (DB.batch: Odontograma + Presupuesto + Evolución + Honorarios + Cierre de Cita)
app.post('/api/consulta/sincronizar-cita', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'higienista']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const b = await c.req.json();
  const {
    pacienteId,
    citaId,
    sedeId = 'victoria',
    doctorNombre = 'Dra. María Alejandra Domínguez',
    piezas = [],
    presupuesto,
    evolucion,
    tratamientosRealizados = [],
  } = b;

  if (!pacienteId) {
    return c.json({ success: false, error: 'pacienteId es obligatorio para sincronizar la consulta' }, 400);
  }

  const batchStmts: D1PreparedStatement[] = [];
  const selladoUtc = new Date().toISOString();

  // 1. Lote de piezas del Odontograma FDI
  if (Array.isArray(piezas)) {
    for (const p of piezas) {
      const num = Number(p.numeroFdi);
      if (!num || isNaN(num)) continue;
      const caras = p.surfaces || p.caras || {};
      const procGen = p.procedimientoGeneral || 'ninguno';
      const estadoGen = p.isAbsent ? 'ausente' : procGen !== 'ninguno' ? procGen : 'presente';
      batchStmts.push(
        db
          .prepare(
            `INSERT INTO odontograma_piezas (
              id, paciente_id, numero_fdi, cara_vestibular, cara_mesial,
              cara_oclusal, cara_distal, cara_palatino_lingual, estado_general,
              procedimiento_general, diagnostico, actualizado_por, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET
              cara_vestibular = excluded.cara_vestibular,
              cara_mesial = excluded.cara_mesial,
              cara_oclusal = excluded.cara_oclusal,
              cara_distal = excluded.cara_distal,
              cara_palatino_lingual = excluded.cara_palatino_lingual,
              estado_general = excluded.estado_general,
              procedimiento_general = excluded.procedimiento_general,
              diagnostico = excluded.diagnostico,
              actualizado_por = excluded.actualizado_por,
              updated_at = CURRENT_TIMESTAMP`
          )
          .bind(
            `${pacienteId}-${num}`,
            pacienteId,
            num,
            caras.V || 'sano',
            caras.M || 'sano',
            caras.O || 'sano',
            caras.D || 'sano',
            caras.L || 'sano',
            estadoGen,
            procGen,
            p.diagnostico || '',
            doctorNombre
          )
      );
    }
  }

  // 2. Presupuesto de la cita si viene incluido
  let presupuestoId = presupuesto?.id;
  if (presupuesto && Number(presupuesto.montoTotalUsd) > 0) {
    presupuestoId = presupuesto.id || `pre-${Date.now()}`;
    const codigo = presupuesto.codigo || `PRE-2026-${Date.now().toString().slice(-4)}`;
    batchStmts.push(
      db
        .prepare(
          `INSERT INTO presupuestos (
            id, codigo, paciente_id, sede_id, monto_total_usd, monto_abonado_usd,
            tasa_bcv_referencia, procedimiento, estado
          ) VALUES (?, ?, ?, ?, ?, 0.0, ?, ?, 'en_espera')
          ON CONFLICT(id) DO UPDATE SET
            monto_total_usd = excluded.monto_total_usd,
            procedimiento = excluded.procedimiento`
        )
        .bind(
          presupuestoId,
          codigo,
          pacienteId,
          sedeId,
          Number(presupuesto.montoTotalUsd),
          Number(presupuesto.tasaBcvReferencia || 49.85),
          presupuesto.procedimiento || 'Plan de Tratamiento en Consulta'
        )
    );
  }

  // 3. Evolución clínica inmutable si viene incluida
  let evolucionId: string | undefined;
  let sha256Evo: string | undefined;
  if (evolucion && evolucion.texto) {
    evolucionId = `evo-${Date.now()}`;
    sha256Evo =
      evolucion.sha256Hash ||
      (await computeServerSha256(
        `ODONTOSALUD-FORENSIC-V4|evolucion_clinica|${pacienteId}|${doctorNombre}|${selladoUtc}|${evolucion.texto}`
      ));
    batchStmts.push(
      db
        .prepare(
          `INSERT INTO evoluciones_clinicas (
            id, paciente_id, cita_id, odontologo_id, odontologo_nombre, pieza_fdi,
            texto, indicaciones_receta, foto_prescripcion_data, tipo_adjunto,
            sha256_hash, sellado_utc, es_nota_complementaria, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
        )
        .bind(
          evolucionId,
          pacienteId,
          evolucion.citaId || null,
          evolucion.odontologoId || null,
          doctorNombre,
          evolucion.piezaFdi || null,
          evolucion.texto,
          evolucion.indicacionesReceta || '',
          evolucion.fotoPrescripcionData || null,
          evolucion.tipoAdjunto || 'receta',
          sha256Evo,
          selladoUtc,
          evolucion.esNotaComplementaria ? 1 : 0
        )
    );
  }

  // 4. Registro de tratamientos realizados para cálculo real de honorarios médicos
  if (Array.isArray(tratamientosRealizados) && tratamientosRealizados.length > 0) {
    const tasaInfo = await getOrFetchBcvRate(db, c.env.CACHE);
    const tasaActual = tasaInfo.tasa || 49.85;
    for (let idx = 0; idx < tratamientosRealizados.length; idx++) {
      const tr = tratamientosRealizados[idx];
      if (!tr || !tr.odontologoId || !tr.tratamientoId || !tr.costoTotalUsd) continue;
      const odoRow: any = await db
        .prepare(`SELECT porcentaje_honorarios, nombres FROM staff_odontologos WHERE id = ?`)
        .bind(tr.odontologoId)
        .first();
      const pct = Number(odoRow?.porcentaje_honorarios ?? 45);
      const honUsd = Number(((Number(tr.costoTotalUsd) * pct) / 100).toFixed(2));
      const honBs = Number((honUsd * tasaActual).toFixed(2));
      batchStmts.push(
        db
          .prepare(
            `INSERT INTO registro_tratamientos_realizados (
              id, paciente_id, odontologo_id, tratamiento_id, cita_id, diente_numero, superficie,
              costo_total_usd, porcentaje_honorario, monto_honorario_usd, monto_honorario_bs,
              tasa_bcv_aplicada, sede_id, fecha_realizacion, estado_pago_honorario, observaciones
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, date('now', '-4 hours'), 'pendiente', ?)`
          )
          .bind(
            `tr-${Date.now()}-${idx}`,
            pacienteId,
            tr.odontologoId,
            tr.tratamientoId,
            citaId && !String(citaId).startsWith('direct-') ? citaId : null,
            tr.dienteNumero || null,
            tr.superficie || 'General',
            Number(tr.costoTotalUsd),
            pct,
            honUsd,
            honBs,
            tasaActual,
            sedeId,
            tr.observaciones || `Registrado en cierre de consulta por ${doctorNombre}`
          )
      );
    }
  }

  // 5. Actualizar estado de la cita a 'completada' si corresponde a una cita real en D1
  if (citaId && !String(citaId).startsWith('direct-')) {
    batchStmts.push(
      db.prepare(`UPDATE citas SET estado = 'completada' WHERE id = ?`).bind(citaId)
    );
  }

  if (batchStmts.length > 0) {
    await db.batch(batchStmts);
  }

  await registrarAuditoria(db, {
    modulo: 'odontograma',
    accion: 'SINCRONIZACION_BATCH_CONSULTA',
    actor: doctorNombre,
    sedeId,
    entidadId: pacienteId,
    detalle: `Transacción DB.batch ejecutada (${batchStmts.length} operaciones atómicas) para paciente ${pacienteId}`,
    sha256Hash: sha256Evo,
  });

  return c.json({
    success: true,
    operacionesEjecutadas: batchStmts.length,
    presupuestoId,
    evolucionId,
    sha256Hash: sha256Evo,
    selladoUtc,
  });
});

// 9.3. Selector Dinámico de Paletas del Catálogo Corporativo en KV y D1 (AGENTS.md §3.2)
app.get('/api/config/palette', async (c) => {
  const db = c.env.DB;
  const cache = c.env.CACHE;
  await ensureControlDataTables(db);

  let activePalette = 'palette-14-luxury-plum';
  if (cache) {
    try {
      const kvVal = await cache.get('config:active_palette');
      if (kvVal) activePalette = kvVal;
    } catch {}
  }

  try {
    const row: any = await db
      .prepare(`SELECT valor FROM configuracion_clinica WHERE clave = 'active_palette'`)
      .first();
    if (row?.valor) {
      activePalette = row.valor;
    }
  } catch {}

  return c.json({
    success: true,
    activePalette,
  });
});

app.post('/api/config/palette', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  const cache = c.env.CACHE;
  await ensureControlDataTables(db);
  const b = await c.req.json();
  const paletteId = b.paletteId || 'palette-14-luxury-plum';
  const actor = c.get('authUser')?.nombres || b.actor || 'SuperAdmin / Dirección Médica';

  await db
    .prepare(
      `INSERT INTO configuracion_clinica (clave, valor, updated_at)
       VALUES ('active_palette', ?, CURRENT_TIMESTAMP)
       ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(paletteId)
    .run();

  if (cache) {
    try {
      await cache.put('config:active_palette', paletteId);
    } catch {}
  }

  await registrarAuditoria(db, {
    modulo: 'paleta_corporativa',
    accion: 'CAMBIO_PALETA_CORPORATIVA_VIVA',
    actor,
    sedeId: c.get('sedeId'),
    entidadId: paletteId,
    detalle: `Paleta corporativa actualizada en vivo a ${paletteId} (sincronizada en KV y D1)`,
  });

  return c.json({
    success: true,
    activePalette: paletteId,
    updatedAt: new Date().toISOString(),
  });
});

// 9.4. Métricas de Salud Operativa Edge en Vivo (< 50 ms SLA) (AGENTS.md §3.1)
app.get('/api/system/edge-health', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  const cache = c.env.CACHE;
  const storage = c.env.STORAGE;
  await ensureControlDataTables(db);

  const t0 = Date.now();
  const counts: any = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM pacientes) AS total_pacientes,
        (SELECT COUNT(*) FROM citas) AS total_citas,
        (SELECT COUNT(*) FROM presupuestos) AS total_presupuestos,
        (SELECT COUNT(*) FROM pagos) AS total_pagos,
        (SELECT COUNT(*) FROM cierres_diarios) AS total_cierres,
        (SELECT COUNT(*) FROM radiografias) AS total_rx,
        (SELECT COUNT(*) FROM auditoria_acciones) AS total_auditorias,
        (
          (SELECT COUNT(*) FROM radiografias WHERE sha256_hash IS NOT NULL) +
          (SELECT COUNT(*) FROM evoluciones_clinicas WHERE sha256_hash IS NOT NULL) +
          (SELECT COUNT(*) FROM pagos WHERE sha256_hash IS NOT NULL)
        ) AS total_sellos_forenses`
    )
    .first();
  const anycastLatencyMs = Math.max(1, Date.now() - t0);

  let activePalette = 'palette-14-luxury-plum';
  let bcvCached = false;
  if (cache) {
    try {
      const kvPalette = await cache.get('config:active_palette');
      if (kvPalette) activePalette = kvPalette;
      const kvBcv = await cache.get('bcv_rate_usd');
      bcvCached = Boolean(kvBcv);
    } catch {}
  }
  try {
    const d1Palette: any = await db
      .prepare(`SELECT valor FROM configuracion_clinica WHERE clave = 'active_palette'`)
      .first();
    if (d1Palette?.valor) activePalette = d1Palette.valor;
  } catch {}

  return c.json({
    status: anycastLatencyMs <= 50 ? 'healthy' : 'degraded',
    anycastLatencyMs,
    slaTargetMs: 50,
    slaCompliant: anycastLatencyMs <= 50,
    d1Stats: {
      connected: true,
      totalPacientes: Number(counts?.total_pacientes || 0),
      totalCitas: Number(counts?.total_citas || 0),
      totalPresupuestos: Number(counts?.total_presupuestos || 0),
      totalPagos: Number(counts?.total_pagos || 0),
      totalCierresDiarios: Number(counts?.total_cierres || 0),
      totalAuditorias: Number(counts?.total_auditorias || 0),
      totalSellosForenses: Number(counts?.total_sellos_forenses || 0),
    },
    kvStats: {
      available: Boolean(cache),
      activePalette,
      bcvCached,
      rateLimiterActive: true,
    },
    r2Stats: {
      available: Boolean(storage),
      streamingMode: storage ? 'ReadableStream Zero-RAM' : 'D1 Hybrid Fallback',
      totalRadiografias: Number(counts?.total_rx || 0),
    },
    timestamp: new Date().toISOString(),
  });
});

// Capa 2 OCR Selectivo en Edge (Cloudflare Workers AI env.AI - I/O wait <10ms CPU)
app.post('/api/ocr/comprobante', async (c) => {
  const denied = requireBillingAccess(c);
  if (denied) return denied;

  let body: { imageDataUrl?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ success: false, error: 'Payload inválido para OCR Edge' }, 400);
  }

  const imageDataUrl = body?.imageDataUrl || '';
  if (!imageDataUrl) {
    return c.json({ success: false, error: 'Se requiere imageDataUrl comprimido' }, 400);
  }

  const result = await extractBankReceiptWithWorkersAi(
    c.env.AI,
    c.env.CACHE,
    imageDataUrl,
    'live',
    250
  );

  if (!result.ok || !result.data) {
    return c.json({
      success: false,
      code: result.code || 'AI_UNAVAILABLE',
      capaUsada: 'capa1_tesseract',
    });
  }

  return c.json({
    success: true,
    capaUsada: 'capa2_workers_ai',
    data: result.data,
  });
});

// 9.5. Historial Inmutable de Auditoría y Seguridad (AGENTS.md §3.4)
app.get('/api/auditoria', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const db = c.env.DB;
  await ensureControlDataTables(db);
  const parsedLimit = parseInt(c.req.query('limit') || '50', 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(1, parsedLimit), 200) : 50;

  const res = await db
    .prepare(`SELECT * FROM auditoria_acciones ORDER BY created_at DESC LIMIT ?`)
    .bind(limit)
    .all();

  const items = (res?.results || []).map((r: any) => ({
    id: r.id,
    modulo: r.modulo,
    accion: r.accion,
    actor: r.actor,
    sedeId: r.sede_id || 'victoria',
    entidadId: r.entidad_id || null,
    detalle: r.detalle,
    sha256Hash: r.sha256_hash,
    ipCliente: r.ip_cliente || '127.0.0.1',
    createdAt: r.created_at,
  }));

  return c.json(items);
});

// 9.6. Telemetría Anónima de Landing, Google Web Vitals (LCP/CLS) y Detección de Bots
const classifyUserAgent = (ua: string): 'verified_bot' | 'automated_bot' | 'human' => {
  const lower = ua.toLowerCase();
  if (/googlebot|bingbot|applebot|duckduckbot|whatsapp|facebookexternalhit|twitterbot|linkedinbot|slackbot/i.test(lower)) {
    return 'verified_bot';
  }
  if (/bot|crawler|spider|curl|wget|python|headless|puppeteer|playwright|scrapy|httpclient/i.test(lower)) {
    return 'automated_bot';
  }
  return 'human';
};

app.post('/api/public/metrics', async (c) => {
  const cache = c.env.CACHE;
  const ua = c.req.header('user-agent') || '';
  const uaKind = classifyUserAgent(ua);
  const country = (c.req.header('cf-ipcountry') || 'LOCAL').toUpperCase().slice(0, 8);

  let body: any = {};
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false }, 400);
  }

  const allowedEvents = new Set(['landing_view', 'cta_reservar', 'cta_whatsapp', 'reserva_confirmada']);
  const event = allowedEvents.has(String(body?.event)) ? String(body.event) : 'landing_view';
  const lcpMs = typeof body?.lcpMs === 'number' && body.lcpMs > 0 && body.lcpMs < 60000 ? Math.round(body.lcpMs) : null;
  const cls = typeof body?.cls === 'number' && body.cls >= 0 && body.cls < 10 ? Number(body.cls.toFixed(3)) : null;

  if (cache) {
    const day = new Date().toISOString().slice(0, 10);
    const key = `metrics:${day}`;
    try {
      const raw = await cache.get(key);
      const data = raw
        ? JSON.parse(raw)
        : {
            day,
            events: { landing_view: 0, cta_reservar: 0, cta_whatsapp: 0, reserva_confirmada: 0 },
            traffic: { human: 0, verified_bot: 0, automated_bot: 0 },
            lcpSum: 0,
            lcpCount: 0,
            clsSum: 0,
            clsCount: 0,
            countries: {} as Record<string, number>,
          };
      data.events[event] = (data.events[event] || 0) + 1;
      data.traffic[uaKind] = (data.traffic[uaKind] || 0) + 1;
      data.countries[country] = (data.countries[country] || 0) + 1;
      if (lcpMs !== null) {
        data.lcpSum += lcpMs;
        data.lcpCount += 1;
      }
      if (cls !== null) {
        data.clsSum += cls;
        data.clsCount += 1;
      }
      await cache.put(key, JSON.stringify(data), { expirationTtl: 60 * 60 * 24 * 30 });
    } catch {}
  }

  return c.json({ ok: true, uaKind });
});

app.get('/api/superadmin/metrics', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;
  const cache = c.env.CACHE;
  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    days.push(d);
  }

  const summary = {
    days: 7,
    events: { landing_view: 0, cta_reservar: 0, cta_whatsapp: 0, reserva_confirmada: 0 },
    traffic: { human: 0, verified_bot: 0, automated_bot: 0 },
    avgLcpMs: null as number | null,
    avgCls: null as number | null,
    topCountries: [] as Array<{ country: string; count: number }>,
  };

  if (!cache) return c.json(summary);

  let lcpSum = 0;
  let lcpCount = 0;
  let clsSum = 0;
  let clsCount = 0;
  const countryMap: Record<string, number> = {};

  const rows = await Promise.all(days.map((d) => cache.get(`metrics:${d}`).catch(() => null)));
  for (const raw of rows) {
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      for (const k of Object.keys(summary.events) as Array<keyof typeof summary.events>) {
        summary.events[k] += Number(parsed?.events?.[k] || 0);
      }
      for (const k of Object.keys(summary.traffic) as Array<keyof typeof summary.traffic>) {
        summary.traffic[k] += Number(parsed?.traffic?.[k] || 0);
      }
      lcpSum += Number(parsed?.lcpSum || 0);
      lcpCount += Number(parsed?.lcpCount || 0);
      clsSum += Number(parsed?.clsSum || 0);
      clsCount += Number(parsed?.clsCount || 0);
      for (const [ct, cnt] of Object.entries(parsed?.countries || {})) {
        countryMap[ct] = (countryMap[ct] || 0) + Number(cnt || 0);
      }
    } catch {}
  }

  if (lcpCount > 0) summary.avgLcpMs = Math.round(lcpSum / lcpCount);
  if (clsCount > 0) summary.avgCls = Number((clsSum / clsCount).toFixed(3));
  summary.topCountries = Object.entries(countryMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([country, count]) => ({ country, count }));

  return c.json(summary);
});

// =========================================================================
// CENTRO DE INFORMES GERENCIALES (FASE 1 & 2) — CONSOLIDADO MULTISEDE D1 + VICTORIA
// =========================================================================
async function computeClinicReportFromD1(
  env: Bindings,
  opts: {
    sedeRaw?: string;
    periodoRaw?: string;
    desdeRaw?: string;
    hastaRaw?: string;
    invTotal?: number;
    invAlerta?: number;
    labTotal?: number;
    labPend?: number;
  }
) {
  const db = env.DB;
  const cache = env.CACHE;
  await ensureControlDataTables(db);

  const sede: InformeSedeFiltro =
    opts.sedeRaw === 'victoria' || opts.sedeRaw === 'tovar' || opts.sedeRaw === 'ambas'
      ? opts.sedeRaw
      : 'ambas';

  const hoyVe = getFechaHoyVenezuelaIso();
  const periodo = resolveReportPeriod(hoyVe, opts.periodoRaw, opts.desdeRaw, opts.hastaRaw);

  const safeCount = (v?: number) => (Number.isFinite(v) && (v || 0) >= 0 && (v || 0) <= 10000 ? Math.floor(v || 0) : 0);
  const inventarioTotal = safeCount(opts.invTotal);
  const inventarioAlertaCount = safeCount(opts.invAlerta);
  const laboratoriosTotal = safeCount(opts.labTotal);
  const laboratoriosPendientesCount = safeCount(opts.labPend);

  const sedeClausePago = sede === 'ambas' ? '' : ` AND COALESCE(pg.ubicacion_sede, pr.sede_id, 'victoria') = ?`;
  const sedeClauseEgreso = sede === 'ambas' ? '' : ` AND (e.sede_id = ? OR e.sede_id = 'ambas')`;
  const sedeClauseCita = sede === 'ambas' ? '' : ` AND c.sede_id = ?`;
  const sedeClausePres = sede === 'ambas' ? '' : ` AND pr.sede_id = ?`;
  const sedeClauseHon = sede === 'ambas' ? '' : ` AND tr.sede_id = ?`;
  const sedeClauseCierre = sede === 'ambas' ? '' : ` AND (cd.sede_id = ? OR cd.sede_id = 'ambas')`;

  const sedeBind = sede === 'ambas' ? [] : [sede];

  const [
    tasaInfo,
    sedesRes,
    pagosRes,
    egresosRes,
    citasRes,
    presupuestosPeriodoRes,
    carteraActivaRes,
    honorariosRes,
    cierresRes,
  ]: any = await Promise.all([
    getOrFetchBcvRate(db, cache, false),
    db.prepare(`SELECT id, COALESCE(total_boxes, 2) AS total_boxes FROM sedes`).all(),
    db
      .prepare(
        `SELECT
          pg.monto_usd,
          pg.monto_bs,
          pg.metodo,
          COALESCE(pg.ubicacion_sede, pr.sede_id, 'victoria') AS sede_id,
          COALESCE(pr.paciente_id, '') AS paciente_id,
          COALESCE(pr.odontologo_nombre, o.nombres, 'Odontólogo Staff') AS odontologo_nombre,
          DATE(COALESCE(pg.sellado_utc, pg.fecha_pago), '-4 hours') AS fecha_ymd
        FROM pagos pg
        LEFT JOIN presupuestos pr ON pg.presupuesto_id = pr.id
        LEFT JOIN staff_odontologos o ON pr.odontologo_id = o.id
        WHERE COALESCE(pg.estado, 'confirmado') != 'anulado'
          AND DATE(COALESCE(pg.sellado_utc, pg.fecha_pago), '-4 hours') BETWEEN ? AND ?
          ${sedeClausePago}`
      )
      .bind(periodo.prevDesde, periodo.hasta, ...sedeBind)
      .all(),
    db
      .prepare(
        `SELECT
          e.monto_usd,
          e.monto_bs,
          e.clasificacion,
          e.sede_id,
          COALESCE(e.iva_monto_bs, 0) AS iva_monto_bs,
          COALESCE(e.retencion_islr_bs, 0) AS retencion_islr_bs,
          COALESCE(e.estado_conciliacion, 'pendiente_revision') AS estado_conciliacion,
          substr(e.fecha_emision, 1, 10) AS fecha_ymd
        FROM egresos_clinicos e
        WHERE substr(e.fecha_emision, 1, 10) BETWEEN ? AND ?
          ${sedeClauseEgreso}`
      )
      .bind(periodo.prevDesde, periodo.hasta, ...sedeBind)
      .all(),
    db
      .prepare(
        `SELECT
          c.sede_id,
          COALESCE(c.doctor_nombre, 'Odontólogo Staff') AS doctor_nombre,
          COALESCE(c.estado, 'pendiente') AS estado,
          COALESCE(c.es_urgencia, 0) AS es_urgencia,
          substr(c.fecha_cita, 1, 10) AS fecha_ymd
        FROM citas c
        WHERE substr(c.fecha_cita, 1, 10) BETWEEN ? AND ?
          ${sedeClauseCita}`
      )
      .bind(periodo.prevDesde, periodo.hasta, ...sedeBind)
      .all(),
    db
      .prepare(
        `SELECT
          pr.id,
          pr.codigo,
          pr.paciente_id,
          TRIM(COALESCE(p.nombres, '') || ' ' || COALESCE(p.apellidos, '')) AS paciente_nombre,
          COALESCE(p.cedula, '') AS paciente_cedula,
          COALESCE(p.telefono, '') AS paciente_telefono,
          COALESCE(pr.procedimiento, 'Tratamiento Odontológico') AS procedimiento,
          COALESCE(pr.sede_id, 'victoria') AS sede_id,
          COALESCE(pr.monto_total_usd, 0) AS monto_total_usd,
          COALESCE(pr.monto_abonado_usd, 0) AS monto_abonado_usd,
          COALESCE(pr.estado, 'en_espera') AS estado,
          DATE(pr.created_at, '-4 hours') AS fecha_ymd,
          pr.created_at
        FROM presupuestos pr
        LEFT JOIN pacientes p ON pr.paciente_id = p.id
        WHERE DATE(pr.created_at, '-4 hours') BETWEEN ? AND ?
          ${sedeClausePres}`
      )
      .bind(periodo.desde, periodo.hasta, ...sedeBind)
      .all(),
    db
      .prepare(
        `SELECT
          pr.id,
          pr.codigo,
          pr.paciente_id,
          TRIM(COALESCE(p.nombres, '') || ' ' || COALESCE(p.apellidos, '')) AS paciente_nombre,
          COALESCE(p.cedula, '') AS paciente_cedula,
          COALESCE(p.telefono, '') AS paciente_telefono,
          COALESCE(pr.procedimiento, 'Tratamiento Odontológico') AS procedimiento,
          COALESCE(pr.sede_id, 'victoria') AS sede_id,
          COALESCE(pr.monto_total_usd, 0) AS monto_total_usd,
          COALESCE(pr.monto_abonado_usd, 0) AS monto_abonado_usd,
          COALESCE(pr.estado, 'en_espera') AS estado,
          DATE(pr.created_at, '-4 hours') AS fecha_ymd,
          pr.created_at
        FROM presupuestos pr
        LEFT JOIN pacientes p ON pr.paciente_id = p.id
        WHERE pr.estado IN ('en_espera', 'aprobado_parcial')
          AND (COALESCE(pr.monto_total_usd, 0) - COALESCE(pr.monto_abonado_usd, 0)) > 0.01
          ${sedeClausePres}
        ORDER BY (COALESCE(pr.monto_total_usd, 0) - COALESCE(pr.monto_abonado_usd, 0)) DESC
        LIMIT 40`
      )
      .bind(...sedeBind)
      .all(),
    db
      .prepare(
        `SELECT
          COALESCE(o.nombres, 'Odontólogo Staff') AS odontologo_nombre,
          COALESCE(tr.costo_total_usd, 0) AS costo_total_usd,
          COALESCE(tr.monto_honorario_usd, 0) AS monto_honorario_usd,
          COALESCE(tr.estado_pago_honorario, 'pendiente') AS estado_pago_honorario,
          COALESCE(tr.sede_id, 'victoria') AS sede_id,
          substr(tr.fecha_realizacion, 1, 10) AS fecha_ymd
        FROM registro_tratamientos_realizados tr
        LEFT JOIN staff_odontologos o ON tr.odontologo_id = o.id
        WHERE substr(tr.fecha_realizacion, 1, 10) BETWEEN ? AND ?
          ${sedeClauseHon}`
      )
      .bind(periodo.desde, periodo.hasta, ...sedeBind)
      .all(),
    db
      .prepare(
        `SELECT COUNT(*) AS total
        FROM cierres_diarios cd
        WHERE substr(cd.fecha, 1, 10) BETWEEN ? AND ?
          ${sedeClauseCierre}`
      )
      .bind(periodo.desde, periodo.hasta, ...sedeBind)
      .first(),
  ]);

  const tasaBcv = Number(tasaInfo?.tasa || 0) || 1;
  const sedesRows = (sedesRes?.results || []) as Array<{ id: string; total_boxes: number }>;
  const boxesActivos =
    sede === 'ambas'
      ? sedesRows.reduce((acc, s) => acc + Math.max(1, Number(s.total_boxes || 1)), 0) || 3
      : Number(sedesRows.find((s) => s.id === sede)?.total_boxes || (sede === 'tovar' ? 1 : 2));

  const mapPago = (r: any): RawPagoRow => ({
    montoUsd: Number(r.monto_usd || 0),
    montoBs: Number(r.monto_bs || 0),
    metodo: String(r.metodo || 'pago_movil'),
    sedeId: String(r.sede_id || 'victoria'),
    pacienteId: String(r.paciente_id || ''),
    odontologoNombre: String(r.odontologo_nombre || 'Odontólogo Staff'),
    fechaYmd: String(r.fecha_ymd || ''),
  });
  const allPagos = ((pagosRes?.results || []) as any[]).map(mapPago);
  const pagosActual = allPagos.filter((p) => p.fechaYmd >= periodo.desde && p.fechaYmd <= periodo.hasta);
  const pagosPrevio = allPagos.filter((p) => p.fechaYmd >= periodo.prevDesde && p.fechaYmd <= periodo.prevHasta);

  const mapEgreso = (r: any): RawEgresoRow => ({
    montoUsd: Number(r.monto_usd || 0),
    montoBs: Number(r.monto_bs || 0),
    clasificacion: String(r.clasificacion || 'variable'),
    sedeId: String(r.sede_id || 'victoria'),
    ivaMontoBs: Number(r.iva_monto_bs || 0),
    retencionIslrBs: Number(r.retencion_islr_bs || 0),
    estadoConciliacion: String(r.estado_conciliacion || 'pendiente_revision'),
    fechaYmd: String(r.fecha_ymd || ''),
  });
  const allEgresos = ((egresosRes?.results || []) as any[]).map(mapEgreso);
  const egresosActual = allEgresos.filter((e) => e.fechaYmd >= periodo.desde && e.fechaYmd <= periodo.hasta);
  const egresosPrevio = allEgresos.filter((e) => e.fechaYmd >= periodo.prevDesde && e.fechaYmd <= periodo.prevHasta);

  const mapCita = (r: any): RawCitaRow => ({
    sedeId: String(r.sede_id || 'victoria'),
    doctorNombre: String(r.doctor_nombre || 'Odontólogo Staff'),
    estado: String(r.estado || 'pendiente'),
    esUrgencia: Boolean(r.es_urgencia),
    fechaYmd: String(r.fecha_ymd || ''),
  });
  const allCitas = ((citasRes?.results || []) as any[]).map(mapCita);
  const citasActual = allCitas.filter((ct) => ct.fechaYmd >= periodo.desde && ct.fechaYmd <= periodo.hasta);
  const citasPrevio = allCitas.filter((ct) => ct.fechaYmd >= periodo.prevDesde && ct.fechaYmd <= periodo.prevHasta);

  const mapPres = (r: any): RawPresupuestoRow => ({
    id: String(r.id),
    codigo: String(r.codigo || ''),
    pacienteId: String(r.paciente_id || ''),
    pacienteNombre: String(r.paciente_nombre || 'Paciente'),
    pacienteCedula: String(r.paciente_cedula || ''),
    pacienteTelefono: String(r.paciente_telefono || ''),
    procedimiento: String(r.procedimiento || 'Tratamiento Odontológico'),
    sedeId: (r.sede_id === 'tovar' ? 'tovar' : 'victoria') as SedeId,
    montoTotalUsd: Number(r.monto_total_usd || 0),
    montoAbonadoUsd: Number(r.monto_abonado_usd || 0),
    estado: String(r.estado || 'en_espera'),
    fechaYmd: String(r.fecha_ymd || ''),
    createdAt: String(r.created_at || ''),
  });

  const presupuestosActual = ((presupuestosPeriodoRes?.results || []) as any[]).map(mapPres);
  const presupuestosCarteraActiva = ((carteraActivaRes?.results || []) as any[]).map(mapPres);

  const honorariosActual: RawHonorarioRow[] = ((honorariosRes?.results || []) as any[]).map((r: any) => ({
    odontologoNombre: String(r.odontologo_nombre || 'Odontólogo Staff'),
    costoTotalUsd: Number(r.costo_total_usd || 0),
    montoHonorarioUsd: Number(r.monto_honorario_usd || 0),
    estadoPagoHonorario: String(r.estado_pago_honorario || 'pendiente'),
    sedeId: String(r.sede_id || 'victoria'),
    fechaYmd: String(r.fecha_ymd || ''),
  }));

  const cierresCountActual = Number(cierresRes?.total || 0);
  const generadoUtc = new Date().toISOString();
  const hashIntegridad = await computeServerSha256(
    `${sede}|${periodo.desde}|${periodo.hasta}|${pagosActual.length}|${egresosActual.length}|${citasActual.length}|${generadoUtc}`
  );

  return {
    hoyVe,
    report: buildClinicExecutiveReport({
      sede,
      periodo,
      tasaBcv,
      boxesActivos,
      generadoUtc,
      hashIntegridad,
      pagosActual,
      pagosPrevio,
      egresosActual,
      egresosPrevio,
      citasActual,
      citasPrevio,
      presupuestosActual,
      presupuestosCarteraActiva,
      honorariosActual,
      cierresCountActual,
      inventarioTotal,
      inventarioAlertaCount,
      laboratoriosTotal,
      laboratoriosPendientesCount,
    }),
  };
}

app.get('/api/informes/completo', async (c) => {
  const user = c.get('authUser');
  const canReadInformes = Boolean(
    user &&
      (isAdminRole(user) ||
        user.permisosModulos.includes('data') ||
        user.permisosModulos.includes('cobros'))
  );
  if (!canReadInformes) {
    return c.json({ success: false, error: 'Permisos insuficientes para consultar informes gerenciales.' }, 403);
  }

  const { report } = await computeClinicReportFromD1(c.env, {
    sedeRaw: c.req.query('sede') || 'ambas',
    periodoRaw: c.req.query('periodo'),
    desdeRaw: c.req.query('desde'),
    hastaRaw: c.req.query('hasta'),
    invTotal: parseInt(c.req.query('invTotal') || '0', 10),
    invAlerta: parseInt(c.req.query('invAlerta') || '0', 10),
    labTotal: parseInt(c.req.query('labTotal') || '0', 10),
    labPend: parseInt(c.req.query('labPend') || '0', 10),
  });

  return c.json(report);
});

app.post('/api/informes/analisis-victoria', async (c) => {
  const user = c.get('authUser');
  const canAnalyze = Boolean(
    user &&
      (isAdminRole(user) ||
        user.permisosModulos.includes('data') ||
        user.permisosModulos.includes('cobros'))
  );
  if (!canAnalyze) {
    return c.json({ success: false, error: 'Permisos insuficientes para solicitar análisis con VictorIA.' }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
  const { hoyVe, report } = await computeClinicReportFromD1(c.env, {
    sedeRaw: String(body.sede || 'ambas'),
    periodoRaw: body.periodo ? String(body.periodo) : undefined,
    desdeRaw: body.desde ? String(body.desde) : undefined,
    hastaRaw: body.hasta ? String(body.hasta) : undefined,
    invTotal: Number(body.invTotal || 0),
    invAlerta: Number(body.invAlerta || 0),
    labTotal: Number(body.labTotal || 0),
    labPend: Number(body.labPend || 0),
  });

  const vCfg = await getVictoriaRuntimeConfig(c.env.CACHE);
  if (!vCfg.enabled || !vCfg.analystEnabled) {
    return c.json({
      success: true,
      diagnostico: {
        ...report.diagnosticoBase,
        fuente: 'determinista',
        modelo: 'motor-determinista-d1 (VictorIA pausada en Admin)',
        generadoEn: new Date().toISOString(),
      },
      cached: false,
      pausedByAdmin: true,
    });
  }

  const result = await generateVictoriaExecutiveAnalysis({
    env: c.env,
    report,
    hoyVeIso: hoyVe,
    forceRefresh: Boolean(body.forceRefresh),
    maxDailyReports: vCfg.maxDailyReportAi,
  });

  return c.json({
    success: true,
    diagnostico: result.diagnostico,
    cached: result.cached,
    quotaExceeded: Boolean(result.quotaExceeded),
  });
});

// Chat Web Público de VictorIA (Enrutador Híbrido Nivel 0 D1 -> Nivel 1 Workers AI + Rate Limit KV)
app.post('/api/public/victoria/chat', async (c) => {
  const db = c.env.DB;
  const cache = c.env.CACHE;
  const vCfg = await getVictoriaRuntimeConfig(cache);
  if (!vCfg.enabled || !vCfg.webChatEnabled) {
    return c.json({
      success: true,
      reply:
        'VictorIA se encuentra temporalmente en mantenimiento administrativo. Para atención inmediata, comunícate directamente con recepción por WhatsApp o agenda desde el portal oficial.',
      intent: 'general',
      level: 'nivel_3_determinista',
      modelUsed: 'pausada-por-admin',
      requiresHuman: true,
    });
  }

  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';

  // Rate limit suave por IP (25 mensajes cada 5 min) para proteger cuota gratuita
  if (cache) {
    try {
      const rlKey = `rl:victoria_web:${ip}`;
      const cur = parseInt((await cache.get(rlKey)) || '0', 10) || 0;
      if (cur >= 25) {
        return c.json(
          {
            success: false,
            error: 'Has alcanzado el límite temporal de consultas. Escríbenos por WhatsApp para atención inmediata.',
          },
          429
        );
      }
      await cache.put(rlKey, String(cur + 1), { expirationTtl: 300 });
    } catch {}
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
  const message = String(body.message || '').trim();
  if (!message) {
    return c.json({ success: false, error: 'Escribe un mensaje para VictorIA.' }, 400);
  }
  if (message.length > 500) {
    return c.json({ success: false, error: 'Tu mensaje es muy largo (máximo 500 caracteres).' }, 400);
  }

  const sedeId: SedeId = body.sedeId === 'tovar' ? 'tovar' : 'victoria';
  const sessionIdRaw = String(body.sessionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const sessionId = sessionIdRaw || `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // Rate limit adicional por sesión (15 mensajes cada 5 min) para frenar abuso con rotación de IP
  if (cache && sessionIdRaw) {
    try {
      const sKey = `rl:victoria_sess:${sessionIdRaw}`;
      const sCur = parseInt((await cache.get(sKey)) || '0', 10) || 0;
      if (sCur >= 15) {
        return c.json(
          {
            success: false,
            error: 'Has enviado muchos mensajes en esta sesión. Espera unos minutos o escríbenos por WhatsApp.',
          },
          429
        );
      }
      await cache.put(sKey, String(sCur + 1), { expirationTtl: 300 });
    } catch {}
  }

  const clinicContext = await loadVictoriaClinicContextFromD1(c.env, sedeId);
  const traceId = `VIC-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  const hoyVe = getFechaHoyVenezuelaIso();
  const reply = await handleVictoriaPatientChat({
    env: c.env,
    message,
    history: Array.isArray(body.history) ? body.history : [],
    hoyVeIso: hoyVe,
    maxDailyChat: vCfg.maxDailyChatAi,
    sessionId,
    canal: 'web',
    customGuidelines: vCfg.customGuidelines,
    botName: vCfg.botName,
    personaTone: vCfg.personaTone,
    context: clinicContext,
  });

  // Registro resumido no-PHI (con pregunta redactada sin PII) para métricas y auditoría IA
  const preguntaRedactada = redactPiiForChatHistory(message);
  const blockedSecurity = reply.modelUsed === 'guardia-seguridad-prompt' ? 1 : 0;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS victoria_conversaciones (
          id TEXT PRIMARY KEY,
          canal TEXT NOT NULL,
          sede_id TEXT NOT NULL,
          intencion TEXT NOT NULL,
          nivel_resolucion TEXT NOT NULL,
          modelo_usado TEXT NOT NULL,
          requiere_humano INTEGER DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      )
      .run();
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN session_id TEXT`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN turn_index INTEGER DEFAULT 1`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN used_context INTEGER DEFAULT 0`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN is_repeat_fallback INTEGER DEFAULT 0`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN feedback INTEGER DEFAULT 0`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN pregunta_redactada TEXT`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN blocked_security INTEGER DEFAULT 0`).run(); } catch {}

    await db
      .prepare(
        `INSERT INTO victoria_conversaciones (
          id, canal, sede_id, intencion, nivel_resolucion, modelo_usado, requiere_humano,
          session_id, turn_index, used_context, is_repeat_fallback, feedback, pregunta_redactada, blocked_security
        ) VALUES (?, 'web', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .bind(
        traceId,
        sedeId,
        reply.intent,
        reply.level,
        reply.modelUsed,
        reply.requiresHuman ? 1 : 0,
        sessionId,
        reply.turnIndex || 1,
        reply.usedContext ? 1 : 0,
        reply.isRepeatFallback ? 1 : 0,
        preguntaRedactada,
        blockedSecurity
      )
      .run();
  } catch {}

  return c.json({ success: true, traceId, ...reply });
});

// Feedback rápido 👍 / 👎 sobre una respuesta de VictorIA (sin PII, 1 voto por traza, rate-limited)
app.post('/api/public/victoria/feedback', async (c) => {
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'local';
  if (c.env.CACHE) {
    try {
      const rlKey = `rl:victoria_fb:${ip}`;
      const cur = parseInt((await c.env.CACHE.get(rlKey)) || '0', 10) || 0;
      if (cur >= 20) {
        return c.json({ ok: false, error: 'Demasiados votos en pocos minutos.' }, 429);
      }
      await c.env.CACHE.put(rlKey, String(cur + 1), { expirationTtl: 300 });
    } catch {}
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
  const traceId = String(body.traceId || '').trim();
  const feedback = body.feedback === 1 || body.feedback === -1 ? body.feedback : 0;
  if (!/^VIC-\d{10,16}-[A-Z0-9]{4,8}$/.test(traceId) || feedback === 0) {
    return c.json({ ok: false, error: 'Parámetros de feedback inválidos.' }, 400);
  }
  try {
    await c.env.DB.prepare(
      `UPDATE victoria_conversaciones SET feedback = ? WHERE id = ? AND COALESCE(feedback, 0) = 0`
    )
      .bind(feedback, traceId)
      .run();
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false, error: 'No se pudo registrar feedback.' }, 500);
  }
});

// Helper compartido para construir contexto clínico vivo de VictorIA desde D1
// Fuente de la verdad: `configuraciones_sedes`, `catalogo_tratamientos` y `staff_odontologos` (Data)
async function loadVictoriaClinicContextFromD1(env: Bindings, sedeId: SedeId) {
  const db = env.DB;
  const cache = env.CACHE;
  await ensureControlDataTables(db);
  const [tasaInfo, configSedesRes, legacySedesRes, docsRes, tratsRes]: any = await Promise.all([
    getOrFetchBcvRate(db, cache, false),
    db
      .prepare(
        `SELECT id, nombre, direccion, telefono, whatsapp, horario_apertura, horario_cierre, dias_atencion, google_maps_url, instagram_url
         FROM configuraciones_sedes ORDER BY id ASC`
      )
      .all()
      .catch(() => ({ results: [] })),
    db.prepare(`SELECT id, nombre, direccion, telefono FROM sedes ORDER BY id ASC`).all().catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT nombres, especialidad, sede_id, estado, dias_victoria, dias_tovar
         FROM staff_odontologos WHERE estado IN ('activo', 'en_guardia') ORDER BY nombres ASC LIMIT 16`
      )
      .all()
      .catch(() => ({ results: [] })),
    db
      .prepare(`SELECT nombre, categoria, costo_usd FROM catalogo_tratamientos WHERE activo = 1 ORDER BY costo_usd ASC LIMIT 40`)
      .all()
      .catch(() => ({ results: [] })),
  ]);

  const rawSedes =
    Array.isArray(configSedesRes?.results) && configSedesRes.results.length > 0
      ? configSedesRes.results
      : legacySedesRes?.results || [];

  const sedesList = (rawSedes as any[]).map((s) => ({
    id: String(s.id || ''),
    nombre: String(s.nombre || ''),
    direccion: String(s.direccion || ''),
    telefono: String(s.whatsapp || s.telefono || ''),
    telefonoFijo: String(s.telefono || ''),
    horario:
      s.horario_apertura && s.horario_cierre
        ? `${s.horario_apertura} a ${s.horario_cierre}${s.dias_atencion ? ` (${s.dias_atencion})` : ''}`
        : String(s.dias_atencion || 'Lunes a Sábado Previa Cita'),
  }));
  const sedeRow = sedesList.find((s) => s.id === sedeId) || sedesList[0];

  const staffDetalle = ((docsRes?.results || []) as any[]).map((d) => ({
    nombres: String(d.nombres || ''),
    especialidad: String(d.especialidad || ''),
    sedeId: String(d.sede_id || 'ambas'),
    diasVictoria: String(d.dias_victoria || ''),
    diasTovar: String(d.dias_tovar || ''),
  })).filter((d) => d.nombres);

  return {
    sedeNombre: sedeRow?.nombre || 'OdontoSalud La Victoria & Colonia Tovar',
    sedeDireccion: sedeRow?.direccion || 'Centro Comercial Marquez del Toro, La Victoria, Aragua',
    sedeTelefono: sedeRow?.telefono || '+58 412-8365687',
    sedesInfo: sedesList,
    tasaBcv: Number(tasaInfo?.tasa || 0) || 1,
    odontologosNombres: staffDetalle.map((d) => d.nombres),
    staffDetalle,
    tratamientosDestacados: ((tratsRes?.results || []) as any[]).map((t) => ({
      nombre: String(t.nombre || ''),
      categoria: String(t.categoria || ''),
      costoUsd: Number(t.costo_usd || 0),
    })),
  };
}

async function logVictoriaChannelEvent(
  db: D1Database,
  canal: 'telegram' | 'whatsapp',
  sedeId: string,
  intencion: string,
  nivel: string,
  modelo: string,
  requiereHumano: boolean,
  extra?: {
    sessionId?: string;
    turnIndex?: number;
    usedContext?: boolean;
    isRepeatFallback?: boolean;
    preguntaRedactada?: string;
    blockedSecurity?: boolean;
  }
) {
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS victoria_conversaciones (
          id TEXT PRIMARY KEY,
          canal TEXT NOT NULL,
          sede_id TEXT NOT NULL,
          intencion TEXT NOT NULL,
          nivel_resolucion TEXT NOT NULL,
          modelo_usado TEXT NOT NULL,
          requiere_humano INTEGER DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO victoria_conversaciones (
          id, canal, sede_id, intencion, nivel_resolucion, modelo_usado, requiere_humano,
          session_id, turn_index, used_context, is_repeat_fallback, feedback, pregunta_redactada, blocked_security
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .bind(
        `VIC-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        canal,
        sedeId,
        intencion,
        nivel,
        modelo,
        requiereHumano ? 1 : 0,
        extra?.sessionId || null,
        extra?.turnIndex || 1,
        extra?.usedContext ? 1 : 0,
        extra?.isRepeatFallback ? 1 : 0,
        extra?.preguntaRedactada || '',
        extra?.blockedSecurity ? 1 : 0
      )
      .run();
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'victoria_log_failed',
        canal,
        error: err instanceof Error ? err.message : String(err),
      })
    );
  }
}

// =========================================================================
// FASE 3A: WEBHOOK TELEGRAM BOT API (SuperAdmin & Staff — $0 Ilimitado)
// =========================================================================
app.post('/api/webhooks/telegram', async (c) => {
  const expectedSecret = c.env.TELEGRAM_WEBHOOK_SECRET || '';
  const providedSecret = c.req.header('x-telegram-bot-api-secret-token') || '';
  if (!expectedSecret || !timingSafeStringEqual(expectedSecret, providedSecret)) {
    return c.json({ ok: false, error: 'Unauthorized Telegram webhook' }, 401);
  }

  const update = (await c.req.json().catch(() => null)) as any;
  const updateId = update?.update_id;
  const msg = update?.message;
  const chatId = msg?.chat?.id;
  const text = typeof msg?.text === 'string' ? msg.text.trim() : '';

  if (!updateId || !chatId || !text) {
    return c.text('OK', 200);
  }

  const processTask = (async () => {
    try {
      const vCfg = await getVictoriaRuntimeConfig(c.env.CACHE);
      if (!vCfg.enabled || !vCfg.telegramEnabled) return;

      const claimed = await claimTelegramUpdateId(c.env.CACHE, updateId, c.env.DB);
      if (!claimed) return;

      if (!isTelegramChatAllowed(chatId, c.env.TELEGRAM_ALLOWED_CHAT_IDS)) {
        await sendTelegramMessage(
          c.env.TELEGRAM_BOT_TOKEN,
          chatId,
          '🔒 Acceso restringido al equipo autorizado de OdontoSalud.'
        );
        return;
      }

      const hoyVe = getFechaHoyVenezuelaIso();
      const clinicContext = await loadVictoriaClinicContextFromD1(c.env, 'victoria');
      const tgSessionId = `tg_${String(chatId)}`;
      let tgChatReply: any = null;
      const replyHtml = await handleTelegramCommand({
        env: c.env,
        text,
        hoyVeIso: hoyVe,
        clinicContext,
        sessionId: tgSessionId,
        maxDailyChat: vCfg.maxDailyChatAi,
        customGuidelines: vCfg.customGuidelines,
        botName: vCfg.botName,
        personaTone: vCfg.personaTone,
        onChatReply: (r) => {
          tgChatReply = r;
        },
        loadReport: async (periodo) => {
          const res = await computeClinicReportFromD1(c.env, { sedeRaw: 'ambas', periodoRaw: periodo });
          return res.report;
        },
      });

      await sendTelegramMessage(c.env.TELEGRAM_BOT_TOKEN, chatId, replyHtml);
      await logVictoriaChannelEvent(
        c.env.DB,
        'telegram',
        'ambas',
        text.startsWith('/') ? text.split(/\s+/)[0] : tgChatReply?.intent || 'consulta_admin',
        tgChatReply?.level || 'telegram_bot',
        tgChatReply?.modelUsed || 'victoria-telegram',
        Boolean(tgChatReply?.requiresHuman),
        {
          sessionId: tgSessionId,
          turnIndex: tgChatReply?.turnIndex || 1,
          usedContext: Boolean(tgChatReply?.usedContext),
          isRepeatFallback: Boolean(tgChatReply?.isRepeatFallback),
          preguntaRedactada: redactPiiForChatHistory(text),
          blockedSecurity: tgChatReply?.modelUsed === 'guardia-seguridad-prompt',
        }
      );
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'tg_webhook_error',
          updateId,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
  })();

  try {
    c.executionCtx.waitUntil(processTask);
  } catch {
    await processTask;
  }

  return c.text('OK', 200);
});

// =========================================================================
// FASE 3B: WEBHOOK META WHATSAPP CLOUD API (Atención 24/7 — fetch nativo)
// =========================================================================
app.get('/api/webhooks/whatsapp', (c) => {
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token') || '';
  const challenge = c.req.query('hub.challenge') || '';
  const expected = c.env.WHATSAPP_VERIFY_TOKEN || '';

  if (mode === 'subscribe' && expected && timingSafeStringEqual(expected, token)) {
    return c.text(challenge, 200);
  }
  return c.text('Forbidden', 403);
});

app.post('/api/webhooks/whatsapp', async (c) => {
  const rawBody = await c.req.text();
  const sigHeader = c.req.header('x-hub-signature-256');
  const sigValid = await verifyMetaWebhookSignature(rawBody, sigHeader, c.env.WHATSAPP_APP_SECRET);
  if (!sigValid) {
    return c.text('Invalid signature', 403);
  }

  let payload: any = null;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return c.text('OK', 200);
  }

  const processTask = (async () => {
    const vCfg = await getVictoriaRuntimeConfig(c.env.CACHE);
    if (!vCfg.enabled || !vCfg.whatsappEnabled) return;

    const entries = Array.isArray(payload?.entry) ? payload.entry : [];
    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const messages = Array.isArray(change?.value?.messages) ? change.value.messages : [];
        for (const incoming of messages) {
          if (incoming?.type !== 'text') continue;
          const fromPhone = String(incoming?.from || '').trim();
          const bodyText = String(incoming?.text?.body || '').trim();
          if (!fromPhone || !bodyText) continue;

          // Lock anti-ráfaga 15s en KV (regla whatsapp-hono-expert)
          const lock = await acquireWhatsAppBurstLock(c.env.CACHE, fromPhone, bodyText);
          if (!lock.acquired) continue;

          const sedeDetectada: SedeId = /tovar|colonia/i.test(lock.combinedText) ? 'tovar' : 'victoria';
          const clinicContext = await loadVictoriaClinicContextFromD1(c.env, sedeDetectada);
          const hoyVe = getFechaHoyVenezuelaIso();
          const waSessionId = `wa_${fromPhone.replace(/[^0-9]/g, '').slice(-15)}`;
          const reply = await handleVictoriaPatientChat({
            env: c.env,
            message: lock.combinedText,
            hoyVeIso: hoyVe,
            maxDailyChat: vCfg.maxDailyChatAi,
            sessionId: waSessionId,
            canal: 'whatsapp',
            customGuidelines: vCfg.customGuidelines,
            botName: vCfg.botName,
            personaTone: vCfg.personaTone,
            context: clinicContext,
          });

          await sendWhatsAppTextMessage({
            accessToken: c.env.WHATSAPP_ACCESS_TOKEN,
            phoneNumberId: c.env.WHATSAPP_PHONE_NUMBER_ID,
            to: fromPhone,
            text: reply.reply,
          });

          await logVictoriaChannelEvent(
            c.env.DB,
            'whatsapp',
            sedeDetectada,
            reply.intent,
            reply.level,
            reply.modelUsed,
            reply.requiresHuman,
            {
              sessionId: waSessionId,
              turnIndex: reply.turnIndex || 1,
              usedContext: Boolean(reply.usedContext),
              isRepeatFallback: Boolean(reply.isRepeatFallback),
              preguntaRedactada: redactPiiForChatHistory(lock.combinedText),
              blockedSecurity: reply.modelUsed === 'guardia-seguridad-prompt',
            }
          );
        }
      }
    }
  })();

  try {
    c.executionCtx.waitUntil(processTask);
  } catch {
    await processTask;
  }

  // Respuesta HTTP 200 inmediata obligatoria para Meta
  return c.text('OK', 200);
});

// =========================================================================
// TABLERO DE CONTROL DE VICTORIA IA (ADMIN): ESTADO, CONFIGURACIÓN & PING
// =========================================================================
app.get('/api/victoria/status', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;

  const hoyVe = getFechaHoyVenezuelaIso();
  const cache = c.env.CACHE;
  const db = c.env.DB;

  const [config, chatQuotaRaw, informesQuotaRaw, d1QuotaRows] = await Promise.all([
    getVictoriaRuntimeConfig(cache),
    cache ? cache.get(`victoria_quota:chat:${hoyVe}`).catch(() => null) : Promise.resolve(null),
    cache ? cache.get(`victoria_quota:informes:${hoyVe}`).catch(() => null) : Promise.resolve(null),
    db
      .prepare(`SELECT bucket, count FROM victoria_daily_quotas WHERE fecha_ve = ?`)
      .bind(hoyVe)
      .all()
      .then((r) => (r?.results || []) as Array<{ bucket: string; count: number }>)
      .catch(() => [] as Array<{ bucket: string; count: number }>),
  ]);

  const d1ChatRow = d1QuotaRows.find((r) => r.bucket === 'chat');
  const d1InfRow = d1QuotaRows.find((r) => r.bucket === 'informes');
  const chatUsado = d1ChatRow ? Number(d1ChatRow.count || 0) : parseInt(chatQuotaRaw || '0', 10) || 0;
  const informesUsado = d1InfRow ? Number(d1InfRow.count || 0) : parseInt(informesQuotaRaw || '0', 10) || 0;
  // Estimado conservador: ~26 Neurons por chat 8B + ~135 Neurons por informe 70B
  const neuronsEstimadosHoy = chatUsado * 26 + informesUsado * 135;

  let totalConversaciones = 0;
  let conversacionesHoy = 0;
  let escalamientos = 0;
  let nivel0Count = 0;
  let conContextoCount = 0;
  let repeatFallbackCount = 0;
  let turnosPromedioSesion = 0;
  let totalFeedback = 0;
  let feedbackPositivo = 0;
  const porCanal = { web: 0, telegram: 0, whatsapp: 0 };
  let topIntenciones: Array<{ intencion: string; total: number }> = [];
  let ultimasInteracciones: Array<{
    id: string;
    canal: string;
    sedeId: string;
    intencion: string;
    nivel: string;
    modelo: string;
    requiereHumano: boolean;
    usedContext?: boolean;
    isRepeatFallback?: boolean;
    turnIndex?: number;
    feedback?: number;
    preguntaRedactada?: string;
    blockedSecurity?: boolean;
    createdAt: string;
  }> = [];
  const serieDiaria7d: Array<{
    fecha: string;
    label: string;
    total: number;
    conMemoria: number;
    alertas: number;
  }> = [];

  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS victoria_conversaciones (
          id TEXT PRIMARY KEY,
          canal TEXT NOT NULL,
          sede_id TEXT NOT NULL,
          intencion TEXT NOT NULL,
          nivel_resolucion TEXT NOT NULL,
          modelo_usado TEXT NOT NULL,
          requiere_humano INTEGER DEFAULT 0,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
      )
      .run();
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN session_id TEXT`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN turn_index INTEGER DEFAULT 1`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN used_context INTEGER DEFAULT 0`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN is_repeat_fallback INTEGER DEFAULT 0`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN feedback INTEGER DEFAULT 0`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN pregunta_redactada TEXT`).run(); } catch {}
    try { await db.prepare(`ALTER TABLE victoria_conversaciones ADD COLUMN blocked_security INTEGER DEFAULT 0`).run(); } catch {}

    const baseDate = new Date(`${hoyVe}T12:00:00Z`);
    const desde7dDate = new Date(baseDate);
    desde7dDate.setUTCDate(desde7dDate.getUTCDate() - 6);
    const desde7d = desde7dDate.toISOString().slice(0, 10);

    const [aggRow, canalRes, intRes, recentRes, dailyRes]: any = await Promise.all([
      db
        .prepare(
          `SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN DATE(created_at, '-4 hours') = ? THEN 1 ELSE 0 END) AS hoy,
            SUM(CASE WHEN requiere_humano = 1 THEN 1 ELSE 0 END) AS escalados,
            SUM(CASE WHEN nivel_resolucion = 'nivel_0_d1' THEN 1 ELSE 0 END) AS nivel0,
            SUM(CASE WHEN COALESCE(used_context, 0) = 1 THEN 1 ELSE 0 END) AS con_contexto,
            SUM(CASE WHEN COALESCE(is_repeat_fallback, 0) = 1 THEN 1 ELSE 0 END) AS repeat_fb,
            COUNT(DISTINCT NULLIF(session_id, '')) AS sesiones_unicas,
            SUM(CASE WHEN COALESCE(feedback, 0) != 0 THEN 1 ELSE 0 END) AS total_fb,
            SUM(CASE WHEN COALESCE(feedback, 0) = 1 THEN 1 ELSE 0 END) AS fb_pos
          FROM victoria_conversaciones`
        )
        .bind(hoyVe)
        .first(),
      db
        .prepare(`SELECT canal, COUNT(*) AS total FROM victoria_conversaciones GROUP BY canal`)
        .all(),
      db
        .prepare(
          `SELECT intencion, COUNT(*) AS total
          FROM victoria_conversaciones
          GROUP BY intencion
          ORDER BY total DESC
          LIMIT 6`
        )
        .all(),
      db
        .prepare(
          `SELECT id, canal, sede_id, intencion, nivel_resolucion, modelo_usado, requiere_humano,
                  COALESCE(used_context, 0) AS used_context,
                  COALESCE(is_repeat_fallback, 0) AS is_repeat_fallback,
                  COALESCE(turn_index, 1) AS turn_index,
                  COALESCE(feedback, 0) AS feedback,
                  COALESCE(pregunta_redactada, '') AS pregunta_redactada,
                  COALESCE(blocked_security, 0) AS blocked_security,
                  created_at
          FROM victoria_conversaciones
          ORDER BY created_at DESC
          LIMIT 6`
        )
        .all(),
      db
        .prepare(
          `SELECT
            DATE(created_at, '-4 hours') AS dia,
            COUNT(*) AS total,
            SUM(CASE WHEN COALESCE(used_context, 0) = 1 THEN 1 ELSE 0 END) AS con_memoria,
            SUM(CASE WHEN COALESCE(feedback, 0) = -1 OR COALESCE(is_repeat_fallback, 0) = 1 OR COALESCE(blocked_security, 0) = 1 THEN 1 ELSE 0 END) AS alertas
          FROM victoria_conversaciones
          WHERE DATE(created_at, '-4 hours') >= ?
          GROUP BY dia
          ORDER BY dia ASC`
        )
        .bind(desde7d)
        .all(),
    ]);

    const dailyMap = new Map<string, { total: number; conMemoria: number; alertas: number }>();
    for (const r of (dailyRes?.results || []) as any[]) {
      dailyMap.set(String(r.dia || ''), {
        total: Number(r.total || 0),
        conMemoria: Number(r.con_memoria || 0),
        alertas: Number(r.alertas || 0),
      });
    }
    const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(baseDate);
      d.setUTCDate(d.getUTCDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const found = dailyMap.get(iso) || { total: 0, conMemoria: 0, alertas: 0 };
      serieDiaria7d.push({
        fecha: iso,
        label: i === 0 ? 'Hoy' : dayNames[d.getUTCDay()],
        total: found.total,
        conMemoria: found.conMemoria,
        alertas: found.alertas,
      });
    }

    totalConversaciones = Number(aggRow?.total || 0);
    conversacionesHoy = Number(aggRow?.hoy || 0);
    escalamientos = Number(aggRow?.escalados || 0);
    nivel0Count = Number(aggRow?.nivel0 || 0);
    conContextoCount = Number(aggRow?.con_contexto || 0);
    repeatFallbackCount = Number(aggRow?.repeat_fb || 0);
    const sesionesUnicas = Number(aggRow?.sesiones_unicas || 0);
    turnosPromedioSesion =
      sesionesUnicas > 0 ? Number((totalConversaciones / sesionesUnicas).toFixed(1)) : totalConversaciones > 0 ? 1 : 0;
    totalFeedback = Number(aggRow?.total_fb || 0);
    feedbackPositivo = Number(aggRow?.fb_pos || 0);

    for (const row of (canalRes?.results || []) as any[]) {
      const k = String(row.canal || '');
      if (k === 'web' || k === 'telegram' || k === 'whatsapp') {
        porCanal[k] = Number(row.total || 0);
      }
    }

    topIntenciones = ((intRes?.results || []) as any[]).map((r) => ({
      intencion: String(r.intencion || 'general'),
      total: Number(r.total || 0),
    }));

    ultimasInteracciones = ((recentRes?.results || []) as any[]).map((r) => ({
      id: String(r.id),
      canal: String(r.canal || 'web'),
      sedeId: String(r.sede_id || 'victoria'),
      intencion: String(r.intencion || 'general'),
      nivel: String(r.nivel_resolucion || 'nivel_0_d1'),
      modelo: String(r.modelo_usado || 'd1'),
      requiereHumano: Boolean(r.requiere_humano),
      usedContext: Boolean(r.used_context),
      isRepeatFallback: Boolean(r.is_repeat_fallback),
      turnIndex: Number(r.turn_index || 1),
      feedback: Number(r.feedback || 0),
      preguntaRedactada: String(r.pregunta_redactada || ''),
      blockedSecurity: Boolean(r.blocked_security),
      createdAt: String(r.created_at || ''),
    }));
  } catch {}

  const tasaEscalamientoPct =
    totalConversaciones > 0 ? Number(((escalamientos / totalConversaciones) * 100).toFixed(1)) : 0;
  const tasaAutoservicioPct =
    totalConversaciones > 0 ? Number((100 - tasaEscalamientoPct).toFixed(1)) : 100;
  const resolucionNivel0Pct =
    totalConversaciones > 0 ? Number(((nivel0Count / totalConversaciones) * 100).toFixed(1)) : 100;
  const continuidadMemoriaPct =
    totalConversaciones > 0 ? Number(((conContextoCount / totalConversaciones) * 100).toFixed(1)) : 0;
  const tasaRepeticionFallbackPct =
    totalConversaciones > 0 ? Number(((repeatFallbackCount / totalConversaciones) * 100).toFixed(1)) : 0;
  const satisfaccionPositivaPct =
    totalFeedback > 0 ? Number(((feedbackPositivo / totalFeedback) * 100).toFixed(1)) : 0;

  return c.json({
    ok: true,
    fechaVe: hoyVe,
    config,
    canales: {
      webChat: true,
      workersAi: Boolean(c.env.AI && typeof c.env.AI.run === 'function'),
      telegramBot: Boolean(c.env.TELEGRAM_BOT_TOKEN && c.env.TELEGRAM_WEBHOOK_SECRET),
      whatsappCloudApi: Boolean(
        c.env.WHATSAPP_ACCESS_TOKEN && c.env.WHATSAPP_PHONE_NUMBER_ID && c.env.WHATSAPP_VERIFY_TOKEN
      ),
      fallbackGemini: Boolean(c.env.GEMINI_API_KEY),
      fallbackGroq: Boolean(c.env.GROQ_API_KEY),
    },
    cuotaDiariaKv: {
      chatUsado,
      chatTope: config.maxDailyChatAi,
      informesUsado,
      informesTope: config.maxDailyReportAi,
      neuronsEstimadosHoy,
      neuronsLimiteGratis: 10000,
    },
    efectividad: {
      totalConversaciones,
      conversacionesHoy,
      tasaAutoservicioPct,
      tasaEscalamientoPct,
      resolucionNivel0Pct,
      continuidadMemoriaPct,
      tasaRepeticionFallbackPct,
      turnosPromedioSesion,
      satisfaccionPositivaPct,
      totalFeedback,
      porCanal,
      topIntenciones,
      ultimasInteracciones,
      serieDiaria7d,
    },
  });
});

// Auditoría IA de conversaciones anonimizadas (últimos 7 días) para auto-ajuste asistido
app.post('/api/victoria/audit-chats', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;

  const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
  const forceRefresh = Boolean(body.forceRefresh);
  const hoyVe = getFechaHoyVenezuelaIso();
  const baseDate = new Date(`${hoyVe}T12:00:00Z`);
  baseDate.setUTCDate(baseDate.getUTCDate() - 6);
  const desde7d = baseDate.toISOString().slice(0, 10);

  const vCfg = await getVictoriaRuntimeConfig(c.env.CACHE);
  let samples: Array<{
    intencion: string;
    nivel: string;
    feedback: number;
    isRepeatFallback: boolean;
    blockedSecurity: boolean;
    preguntaRedactada: string;
  }> = [];

  try {
    const res: any = await c.env.DB.prepare(
      `SELECT intencion, nivel_resolucion, COALESCE(feedback, 0) AS feedback,
              COALESCE(is_repeat_fallback, 0) AS is_repeat_fallback,
              COALESCE(blocked_security, 0) AS blocked_security,
              COALESCE(pregunta_redactada, '') AS pregunta_redactada
       FROM victoria_conversaciones
       WHERE DATE(created_at, '-4 hours') >= ?
       ORDER BY created_at DESC
       LIMIT 120`
    )
      .bind(desde7d)
      .all();

    samples = ((res?.results || []) as any[]).map((r) => ({
      intencion: String(r.intencion || 'general'),
      nivel: String(r.nivel_resolucion || 'nivel_0_d1'),
      feedback: Number(r.feedback || 0),
      isRepeatFallback: Boolean(r.is_repeat_fallback),
      blockedSecurity: Boolean(r.blocked_security),
      preguntaRedactada: String(r.pregunta_redactada || ''),
    }));
  } catch {}

  const report = await generateVictoriaChatAuditReport({
    env: c.env,
    samples,
    hoyVeIso: hoyVe,
    forceRefresh,
    maxDailyReports: vCfg.maxDailyReportAi,
  });

  return c.json({ ok: true, report });
});

app.put('/api/victoria/config', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;

  const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
  const actor = c.get('authUser')?.nombres || 'SuperAdmin';
  const updated = await saveVictoriaRuntimeConfig(c.env.CACHE, body, actor);

  await registrarAuditoria(c.env.DB, {
    modulo: 'seguridad_forense',
    accion: 'VICTORIA_CONFIG_ACTUALIZADA',
    actor,
    sedeId: 'ambas',
    entidadId: 'victoria-runtime',
    detalle: `VictorIA=${updated.enabled ? 'ON' : 'OFF'} (Web:${updated.webChatEnabled ? 'ON' : 'OFF'}, Analista:${updated.analystEnabled ? 'ON' : 'OFF'}, TG:${updated.telegramEnabled ? 'ON' : 'OFF'}, WA:${updated.whatsappEnabled ? 'ON' : 'OFF'}, Topes:${updated.maxDailyChatAi}/${updated.maxDailyReportAi})`,
  });

  return c.json({ ok: true, config: updated });
});

app.post('/api/victoria/test-ping', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica']);
  if (denied) return denied;

  const t0 = Date.now();
  const clinicContext = await loadVictoriaClinicContextFromD1(c.env, 'victoria');
  const hoyVe = getFechaHoyVenezuelaIso();
  const reply = await handleVictoriaPatientChat({
    env: c.env,
    message: '¿Cuáles son los métodos de pago y la tasa BCV hoy?',
    hoyVeIso: hoyVe,
    context: clinicContext,
  });
  const latencyMs = Math.max(1, Date.now() - t0);

  return c.json({
    ok: true,
    latencyMs,
    level: reply.level,
    modelUsed: reply.modelUsed,
    replyPreview: reply.reply,
  });
});

// =========================================================================
// ANALYTICS: PRODUCTIVIDAD DE HIGIENISTAS / ASISTENTES (desde pagos/presupuestos)
// =========================================================================
app.get('/api/analytics/higienistas-productividad', async (c) => {
  const denied = requireRoles(c, ['superadmin', 'directora_clinica', 'odontologo', 'recepcion']);
  if (denied) return denied;

  const db = c.env.DB;
  await ensureControlDataTables(db);

  const periodoRaw = String(c.req.query('periodo') || 'mes').toLowerCase();
  const periodo =
    periodoRaw === 'hoy' || periodoRaw === 'semana' || periodoRaw === 'mes' || periodoRaw === 'todo'
      ? periodoRaw
      : 'mes';
  const sedeRaw = String(c.req.query('sede') || 'ambas').toLowerCase();
  const sede: InformeSedeFiltro =
    sedeRaw === 'victoria' || sedeRaw === 'tovar' ? sedeRaw : 'ambas';

  const hoyVe = getFechaHoyVenezuelaIso();
  let desde: string | null = null;
  if (periodo === 'hoy') {
    desde = hoyVe;
  } else if (periodo === 'semana') {
    const d = new Date(`${hoyVe}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 6);
    desde = d.toISOString().slice(0, 10);
  } else if (periodo === 'mes') {
    desde = `${hoyVe.slice(0, 7)}-01`;
  }

  const higQuery =
    sede === 'ambas'
      ? db.prepare(
          `SELECT id, nombres, COALESCE(area_especialidad, 'Higienista / Asistente') AS cargo, sede_id, estado
           FROM staff_higienistas ORDER BY nombres ASC`
        )
      : db
          .prepare(
            `SELECT id, nombres, COALESCE(area_especialidad, 'Higienista / Asistente') AS cargo, sede_id, estado
             FROM staff_higienistas WHERE sede_id = ? OR sede_id = 'ambas' ORDER BY nombres ASC`
          )
          .bind(sede);

  const pagosWhere: string[] = [`COALESCE(pg.estado, 'confirmado') != 'anulado'`];
  const pagosParams: string[] = [];
  if (desde) {
    pagosWhere.push(`DATE(pg.fecha_pago, '-4 hours') >= ?`);
    pagosParams.push(desde);
  }
  if (sede !== 'ambas') {
    pagosWhere.push(`COALESCE(pr.sede_id, 'victoria') = ?`);
    pagosParams.push(sede);
  }

  const presWhere: string[] = [`1=1`];
  const presParams: string[] = [];
  if (desde) {
    presWhere.push(`DATE(created_at, '-4 hours') >= ?`);
    presParams.push(desde);
  }
  if (sede !== 'ambas') {
    presWhere.push(`sede_id = ?`);
    presParams.push(sede);
  }

  const [higRes, pagosAggRes, presAggRes]: any = await Promise.all([
    higQuery.all(),
    db
      .prepare(
        `SELECT
          COALESCE(NULLIF(TRIM(pg.higienista_id), ''), NULLIF(TRIM(pr.higienista_id), '')) AS hig_id,
          COALESCE(NULLIF(TRIM(pg.higienista_nombre), ''), NULLIF(TRIM(pr.higienista_nombre), '')) AS hig_nombre,
          COUNT(*) AS cobros_count,
          ROUND(SUM(COALESCE(pg.monto_usd, 0)), 2) AS cobrado_usd,
          ROUND(SUM(COALESCE(pg.monto_bs, 0)), 2) AS cobrado_bs,
          MAX(pg.fecha_pago) AS ultima_actividad
        FROM pagos pg
        LEFT JOIN presupuestos pr ON pg.presupuesto_id = pr.id
        WHERE ${pagosWhere.join(' AND ')}
        GROUP BY hig_id, hig_nombre`
      )
      .bind(...pagosParams)
      .all(),
    db
      .prepare(
        `SELECT
          NULLIF(TRIM(higienista_id), '') AS hig_id,
          COUNT(*) AS presupuestos_count,
          ROUND(SUM(COALESCE(monto_total_usd, 0)), 2) AS presupuestado_usd
        FROM presupuestos
        WHERE ${presWhere.join(' AND ')}
        GROUP BY hig_id`
      )
      .bind(...presParams)
      .all(),
  ]);

  const mapById = new Map<
    string,
    {
      id: string;
      nombres: string;
      cargo: string;
      sedeId: string;
      estado: string;
      cobrosCount: number;
      presupuestosCount: number;
      cobradoUsd: number;
      cobradoBs: number;
      presupuestadoUsd: number;
      ultimaActividad: string | null;
    }
  >();

  for (const h of (higRes?.results || []) as any[]) {
    const id = String(h.id);
    mapById.set(id, {
      id,
      nombres: String(h.nombres || 'Asistente Clínica'),
      cargo: String(h.cargo || 'Higienista / Asistente'),
      sedeId: String(h.sede_id || 'ambas'),
      estado: String(h.estado || 'activo'),
      cobrosCount: 0,
      presupuestosCount: 0,
      cobradoUsd: 0,
      cobradoBs: 0,
      presupuestadoUsd: 0,
      ultimaActividad: null,
    });
  }

  let sinAsignarCobros = 0;
  let sinAsignarUsd = 0;
  let totalCobrosAsignados = 0;
  let totalCobradoUsd = 0;
  let totalCobradoBs = 0;

  for (const row of (pagosAggRes?.results || []) as any[]) {
    const higId = row.hig_id ? String(row.hig_id) : '';
    const count = Number(row.cobros_count || 0);
    const usd = Number(row.cobrado_usd || 0);
    const bs = Number(row.cobrado_bs || 0);
    const last = row.ultima_actividad ? String(row.ultima_actividad) : null;

    if (!higId) {
      sinAsignarCobros += count;
      sinAsignarUsd += usd;
      continue;
    }

    totalCobrosAsignados += count;
    totalCobradoUsd += usd;
    totalCobradoBs += bs;

    const existing = mapById.get(higId);
    if (existing) {
      existing.cobrosCount += count;
      existing.cobradoUsd = Number((existing.cobradoUsd + usd).toFixed(2));
      existing.cobradoBs = Number((existing.cobradoBs + bs).toFixed(2));
      if (last && (!existing.ultimaActividad || last > existing.ultimaActividad)) {
        existing.ultimaActividad = last;
      }
    } else {
      mapById.set(higId, {
        id: higId,
        nombres: String(row.hig_nombre || 'Asistente Registrada'),
        cargo: 'Higienista / Asistente',
        sedeId: sede,
        estado: 'activo',
        cobrosCount: count,
        presupuestosCount: 0,
        cobradoUsd: Number(usd.toFixed(2)),
        cobradoBs: Number(bs.toFixed(2)),
        presupuestadoUsd: 0,
        ultimaActividad: last,
      });
    }
  }

  for (const row of (presAggRes?.results || []) as any[]) {
    const higId = row.hig_id ? String(row.hig_id) : '';
    if (!higId) continue;
    const existing = mapById.get(higId);
    if (existing) {
      existing.presupuestosCount += Number(row.presupuestos_count || 0);
      existing.presupuestadoUsd = Number(
        (existing.presupuestadoUsd + Number(row.presupuestado_usd || 0)).toFixed(2)
      );
    }
  }

  const totalCobrosPeriodo = totalCobrosAsignados + sinAsignarCobros;
  const coberturaEtiquetadoPct =
    totalCobrosPeriodo > 0
      ? Number(((totalCobrosAsignados / totalCobrosPeriodo) * 100).toFixed(1))
      : 0;

  const items = Array.from(mapById.values())
    .map((item) => ({
      ...item,
      participacionPct:
        totalCobradoUsd > 0
          ? Number(((item.cobradoUsd / totalCobradoUsd) * 100).toFixed(1))
          : totalCobrosAsignados > 0
          ? Number(((item.cobrosCount / totalCobrosAsignados) * 100).toFixed(1))
          : 0,
    }))
    .sort((a, b) => b.cobradoUsd - a.cobradoUsd || b.cobrosCount - a.cobrosCount || a.nombres.localeCompare(b.nombres));

  return c.json({
    ok: true,
    periodo,
    sede,
    desde,
    hasta: hoyVe,
    resumen: {
      totalHigienistas: items.length,
      totalCobrosAsignados,
      totalCobradoUsd: Number(totalCobradoUsd.toFixed(2)),
      totalCobradoBs: Number(totalCobradoBs.toFixed(2)),
      sinAsignarCobros,
      sinAsignarUsd: Number(sinAsignarUsd.toFixed(2)),
      coberturaEtiquetadoPct,
    },
    items,
  });
});

// Estado del Respaldo Progresivo Nativo Cron (D1 -> R2) para SuperAdmin
app.get('/api/system/backup-status', async (c) => {
  const denied = requireRoles(c, ['superadmin']);
  if (denied) return denied;

  const status = await getBackupCursorStatus(c.env.CACHE);
  return c.json({
    ok: true,
    encryptionKeyConfigured: Boolean(String(c.env.BACKUP_ENCRYPTION_KEY || '').trim().length >= 16),
    status: status || {
      status: 'idle',
      runDate: getFechaHoyVenezuelaIso(),
      tableIndex: 0,
      offset: 0,
      partNumber: 1,
      tablesProcessed: [],
      rowsExported: 0,
      chunksUploaded: 0,
      updatedAt: new Date().toISOString(),
    },
  });
});

export { app };

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(
      runProgressiveD1BackupToR2(env).catch((err) => {
        console.error(
          JSON.stringify({
            event: 'scheduled_d1_backup_error',
            error: err instanceof Error ? err.message : String(err),
          })
        );
      })
    );
  },
};
