import type {
  InformeAlertaOperativaItem,
  InformeCompletoPayload,
  InformeDeudorItem,
  InformeDiagnosticoEjecutivo,
  InformeKpiEstado,
  InformeKpiItem,
  InformeMetodoPagoItem,
  InformeOdontologoRankingItem,
  InformePeriodoTipo,
  InformeSedeFiltro,
  SedeId,
} from '../types/clinical';

export interface PeriodoResuelto {
  periodo: InformePeriodoTipo;
  desde: string;
  hasta: string;
  prevDesde: string;
  prevHasta: string;
  diasPeriodo: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function shiftIsoDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function diffDaysInclusive(desde: string, hasta: string): number {
  const [y1, m1, d1] = desde.split('-').map(Number);
  const [y2, m2, d2] = hasta.split('-').map(Number);
  const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  const diff = Math.floor((t2 - t1) / 86400000) + 1;
  return Math.max(1, Math.min(365, diff));
}

export function resolveReportPeriod(
  hoyVeIso: string,
  periodoRaw?: string,
  desdeRaw?: string,
  hastaRaw?: string
): PeriodoResuelto {
  const periodo: InformePeriodoTipo =
    periodoRaw === 'hoy' || periodoRaw === 'semana' || periodoRaw === 'mes' || periodoRaw === 'rango'
      ? periodoRaw
      : 'mes';

  if (periodo === 'hoy') {
    const prev = shiftIsoDate(hoyVeIso, -1);
    return { periodo, desde: hoyVeIso, hasta: hoyVeIso, prevDesde: prev, prevHasta: prev, diasPeriodo: 1 };
  }

  if (periodo === 'semana') {
    const desde = shiftIsoDate(hoyVeIso, -6);
    return {
      periodo,
      desde,
      hasta: hoyVeIso,
      prevDesde: shiftIsoDate(desde, -7),
      prevHasta: shiftIsoDate(desde, -1),
      diasPeriodo: 7,
    };
  }

  if (periodo === 'rango' && desdeRaw && hastaRaw && ISO_DATE_RE.test(desdeRaw) && ISO_DATE_RE.test(hastaRaw)) {
    const desde = desdeRaw <= hastaRaw ? desdeRaw : hastaRaw;
    const hasta = desdeRaw <= hastaRaw ? hastaRaw : desdeRaw;
    const diasPeriodo = diffDaysInclusive(desde, hasta);
    return {
      periodo,
      desde,
      hasta,
      prevDesde: shiftIsoDate(desde, -diasPeriodo),
      prevHasta: shiftIsoDate(desde, -1),
      diasPeriodo,
    };
  }

  // Default: últimos 30 días ('mes')
  const desde = shiftIsoDate(hoyVeIso, -29);
  return {
    periodo: 'mes',
    desde,
    hasta: hoyVeIso,
    prevDesde: shiftIsoDate(desde, -30),
    prevHasta: shiftIsoDate(desde, -1),
    diasPeriodo: 30,
  };
}

export interface RawPagoRow {
  montoUsd: number;
  montoBs: number;
  metodo: string;
  sedeId: string;
  pacienteId: string;
  odontologoNombre: string;
  fechaYmd: string;
}

export interface RawEgresoRow {
  montoUsd: number;
  montoBs: number;
  clasificacion: string;
  sedeId: string;
  ivaMontoBs: number;
  retencionIslrBs: number;
  estadoConciliacion: string;
  fechaYmd: string;
}

export interface RawCitaRow {
  sedeId: string;
  doctorNombre: string;
  estado: string;
  esUrgencia: boolean;
  fechaYmd: string;
}

export interface RawPresupuestoRow {
  id: string;
  codigo: string;
  pacienteId: string;
  pacienteNombre: string;
  pacienteCedula: string;
  pacienteTelefono: string;
  procedimiento: string;
  sedeId: SedeId;
  montoTotalUsd: number;
  montoAbonadoUsd: number;
  estado: string;
  fechaYmd: string;
  createdAt: string;
}

export interface RawHonorarioRow {
  odontologoNombre: string;
  costoTotalUsd: number;
  montoHonorarioUsd: number;
  estadoPagoHonorario: string;
  sedeId: string;
  fechaYmd: string;
}

export interface ClinicReportInput {
  sede: InformeSedeFiltro;
  periodo: PeriodoResuelto;
  tasaBcv: number;
  boxesActivos: number;
  generadoUtc: string;
  hashIntegridad: string;
  pagosActual: RawPagoRow[];
  pagosPrevio: RawPagoRow[];
  egresosActual: RawEgresoRow[];
  egresosPrevio: RawEgresoRow[];
  citasActual: RawCitaRow[];
  citasPrevio: RawCitaRow[];
  presupuestosActual: RawPresupuestoRow[];
  presupuestosCarteraActiva: RawPresupuestoRow[];
  honorariosActual: RawHonorarioRow[];
  cierresCountActual: number;
  inventarioTotal?: number;
  inventarioAlertaCount?: number;
  laboratoriosTotal?: number;
  laboratoriosPendientesCount?: number;
}

const METODO_LABELS: Record<string, string> = {
  efectivo_usd: 'Efectivo USD',
  divisas_efectivo: 'Efectivo USD',
  binance: 'Binance Pay',
  zelle: 'Zelle',
  pago_movil: 'Pago Móvil',
  punto_venta: 'Punto de Venta',
  transferencia: 'Transferencia',
  efectivo_bs: 'Efectivo Bs.',
};

function round2(val: number): number {
  return Number((Number.isFinite(val) ? val : 0).toFixed(2));
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) {
    return current > 0 ? 100 : null;
  }
  return round2(((current - previous) / previous) * 100);
}

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function sedeLabelFor(sede: InformeSedeFiltro): string {
  if (sede === 'victoria') return 'Sede La Victoria';
  if (sede === 'tovar') return 'Sede Colonia Tovar';
  return 'Consolidado Ambas Sedes (La Victoria & Colonia Tovar)';
}

export function buildClinicExecutiveReport(input: ClinicReportInput): InformeCompletoPayload {
  const { sede, periodo, tasaBcv, boxesActivos } = input;
  const effectiveBoxes = Math.max(1, boxesActivos || (sede === 'tovar' ? 1 : sede === 'victoria' ? 2 : 3));

  // 1. Finanzas: Ingresos & Métodos
  const ingresosUsd = round2(input.pagosActual.reduce((a, p) => a + (p.montoUsd || 0), 0));
  const ingresosBs = round2(
    input.pagosActual.reduce((a, p) => a + (p.montoBs > 0 ? p.montoBs : (p.montoUsd || 0) * tasaBcv), 0)
  );
  const ingresosPrevUsd = round2(input.pagosPrevio.reduce((a, p) => a + (p.montoUsd || 0), 0));

  const pacientesSetActual = new Set(input.pagosActual.map((p) => p.pacienteId).filter(Boolean));
  const pacientesCobrados = pacientesSetActual.size || (input.pagosActual.length > 0 ? input.pagosActual.length : 0);
  const pacientesSetPrev = new Set(input.pagosPrevio.map((p) => p.pacienteId).filter(Boolean));
  const pacientesCobradosPrev = pacientesSetPrev.size || (input.pagosPrevio.length > 0 ? input.pagosPrevio.length : 0);

  const metodoMap = new Map<string, { totalUsd: number; totalBs: number; cantidad: number }>();
  let divisasUsd = 0;
  for (const p of input.pagosActual) {
    const key = p.metodo === 'divisas_efectivo' ? 'efectivo_usd' : p.metodo || 'pago_movil';
    const cur = metodoMap.get(key) || { totalUsd: 0, totalBs: 0, cantidad: 0 };
    cur.totalUsd += p.montoUsd || 0;
    cur.totalBs += p.montoBs > 0 ? p.montoBs : (p.montoUsd || 0) * tasaBcv;
    cur.cantidad += 1;
    metodoMap.set(key, cur);
    if (key === 'efectivo_usd' || key === 'binance' || key === 'zelle') {
      divisasUsd += p.montoUsd || 0;
    }
  }
  const metodosPago: InformeMetodoPagoItem[] = Array.from(metodoMap.entries())
    .map(([metodo, v]) => ({
      metodo,
      etiqueta: METODO_LABELS[metodo] || metodo.replace(/_/g, ' '),
      totalUsd: round2(v.totalUsd),
      totalBs: round2(v.totalBs),
      cantidad: v.cantidad,
      porcentaje: ingresosUsd > 0 ? round2((v.totalUsd / ingresosUsd) * 100) : 0,
    }))
    .sort((a, b) => b.totalUsd - a.totalUsd);

  // 2. Egresos y fiscal
  const egresosUsd = round2(input.egresosActual.reduce((a, e) => a + (e.montoUsd || 0), 0));
  const egresosBs = round2(
    input.egresosActual.reduce((a, e) => a + (e.montoBs > 0 ? e.montoBs : (e.montoUsd || 0) * tasaBcv), 0)
  );
  const egresosPrevUsd = round2(input.egresosPrevio.reduce((a, e) => a + (e.montoUsd || 0), 0));
  const egresosFijosUsd = round2(
    input.egresosActual.filter((e) => e.clasificacion === 'fijo').reduce((a, e) => a + (e.montoUsd || 0), 0)
  );
  const egresosVariablesUsd = round2(
    input.egresosActual.filter((e) => e.clasificacion === 'variable').reduce((a, e) => a + (e.montoUsd || 0), 0)
  );
  const egresosMiscelaneosUsd = round2(
    input.egresosActual.filter((e) => e.clasificacion === 'miscelaneo').reduce((a, e) => a + (e.montoUsd || 0), 0)
  );
  const ivaTotalBs = round2(input.egresosActual.reduce((a, e) => a + (e.ivaMontoBs || 0), 0));
  const retencionIslrBs = round2(input.egresosActual.reduce((a, e) => a + (e.retencionIslrBs || 0), 0));

  const egresosDiscrepanciaCount = input.egresosActual.filter((e) => e.estadoConciliacion === 'discrepancia').length;
  const egresosSinSoporteCount = input.egresosActual.filter((e) => e.estadoConciliacion === 'sin_soporte').length;
  const egresosConciliadosOkCount = input.egresosActual.filter((e) => e.estadoConciliacion === 'conciliado_ok').length;

  // 3. Honorarios
  const honorariosGeneradosUsd = round2(
    input.honorariosActual.reduce((a, h) => a + (h.montoHonorarioUsd || 0), 0)
  );
  const honorariosPendientesUsd = round2(
    input.honorariosActual
      .filter((h) => h.estadoPagoHonorario === 'pendiente')
      .reduce((a, h) => a + (h.montoHonorarioUsd || 0), 0)
  );
  const honorariosLiquidadosUsd = round2(
    input.honorariosActual
      .filter((h) => h.estadoPagoHonorario === 'liquidado')
      .reduce((a, h) => a + (h.montoHonorarioUsd || 0), 0)
  );

  const balanceNetoUsd = round2(ingresosUsd - egresosUsd - honorariosGeneradosUsd);
  const margenNetoPct = ingresosUsd > 0 ? round2((balanceNetoUsd / ingresosUsd) * 100) : 0;
  const balancePrevUsd = round2(ingresosPrevUsd - egresosPrevUsd);
  const margenPrevPct = ingresosPrevUsd > 0 ? round2((balancePrevUsd / ingresosPrevUsd) * 100) : 0;

  // 4. Desglose por sede
  const sumSede = (s: 'victoria' | 'tovar') => {
    const ing = round2(input.pagosActual.filter((p) => p.sedeId === s).reduce((a, p) => a + (p.montoUsd || 0), 0));
    const egr = round2(input.egresosActual.filter((e) => e.sedeId === s).reduce((a, e) => a + (e.montoUsd || 0), 0));
    const cit = input.citasActual.filter((c) => c.sedeId === s && c.estado === 'completada').length;
    return { ingresosUsd: ing, egresosUsd: egr, netoUsd: round2(ing - egr), citasCompletadas: cit };
  };
  const porSede = { victoria: sumSede('victoria'), tovar: sumSede('tovar') };

  // 5. Ranking de Odontólogos (combina pagos, honorarios y citas completadas)
  const docMap = new Map<
    string,
    { pacientes: Set<string>; citasCompletadas: number; produccionUsd: number; honorariosUsd: number }
  >();
  const touchDoc = (rawName: string) => {
    const nombre = (rawName || 'Odontólogo Staff').trim() || 'Odontólogo Staff';
    let entry = docMap.get(nombre);
    if (!entry) {
      entry = { pacientes: new Set<string>(), citasCompletadas: 0, produccionUsd: 0, honorariosUsd: 0 };
      docMap.set(nombre, entry);
    }
    return entry;
  };

  for (const p of input.pagosActual) {
    const d = touchDoc(p.odontologoNombre);
    d.produccionUsd += p.montoUsd || 0;
    if (p.pacienteId) d.pacientes.add(p.pacienteId);
  }
  for (const h of input.honorariosActual) {
    const d = touchDoc(h.odontologoNombre);
    d.honorariosUsd += h.montoHonorarioUsd || 0;
    if (d.produccionUsd === 0 && h.costoTotalUsd > 0) {
      d.produccionUsd += h.costoTotalUsd;
    }
  }
  for (const c of input.citasActual) {
    if (c.estado === 'completada') {
      const d = touchDoc(c.doctorNombre);
      d.citasCompletadas += 1;
    }
  }

  const totalProdDocs = Array.from(docMap.values()).reduce((a, d) => a + d.produccionUsd, 0);
  const rankingOdontologos: InformeOdontologoRankingItem[] = Array.from(docMap.entries())
    .map(([nombre, d]) => {
      const prod = round2(d.produccionUsd);
      const hon = round2(d.honorariosUsd);
      const pacCount = d.pacientes.size || d.citasCompletadas;
      return {
        nombre,
        pacientesUnicos: pacCount,
        citasCompletadas: d.citasCompletadas,
        produccionUsd: prod,
        honorariosUsd: hon,
        utilidadClinicaUsd: round2(Math.max(0, prod - hon)),
        ticketPromedioUsd: pacCount > 0 ? round2(prod / pacCount) : 0,
        participacionPct: totalProdDocs > 0 ? round2((prod / totalProdDocs) * 100) : 0,
      };
    })
    .filter((d) => d.produccionUsd > 0 || d.citasCompletadas > 0)
    .sort((a, b) => b.produccionUsd - a.produccionUsd || b.citasCompletadas - a.citasCompletadas);

  // 6. Embudo de Agenda
  const totalCitas = input.citasActual.length;
  const pendientes = input.citasActual.filter((c) => c.estado === 'pendiente').length;
  const confirmadas = input.citasActual.filter((c) => c.estado === 'confirmada').length;
  const enSillon = input.citasActual.filter((c) => c.estado === 'en_sillon').length;
  const completadas = input.citasActual.filter((c) => c.estado === 'completada').length;
  const canceladas = input.citasActual.filter((c) => c.estado === 'cancelada').length;
  const urgencias = input.citasActual.filter((c) => c.esUrgencia).length;
  const citasCerradas = completadas + canceladas;
  const tasaAsistenciaPct = citasCerradas > 0 ? round2((completadas / citasCerradas) * 100) : totalCitas > 0 ? 100 : 0;
  const tasaNoShowPct = totalCitas > 0 ? round2((canceladas / totalCitas) * 100) : 0;

  const totalCitasPrev = input.citasPrevio.length;
  const canceladasPrev = input.citasPrevio.filter((c) => c.estado === 'cancelada').length;
  const tasaNoShowPrevPct = totalCitasPrev > 0 ? round2((canceladasPrev / totalCitasPrev) * 100) : 0;

  // 7. Cartera y Presupuestos
  const deudoresList: InformeDeudorItem[] = input.presupuestosCarteraActiva
    .map((p) => {
      const saldo = round2(Math.max(0, (p.montoTotalUsd || 0) - (p.montoAbonadoUsd || 0)));
      return {
        presupuestoId: p.id,
        codigo: p.codigo,
        pacienteNombre: p.pacienteNombre || 'Paciente',
        pacienteCedula: p.pacienteCedula || '',
        pacienteTelefono: p.pacienteTelefono || '',
        procedimiento: p.procedimiento || 'Tratamiento Odontológico',
        sedeId: p.sedeId || 'victoria',
        montoTotalUsd: round2(p.montoTotalUsd || 0),
        montoAbonadoUsd: round2(p.montoAbonadoUsd || 0),
        saldoPendienteUsd: saldo,
        createdAt: p.createdAt || p.fechaYmd,
      };
    })
    .filter((d) => d.saldoPendienteUsd > 0.01)
    .sort((a, b) => b.saldoPendienteUsd - a.saldoPendienteUsd);

  const totalPorCobrarUsd = round2(deudoresList.reduce((a, d) => a + d.saldoPendienteUsd, 0));
  const presupuestosEnEsperaUsd = round2(
    input.presupuestosCarteraActiva
      .filter((p) => p.estado === 'en_espera')
      .reduce((a, p) => a + Math.max(0, (p.montoTotalUsd || 0) - (p.montoAbonadoUsd || 0)), 0)
  );

  // 8. Los 12 KPIs de Efectividad
  const ratioGastosFijosPct = ingresosUsd > 0 ? round2((egresosFijosUsd / ingresosUsd) * 100) : 0;
  const liquidezDivisasPct = ingresosUsd > 0 ? round2((divisasUsd / ingresosUsd) * 100) : 0;
  const conciliacionFiscalPct =
    input.egresosActual.length > 0
      ? round2((egresosConciliadosOkCount / input.egresosActual.length) * 100)
      : 100;

  const ticketPromedioUsd = pacientesCobrados > 0 ? round2(ingresosUsd / pacientesCobrados) : 0;
  const ticketPromedioPrevUsd = pacientesCobradosPrev > 0 ? round2(ingresosPrevUsd / pacientesCobradosPrev) : 0;

  const presupuestosValidos = input.presupuestosActual.filter((p) => p.estado !== 'anulado');
  const presupuestosConvertidos = presupuestosValidos.filter(
    (p) => p.estado === 'pagado' || p.estado === 'aprobado_parcial'
  ).length;
  const conversionPresupuestosPct =
    presupuestosValidos.length > 0 ? round2((presupuestosConvertidos / presupuestosValidos.length) * 100) : 0;

  const baseCartera = ingresosUsd + totalPorCobrarUsd;
  const indiceMorosidadPct = baseCartera > 0 ? round2((totalPorCobrarUsd / baseCartera) * 100) : 0;

  // Capacidad estimada: 8h operativas/día por sillón activo (días hábiles ~85% en rangos largos, 1 en hoy)
  const diasHabiles = periodo.diasPeriodo === 1 ? 1 : Math.max(1, Math.round(periodo.diasPeriodo * (6 / 7)));
  const horasSillonTotales = effectiveBoxes * diasHabiles * 8;
  const ingresoBoxHoraUsd = horasSillonTotales > 0 ? round2(ingresosUsd / horasSillonTotales) : 0;
  const ingresoBoxHoraPrevUsd = horasSillonTotales > 0 ? round2(ingresosPrevUsd / horasSillonTotales) : 0;

  const ocupacionAgendaPct = horasSillonTotales > 0 ? round2(Math.min(100, (completadas / horasSillonTotales) * 100)) : 0;
  const concentracionTopDocPct = rankingOdontologos.length > 0 ? rankingOdontologos[0].participacionPct : 0;

  const invTotal = input.inventarioTotal ?? 0;
  const invAlertas = input.inventarioAlertaCount ?? 0;
  const labTotal = input.laboratoriosTotal ?? 0;
  const labPend = input.laboratoriosPendientesCount ?? 0;
  const totalOperItems = invTotal + labTotal + input.egresosActual.length;
  const totalOperIssues = invAlertas + labPend + egresosDiscrepanciaCount;
  const saludOperativaPct =
    totalOperItems > 0 ? round2(Math.max(0, ((totalOperItems - totalOperIssues) / totalOperItems) * 100)) : 100;

  const kpis: InformeKpiItem[] = [
    // PILAR 1: FINANZAS
    {
      id: 'margen_neto',
      pilar: 'finanzas',
      titulo: 'Margen Neto Operativo',
      valorFormateado: ingresosUsd > 0 ? `${margenNetoPct.toFixed(1)}%` : 'S/D',
      subvalor: `Neto $${balanceNetoUsd.toFixed(2)} USD`,
      valorNumerico: margenNetoPct,
      deltaPct: ingresosUsd > 0 ? calcDeltaPct(margenNetoPct, Math.max(1, margenPrevPct)) : null,
      estado:
        ingresosUsd === 0 ? 'sin_datos' : margenNetoPct >= 30 ? 'optimo' : margenNetoPct >= 20 ? 'observacion' : 'alerta',
      metaTexto: 'Meta >= 30%',
      palancaAjuste:
        margenNetoPct < 20
          ? 'Auditar gastos variables y revisar aranceles rezagados frente a reposición de insumos.'
          : 'Mantener disciplina de egresos y priorizar procedimientos de mayor margen clínico.',
    },
    {
      id: 'ratio_gastos_fijos',
      pilar: 'finanzas',
      titulo: 'Ratio de Gastos Fijos',
      valorFormateado: ingresosUsd > 0 ? `${ratioGastosFijosPct.toFixed(1)}%` : `$${egresosFijosUsd.toFixed(0)}`,
      subvalor: `Fijos $${egresosFijosUsd.toFixed(2)} USD`,
      valorNumerico: ratioGastosFijosPct,
      deltaPct: calcDeltaPct(egresosUsd, egresosPrevUsd),
      estado:
        ingresosUsd === 0 && egresosFijosUsd === 0
          ? 'sin_datos'
          : ratioGastosFijosPct <= 25
          ? 'optimo'
          : ratioGastosFijosPct <= 35
          ? 'observacion'
          : 'alerta',
      metaTexto: 'Meta <= 25%',
      palancaAjuste:
        ratioGastosFijosPct > 35
          ? 'Aumentar volumen de citas en horarios valle para diluir costos fijos de sede.'
          : 'Estructura fija controlada respecto al nivel actual de facturación.',
    },
    {
      id: 'liquidez_divisas',
      pilar: 'finanzas',
      titulo: 'Liquidez en Divisas',
      valorFormateado: ingresosUsd > 0 ? `${liquidezDivisasPct.toFixed(1)}%` : 'S/D',
      subvalor: `$${round2(divisasUsd).toFixed(2)} USD / Binance`,
      valorNumerico: liquidezDivisasPct,
      deltaPct: null,
      estado:
        ingresosUsd === 0
          ? 'sin_datos'
          : liquidezDivisasPct >= 50
          ? 'optimo'
          : liquidezDivisasPct >= 30
          ? 'observacion'
          : 'alerta',
      metaTexto: 'Meta >= 50%',
      palancaAjuste:
        liquidezDivisasPct < 30
          ? 'Alta exposición cambiaria en Bs.; acelerar reposición de insumos o liquidación el mismo día.'
          : 'Balance saludable de divisas físicas y digitales frente a ingresos en bolívares.',
    },
    {
      id: 'conciliacion_fiscal',
      pilar: 'finanzas',
      titulo: 'Conciliación Fiscal OCR',
      valorFormateado: `${conciliacionFiscalPct.toFixed(0)}%`,
      subvalor:
        input.egresosActual.length > 0
          ? `${egresosConciliadosOkCount}/${input.egresosActual.length} ok (${egresosDiscrepanciaCount} disc.)`
          : 'Sin egresos en período',
      valorNumerico: conciliacionFiscalPct,
      deltaPct: null,
      estado:
        input.egresosActual.length === 0
          ? 'optimo'
          : conciliacionFiscalPct >= 95
          ? 'optimo'
          : conciliacionFiscalPct >= 85
          ? 'observacion'
          : 'alerta',
      metaTexto: 'Meta >= 95%',
      palancaAjuste:
        conciliacionFiscalPct < 85
          ? 'Exigir foto legible de factura en caja antes de cerrar egresos con discrepancia o sin soporte.'
          : 'Soporte fiscal OCR en orden para respaldo contable IVA/ISLR.',
    },
    // PILAR 2: COBRANZA & COMERCIAL
    {
      id: 'ticket_promedio',
      pilar: 'cobranza',
      titulo: 'Ticket Promedio',
      valorFormateado: `$${ticketPromedioUsd.toFixed(2)}`,
      subvalor: `${pacientesCobrados} pac. cobrados`,
      valorNumerico: ticketPromedioUsd,
      deltaPct: calcDeltaPct(ticketPromedioUsd, ticketPromedioPrevUsd),
      estado:
        pacientesCobrados === 0
          ? 'sin_datos'
          : ticketPromedioPrevUsd > 0 && ticketPromedioUsd < ticketPromedioPrevUsd * 0.9
          ? 'alerta'
          : ticketPromedioUsd >= 40
          ? 'optimo'
          : 'observacion',
      metaTexto: 'Meta +5% vs ant.',
      palancaAjuste:
        ticketPromedioUsd < 40
          ? 'Promover paquetes integrales (evaluación + profilaxis + restauración) en consultorio.'
          : 'Ticket saludable; reforzar seguimiento de planes integrales aprobados.',
    },
    {
      id: 'conversion_presupuestos',
      pilar: 'cobranza',
      titulo: 'Conversión Presupuestos',
      valorFormateado: presupuestosValidos.length > 0 ? `${conversionPresupuestosPct.toFixed(0)}%` : 'S/D',
      subvalor: `${presupuestosConvertidos}/${presupuestosValidos.length} aprobados`,
      valorNumerico: conversionPresupuestosPct,
      deltaPct: null,
      estado:
        presupuestosValidos.length === 0
          ? 'sin_datos'
          : conversionPresupuestosPct >= 65
          ? 'optimo'
          : conversionPresupuestosPct >= 45
          ? 'observacion'
          : 'alerta',
      metaTexto: 'Meta >= 65%',
      palancaAjuste:
        conversionPresupuestosPct < 45
          ? 'Contactar presupuestos en espera a las 48h ofreciendo esquema de abono parcial 50%.'
          : 'Buena aceptación de planes de tratamiento en consultorio.',
    },
    {
      id: 'indice_morosidad',
      pilar: 'cobranza',
      titulo: 'Índice de Morosidad',
      valorFormateado: `${indiceMorosidadPct.toFixed(1)}%`,
      subvalor: `$${totalPorCobrarUsd.toFixed(2)} (${deudoresList.length} pac.)`,
      valorNumerico: indiceMorosidadPct,
      deltaPct: null,
      estado:
        totalPorCobrarUsd === 0
          ? 'optimo'
          : indiceMorosidadPct <= 15
          ? 'optimo'
          : indiceMorosidadPct <= 25
          ? 'observacion'
          : 'alerta',
      metaTexto: 'Meta <= 15%',
      palancaAjuste:
        indiceMorosidadPct > 25
          ? 'Activar cobro directo por WhatsApp a los top deudores y exigir mínimo 50% de inicial.'
          : 'Cartera de abonos parciales dentro de niveles manejables.',
    },
    // PILAR 3: CLÍNICA & BOXES
    {
      id: 'ingreso_box_hora',
      pilar: 'clinica',
      titulo: 'Ingreso / Hora Sillón',
      valorFormateado: `$${ingresoBoxHoraUsd.toFixed(2)}/h`,
      subvalor: `${effectiveBoxes} box • ${horasSillonTotales}h cap.`,
      valorNumerico: ingresoBoxHoraUsd,
      deltaPct: calcDeltaPct(ingresoBoxHoraUsd, ingresoBoxHoraPrevUsd),
      estado:
        ingresosUsd === 0
          ? 'sin_datos'
          : ingresoBoxHoraPrevUsd > 0 && ingresoBoxHoraUsd < ingresoBoxHoraPrevUsd * 0.7
          ? 'alerta'
          : ingresoBoxHoraUsd >= 15
          ? 'optimo'
          : 'observacion',
      metaTexto: 'Benchmark sede',
      palancaAjuste:
        ingresoBoxHoraUsd < 15
          ? 'Identificar franjas muertas (mañana/tarde) y activar campañas de agenda rápida.'
          : 'Rendimiento de sillón estable frente a capacidad instalada.',
    },
    {
      id: 'ocupacion_agenda',
      pilar: 'clinica',
      titulo: 'Ocupación de Agenda',
      valorFormateado: `${ocupacionAgendaPct.toFixed(0)}%`,
      subvalor: `${completadas} citas completadas`,
      valorNumerico: ocupacionAgendaPct,
      deltaPct: null,
      estado:
        totalCitas === 0
          ? 'sin_datos'
          : ocupacionAgendaPct >= 75 && ocupacionAgendaPct <= 88
          ? 'optimo'
          : ocupacionAgendaPct < 60 || ocupacionAgendaPct > 92
          ? 'alerta'
          : 'observacion',
      metaTexto: 'Meta 75% – 88%',
      palancaAjuste:
        ocupacionAgendaPct < 60
          ? 'Activar reactivación de controles semestrales y pacientes con presupuestos pendientes.'
          : ocupacionAgendaPct > 92
          ? 'Saturación de sillones; evaluar apertura de bloque extendido.'
          : 'Balance adecuado entre ocupación clínica y tiempos de bioseguridad.',
    },
    {
      id: 'concentracion_odontologo',
      pilar: 'clinica',
      titulo: 'Concentración Top 1 Dr.',
      valorFormateado: rankingOdontologos.length > 0 ? `${concentracionTopDocPct.toFixed(0)}%` : 'S/D',
      subvalor: rankingOdontologos[0]?.nombre || 'Sin actividad',
      valorNumerico: concentracionTopDocPct,
      deltaPct: null,
      estado:
        rankingOdontologos.length <= 1
          ? 'sin_datos'
          : concentracionTopDocPct < 45
          ? 'optimo'
          : concentracionTopDocPct <= 60
          ? 'observacion'
          : 'alerta',
      metaTexto: 'Meta < 45%',
      palancaAjuste:
        concentracionTopDocPct > 60
          ? 'Alta dependencia de un solo especialista; balancear derivaciones desde triaje.'
          : 'Producción clínica distribuida de forma equilibrada entre el staff.',
    },
    // PILAR 4: OPERACIÓN & AGENDA
    {
      id: 'tasa_no_show',
      pilar: 'operacion',
      titulo: 'Tasa No-Show / Cancel.',
      valorFormateado: totalCitas > 0 ? `${tasaNoShowPct.toFixed(1)}%` : '0.0%',
      subvalor: `${canceladas} canceladas de ${totalCitas}`,
      valorNumerico: tasaNoShowPct,
      deltaPct: totalCitasPrev > 0 ? calcDeltaPct(tasaNoShowPct, tasaNoShowPrevPct) : null,
      estado:
        totalCitas === 0 ? 'optimo' : tasaNoShowPct <= 10 ? 'optimo' : tasaNoShowPct <= 18 ? 'observacion' : 'alerta',
      metaTexto: 'Meta <= 10%',
      palancaAjuste:
        tasaNoShowPct > 18
          ? 'Confirmar citas 24h y 3h antes por WhatsApp y mantener lista de espera para rellenar huecos.'
          : 'Inasistencia controlada dentro de los estándares de recepción.',
    },
    {
      id: 'salud_operativa',
      pilar: 'operacion',
      titulo: 'Salud Inventario & Lab',
      valorFormateado: `${saludOperativaPct.toFixed(0)}%`,
      subvalor: `${invAlertas} stock • ${labPend} lab • ${egresosDiscrepanciaCount} OCR`,
      valorNumerico: saludOperativaPct,
      deltaPct: null,
      estado: saludOperativaPct >= 95 ? 'optimo' : saludOperativaPct >= 85 ? 'observacion' : 'alerta',
      metaTexto: 'Meta >= 95%',
      palancaAjuste:
        saludOperativaPct < 85
          ? 'Reponer insumos críticos bajo mínimo y conciliar egresos pendientes para no detener boxes.'
          : 'Suministros clínicos, laboratorio y soportes operativos al día.',
    },
  ];

  // 9. Score Global Ponderado (0-100)
  const scoreFromEstado = (estado: InformeKpiEstado): number => {
    if (estado === 'optimo') return 95;
    if (estado === 'observacion') return 68;
    if (estado === 'alerta') return 35;
    return 70; // neutral cuando no hay datos en el período
  };

  const avgPilar = (pilar: InformeKpiItem['pilar']) => {
    const items = kpis.filter((k) => k.pilar === pilar);
    if (items.length === 0) return 70;
    return clampScore(items.reduce((a, k) => a + scoreFromEstado(k.estado), 0) / items.length);
  };

  const subscores = {
    finanzas: avgPilar('finanzas'),
    cobranza: avgPilar('cobranza'),
    agenda: avgPilar('clinica'),
    operacion: avgPilar('operacion'),
  };

  const puntajeGlobal = clampScore(
    subscores.finanzas * 0.35 + subscores.cobranza * 0.25 + subscores.agenda * 0.25 + subscores.operacion * 0.15
  );
  const estadoGlobal: 'optimo' | 'observacion' | 'requiere_ajuste' =
    puntajeGlobal >= 75 ? 'optimo' : puntajeGlobal >= 55 ? 'observacion' : 'requiere_ajuste';
  const etiquetaGlobal =
    estadoGlobal === 'optimo'
      ? 'Saludable / Óptimo'
      : estadoGlobal === 'observacion'
      ? 'En Observación'
      : 'Requiere Ajuste';

  // 10. Alertas Operativas
  const alertas: InformeAlertaOperativaItem[] = [];
  if (totalPorCobrarUsd > 0) {
    alertas.push({
      tipo: 'morosidad',
      severidad: indiceMorosidadPct > 25 ? 'alta' : 'media',
      titulo: `Cartera pendiente de $${totalPorCobrarUsd.toFixed(2)} USD`,
      detalle: `${deudoresList.length} paciente(s) con abonos parciales o presupuestos pendientes por cobrar.`,
    });
  }
  if (egresosDiscrepanciaCount > 0 || egresosSinSoporteCount > 0) {
    alertas.push({
      tipo: 'fiscal',
      severidad: egresosDiscrepanciaCount > 0 ? 'alta' : 'media',
      titulo: `Auditoría OCR: ${egresosDiscrepanciaCount} discrepancia(s) y ${egresosSinSoporteCount} sin soporte`,
      detalle: 'Revisar comprobantes en Módulo 11 (Gastos D1) para asegurar deducibilidad IVA/ISLR.',
    });
  }
  if (tasaNoShowPct > 18) {
    alertas.push({
      tipo: 'agenda',
      severidad: 'alta',
      titulo: `Cancelaciones elevadas (${tasaNoShowPct.toFixed(1)}%)`,
      detalle: `${canceladas} citas canceladas en el período; activar confirmación 24h antes.`,
    });
  }
  if (invAlertas > 0) {
    alertas.push({
      tipo: 'inventario',
      severidad: 'media',
      titulo: `${invAlertas} insumo(s) en stock crítico`,
      detalle: 'Emitir orden de reposición en Módulo 08 para evitar interrupciones en sillón.',
    });
  }
  if (input.cierresCountActual === 0 && ingresosUsd > 0) {
    alertas.push({
      tipo: 'caja',
      severidad: 'media',
      titulo: 'Sin cierres diarios registrados en el período',
      detalle: `Existen $${ingresosUsd.toFixed(2)} USD cobrados sin cierre de caja consolidado en D1.`,
    });
  }

  // 11. Diagnóstico Ejecutivo Base Determinista (respaldo 0-costo para Fase 1 y fallback de Fase 2)
  const kpisEnAlerta = kpis.filter((k) => k.estado === 'alerta');
  const variacionIngresos = calcDeltaPct(ingresosUsd, ingresosPrevUsd);
  const variacionTexto =
    variacionIngresos === null
      ? 'sin base comparativa previa'
      : `${variacionIngresos >= 0 ? '+' : ''}${variacionIngresos.toFixed(1)}% frente al período anterior`;

  const resumenEjecutivo =
    ingresosUsd > 0 || totalCitas > 0
      ? `En ${sedeLabelFor(sede)} (${periodo.desde} al ${periodo.hasta}), la clínica obtuvo un puntaje integral de ${puntajeGlobal}/100 (${etiquetaGlobal}). Se registraron ingresos de $${ingresosUsd.toFixed(2)} USD (${variacionTexto}), egresos de $${egresosUsd.toFixed(2)} USD y un balance neto operativo de $${balanceNetoUsd.toFixed(2)} USD (margen ${margenNetoPct.toFixed(1)}%), con ${completadas} citas completadas y $${totalPorCobrarUsd.toFixed(2)} USD en cartera por cobrar.`
      : `En ${sedeLabelFor(sede)} (${periodo.desde} al ${periodo.hasta}) aún no hay cobros ni citas registradas en D1. A medida que recepción y boxes registren actividad, este dictamen mostrará automáticamente brechas financieras, conversión y ajustes recomendados.`;

  const alertasClave =
    kpisEnAlerta.length > 0
      ? kpisEnAlerta.slice(0, 3).map((k) => `${k.titulo} en alerta (${k.valorFormateado} vs ${k.metaTexto}): ${k.palancaAjuste}`)
      : [
          'No se detectan KPIs críticos en rojo para el período analizado.',
          `Liquidez en divisas ubicada en ${liquidezDivisasPct.toFixed(1)}% y conciliación fiscal en ${conciliacionFiscalPct.toFixed(0)}%.`,
        ];

  const oportunidadesIngreso: string[] = [];
  if (totalPorCobrarUsd > 0) {
    oportunidadesIngreso.push(
      `Recuperación inmediata de $${totalPorCobrarUsd.toFixed(2)} USD en ${deudoresList.length} paciente(s) con saldos pendientes vía recordatorio directo.`
    );
  }
  if (presupuestosEnEsperaUsd > 0) {
    oportunidadesIngreso.push(
      `Activar $${presupuestosEnEsperaUsd.toFixed(2)} USD en presupuestos en espera ofreciendo abono inicial del 50%.`
    );
  }
  if (oportunidadesIngreso.length === 0) {
    oportunidadesIngreso.push(
      'Promover controles preventivos y planes integrales en los horarios valle de sillón para elevar el ticket promedio.'
    );
  }

  const ajustes7Dias: InformeDiagnosticoEjecutivo['ajustes7Dias'] = [
    {
      accion:
        totalPorCobrarUsd > 0
          ? `Contactar por WhatsApp a los ${Math.min(5, deudoresList.length)} principales deudores ($${totalPorCobrarUsd.toFixed(2)} USD pendientes).`
          : 'Mantener registro completo de presupuestos en Box para medir tasa de conversión semanal.',
      responsable: 'Recepción & Caja',
      impacto: 'Liquidez inmediata',
    },
    {
      accion:
        egresosDiscrepanciaCount > 0 || egresosSinSoporteCount > 0
          ? `Regularizar ${egresosDiscrepanciaCount + egresosSinSoporteCount} comprobante(s) de gastos pendientes de conciliación OCR.`
          : 'Ejecutar cierre parcial y cierre total de caja cada jornada para mantener trazabilidad D1.',
      responsable: 'Administración / SuperAdmin',
      impacto: 'Blindaje fiscal IVA/ISLR',
    },
    {
      accion:
        ocupacionAgendaPct < 60
          ? 'Llenar bloques disponibles de agenda llamando a pacientes con controles pendientes o presupuestos sin cerrar.'
          : 'Confirmar citas 24h antes para mantener tasa No-Show por debajo del 10%.',
      responsable: 'Dirección Clínica & Triaje',
      impacto: 'Productividad por sillón',
    },
  ];

  return {
    meta: {
      sede,
      sedeLabel: sedeLabelFor(sede),
      periodo: periodo.periodo,
      desde: periodo.desde,
      hasta: periodo.hasta,
      prevDesde: periodo.prevDesde,
      prevHasta: periodo.prevHasta,
      diasPeriodo: periodo.diasPeriodo,
      tasaBcv: round2(tasaBcv),
      generadoUtc: input.generadoUtc,
      hashIntegridad: input.hashIntegridad,
    },
    scoreGlobal: {
      puntaje: puntajeGlobal,
      estado: estadoGlobal,
      etiqueta: etiquetaGlobal,
      subscores,
    },
    resumenFinanciero: {
      ingresosUsd,
      ingresosBs,
      ingresosPrevUsd,
      cantidadPagos: input.pagosActual.length,
      pacientesCobrados,
      egresosUsd,
      egresosBs,
      egresosPrevUsd,
      egresosFijosUsd,
      egresosVariablesUsd,
      egresosMiscelaneosUsd,
      honorariosGeneradosUsd,
      honorariosPendientesUsd,
      honorariosLiquidadosUsd,
      balanceNetoUsd,
      margenNetoPct,
      ivaTotalBs,
      retencionIslrBs,
      metodosPago,
      cierresCount: input.cierresCountActual,
      porSede,
    },
    kpis,
    rankingOdontologos,
    embudoAgenda: {
      total: totalCitas,
      pendientes,
      confirmadas,
      enSillon,
      completadas,
      canceladas,
      urgencias,
      tasaAsistenciaPct,
      tasaNoShowPct,
    },
    carteraDeudores: {
      totalPorCobrarUsd,
      cantidadDeudores: deudoresList.length,
      presupuestosEnEsperaUsd,
      topDeudores: deudoresList.slice(0, 12),
    },
    alertasOperativas: {
      egresosDiscrepanciaCount,
      egresosSinSoporteCount,
      cierresRegistradosPeriodo: input.cierresCountActual,
      inventarioAlertaCount: invAlertas,
      laboratoriosPendientesCount: labPend,
      alertas,
    },
    diagnosticoBase: {
      fuente: 'determinista',
      generadoEn: input.generadoUtc,
      resumenEjecutivo,
      alertasClave,
      oportunidadesIngreso,
      ajustes7Dias,
    },
  };
}
