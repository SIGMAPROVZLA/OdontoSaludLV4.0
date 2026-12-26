import { describe, expect, it } from 'vitest';
import { buildClinicExecutiveReport, resolveReportPeriod } from './clinicReportEngine';
import { buildClinicReportPrintHtml } from './clinicReportPdf';

describe('clinicReportEngine (Fase 1)', () => {
  it('resuelve correctamente los períodos hoy, semana, mes y rango personalizado', () => {
    const hoy = resolveReportPeriod('2026-12-26', 'hoy');
    expect(hoy.desde).toBe('2026-12-26');
    expect(hoy.prevDesde).toBe('2026-12-25');
    expect(hoy.diasPeriodo).toBe(1);

    const semana = resolveReportPeriod('2026-12-26', 'semana');
    expect(semana.desde).toBe('2026-12-20');
    expect(semana.hasta).toBe('2026-12-26');
    expect(semana.prevDesde).toBe('2026-12-13');
    expect(semana.prevHasta).toBe('2026-12-19');
    expect(semana.diasPeriodo).toBe(7);

    const rango = resolveReportPeriod('2026-12-26', 'rango', '2026-12-10', '2026-12-14');
    expect(rango.diasPeriodo).toBe(5);
    expect(rango.prevDesde).toBe('2026-12-05');
    expect(rango.prevHasta).toBe('2026-12-09');
  });

  it('calcula los 12 KPIs, score global, ranking y cartera sin divisiones por cero', () => {
    const periodo = resolveReportPeriod('2026-12-26', 'semana');
    const report = buildClinicExecutiveReport({
      sede: 'ambas',
      periodo,
      tasaBcv: 950,
      boxesActivos: 3,
      generadoUtc: '2026-12-26T16:00:00.000Z',
      hashIntegridad: 'abc1234567890abcdef',
      pagosActual: [
        {
          montoUsd: 200,
          montoBs: 190000,
          metodo: 'efectivo_usd',
          sedeId: 'victoria',
          pacienteId: 'p1',
          odontologoNombre: 'Dra. María Domínguez',
          fechaYmd: '2026-12-24',
        },
        {
          montoUsd: 100,
          montoBs: 95000,
          metodo: 'pago_movil',
          sedeId: 'tovar',
          pacienteId: 'p2',
          odontologoNombre: 'Dra. Julianny Rebolledo',
          fechaYmd: '2026-12-25',
        },
      ],
      pagosPrevio: [
        {
          montoUsd: 150,
          montoBs: 142500,
          metodo: 'pago_movil',
          sedeId: 'victoria',
          pacienteId: 'p9',
          odontologoNombre: 'Dra. María Domínguez',
          fechaYmd: '2026-12-15',
        },
      ],
      egresosActual: [
        {
          montoUsd: 50,
          montoBs: 47500,
          clasificacion: 'fijo',
          sedeId: 'victoria',
          ivaMontoBs: 7600,
          retencionIslrBs: 0,
          estadoConciliacion: 'conciliado_ok',
          fechaYmd: '2026-12-24',
        },
      ],
      egresosPrevio: [],
      citasActual: [
        { sedeId: 'victoria', doctorNombre: 'Dra. María Domínguez', estado: 'completada', esUrgencia: false, fechaYmd: '2026-12-24' },
        { sedeId: 'tovar', doctorNombre: 'Dra. Julianny Rebolledo', estado: 'completada', esUrgencia: true, fechaYmd: '2026-12-25' },
        { sedeId: 'victoria', doctorNombre: 'Dra. María Domínguez', estado: 'cancelada', esUrgencia: false, fechaYmd: '2026-12-25' },
      ],
      citasPrevio: [],
      presupuestosActual: [
        {
          id: 'pre-1',
          codigo: 'PRE-001',
          pacienteId: 'p1',
          pacienteNombre: 'Ana Pérez',
          pacienteCedula: 'V-18000111',
          pacienteTelefono: '+58 412-1112233',
          procedimiento: 'Endodoncia',
          sedeId: 'victoria',
          montoTotalUsd: 200,
          montoAbonadoUsd: 200,
          estado: 'pagado',
          fechaYmd: '2026-12-24',
          createdAt: '2026-12-24',
        },
        {
          id: 'pre-2',
          codigo: 'PRE-002',
          pacienteId: 'p2',
          pacienteNombre: 'Luis <script>alert(1)</script>',
          pacienteCedula: 'V-19000222',
          pacienteTelefono: '+58 414-2223344',
          procedimiento: 'Corona Zirconio',
          sedeId: 'tovar',
          montoTotalUsd: 250,
          montoAbonadoUsd: 100,
          estado: 'aprobado_parcial',
          fechaYmd: '2026-12-25',
          createdAt: '2026-12-25',
        },
      ],
      presupuestosCarteraActiva: [
        {
          id: 'pre-2',
          codigo: 'PRE-002',
          pacienteId: 'p2',
          pacienteNombre: 'Luis <script>alert(1)</script>',
          pacienteCedula: 'V-19000222',
          pacienteTelefono: '+58 414-2223344',
          procedimiento: 'Corona Zirconio',
          sedeId: 'tovar',
          montoTotalUsd: 250,
          montoAbonadoUsd: 100,
          estado: 'aprobado_parcial',
          fechaYmd: '2026-12-25',
          createdAt: '2026-12-25',
        },
      ],
      honorariosActual: [
        {
          odontologoNombre: 'Dra. María Domínguez',
          costoTotalUsd: 200,
          montoHonorarioUsd: 90,
          estadoPagoHonorario: 'pendiente',
          sedeId: 'victoria',
          fechaYmd: '2026-12-24',
        },
      ],
      cierresCountActual: 2,
      inventarioTotal: 8,
      inventarioAlertaCount: 1,
      laboratoriosTotal: 2,
      laboratoriosPendientesCount: 0,
    });

    expect(report.kpis).toHaveLength(12);
    expect(report.resumenFinanciero.ingresosUsd).toBe(300);
    expect(report.resumenFinanciero.egresosUsd).toBe(50);
    expect(report.resumenFinanciero.honorariosGeneradosUsd).toBe(90);
    expect(report.resumenFinanciero.balanceNetoUsd).toBe(160);
    expect(report.carteraDeudores.totalPorCobrarUsd).toBe(150);
    expect(report.scoreGlobal.puntaje).toBeGreaterThanOrEqual(0);
    expect(report.scoreGlobal.puntaje).toBeLessThanOrEqual(100);
    expect(report.rankingOdontologos[0].nombre).toBe('Dra. María Domínguez');

    // Verificar que la plantilla PDF escapa HTML peligrosamente inyectado
    const html = buildClinicReportPrintHtml(report, 'https://app.odontosaludlv.com');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('maneja período completamente vacío sin NaN ni errores', () => {
    const periodo = resolveReportPeriod('2026-12-26', 'hoy');
    const report = buildClinicExecutiveReport({
      sede: 'tovar',
      periodo,
      tasaBcv: 950,
      boxesActivos: 1,
      generadoUtc: '2026-12-26T16:00:00.000Z',
      hashIntegridad: 'emptyhash',
      pagosActual: [],
      pagosPrevio: [],
      egresosActual: [],
      egresosPrevio: [],
      citasActual: [],
      citasPrevio: [],
      presupuestosActual: [],
      presupuestosCarteraActiva: [],
      honorariosActual: [],
      cierresCountActual: 0,
    });

    expect(report.kpis).toHaveLength(12);
    for (const k of report.kpis) {
      expect(Number.isNaN(k.valorNumerico)).toBe(false);
    }
    expect(report.resumenFinanciero.balanceNetoUsd).toBe(0);
  });
});
