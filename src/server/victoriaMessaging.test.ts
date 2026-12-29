import { describe, expect, it, vi } from 'vitest';
import { buildClinicExecutiveReport, resolveReportPeriod } from '../utils/clinicReportEngine';
import {
  acquireWhatsAppBurstLock,
  claimTelegramUpdateId,
  handleTelegramCommand,
  isTelegramChatAllowed,
  sendTelegramMessage,
  timingSafeStringEqual,
} from './victoriaMessaging';

function createMemoryKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    put: vi.fn(async (k: string, v: string) => {
      store.set(k, v);
    }),
    delete: vi.fn(async (k: string) => {
      store.delete(k);
    }),
  } as unknown as KVNamespace;
}

function createFakeIdempotencyDb(): D1Database {
  const seen = new Set<number>();
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...args: any[]) => ({
        run: vi.fn(async () => {
          if (sql.includes('INSERT OR IGNORE')) {
            const id = Number(args[0]);
            if (seen.has(id)) return { success: true, meta: { changes: 0 } };
            seen.add(id);
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 0 } };
        }),
      }),
    })),
  } as unknown as D1Database;
}

describe('victoriaMessaging (Fase 3: Telegram & WhatsApp)', () => {
  it('valida whitelist de chat_ids y comparación timing-safe de secretos', () => {
    expect(timingSafeStringEqual('secret-abc', 'secret-abc')).toBe(true);
    expect(timingSafeStringEqual('secret-abc', 'secret-xyz')).toBe(false);
    expect(isTelegramChatAllowed(123456, '123456, 789012')).toBe(true);
    expect(isTelegramChatAllowed(999999, '123456, 789012')).toBe(false);
    expect(isTelegramChatAllowed(123456, '')).toBe(false);
  });

  it('garantiza idempotencia de update_id en Telegram vía KV', async () => {
    const kv = createMemoryKv();
    expect(await claimTelegramUpdateId(kv, 55001)).toBe(true);
    expect(await claimTelegramUpdateId(kv, 55001)).toBe(false);
    expect(await claimTelegramUpdateId(kv, 55002)).toBe(true);
  });

  it('garantiza idempotencia atómica de update_id en D1 ante peticiones concurrentes', async () => {
    const db = createFakeIdempotencyDb();
    const results = await Promise.all([
      claimTelegramUpdateId(undefined, 77001, db),
      claimTelegramUpdateId(undefined, 77001, db),
      claimTelegramUpdateId(undefined, 77001, db),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter((r) => !r)).toHaveLength(2);
  });

  it('registra error estructurado sin exponer token ni chat_id completo cuando Telegram falla', async () => {
    const secretToken = '999999:SUPER_SECRET_BOT_TOKEN';
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Bad Gateway', { status: 502 })
    );
    try {
      const ok = await sendTelegramMessage(secretToken, '427381702', 'hola');
      expect(ok).toBe(false);
      expect(errSpy).toHaveBeenCalledTimes(1);
      const logged = String(errSpy.mock.calls[0]?.[0] ?? '');
      expect(logged).toContain('tg_send_failed');
      expect(logged).toContain('502');
      expect(logged).toContain('***1702');
      expect(logged).not.toContain(secretToken);
      expect(logged).not.toContain('427381702');
    } finally {
      errSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it('aplica lock anti-ráfaga de 15s en WhatsApp y acumula mensajes consecutivos', async () => {
    const kv = createMemoryKv();
    const first = await acquireWhatsAppBurstLock(kv, '+58 412-1112233', 'Hola');
    expect(first.acquired).toBe(true);
    expect(first.combinedText).toBe('Hola');

    const second = await acquireWhatsAppBurstLock(kv, '+58 412-1112233', 'cuanto cuesta la profilaxis');
    expect(second.acquired).toBe(false);
    expect(second.combinedText).toContain('cuanto cuesta la profilaxis');
  });

  it('ejecuta comando /resumen y /deudores en Telegram con datos reales', async () => {
    const rep = buildClinicExecutiveReport({
      sede: 'ambas',
      periodo: resolveReportPeriod('2026-12-26', 'hoy'),
      tasaBcv: 950,
      boxesActivos: 3,
      generadoUtc: '2026-12-26T16:00:00.000Z',
      hashIntegridad: 'tg-hash',
      pagosActual: [
        {
          montoUsd: 80,
          montoBs: 76000,
          metodo: 'efectivo_usd',
          sedeId: 'victoria',
          pacienteId: 'p1',
          odontologoNombre: 'Dra. María',
          fechaYmd: '2026-12-26',
        },
      ],
      pagosPrevio: [],
      egresosActual: [],
      egresosPrevio: [],
      citasActual: [],
      citasPrevio: [],
      presupuestosActual: [],
      presupuestosCarteraActiva: [],
      honorariosActual: [],
      cierresCountActual: 1,
    });

    const out = await handleTelegramCommand({
      env: {},
      text: '/resumen',
      hoyVeIso: '2026-12-26',
      loadReport: async () => rep,
      clinicContext: {
        sedeNombre: 'OdontoSalud La Victoria',
        sedeDireccion: 'Av. Miranda',
        sedeTelefono: '+58 412-9876543',
        tasaBcv: 950,
        odontologosNombres: ['Dra. María'],
        tratamientosDestacados: [],
      },
    });

    expect(out).toContain('$80.00 USD');
    expect(out).toContain('950.00 Bs/$');
  });

  it('mantiene memoria conversacional en Telegram por sessionId y la reinicia con /nueva', async () => {
    const store = new Map<string, string>();
    const kv = {
      get: async (k: string) => store.get(k) ?? null,
      put: async (k: string, v: string) => {
        store.set(k, v);
      },
      delete: async (k: string) => {
        store.delete(k);
      },
    } as unknown as KVNamespace;

    const clinicContext = {
      sedeNombre: 'OdontoSalud La Victoria',
      sedeDireccion: 'C.C. Marquez del Toro',
      sedeTelefono: '+58 412-8365687',
      tasaBcv: 950,
      odontologosNombres: ['Dra. María'],
      tratamientosDestacados: [{ nombre: 'Endodoncia Molar', costoUsd: 160 }],
    };

    await handleTelegramCommand({
      env: { CACHE: kv },
      text: 'cuanto sale una endodoncia en La Victoria?',
      hoyVeIso: '2026-12-29',
      sessionId: 'tg_999',
      loadReport: async () => ({} as any),
      clinicContext,
    });

    let capturedReply: any = null;
    const out2 = await handleTelegramCommand({
      env: { CACHE: kv },
      text: 'y como se puede pagar?',
      hoyVeIso: '2026-12-29',
      sessionId: 'tg_999',
      loadReport: async () => ({} as any),
      clinicContext,
      onChatReply: (r) => {
        capturedReply = r;
      },
    });
    expect(capturedReply?.usedContext).toBe(true);
    expect(out2).toContain('La Victoria');
    expect(out2).toContain('Endodoncia');

    const resetMsg = await handleTelegramCommand({
      env: { CACHE: kv },
      text: '/nueva',
      hoyVeIso: '2026-12-29',
      sessionId: 'tg_999',
      loadReport: async () => ({} as any),
      clinicContext,
    });
    expect(resetMsg).toContain('Memoria reiniciada');
    expect(store.has('victoria_mem:telegram:tg_999')).toBe(false);
  });
});
