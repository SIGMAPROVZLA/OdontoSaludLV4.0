import { describe, expect, it, vi } from 'vitest';
import { buildClinicExecutiveReport, resolveReportPeriod } from '../utils/clinicReportEngine';
import {
  buildAnonymizedMetricsForAi,
  consumeVictoriaDailyQuota,
  generateVictoriaExecutiveAnalysis,
  handleVictoriaPatientChat,
} from './victoriaCore';

function createFakeQuotaDb(): D1Database {
  const counts = new Map<string, number>();
  return {
    prepare: vi.fn(() => ({
      bind: (bucket: string, fechaVe: string, limit: number) => ({
        first: vi.fn(async () => {
          const key = `${bucket}:${fechaVe}`;
          const current = counts.get(key) ?? 0;
          if (current >= limit) return null;
          const next = current + 1;
          counts.set(key, next);
          return { count: next };
        }),
      }),
    })),
  } as unknown as D1Database;
}

describe('victoriaCore (Fase 2)', () => {
  const sampleReport = buildClinicExecutiveReport({
    sede: 'ambas',
    periodo: resolveReportPeriod('2026-12-26', 'semana'),
    tasaBcv: 950,
    boxesActivos: 3,
    generadoUtc: '2026-12-26T16:00:00.000Z',
    hashIntegridad: 'hash-test-1234',
    pagosActual: [
      {
        montoUsd: 240,
        montoBs: 228000,
        metodo: 'efectivo_usd',
        sedeId: 'victoria',
        pacienteId: 'pac-1',
        odontologoNombre: 'Dra. María Domínguez',
        fechaYmd: '2026-12-25',
      },
    ],
    pagosPrevio: [],
    egresosActual: [],
    egresosPrevio: [],
    citasActual: [],
    citasPrevio: [],
    presupuestosActual: [],
    presupuestosCarteraActiva: [
      {
        id: 'pre-pii',
        codigo: 'PRE-999',
        pacienteId: 'pac-pii',
        pacienteNombre: 'María Secreta Confidencial',
        pacienteCedula: 'V-99887766',
        pacienteTelefono: '+58 412-9998877',
        procedimiento: 'Endodoncia',
        sedeId: 'victoria',
        montoTotalUsd: 180,
        montoAbonadoUsd: 60,
        estado: 'aprobado_parcial',
        fechaYmd: '2026-12-25',
        createdAt: '2026-12-25',
      },
    ],
    honorariosActual: [],
    cierresCountActual: 1,
  });

  it('anonimiza al 100% los datos antes de enviarlos al LLM (CERO PII)', () => {
    const metrics = buildAnonymizedMetricsForAi(sampleReport);
    const serialized = JSON.stringify(metrics);
    expect(serialized).not.toContain('María Secreta Confidencial');
    expect(serialized).not.toContain('V-99887766');
    expect(serialized).not.toContain('9998877');
    expect(metrics.totalPorCobrarUsd).toBe(120);
    expect(metrics.cantidadDeudores).toBe(1);
  });

  it('redacta análisis vía Workers AI cuando está disponible y cae a determinista cuando no', async () => {
    const fakeAi = {
      run: vi.fn().mockResolvedValue({
        response: JSON.stringify({
          resumenEjecutivo: 'La clínica presenta ingresos de $240 USD con liquidez total en divisas.',
          alertasClave: ['Cartera pendiente de $120 USD en 1 paciente.'],
          oportunidadesIngreso: ['Recuperar $120 USD mediante recordatorio directo.'],
          ajustes7Dias: [
            { accion: 'Cobrar saldo pendiente', responsable: 'Recepción', impacto: 'Liquidez inmediata' },
          ],
        }),
      }),
    };

    const resAi = await generateVictoriaExecutiveAnalysis({
      env: { AI: fakeAi },
      report: sampleReport,
      hoyVeIso: '2026-12-26',
    });
    expect(resAi.diagnostico.fuente).toBe('victoria_ai');
    expect(resAi.diagnostico.resumenEjecutivo).toContain('$240 USD');

    const resFallback = await generateVictoriaExecutiveAnalysis({
      env: {},
      report: sampleReport,
      hoyVeIso: '2026-12-26',
    });
    expect(resFallback.diagnostico.fuente).toBe('determinista');
  });

  it('resuelve preguntas frecuentes en Nivel 0 (0 Neurons) sin invocar el LLM', async () => {
    const fakeAi = { run: vi.fn() };
    const reply = await handleVictoriaPatientChat({
      env: { AI: fakeAi },
      message: 'Tengo mucho dolor agudo en una muela',
      hoyVeIso: '2026-12-26',
      context: {
        sedeNombre: 'OdontoSalud La Victoria',
        sedeDireccion: 'Av. Francisco de Miranda',
        sedeTelefono: '+58 412-9876543',
        tasaBcv: 950,
        odontologosNombres: ['Dra. María Domínguez'],
        tratamientosDestacados: [{ nombre: 'Evaluación', costoUsd: 25 }],
      },
    });
    expect(reply.level).toBe('nivel_0_d1');
    expect(reply.intent).toBe('urgencia');
    expect(reply.requiresHuman).toBe(true);
    expect(fakeAi.run).not.toHaveBeenCalled();
  });

  it('hace cumplir estrictamente el tope de cuota diaria en D1 bajo concurrencia', async () => {
    const db = createFakeQuotaDb();
    const results = await Promise.all([
      consumeVictoriaDailyQuota(undefined, 'chat', '2026-12-26', 2, db),
      consumeVictoriaDailyQuota(undefined, 'chat', '2026-12-26', 2, db),
      consumeVictoriaDailyQuota(undefined, 'chat', '2026-12-26', 2, db),
      consumeVictoriaDailyQuota(undefined, 'chat', '2026-12-26', 2, db),
    ]);
    expect(results.filter((r) => r.allowed)).toHaveLength(2);
    expect(results.filter((r) => !r.allowed)).toHaveLength(2);
  });
});
