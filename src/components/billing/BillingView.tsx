import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSede } from '../../context/SedeContext';
import { useTasaCambio } from '../../context/TasaCambioContext';
import { ApiClient } from '../../services/api';
import {
  TratamientoRealizadoItem,
  OdontologoItem,
  HigienistaItem,
  Presupuesto,
  PagoItem,
  MetodoPago,
  EgresoClinicoItem,
  ProveedorFiscalItem,
} from '../../types/clinical';
import { compressImage, prepareBankReceiptBuffers } from '../../utils/imageCompression';
import { generateForensicSeal } from '../../utils/forensicHash';
import { triggerClinicalConfetti } from '../../utils/confetti';
import { scanBankReceipt, BankOcrResult } from '../../utils/bankOcrScanner';
import { BoxProductivityDashboard } from '../dashboard/BoxProductivityDashboard';
import { ExpensesPanel } from './ExpensesPanel';
import { ToothLoadingOverlay } from '../booking/ToothLoadingOverlay';
import { getFechaHoyVenezuelaIso } from '../../utils/dateNormalization';
import { detectSedeSilenciosa, SedeDetectionResult } from '../../utils/sedeLocation';
import { getActiveSessionUser } from '../../utils/userSession';
import {
  shareOrDownloadReceiptImage,
  shareOrDownloadDebtorBalance,
  generateDebtorBalancePngBlob,
  buildDebtorWhatsappMessage,
  shareCierreResumenImage,
  downloadCierreResumenImage,
  type DebtorBalanceSharePayload,
  type CierreResumenSharePayload,
} from '../../utils/receiptImageGenerator';

const useAnimatedNumber = (target: number, duration = 650) => {
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    let raf = 0;
    const startVal = 0;
    const startTime = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(startVal + (target - startVal) * eased);
      if (progress < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return display;
};

export const BillingView: React.FC = () => {
  const { sedeActiva, sedeId } = useSede();
  const { tasaBcv, tasaInfo, isRefreshing, actualizarTasaEnLinea } = useTasaCambio();
  const activeSessionUser = getActiveSessionUser();
  const isRecepcionOnly = activeSessionUser?.rol === 'recepcion';
  const [vistaCajero, setVistaCajero] = useState<boolean>(isRecepcionOnly);
  const [ubicacionDetectada, setUbicacionDetectada] = useState<SedeDetectionResult | null>(null);

  // Selector de Sede y Período para KPI Financiero (La Victoria, Colonia Tovar o Ambas Consolidado)
  const [filtroSedeFinanciera, setFiltroSedeFinanciera] = useState<'victoria' | 'tovar' | 'ambas'>(
    (sedeId as any) || 'victoria'
  );
  const [periodoFinanciero, setPeriodoFinanciero] = useState<'hoy' | 'semana' | 'mes'>('hoy');

  // Pestañas principales de la vista (Cobros y Gastos)
  const [activeTab, setActiveTab] = useState<'cobros' | 'gastos' | 'honorarios' | 'productividad_boxes'>('cobros');
  const [egresos, setEgresos] = useState<EgresoClinicoItem[]>([]);
  const [proveedoresFiscales, setProveedoresFiscales] = useState<ProveedorFiscalItem[]>([]);
  const [graficoKpiModo, setGraficoKpiModo] = useState<'metodos' | 'flujo'>('metodos');

  const cargarEgresosYProveedores = async () => {
    const [listaEgresos, listaProv] = await Promise.all([
      ApiClient.getEgresos(filtroSedeFinanciera),
      ApiClient.getProveedoresFiscales(),
    ]);
    setEgresos(listaEgresos);
    setProveedoresFiscales(listaProv);
  };

  useEffect(() => {
    void cargarEgresosYProveedores();
  }, [filtroSedeFinanciera]);

  const hoyYmdArqueo = getFechaHoyVenezuelaIso();
  const egresosCajaHoyUsd = useMemo(
    () =>
      egresos
        .filter((e) => e.fechaEmision === hoyYmdArqueo && e.pagadoDesdeCaja)
        .reduce((acc, e) => acc + Number(e.montoUsd || 0), 0),
    [egresos, hoyYmdArqueo]
  );
  const canAuditarGastos =
    activeSessionUser?.rol === 'superadmin' || activeSessionUser?.rol === 'directora_clinica';

  // Estado para Presupuestos y Resumen de Cobros en D1
  const [presupuestos, setPresupuestos] = useState<Presupuesto[]>([]);
  const [filtroEstadoPresupuestos, setFiltroEstadoPresupuestos] = useState<'todos' | 'en_espera' | 'aprobado_parcial' | 'pagado'>('todos');
  const [busquedaPresupuesto, setBusquedaPresupuesto] = useState('');
  const [isLoadingPresupuestos, setIsLoadingPresupuestos] = useState(false);

  const [resumenCobros, setResumenCobros] = useState<{
    cobradoHoyUsd: number;
    cobradoHoyBs: number;
    efectivoDivisasUsd: number;
    efectivoBs: number;
    digitalUsd: number;
    presupuestosPendientesUsd: number;
    totalPresupuestosActivos: number;
    consolidado?: any;
    victoria?: any;
    tovar?: any;
  }>({
    cobradoHoyUsd: 0,
    cobradoHoyBs: 0,
    efectivoDivisasUsd: 0,
    efectivoBs: 0,
    digitalUsd: 0,
    presupuestosPendientesUsd: 0,
    totalPresupuestosActivos: 0,
  });

  // Estado para Cobros en Box
  const [selectedPresupuestoId, setSelectedPresupuestoId] = useState<string>('');
  const [montoUsd, setMontoUsd] = useState<number>(0);
  const [tipoPago, setTipoPago] = useState<'completo' | 'abono'>('completo');
  const [costoTotalTratamientoUsd, setCostoTotalTratamientoUsd] = useState<number>(0);
  const [metodo, setMetodo] = useState<MetodoPago | ''>('');
  const [referencia, setReferencia] = useState('');
  const [fotoComprobante, setFotoComprobante] = useState<string | null>(null);
  const [isCompressingFoto, setIsCompressingFoto] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorCobro, setErrorCobro] = useState<string | null>(null);
  const [missingFieldId, setMissingFieldId] = useState<string | null>(null);

  // Estado para Historial de Pagos Realizados
  const [pagosRealizados, setPagosRealizados] = useState<PagoItem[]>([]);
  const [isLoadingPagos, setIsLoadingPagos] = useState(false);
  const [fotoAmpliadaModal, setFotoAmpliadaModal] = useState<string | null>(null);

  // Estado para Cierre Diario de Caja por Turnos (Optimización 4)
  const [modalCierreDiario, setModalCierreDiario] = useState(false);
  const [turnoParaCierre, setTurnoParaCierre] = useState<'manana' | 'tarde' | 'dia_completo'>('manana');
  const [cierreResumenModalData, setCierreResumenModalData] = useState<CierreResumenSharePayload | null>(null);
  const [cierreImgFeedback, setCierreImgFeedback] = useState<string | null>(null);
  const [isExportingCierreImg, setIsExportingCierreImg] = useState(false);
  const [cajeroNombre, setCajeroNombre] = useState('Recepción Sede Principal');
  const [isSubmittingCierre, setIsSubmittingCierre] = useState(false);
  const [cierreExitoMensaje, setCierreExitoMensaje] = useState<string | null>(null);
  const [cierreError, setCierreError] = useState<string | null>(null);
  const [observacionesCierre, setObservacionesCierre] = useState('');

  // Estado para Modal de Recibo Digital y Compartir Imagen PNG
  const [isSharingReceipt, setIsSharingReceipt] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [reciboModalData, setReciboModalData] = useState<{
    reciboId: string;
    paciente: string;
    cedula?: string;
    procedimiento?: string;
    odontologoNombre?: string;
    montoUsd: number;
    montoBs: string;
    metodo: string;
    tipoPago?: string;
    referencia?: string;
    fecha: string;
    nuevoSaldoUsd?: number;
  } | null>(null);

  // Estado para Liquidación de Honorarios a Odontólogos
  const [odontologos, setOdontologos] = useState<OdontologoItem[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('todos');
  const [tratamientosHonorarios, setTratamientosHonorarios] = useState<TratamientoRealizadoItem[]>([]);
  const [filtroEstadoHonorarios, setFiltroEstadoHonorarios] = useState<'todos' | 'pendiente' | 'liquidado'>('todos');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isLiquidating, setIsLiquidating] = useState<boolean>(false);
  const [modalLiquidacion, setModalLiquidacion] = useState<boolean>(false);
  const [refLiquidacionInput, setRefLiquidacionInput] = useState<string>('');
  const [fotoComprobanteLiq, setFotoComprobanteLiq] = useState<string | null>(null);
  const [isCompressingFotoLiq, setIsCompressingFotoLiq] = useState<boolean>(false);
  const [doctorModalResumen, setDoctorModalResumen] = useState<OdontologoItem | null>(null);
  const [mensajeExitoHonorarios, setMensajeExitoHonorarios] = useState<string | null>(null);

  // Estado para el Carrusel de Selección Rápida en Box (Propuesta 2 / Ciclo Cita-Box-Caja)
  const [carruselTab, setCarruselTab] = useState<'box_hoy' | 'reservas_citas' | 'saldos_pendientes'>('box_hoy');
  const [busquedaRapidaCobro, setBusquedaRapidaCobro] = useState('');

  // Estado para OCR de Comprobantes Bancarios (Optimización 1) y Calidad de Imagen
  const [isScanningOcr, setIsScanningOcr] = useState(false);
  const [ocrProgreso, setOcrProgreso] = useState<number>(0);
  const [ocrResultado, setOcrResultado] = useState<BankOcrResult | null>(null);
  const [calidadFotoComprobante, setCalidadFotoComprobante] = useState<{
    apta: boolean;
    titulo: string;
    detalle: string;
  } | null>(null);

  // Estado para Cobranza Xpress en Recepción (Selector Verde/Rojo)
  const [xpressEnabled, setXpressEnabled] = useState(false);
  const [xpressNombre, setXpressNombre] = useState('');
  const [xpressTelefono, setXpressTelefono] = useState('');
  const [xpressCedulaTipo, setXpressCedulaTipo] = useState<'V' | 'E' | 'J' | 'G'>('V');
  const [xpressCedulaNum, setXpressCedulaNum] = useState('');
  const [xpressTratamiento, setXpressTratamiento] = useState('');
  const [xpressOdontologoId, setXpressOdontologoId] = useState('');
  const [xpressHigienistaId, setXpressHigienistaId] = useState('');
  const [higienistas, setHigienistas] = useState<HigienistaItem[]>([]);
  const [tratamientosCatalogo, setTratamientosCatalogo] = useState<string[]>([]);

  // Conciliación de Saldo Deudor por Cédula en Cobranza Xpress + OCR de saldos
  const [isSearchingXpressCedula, setIsSearchingXpressCedula] = useState(false);
  const [xpressPacienteEncontrado, setXpressPacienteEncontrado] = useState<{
    id: string;
    nombres: string;
    cedula: string;
    saldoDeudorTotalUsd: number;
    presupuestosPendientes: Presupuesto[];
  } | null>(null);
  const [xpressCedulaConsultada, setXpressCedulaConsultada] = useState<string>('');
  const [xpressModoDeuda, setXpressModoDeuda] = useState<
    'pendiente_elegir' | 'pago_total' | 'amortizacion' | 'nuevo_cobro'
  >('nuevo_cobro');
  const [xpressDeudaPresupuestoId, setXpressDeudaPresupuestoId] = useState<string>('');
  const [ocrMontoAplicadoMsg, setOcrMontoAplicadoMsg] = useState<string | null>(null);
  const [showAllOdontologos, setShowAllOdontologos] = useState(false);
  const [showAllHigienistas, setShowAllHigienistas] = useState(false);
  const [deudorModalItem, setDeudorModalItem] = useState<Presupuesto | null>(null);
  const xpressLookupSeqRef = useRef(0);

  const handleCompartirComprobante = async (payload: {
    reciboId: string;
    paciente: string;
    cedula?: string;
    procedimiento?: string;
    odontologoNombre?: string;
    montoUsd: number;
    montoBs: string;
    metodo: string;
    tipoPago?: string;
    referencia?: string;
    fecha: string;
    nuevoSaldoUsd?: number;
    sedeNombre?: string;
    tasaUsada?: number;
  }) => {
    setIsSharingReceipt(true);
    setShareFeedback(null);
    try {
      const outcome = await shareOrDownloadReceiptImage({
        reciboId: payload.reciboId,
        fecha: payload.fecha,
        sedeNombre: payload.sedeNombre || sedeActiva.nombre,
        paciente: payload.paciente,
        cedula: payload.cedula,
        procedimiento: payload.procedimiento || 'Tratamiento Odontológico',
        odontologoNombre: payload.odontologoNombre,
        tipoPago: payload.tipoPago || 'completo',
        metodo: payload.metodo,
        referencia: payload.referencia,
        montoUsd: payload.montoUsd,
        montoBs: payload.montoBs,
        tasaBcv: payload.tasaUsada || tasaBcv,
        nuevoSaldoUsd: payload.nuevoSaldoUsd,
      });
      if (outcome === 'shared') {
        setShareFeedback('📤 Comprobante PNG enviado al menú de compartir.');
      } else if (outcome === 'downloaded') {
        setShareFeedback('📥 Imagen PNG del comprobante descargada para compartir.');
      }
    } catch (err) {
      setShareFeedback(
        err instanceof Error ? err.message : 'No se pudo generar la imagen del comprobante.'
      );
    } finally {
      setIsSharingReceipt(false);
    }
  };

  const montoBsCalculado = (montoUsd * tasaBcv).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  // Analítica Financiera por Período (Hoy / Semana / Mes), Gráfico de Torta y Evaluación Histórica
  const analiticaFinanciera = useMemo(() => {
    const toCaracasYmd = (raw?: string): string => {
      if (!raw) return '';
      const d = new Date(raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`);
      if (isNaN(d.getTime())) return String(raw).slice(0, 10);
      const ve = new Date(d.getTime() - 4 * 60 * 60 * 1000);
      return ve.toISOString().slice(0, 10);
    };

    const hoyYmd = getFechaHoyVenezuelaIso();
    const hoyDate = new Date(`${hoyYmd}T12:00:00Z`);
    const ayerYmd = new Date(hoyDate.getTime() - 86400000).toISOString().slice(0, 10);

    const dayOfWeek = hoyDate.getUTCDay(); // 0=Dom..6=Sab
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const inicioSemanaDate = new Date(hoyDate.getTime() - diffToMonday * 86400000);
    const inicioSemanaYmd = inicioSemanaDate.toISOString().slice(0, 10);
    const inicioSemanaAntYmd = new Date(inicioSemanaDate.getTime() - 7 * 86400000).toISOString().slice(0, 10);
    const finSemanaAntYmd = new Date(inicioSemanaDate.getTime() - 86400000).toISOString().slice(0, 10);

    const mesActualPrefix = hoyYmd.slice(0, 7);
    const [anioNum, mesNum] = mesActualPrefix.split('-').map(Number);
    const mesAntDate = new Date(Date.UTC(anioNum, mesNum - 2, 1));
    const mesAnteriorPrefix = `${mesAntDate.getUTCFullYear()}-${String(mesAntDate.getUTCMonth() + 1).padStart(2, '0')}`;

    const toEgresoYmd = (e: EgresoClinicoItem): string => {
      if (e.fechaEmision && /^\d{4}-\d{2}-\d{2}/.test(e.fechaEmision)) return e.fechaEmision.slice(0, 10);
      return toCaracasYmd(e.createdAt);
    };

    const sumarEgresos = (lista: EgresoClinicoItem[]) => {
      const totalUsd = lista.reduce((acc, e) => acc + Number(e.montoUsd || 0), 0);
      const totalBs = lista.reduce((acc, e) => acc + Number(e.montoBs || Number(e.montoUsd || 0) * (e.tasaBcv || tasaBcv)), 0);
      const fijoUsd = lista.filter((e) => e.clasificacion === 'fijo').reduce((acc, e) => acc + Number(e.montoUsd || 0), 0);
      const variableUsd = lista.filter((e) => e.clasificacion === 'variable').reduce((acc, e) => acc + Number(e.montoUsd || 0), 0);
      const miscelaneoUsd = lista.filter((e) => e.clasificacion === 'miscelaneo').reduce((acc, e) => acc + Number(e.montoUsd || 0), 0);
      return { totalUsd, totalBs, fijoUsd, variableUsd, miscelaneoUsd, count: lista.length };
    };

    const egresosHoy = egresos.filter((e) => toEgresoYmd(e) === hoyYmd);
    const egresosAyer = egresos.filter((e) => toEgresoYmd(e) === ayerYmd);
    const egresosSemana = egresos.filter((e) => {
      const ymd = toEgresoYmd(e);
      return ymd >= inicioSemanaYmd && ymd <= hoyYmd;
    });
    const egresosSemanaAnt = egresos.filter((e) => {
      const ymd = toEgresoYmd(e);
      return ymd >= inicioSemanaAntYmd && ymd <= finSemanaAntYmd;
    });
    const egresosMes = egresos.filter((e) => toEgresoYmd(e).startsWith(mesActualPrefix));
    const egresosMesAnt = egresos.filter((e) => toEgresoYmd(e).startsWith(mesAnteriorPrefix));

    const gastosHoyStats = sumarEgresos(egresosHoy);
    const gastosAyerStats = sumarEgresos(egresosAyer);
    const gastosSemanaStats = sumarEgresos(egresosSemana);
    const gastosSemanaAntStats = sumarEgresos(egresosSemanaAnt);
    const gastosMesStats = sumarEgresos(egresosMes);
    const gastosMesAntStats = sumarEgresos(egresosMesAnt);

    const gastosActivoStats =
      periodoFinanciero === 'hoy'
        ? gastosHoyStats
        : periodoFinanciero === 'semana'
          ? gastosSemanaStats
          : gastosMesStats;
    const gastosPrevioStats =
      periodoFinanciero === 'hoy'
        ? gastosAyerStats
        : periodoFinanciero === 'semana'
          ? gastosSemanaAntStats
          : gastosMesAntStats;

    const sumarLista = (lista: PagoItem[]) => {
      const totalUsd = lista.reduce((acc, p) => acc + Number(p.montoUsd || 0), 0);
      const totalBs = lista.reduce((acc, p) => acc + Number(p.montoBs || Number(p.montoUsd || 0) * tasaBcv), 0);
      const victoriaUsd = lista
        .filter((p) => p.sedeId !== 'tovar')
        .reduce((acc, p) => acc + Number(p.montoUsd || 0), 0);
      const tovarUsd = lista
        .filter((p) => p.sedeId === 'tovar')
        .reduce((acc, p) => acc + Number(p.montoUsd || 0), 0);
      const efectivoUsd = lista
        .filter((p) => p.metodo === 'efectivo_usd' || (p.metodo as string) === 'divisas_efectivo')
        .reduce((acc, p) => acc + Number(p.montoUsd || 0), 0);
      const digitalUsd = Math.max(0, totalUsd - efectivoUsd);
      const digitalBs = lista
        .filter((p) => p.metodo !== 'efectivo_usd' && (p.metodo as string) !== 'divisas_efectivo')
        .reduce((acc, p) => acc + Number(p.montoBs || Number(p.montoUsd || 0) * (p.tasaBcv || tasaBcv)), 0);
      return { totalUsd, totalBs, victoriaUsd, tovarUsd, efectivoUsd, digitalUsd, digitalBs, count: lista.length };
    };

    const pagosHoy = pagosRealizados.filter((p) => toCaracasYmd(p.selladoUtc || p.fechaPago) === hoyYmd);
    const pagosAyer = pagosRealizados.filter((p) => toCaracasYmd(p.selladoUtc || p.fechaPago) === ayerYmd);
    const pagosSemana = pagosRealizados.filter((p) => {
      const ymd = toCaracasYmd(p.selladoUtc || p.fechaPago);
      return ymd >= inicioSemanaYmd && ymd <= hoyYmd;
    });
    const pagosSemanaAnt = pagosRealizados.filter((p) => {
      const ymd = toCaracasYmd(p.selladoUtc || p.fechaPago);
      return ymd >= inicioSemanaAntYmd && ymd <= finSemanaAntYmd;
    });
    const pagosMes = pagosRealizados.filter((p) => toCaracasYmd(p.selladoUtc || p.fechaPago).startsWith(mesActualPrefix));
    const pagosMesAnt = pagosRealizados.filter((p) =>
      toCaracasYmd(p.selladoUtc || p.fechaPago).startsWith(mesAnteriorPrefix)
    );

    const hoyStats = sumarLista(pagosHoy);
    const ayerStats = sumarLista(pagosAyer);
    const semanaStats = sumarLista(pagosSemana);
    const semanaAntStats = sumarLista(pagosSemanaAnt);
    const mesStats = sumarLista(pagosMes);
    const mesAntStats = sumarLista(pagosMesAnt);

    const calcDelta = (actual: number, previo: number) => {
      if (previo <= 0) {
        return { pct: actual > 0 ? 100 : 0, trend: actual > 0 ? ('up' as const) : ('flat' as const), hasBase: false };
      }
      const pct = ((actual - previo) / previo) * 100;
      const trend = pct > 1 ? ('up' as const) : pct < -1 ? ('down' as const) : ('flat' as const);
      return { pct, trend, hasBase: true };
    };

    const activoLista =
      periodoFinanciero === 'hoy' ? pagosHoy : periodoFinanciero === 'semana' ? pagosSemana : pagosMes;
    const activoRaw =
      periodoFinanciero === 'hoy' ? hoyStats : periodoFinanciero === 'semana' ? semanaStats : mesStats;
    const previoRaw =
      periodoFinanciero === 'hoy' ? ayerStats : periodoFinanciero === 'semana' ? semanaAntStats : mesAntStats;

    // Para "hoy", si el backend resumen trae un total mayor (por caché/paginación), respetarlo
    const totalActivoUsd =
      periodoFinanciero === 'hoy' && resumenCobros.cobradoHoyUsd > activoRaw.totalUsd
        ? resumenCobros.cobradoHoyUsd
        : activoRaw.totalUsd;
    const totalActivoBs =
      periodoFinanciero === 'hoy' && resumenCobros.cobradoHoyUsd > activoRaw.totalUsd
        ? resumenCobros.cobradoHoyBs || resumenCobros.cobradoHoyUsd * tasaBcv
        : activoRaw.totalBs;

    const metodosConfig: { id: string; label: string; color: string }[] = [
      { id: 'pago_movil', label: 'Pago Móvil', color: '#22d3ee' },
      { id: 'efectivo_usd', label: 'Efectivo USD', color: '#10b981' },
      { id: 'efectivo_bs', label: 'Efectivo Bs', color: '#fbbf24' },
      { id: 'punto_venta', label: 'Punto Venta', color: '#818cf8' },
      { id: 'transferencia', label: 'Transferencia', color: '#f472b6' },
      { id: 'binance', label: 'Binance', color: '#f59e0b' },
    ];

    const previoLista =
      periodoFinanciero === 'hoy' ? pagosAyer : periodoFinanciero === 'semana' ? pagosSemanaAnt : pagosMesAnt;

    const formatCorta = (ymd: string) =>
      new Date(`${ymd}T12:00:00Z`).toLocaleDateString('es-VE', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
    const hoyConDia = new Date(`${hoyYmd}T12:00:00Z`).toLocaleDateString('es-VE', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const mesNombre = new Date(`${hoyYmd}T12:00:00Z`).toLocaleDateString('es-VE', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const periodoEtiqueta =
      periodoFinanciero === 'hoy'
        ? hoyConDia
        : periodoFinanciero === 'semana'
          ? `Del ${formatCorta(inicioSemanaYmd)} al ${formatCorta(hoyYmd)}`
          : `${mesNombre.charAt(0).toUpperCase() + mesNombre.slice(1)} (01 al ${hoyYmd.slice(8, 10)})`;

    const buildSlices = (lista: PagoItem[]) => {
      const base = lista.reduce((acc, p) => acc + Number(p.montoUsd || 0), 0);
      return {
        base,
        items: metodosConfig
          .map((m) => {
            const sum = lista
              .filter((p) => {
                if (m.id === 'efectivo_usd') return p.metodo === 'efectivo_usd' || (p.metodo as string) === 'divisas_efectivo';
                return p.metodo === m.id;
              })
              .reduce((acc, p) => acc + Number(p.montoUsd || 0), 0);
            return {
              ...m,
              usd: sum,
              pct: base > 0 ? (sum / base) * 100 : 0,
            };
          })
          .filter((s) => s.usd > 0),
      };
    };

    const { base: totalMetodosBase, items: slices } = buildSlices(activoLista);
    const { base: totalPrevioMetodosBase, items: previoSlices } = buildSlices(previoLista);

    // Serie de últimos 7 días para el Balance Financiero en función del tiempo (Ingresos y Gastos)
    const serie7Dias = Array.from({ length: 7 }, (_, idx) => {
      const d = new Date(hoyDate.getTime() - (6 - idx) * 86400000);
      const ymd = d.toISOString().slice(0, 10);
      const delDia = pagosRealizados.filter((p) => toCaracasYmd(p.selladoUtc || p.fechaPago) === ymd);
      const egresosDia = egresos.filter((e) => toEgresoYmd(e) === ymd);
      const usd = delDia.reduce((acc, p) => acc + Number(p.montoUsd || 0), 0);
      const gastosUsd = egresosDia.reduce((acc, e) => acc + Number(e.montoUsd || 0), 0);
      const label = d.toLocaleDateString('es-VE', { weekday: 'short', day: '2-digit', timeZone: 'UTC' });
      return { ymd, label, usd, gastosUsd, count: delDia.length, gastosCount: egresosDia.length };
    });

    const balanceNetoActivoUsd = Number((totalActivoUsd - gastosActivoStats.totalUsd).toFixed(2));
    const balanceNetoActivoBs = Number((totalActivoBs - gastosActivoStats.totalBs).toFixed(2));

    const totalFlujoActual = totalActivoUsd + gastosActivoStats.totalUsd;
    const flujoSlices = [
      {
        id: 'ingresos',
        label: 'Ingresos',
        color: '#10b981',
        usd: totalActivoUsd,
        pct: totalFlujoActual > 0 ? (totalActivoUsd / totalFlujoActual) * 100 : 0,
      },
      {
        id: 'gasto_fijo',
        label: 'Gastos Fijos',
        color: '#f43f5e',
        usd: gastosActivoStats.fijoUsd,
        pct: totalFlujoActual > 0 ? (gastosActivoStats.fijoUsd / totalFlujoActual) * 100 : 0,
      },
      {
        id: 'gasto_var',
        label: 'Gastos Variables',
        color: '#fb923c',
        usd: gastosActivoStats.variableUsd,
        pct: totalFlujoActual > 0 ? (gastosActivoStats.variableUsd / totalFlujoActual) * 100 : 0,
      },
      {
        id: 'gasto_misc',
        label: 'Misceláneos',
        color: '#c084fc',
        usd: gastosActivoStats.miscelaneoUsd,
        pct: totalFlujoActual > 0 ? (gastosActivoStats.miscelaneoUsd / totalFlujoActual) * 100 : 0,
      },
    ].filter((s) => s.usd > 0);

    const totalFlujoPrevio = previoRaw.totalUsd + gastosPrevioStats.totalUsd;
    const flujoPrevioSlices = [
      {
        id: 'ingresos_prev',
        label: 'Ingresos Ant.',
        color: '#10b981',
        usd: previoRaw.totalUsd,
        pct: totalFlujoPrevio > 0 ? (previoRaw.totalUsd / totalFlujoPrevio) * 100 : 0,
      },
      {
        id: 'gastos_prev',
        label: 'Gastos Ant.',
        color: '#f43f5e',
        usd: gastosPrevioStats.totalUsd,
        pct: totalFlujoPrevio > 0 ? (gastosPrevioStats.totalUsd / totalFlujoPrevio) * 100 : 0,
      },
    ].filter((s) => s.usd > 0);

    return {
      totalActivoUsd,
      totalActivoBs,
      victoriaUsd:
        periodoFinanciero === 'hoy' && resumenCobros.victoria?.cobradoHoyUsd > activoRaw.victoriaUsd
          ? Number(resumenCobros.victoria.cobradoHoyUsd)
          : activoRaw.victoriaUsd,
      tovarUsd:
        periodoFinanciero === 'hoy' && resumenCobros.tovar?.cobradoHoyUsd > activoRaw.tovarUsd
          ? Number(resumenCobros.tovar.cobradoHoyUsd)
          : activoRaw.tovarUsd,
      efectivoUsd:
        periodoFinanciero === 'hoy' && resumenCobros.efectivoDivisasUsd > activoRaw.efectivoUsd
          ? resumenCobros.efectivoDivisasUsd
          : activoRaw.efectivoUsd,
      digitalUsd:
        periodoFinanciero === 'hoy' && resumenCobros.digitalUsd > activoRaw.digitalUsd
          ? resumenCobros.digitalUsd
          : activoRaw.digitalUsd,
      digitalBs:
        periodoFinanciero === 'hoy' && resumenCobros.digitalUsd > activoRaw.digitalUsd
          ? resumenCobros.digitalUsd * tasaBcv
          : activoRaw.digitalBs,
      countActivo: activoRaw.count,
      countPrevio: previoRaw.count,
      totalPrevioUsd: previoRaw.totalUsd,
      periodoEtiqueta,
      deltaActivo: calcDelta(totalActivoUsd, previoRaw.totalUsd),
      hoyStats,
      ayerStats,
      deltaHoy: calcDelta(hoyStats.totalUsd, ayerStats.totalUsd),
      semanaStats,
      semanaAntStats,
      deltaSemana: calcDelta(semanaStats.totalUsd, semanaAntStats.totalUsd),
      mesStats,
      mesAntStats,
      deltaMes: calcDelta(mesStats.totalUsd, mesAntStats.totalUsd),
      slices,
      previoSlices,
      flujoSlices,
      flujoPrevioSlices,
      gastosActivoStats,
      gastosPrevioStats,
      gastosHoyStats,
      gastosAyerStats,
      gastosSemanaStats,
      gastosSemanaAntStats,
      gastosMesStats,
      gastosMesAntStats,
      balanceNetoActivoUsd,
      balanceNetoActivoBs,
      totalMetodosBase,
      totalPrevioMetodosBase,
      serie7Dias,
    };
  }, [pagosRealizados, egresos, periodoFinanciero, resumenCobros, tasaBcv]);

  // Métodos de Pago disponibles (incluye Binance Pay)
  const METODOS_PAGO: { id: MetodoPago; label: string; icon: string; esEfectivo?: boolean }[] = [
    { id: 'pago_movil', label: 'Pago Móvil', icon: 'smartphone' },
    { id: 'efectivo_usd', label: 'Efectivo USD', icon: 'payments', esEfectivo: true },
    { id: 'efectivo_bs', label: 'Efectivo Bs.', icon: 'local_atm', esEfectivo: true },
    { id: 'punto_venta', label: 'Punto Venta', icon: 'credit_card' },
    { id: 'transferencia', label: 'Transferencia', icon: 'account_balance' },
    { id: 'binance', label: 'Binance Pay', icon: 'currency_bitcoin' },
  ];

  const animEfectivoUsd = useAnimatedNumber(analiticaFinanciera.efectivoUsd);
  const animDigitalUsd = useAnimatedNumber(analiticaFinanciera.digitalUsd);
  const animDigitalBs = useAnimatedNumber(analiticaFinanciera.digitalBs);
  const animPendientesUsd = useAnimatedNumber(resumenCobros.presupuestosPendientesUsd);
  const animTotalActivoUsd = useAnimatedNumber(analiticaFinanciera.totalActivoUsd);
  const animCountActivo = useAnimatedNumber(analiticaFinanciera.countActivo, 500);
  const animGastosUsd = useAnimatedNumber(analiticaFinanciera.gastosActivoStats.totalUsd);
  const animGastosBs = useAnimatedNumber(analiticaFinanciera.gastosActivoStats.totalBs);
  const animBalanceNetoUsd = useAnimatedNumber(analiticaFinanciera.balanceNetoActivoUsd);

  // Cargar Presupuestos y Métricas de Cobros desde D1
  const cargarPresupuestosYResumen = async (sedeFiltro = filtroSedeFinanciera) => {
    setIsLoadingPresupuestos(true);
    try {
      const [presupuestosData, resumenData] = await Promise.all([
        ApiClient.getPresupuestos(sedeFiltro === 'ambas' ? undefined : (sedeFiltro as any)),
        ApiClient.getResumenCobros(sedeFiltro),
      ]);

      setPresupuestos(presupuestosData || []);

      // Auto-seleccionar paciente proveniente de Agenda ("Cobrar")
      if (typeof window !== 'undefined' && Array.isArray(presupuestosData) && presupuestosData.length > 0) {
        const targetPacId = localStorage.getItem('odontosalud_selected_paciente_id');
        const targetCed = localStorage.getItem('odontosalud_selected_paciente_cedula');
        if (targetPacId || targetCed) {
          const cleanTargetCed = (targetCed || '').replace(/[^0-9]/g, '');
          const matchPresupuesto = presupuestosData.find((p) => {
            const tieneSaldo =
              (p.saldoPendienteUsd !== undefined
                ? p.saldoPendienteUsd
                : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd)) > 0;
            if (!tieneSaldo) return false;
            if (targetPacId && p.pacienteId === targetPacId) return true;
            if (cleanTargetCed && (p.pacienteCedula || '').replace(/[^0-9]/g, '') === cleanTargetCed) {
              return true;
            }
            return false;
          });
          if (matchPresupuesto) {
            const saldoMatch =
              matchPresupuesto.saldoPendienteUsd !== undefined
                ? matchPresupuesto.saldoPendienteUsd
                : Math.max(0, matchPresupuesto.montoTotalUsd - matchPresupuesto.montoAbonadoUsd);
            setSelectedPresupuestoId(matchPresupuesto.id);
            setTipoPago('completo');
            setMontoUsd(saldoMatch > 0 ? saldoMatch : matchPresupuesto.montoTotalUsd);
          }
          localStorage.removeItem('odontosalud_selected_paciente_id');
          localStorage.removeItem('odontosalud_selected_paciente_cedula');
        }
      }

      if (resumenData?.success) {
        setResumenCobros({
          cobradoHoyUsd: resumenData.cobradoHoyUsd || 0,
          cobradoHoyBs: resumenData.cobradoHoyBs || (resumenData.cobradoHoyUsd * tasaBcv),
          efectivoDivisasUsd: resumenData.efectivoDivisasUsd || 0,
          efectivoBs: resumenData.efectivoBs || 0,
          digitalUsd: resumenData.digitalUsd || 0,
          presupuestosPendientesUsd: resumenData.presupuestosPendientesUsd || 0,
          totalPresupuestosActivos: resumenData.totalPresupuestosActivos || 0,
          consolidado: resumenData.consolidado,
          victoria: resumenData.victoria,
          tovar: resumenData.tovar,
        });
      }
    } catch (err) {
      console.error('Error al cargar presupuestos y resumen de cobros:', err);
    } finally {
      setIsLoadingPresupuestos(false);
    }
  };

  // Cargar historial de pagos realizados desde D1
  const cargarPagosRealizados = async (sedeFiltro = filtroSedeFinanciera) => {
    setIsLoadingPagos(true);
    try {
      const data = await ApiClient.getPagos(sedeFiltro === 'ambas' ? undefined : (sedeFiltro as any));
      setPagosRealizados(data || []);
    } catch (err) {
      console.error('Error cargando pagos realizados:', err);
    } finally {
      setIsLoadingPagos(false);
    }
  };

  useEffect(() => {
    let active = true;
    detectSedeSilenciosa(sedeId).then((res) => {
      if (!active) return;
      setUbicacionDetectada(res);
      if (isRecepcionOnly) {
        setFiltroSedeFinanciera(res.sedeId);
        setPeriodoFinanciero('hoy');
      }
    });
    return () => {
      active = false;
    };
  }, [sedeId, isRecepcionOnly]);

  useEffect(() => {
    const onPagosUpdated = () => {
      cargarPresupuestosYResumen(filtroSedeFinanciera);
      cargarPagosRealizados(filtroSedeFinanciera);
    };
    window.addEventListener('odontosalud_pagos_updated', onPagosUpdated);
    return () => window.removeEventListener('odontosalud_pagos_updated', onPagosUpdated);
  }, [filtroSedeFinanciera]);

  // Cargar datos de honorarios y odontólogos
  const cargarDatosHonorarios = async () => {
    try {
      const data = await ApiClient.getControlData();
      if (data?.odontologos) {
        setOdontologos(data.odontologos);
      }
      if (data?.higienistas) {
        setHigienistas(data.higienistas);
      }
      if (data?.tratamientos && data.tratamientos.length > 0) {
        setTratamientosCatalogo(data.tratamientos.map((t) => t.nombre).filter(Boolean));
      }

      if (selectedDoctorId && selectedDoctorId !== 'todos') {
        const res = await ApiClient.getTratamientosRealizadosOdontologo(selectedDoctorId);
        if (res.success) {
          setTratamientosHonorarios(res.tratamientos);
        }
      } else {
        const res = await ApiClient.getTratamientosRealizados({
          sedeId: filtroSedeFinanciera === 'ambas' ? undefined : (filtroSedeFinanciera as any),
        });
        if (res.success) {
          setTratamientosHonorarios(res.tratamientos);
        }
      }
    } catch (err) {
      console.error('Error cargando honorarios:', err);
    }
  };

  useEffect(() => {
    cargarPresupuestosYResumen(filtroSedeFinanciera);
    cargarPagosRealizados(filtroSedeFinanciera);
  }, [filtroSedeFinanciera, sedeId]);

  useEffect(() => {
    cargarDatosHonorarios();
  }, [selectedDoctorId, filtroSedeFinanciera]);

  // Manejar selección de un presupuesto para cobrar en Box
  const seleccionarPresupuestoParaCobro = (p: Presupuesto) => {
    setSelectedPresupuestoId(p.id);
    const saldo = p.saldoPendienteUsd !== undefined ? p.saldoPendienteUsd : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd);
    setTipoPago('completo');
    setMontoUsd(saldo > 0 ? saldo : p.montoTotalUsd);
    setErrorCobro(null);

    // Desplazar suavemente hacia el formulario de cobro
    const formElement = document.getElementById('form-cobro-box');
    if (formElement) {
      formElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  // 1. Reservas y anticipos reales por conciliar desde D1 (cero IDs ficticios que generen 404)
  const reservasCitasPorConciliar = useMemo(() => {
    return presupuestos
      .filter((p) => {
        const saldo =
          p.saldoPendienteUsd !== undefined
            ? p.saldoPendienteUsd
            : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd);
        return saldo > 0 && /reserva|abono|cita/i.test(p.procedimiento || '');
      })
      .map((p) => {
        const saldo =
          p.saldoPendienteUsd !== undefined
            ? p.saldoPendienteUsd
            : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd);
        return {
          id: p.id,
          presupuestoId: p.id,
          codigo: p.codigo,
          pacienteNombre: p.pacienteNombre || 'Paciente',
          pacienteCedula: p.pacienteCedula || '',
          procedimiento: p.procedimiento || 'Abono de Reserva / Cita',
          montoTotalUsd: p.montoTotalUsd,
          montoAbonadoUsd: p.montoAbonadoUsd,
          saldoPendienteUsd: saldo,
          sedeId: p.sedeId,
          badgeTexto: `Reserva $${saldo.toFixed(0)} • Pendiente`,
          referenciaSugerida: p.referenciaReservaCita || '',
          fechaTexto: p.createdAt ? p.createdAt.split('T')[0] : 'Hoy',
          doctorTratante: 'Staff OdontoSalud',
        };
      });
  }, [presupuestos]);

  // Manejar selección de una reserva de cita para conciliar en Box
  const seleccionarReservaParaCobro = (res: any) => {
    setSelectedPresupuestoId(res.presupuestoId);
    setTipoPago('completo');
    setMontoUsd(res.saldoPendienteUsd);
    setReferencia(res.referenciaSugerida || '');
    setErrorCobro(null);

    const formElement = document.getElementById('form-cobro-box');
    if (formElement) {
      formElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const presupuestoSeleccionado = useMemo(() => {
    const foundP = presupuestos.find((p) => p.id === selectedPresupuestoId);
    if (foundP) return foundP;
    const foundR = reservasCitasPorConciliar.find(
      (r: any) => r.presupuestoId === selectedPresupuestoId || r.id === selectedPresupuestoId
    );
    if (foundR) {
      return {
        id: foundR.presupuestoId,
        codigo: foundR.codigo,
        pacienteId: foundR.id,
        pacienteNombre: foundR.pacienteNombre,
        pacienteCedula: foundR.pacienteCedula,
        sedeId: foundR.sedeId,
        montoTotalUsd: foundR.montoTotalUsd,
        montoAbonadoUsd: 0,
        saldoPendienteUsd: foundR.saldoPendienteUsd,
        tasaBcvReferencia: tasaBcv,
        procedimiento: foundR.procedimiento,
        estado: 'en_espera' as const,
        createdAt: new Date().toISOString(),
        abonoReservaCitaUsd: foundR.montoTotalUsd,
        referenciaReservaCita: foundR.referenciaSugerida,
        doctorTratante: foundR.doctorTratante,
      };
    }
    return undefined;
  }, [presupuestos, selectedPresupuestoId, reservasCitasPorConciliar, tasaBcv]);

  // Evaluar calidad visual del comprobante en cliente (resolución, iluminación y contraste)
  const evaluarCalidadComprobante = async (
    dataUrl: string,
    ocrData: BankOcrResult | null
  ): Promise<{ apta: boolean; titulo: string; detalle: string }> => {
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('No se pudo leer la imagen'));
        img.src = dataUrl;
      });
      const minDim = Math.min(img.width, img.height);
      if (minDim < 300) {
        return {
          apta: false,
          titulo: 'Hay que mejorar la foto',
          detalle: `Resolución baja (${img.width}×${img.height}px). Acerca más la cámara o usa la captura original.`,
        };
      }
      const c = document.createElement('canvas');
      const scale = Math.min(1, 240 / Math.max(img.width, img.height));
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
        let sum = 0;
        let sumSq = 0;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 16) {
          const lum = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
          sum += lum;
          sumSq += lum * lum;
          count++;
        }
        const mean = count > 0 ? sum / count : 128;
        const variance = count > 0 ? Math.max(0, sumSq / count - mean * mean) : 900;
        const stdDev = Math.sqrt(variance);

        if (mean < 38 || mean > 244) {
          return {
            apta: false,
            titulo: 'Hay que mejorar la foto',
            detalle: mean < 38 ? 'Imagen muy oscura. Toma la foto con mejor iluminación.' : 'Exceso de brillo o reflejo. Evita destellos sobre el comprobante.',
          };
        }
        if (stdDev < 22) {
          return {
            apta: false,
            titulo: 'Hay que mejorar la foto',
            detalle: 'Imagen borrosa o con bajo contraste. Enfoca el texto del comprobante.',
          };
        }
      }
      if (ocrData && (ocrData.referencia || ocrData.monto)) {
        return {
          apta: true,
          titulo: 'Imagen apta',
          detalle: 'Comprobante nítido, legible y verificado automáticamente.',
        };
      }
      return {
        apta: true,
        titulo: 'Imagen apta',
        detalle: 'Buena nitidez, iluminación y resolución para respaldo.',
      };
    } catch {
      return {
        apta: false,
        titulo: 'Hay que mejorar la foto',
        detalle: 'No se pudo verificar la nitidez. Intenta adjuntarla nuevamente.',
      };
    }
  };

  // Manejar captura o subida de foto del comprobante con Canvas Único + OCR de 2 Capas Escalonadas
  const handleSubirComprobante = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsCompressingFoto(true);
    setIsScanningOcr(true);
    setOcrProgreso(10);
    setOcrResultado(null);
    setOcrMontoAplicadoMsg(null);
    setCalidadFotoComprobante(null);

    try {
      const { compressedDataUrl, ocrCanvas } = await prepareBankReceiptBuffers(file, {
        maxWidth: 1024,
        maxHeight: 1024,
        quality: 0.78,
      });
      setFotoComprobante(compressedDataUrl);

      const presupuestoEsperado =
        ((xpressEnabled || !selectedPresupuestoId) &&
        xpressModoDeuda !== 'nuevo_cobro' &&
        xpressPresupuestoDeudaActivo)
          ? xpressPresupuestoDeudaActivo
          : presupuestoSeleccionado;
      const saldoEsperadoUsd = presupuestoEsperado
        ? presupuestoEsperado.saldoPendienteUsd !== undefined
          ? presupuestoEsperado.saldoPendienteUsd
          : Math.max(0, presupuestoEsperado.montoTotalUsd - presupuestoEsperado.montoAbonadoUsd)
        : montoUsd > 0
          ? montoUsd
          : undefined;

      // Ejecutar OCR en 2 capas (Capa 1 Nativo/Tesseract -> Early Exit; Capa 2 env.AI solo si media/baja)
      const ocrData = await scanBankReceipt(file, (p) => setOcrProgreso(p), {
        ocrCanvas,
        compressedDataUrl,
        expectedMontoUsd: saldoEsperadoUsd && saldoEsperadoUsd > 0 ? saldoEsperadoUsd : undefined,
        tasaBcv,
        onEdgeFallback: (dataUrl) =>
          ApiClient.escanearComprobanteEdge(dataUrl, presupuestoEsperado?.sedeId || (sedeId as any)),
      });
      setOcrResultado(ocrData);
      const calidad = await evaluarCalidadComprobante(compressedDataUrl, ocrData);
      setCalidadFotoComprobante(calidad);

      // Autocompletar referencia si fue detectada
      if (ocrData.referencia) {
        setReferencia(ocrData.referencia);
      }

      // Autocompletar monto en USD y conciliar saldos automáticamente si el OCR leyó el monto
      const ocrUsd = getOcrMontoUsd(ocrData);
      if (ocrUsd && ocrUsd > 0) {
        if (
          (xpressEnabled || !selectedPresupuestoId) &&
          xpressPacienteEncontrado &&
          xpressPacienteEncontrado.presupuestosPendientes.length > 0 &&
          xpressModoDeuda !== 'nuevo_cobro'
        ) {
          const targetDeuda =
            xpressPacienteEncontrado.presupuestosPendientes.find((p) => p.id === xpressDeudaPresupuestoId) ||
            xpressPacienteEncontrado.presupuestosPendientes[0];
          aplicarOcrASaldoDeudor(ocrUsd, targetDeuda, true);
        } else if (!xpressEnabled && presupuestoSeleccionado) {
          aplicarOcrASaldoDeudor(ocrUsd, presupuestoSeleccionado, false);
        } else {
          setMontoUsd(ocrUsd);
          setOcrMontoAplicadoMsg(
            `Monto autocompletado por OCR: $${ocrUsd.toFixed(2)} USD${
              ocrData.moneda === 'BS' && ocrData.monto
                ? ` (${ocrData.monto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs ÷ ${tasaBcv.toFixed(2)})`
                : ''
            }.`
          );
          if (missingFieldId === 'cobro-monto-usd') setMissingFieldId(null);
        }
      }

      // Ajustar método de pago automáticamente según la información detectada por OCR
      const textoOcrLower = `${ocrData.banco || ''} ${ocrData.textoCompleto || ''}`.toLowerCase();
      let metodoOcrDetectado: MetodoPago | null = null;
      if (/binance|usdt|trc20|bep20|pay\s*id/.test(textoOcrLower)) {
        metodoOcrDetectado = 'binance';
      } else if (/punto\s*de\s*venta|platco|credicard|lote|visa|mastercard|maestro|t\.?d\.?[dc]|d[eé]bito|cr[eé]dito/.test(textoOcrLower)) {
        metodoOcrDetectado = 'punto_venta';
      } else if (/pago\s*m[oó]vil|pagomovil|tpago|dinero\s*r[aá]pido|bdv|banesco|mercantil|provincial|bancamiga|bnc|bancaribe/.test(textoOcrLower)) {
        metodoOcrDetectado = /transferencia/.test(textoOcrLower) && !/pago\s*m[oó]vil|pagomovil|tpago/.test(textoOcrLower)
          ? 'transferencia'
          : 'pago_movil';
      } else if (/transferencia|cuenta\s*(?:corriente|ahorro)|zelle/.test(textoOcrLower)) {
        metodoOcrDetectado = 'transferencia';
      } else if (ocrData.moneda === 'BS' && ocrData.referencia) {
        metodoOcrDetectado = 'pago_movil';
      }

      if (metodoOcrDetectado) {
        setMetodo(metodoOcrDetectado);
        if (missingFieldId === 'cobro-metodo-pago') setMissingFieldId(null);
      }
      if (ocrData.referencia && missingFieldId === 'cobro-referencia') {
        setMissingFieldId(null);
      }
    } catch (err) {
      console.error('Error procesando comprobante:', err);
      const reader = new FileReader();
      reader.onload = () => setFotoComprobante(reader.result as string);
      reader.readAsDataURL(file);
    } finally {
      setIsCompressingFoto(false);
      setIsScanningOcr(false);
    }
  };

  // Manejar captura o subida de foto del comprobante de liquidación de honorarios
  const handleSubirComprobanteLiquidacion = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsCompressingFotoLiq(true);
    try {
      const compressed = await compressImage(file, { maxWidth: 1280, maxHeight: 1280, quality: 0.75 });
      setFotoComprobanteLiq(compressed);
    } catch (err) {
      console.error('Error comprimiendo comprobante de liquidación:', err);
      const reader = new FileReader();
      reader.onload = () => setFotoComprobanteLiq(reader.result as string);
      reader.readAsDataURL(file);
    } finally {
      setIsCompressingFotoLiq(false);
    }
  };

  // Posicionar y enfocar automáticamente el campo faltante en la tarjeta Cobranza
  const focusAndScrollCobroField = (elementId: string) => {
    setMissingFieldId(elementId);
    const el = document.getElementById(elementId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      if (typeof (el as HTMLElement).focus === 'function') {
        (el as HTMLElement).focus({ preventScroll: true });
      }
    }, 180);
  };

  const xpressPresupuestoDeudaActivo = useMemo(() => {
    if (!xpressPacienteEncontrado || xpressModoDeuda === 'nuevo_cobro') return undefined;
    const lista = xpressPacienteEncontrado.presupuestosPendientes || [];
    if (lista.length === 0) return undefined;
    return lista.find((p) => p.id === xpressDeudaPresupuestoId) || lista[0];
  }, [xpressPacienteEncontrado, xpressModoDeuda, xpressDeudaPresupuestoId]);

  const esConciliacionDeudaXpress =
    (xpressEnabled || !selectedPresupuestoId) &&
    Boolean(xpressPresupuestoDeudaActivo) &&
    (xpressModoDeuda === 'pago_total' || xpressModoDeuda === 'amortizacion');

  const getOcrMontoUsd = (ocr: BankOcrResult | null): number | null => {
    if (!ocr || !ocr.monto || ocr.monto <= 0) return null;
    if (ocr.moneda === 'BS') {
      return tasaBcv > 0 ? Number((ocr.monto / tasaBcv).toFixed(2)) : null;
    }
    return Number(ocr.monto.toFixed(2));
  };

  const vincularCamposDeudaXpress = (deuda: Presupuesto) => {
    setXpressDeudaPresupuestoId(deuda.id);
    if (deuda.procedimiento) setXpressTratamiento(deuda.procedimiento);
    if (deuda.odontologoId) {
      setXpressOdontologoId(deuda.odontologoId);
    } else if (deuda.odontologoNombre || deuda.doctorTratante) {
      const targetName = (deuda.odontologoNombre || deuda.doctorTratante || '').toLowerCase();
      const matchedDoc = odontologos.find(
        (d) => d.nombres.toLowerCase().includes(targetName) || targetName.includes(d.nombres.toLowerCase())
      );
      if (matchedDoc) setXpressOdontologoId(matchedDoc.id);
    }
    if (deuda.higienistaId) {
      setXpressHigienistaId(deuda.higienistaId);
      setShowAllHigienistas(false);
    }
  };

  const aplicarOcrASaldoDeudor = (ocrUsd: number, deuda: Presupuesto, esXpress: boolean) => {
    const saldo =
      deuda.saldoPendienteUsd !== undefined
        ? deuda.saldoPendienteUsd
        : Math.max(0, Number((deuda.montoTotalUsd - deuda.montoAbonadoUsd).toFixed(2)));
    if (esXpress) {
      vincularCamposDeudaXpress(deuda);
    }
    setCostoTotalTratamientoUsd(deuda.montoTotalUsd);

    if (Math.abs(ocrUsd - saldo) <= 0.5) {
      setMontoUsd(saldo);
      setTipoPago('completo');
      if (esXpress) setXpressModoDeuda('pago_total');
      setOcrMontoAplicadoMsg(
        `OCR concilió Pago Total ($${saldo.toFixed(2)} USD) en ${deuda.codigo} • Saldo restante: $0.00 (Solvente).`
      );
    } else if (ocrUsd < saldo) {
      const restante = Math.max(0, Number((saldo - ocrUsd).toFixed(2)));
      setMontoUsd(ocrUsd);
      setTipoPago('abono');
      if (esXpress) setXpressModoDeuda('amortizacion');
      setOcrMontoAplicadoMsg(
        `OCR autocompletó Amortización ($${ocrUsd.toFixed(2)} USD) en ${deuda.codigo} • Saldo restante: $${restante.toFixed(2)} USD.`
      );
    } else {
      setMontoUsd(ocrUsd);
      setTipoPago('completo');
      if (esXpress) setXpressModoDeuda('pago_total');
      setOcrMontoAplicadoMsg(
        `⚠️ El monto OCR ($${ocrUsd.toFixed(2)} USD) supera el saldo pendiente ($${saldo.toFixed(2)} USD) en ${deuda.codigo}. Ajusta el monto antes de registrar.`
      );
    }
    if (missingFieldId === 'cobro-monto-usd') setMissingFieldId(null);
  };

  const seleccionarModoDeudaXpress = (
    modo: 'pago_total' | 'amortizacion' | 'nuevo_cobro',
    deudaOverride?: Presupuesto
  ) => {
    const deuda =
      deudaOverride ||
      xpressPacienteEncontrado?.presupuestosPendientes.find((p) => p.id === xpressDeudaPresupuestoId) ||
      xpressPacienteEncontrado?.presupuestosPendientes[0];

    setXpressModoDeuda(modo);
    setErrorCobro(null);
    if (missingFieldId === 'cobro-conciliacion-deuda') setMissingFieldId(null);

    if (modo === 'nuevo_cobro' || !deuda) {
      setTipoPago('completo');
      setCostoTotalTratamientoUsd(0);
      const ocrUsd = getOcrMontoUsd(ocrResultado);
      if (ocrUsd && ocrUsd > 0) {
        setMontoUsd(ocrUsd);
      } else {
        setMontoUsd(0);
      }
      setOcrMontoAplicadoMsg(null);
      return;
    }

    vincularCamposDeudaXpress(deuda);
    const saldo =
      deuda.saldoPendienteUsd !== undefined
        ? deuda.saldoPendienteUsd
        : Math.max(0, Number((deuda.montoTotalUsd - deuda.montoAbonadoUsd).toFixed(2)));
    const ocrUsd = getOcrMontoUsd(ocrResultado);

    setCostoTotalTratamientoUsd(deuda.montoTotalUsd);
    if (modo === 'pago_total') {
      setTipoPago('completo');
      setMontoUsd(saldo);
      if (ocrUsd && Math.abs(ocrUsd - saldo) > 0.5) {
        setOcrMontoAplicadoMsg(
          `Saldo total fijado en $${saldo.toFixed(2)} USD (OCR leyó $${ocrUsd.toFixed(2)} USD).`
        );
      }
    } else {
      setTipoPago('abono');
      if (ocrUsd && ocrUsd > 0 && ocrUsd < saldo) {
        const restante = Math.max(0, Number((saldo - ocrUsd).toFixed(2)));
        setMontoUsd(ocrUsd);
        setOcrMontoAplicadoMsg(
          `Amortización autocompletada desde OCR ($${ocrUsd.toFixed(2)} USD) • Saldo restante: $${restante.toFixed(2)} USD.`
        );
      } else if (montoUsd <= 0 || montoUsd >= saldo) {
        setMontoUsd(Number(Math.max(1, Math.round((saldo / 2) * 100) / 100).toFixed(2)));
      }
    }
  };

  const consultarPacienteYSaldoPorCedula = async (rawDigits: string, force = false) => {
    const cleanDigits = rawDigits.replace(/[^0-9]/g, '');
    if (cleanDigits.length < 5) {
      setXpressPacienteEncontrado(null);
      setXpressCedulaConsultada('');
      setXpressModoDeuda('nuevo_cobro');
      setXpressDeudaPresupuestoId('');
      return;
    }
    if (!force && cleanDigits === xpressCedulaConsultada) return;

    const seq = ++xpressLookupSeqRef.current;
    setIsSearchingXpressCedula(true);
    try {
      const pac = await ApiClient.buscarPacientePorCedula(cleanDigits);
      if (seq !== xpressLookupSeqRef.current) return;
      setXpressCedulaConsultada(cleanDigits);

      const deudasLocales = presupuestos.filter((p) => {
        const cedP = (p.pacienteCedula || '').replace(/[^0-9]/g, '');
        const saldoP =
          p.saldoPendienteUsd !== undefined
            ? p.saldoPendienteUsd
            : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd);
        return (
          cedP === cleanDigits &&
          p.estado !== 'anulado' &&
          p.estado !== 'pagado' &&
          saldoP > 0
        );
      });

      const mapaDeudas = new Map<string, Presupuesto>();
      (pac?.presupuestosPendientes || []).forEach((p) => mapaDeudas.set(p.id, p));
      deudasLocales.forEach((p) => {
        if (!mapaDeudas.has(p.id)) mapaDeudas.set(p.id, p);
      });
      const pendientes = Array.from(mapaDeudas.values());

      if (!pac && pendientes.length === 0) {
        setXpressPacienteEncontrado(null);
        setXpressModoDeuda('nuevo_cobro');
        setXpressDeudaPresupuestoId('');
        return;
      }

      const esEnmascarado = Boolean((pac as any)?.masked) || String(pac?.nombres || '').includes('****');
      const nombreResuelto = (!esEnmascarado ? pac?.nombres : '') || pendientes[0]?.pacienteNombre || '';
      const telefonoResuelto = !esEnmascarado && pac?.telefono && !String(pac.telefono).includes('****')
        ? String(pac.telefono)
        : '';
      const cedulaResuelta = pac?.cedula || pendientes[0]?.pacienteCedula || `${xpressCedulaTipo}-${cleanDigits}`;
      const saldoTotal = Number(
        pendientes
          .reduce(
            (acc, p) =>
              acc +
              (p.saldoPendienteUsd !== undefined
                ? p.saldoPendienteUsd
                : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd)),
            0
          )
          .toFixed(2)
      );

      setXpressPacienteEncontrado({
        id: pac?.id || pendientes[0]?.pacienteId || cleanDigits,
        nombres: nombreResuelto,
        cedula: cedulaResuelta,
        saldoDeudorTotalUsd: saldoTotal,
        presupuestosPendientes: pendientes,
      });

      if (nombreResuelto) {
        setXpressNombre(nombreResuelto);
        if (missingFieldId === 'cobro-nombre') setMissingFieldId(null);
      }
      if (telefonoResuelto) {
        setXpressTelefono(telefonoResuelto);
      }

      if (pendientes.length > 0) {
        const primeraDeuda = pendientes[0];
        vincularCamposDeudaXpress(primeraDeuda);
        setShowAllOdontologos(false);
        const ocrUsd = getOcrMontoUsd(ocrResultado);
        if (ocrUsd && ocrUsd > 0) {
          aplicarOcrASaldoDeudor(ocrUsd, primeraDeuda, true);
        } else {
          const saldoPrimera =
            primeraDeuda.saldoPendienteUsd !== undefined
              ? primeraDeuda.saldoPendienteUsd
              : Math.max(0, Number((primeraDeuda.montoTotalUsd - primeraDeuda.montoAbonadoUsd).toFixed(2)));
          setCostoTotalTratamientoUsd(primeraDeuda.montoTotalUsd);
          if (tipoPago === 'abono') {
            setXpressModoDeuda('amortizacion');
            if (montoUsd <= 0 || montoUsd >= saldoPrimera) {
              setMontoUsd(Number(Math.max(1, Math.round((saldoPrimera / 2) * 100) / 100).toFixed(2)));
            }
          } else {
            setXpressModoDeuda('pago_total');
            setTipoPago('completo');
            setMontoUsd(saldoPrimera);
          }
        }
      } else {
        setXpressModoDeuda('nuevo_cobro');
        setXpressDeudaPresupuestoId('');
      }
    } finally {
      if (seq === xpressLookupSeqRef.current) {
        setIsSearchingXpressCedula(false);
      }
    }
  };

  useEffect(() => {
    if (!xpressEnabled && selectedPresupuestoId) return;
    const cleanDigits = xpressCedulaNum.replace(/[^0-9]/g, '');
    if (cleanDigits.length < 5) {
      if (xpressPacienteEncontrado || xpressCedulaConsultada) {
        setXpressPacienteEncontrado(null);
        setXpressCedulaConsultada('');
        setXpressModoDeuda('nuevo_cobro');
        setXpressDeudaPresupuestoId('');
      }
      return;
    }
    const timer = window.setTimeout(() => {
      void consultarPacienteYSaldoPorCedula(cleanDigits);
    }, 380);
    return () => window.clearTimeout(timer);
  }, [xpressCedulaNum, xpressEnabled, selectedPresupuestoId]);

  const isCobroFormComplete = useMemo(() => {
    if (montoUsd <= 0 || !metodo) return false;
    const esEfectivo = metodo === 'efectivo_usd' || metodo === 'efectivo_bs' || (metodo as string) === 'divisas_efectivo';
    if (!esEfectivo && !referencia.trim()) return false;
    if (xpressEnabled || !selectedPresupuestoId) {
      if (xpressPacienteEncontrado && xpressPacienteEncontrado.presupuestosPendientes.length > 0 && xpressModoDeuda === 'pendiente_elegir') {
        return false;
      }
      if (esConciliacionDeudaXpress && xpressPresupuestoDeudaActivo) {
        const saldo =
          xpressPresupuestoDeudaActivo.saldoPendienteUsd !== undefined
            ? xpressPresupuestoDeudaActivo.saldoPendienteUsd
            : Math.max(0, xpressPresupuestoDeudaActivo.montoTotalUsd - xpressPresupuestoDeudaActivo.montoAbonadoUsd);
        return montoUsd <= saldo + 0.01;
      }
      const nombreTrim = xpressNombre.trim();
      const cedulaDigits = xpressCedulaNum.replace(/[^0-9]/g, '');
      const tratTrim = xpressTratamiento.trim();
      if (nombreTrim.length < 3 || !nombreTrim.includes(' ')) return false;
      if (cedulaDigits.length < 5 || cedulaDigits.length > 10) return false;
      if (tratTrim.length < 2 || !xpressOdontologoId) return false;
      if (tipoPago === 'abono' && (costoTotalTratamientoUsd <= 0 || costoTotalTratamientoUsd < montoUsd)) return false;
    }
    return true;
  }, [
    montoUsd,
    metodo,
    referencia,
    xpressEnabled,
    selectedPresupuestoId,
    xpressPacienteEncontrado,
    xpressModoDeuda,
    esConciliacionDeudaXpress,
    xpressPresupuestoDeudaActivo,
    xpressNombre,
    xpressCedulaNum,
    xpressTratamiento,
    xpressOdontologoId,
    tipoPago,
    costoTotalTratamientoUsd,
  ]);

  const prevCobroCompleteRef = useRef(false);
  useEffect(() => {
    if (isCobroFormComplete && !prevCobroCompleteRef.current) {
      setMissingFieldId(null);
      setErrorCobro(null);
      window.setTimeout(() => {
        document.getElementById('btn-registrar-cobro')?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 160);
    }
    prevCobroCompleteRef.current = isCobroFormComplete;
  }, [isCobroFormComplete]);

  // Registro de Cobro en D1 con Prevención de Duplicados, Cobranza Xpress y Comprobante
  const handleCobro = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorCobro(null);

    if (xpressEnabled || !selectedPresupuestoId) {
      // Si el paciente consultado por cédula tiene saldo deudor pendiente y aún no eligió modalidad
      if (
        xpressPacienteEncontrado &&
        xpressPacienteEncontrado.presupuestosPendientes.length > 0 &&
        xpressModoDeuda === 'pendiente_elegir'
      ) {
        setErrorCobro(
          'Este paciente tiene saldo deudor pendiente. Indica si deseas aplicar Pago Total, Amortización o registrar un Cobro Nuevo independiente.'
        );
        focusAndScrollCobroField('cobro-conciliacion-deuda');
        return;
      }

      // Conciliación de Saldo Deudor detectado por Cédula en Cobro Xpress -> rebaja el presupuesto existente en D1
      if (esConciliacionDeudaXpress && xpressPresupuestoDeudaActivo) {
        const saldoDeuda =
          xpressPresupuestoDeudaActivo.saldoPendienteUsd !== undefined
            ? xpressPresupuestoDeudaActivo.saldoPendienteUsd
            : Math.max(
                0,
                Number(
                  (
                    xpressPresupuestoDeudaActivo.montoTotalUsd -
                    xpressPresupuestoDeudaActivo.montoAbonadoUsd
                  ).toFixed(2)
                )
              );

        if (montoUsd <= 0) {
          setErrorCobro('El monto a cobrar en USD debe ser mayor a 0.');
          focusAndScrollCobroField('cobro-monto-usd');
          return;
        }
        if (montoUsd > saldoDeuda + 0.01) {
          setErrorCobro(
            `El monto ($${montoUsd.toFixed(2)} USD) supera el saldo deudor pendiente ($${saldoDeuda.toFixed(2)} USD). Ajusta el monto antes de registrar.`
          );
          focusAndScrollCobroField('cobro-monto-usd');
          return;
        }
        if (!metodo) {
          setErrorCobro('Selecciona el método de pago antes de registrar.');
          focusAndScrollCobroField('cobro-metodo-pago');
          return;
        }
        const esEfectivoDeuda =
          metodo === 'efectivo_usd' ||
          metodo === 'efectivo_bs' ||
          (metodo as any) === 'divisas_efectivo';
        if (!esEfectivoDeuda && !referencia.trim()) {
          setErrorCobro(
            'Para pagos electrónicos, captura el comprobante con OCR o ingresa la referencia bancaria.'
          );
          focusAndScrollCobroField('cobro-referencia');
          return;
        }

        const tipoPagoConciliacion: 'completo' | 'abono' =
          montoUsd >= saldoDeuda - 0.01 ? 'completo' : 'abono';

        setIsProcessing(true);
        try {
          const seal = await generateForensicSeal(
            `${xpressPresupuestoDeudaActivo.id}|${montoUsd}|${metodo}|${referencia.trim()}|${fotoComprobante || ''}`,
            {
              pacienteId: xpressPresupuestoDeudaActivo.pacienteId,
              doctorNombre: 'Caja Clínico-Financiera (Xpress Conciliación)',
              tipoDocumento: 'comprobante_pago',
            }
          );

          const higSeleccionada = higienistas.find((h) => h.id === xpressHigienistaId);
          const res = await ApiClient.registrarCobro(
            {
              presupuestoId: xpressPresupuestoDeudaActivo.id,
              montoUsd,
              metodo,
              referencia: referencia.trim(),
              tasaBcv,
              tipoPago: tipoPagoConciliacion,
              fotoComprobanteData: fotoComprobante || undefined,
              sha256Hash: seal.sha256Hash,
              selladoUtc: seal.selladoUtc,
              sedeId: xpressPresupuestoDeudaActivo.sedeId || (sedeId as any),
              higienistaId: xpressHigienistaId || undefined,
              higienistaNombre: higSeleccionada?.nombres || undefined,
              ocrMetadata: ocrResultado
                ? {
                    ocrSugeridoRef: ocrResultado.referencia,
                    ocrSugeridoMonto: ocrResultado.monto,
                    ocrSugeridoMoneda: ocrResultado.moneda,
                    ocrSugeridoBanco: ocrResultado.banco,
                    capaUsada: ocrResultado.capaUsada || 'capa1_tesseract',
                    confianzaOcr: ocrResultado.confianza,
                    tiempoMs: ocrResultado.tiempoMs,
                  }
                : undefined,
            },
            xpressPresupuestoDeudaActivo.sedeId || (sedeId as any)
          );

          if (!res.success) {
            setErrorCobro(res.error || 'Error al conciliar el saldo deudor.');
            return;
          }

          if ((res.saldoPendienteUsd ?? 0) <= 0 || tipoPagoConciliacion === 'completo') {
            triggerClinicalConfetti();
          }

          setReciboModalData({
            reciboId: res.reciboId,
            paciente: xpressPacienteEncontrado?.nombres || xpressNombre.trim(),
            cedula:
              xpressPacienteEncontrado?.cedula ||
              `${xpressCedulaTipo}-${xpressCedulaNum.replace(/[^0-9]/g, '')}`,
            procedimiento: `${xpressPresupuestoDeudaActivo.procedimiento || xpressTratamiento} (${xpressPresupuestoDeudaActivo.codigo})`,
            odontologoNombre:
              xpressPresupuestoDeudaActivo.odontologoNombre ||
              xpressPresupuestoDeudaActivo.doctorTratante ||
              odontologos.find((d) => d.id === xpressOdontologoId)?.nombres ||
              'Odontólogo Staff',
            montoUsd,
            montoBs: montoBsCalculado,
            metodo,
            tipoPago: tipoPagoConciliacion,
            referencia: referencia.trim() || undefined,
            fecha: new Date().toLocaleDateString('es-VE', {
              hour: '2-digit',
              minute: '2-digit',
            }),
            nuevoSaldoUsd: res.saldoPendienteUsd,
          });

          setXpressNombre('');
          setXpressCedulaNum('');
          setXpressTratamiento('');
          setXpressOdontologoId('');
          setXpressHigienistaId('');
          setShowAllOdontologos(false);
          setShowAllHigienistas(false);
          setXpressPacienteEncontrado(null);
          setXpressCedulaConsultada('');
          setXpressModoDeuda('nuevo_cobro');
          setXpressDeudaPresupuestoId('');
          setMontoUsd(0);
          setCostoTotalTratamientoUsd(0);
          setTipoPago('completo');
          setMetodo('');
          setReferencia('');
          setFotoComprobante(null);
          setCalidadFotoComprobante(null);
          setOcrResultado(null);
          setOcrMontoAplicadoMsg(null);
          await Promise.all([
            cargarPresupuestosYResumen(filtroSedeFinanciera),
            cargarPagosRealizados(filtroSedeFinanciera),
          ]);
        } catch (err: any) {
          setErrorCobro(err?.message || 'Error de comunicación al conciliar el saldo deudor.');
        } finally {
          setIsProcessing(false);
        }
        return;
      }

      const nombreTrim = xpressNombre.trim();
      const cedulaDigits = xpressCedulaNum.replace(/[^0-9]/g, '');
      const tratTrim = xpressTratamiento.trim();

      if (nombreTrim.length < 3 || !nombreTrim.includes(' ')) {
        setErrorCobro('Ingresa el Nombre y Apellido completo del paciente.');
        focusAndScrollCobroField('cobro-nombre');
        return;
      }
      if (cedulaDigits.length < 5 || cedulaDigits.length > 10) {
        setErrorCobro('Ingresa un número de cédula válido (5 a 10 dígitos).');
        focusAndScrollCobroField('cobro-cedula');
        return;
      }
      if (tratTrim.length < 2) {
        setErrorCobro('Indica el tratamiento o consulta realizada.');
        focusAndScrollCobroField('cobro-tratamiento');
        return;
      }
      if (!xpressOdontologoId) {
        setErrorCobro('Selecciona el odontólogo responsable del tratamiento.');
        focusAndScrollCobroField('cobro-odontologo');
        return;
      }
      if (montoUsd <= 0) {
        setErrorCobro('El monto a cobrar en USD debe ser mayor a 0.');
        focusAndScrollCobroField('cobro-monto-usd');
        return;
      }
      if (tipoPago === 'abono' && (costoTotalTratamientoUsd <= 0 || costoTotalTratamientoUsd < montoUsd)) {
        setErrorCobro('En Abono Parcial, indica el Costo Total del Tratamiento (mayor o igual al monto a cobrar).');
        focusAndScrollCobroField('cobro-costo-total');
        return;
      }
      if (!metodo) {
        setErrorCobro('Selecciona el método de pago antes de registrar.');
        focusAndScrollCobroField('cobro-metodo-pago');
        return;
      }
      const esEfectivoXpr = metodo === 'efectivo_usd' || metodo === 'efectivo_bs' || (metodo as any) === 'divisas_efectivo';
      if (!esEfectivoXpr && !referencia.trim()) {
        setErrorCobro('Para pagos electrónicos, captura el comprobante con OCR o ingresa la referencia bancaria.');
        focusAndScrollCobroField('cobro-referencia');
        return;
      }

      setIsProcessing(true);
      try {
        const fechaRegistroSilenciosa = new Date().toISOString();
        const cedulaFormateada = `${xpressCedulaTipo}-${cedulaDigits}`;
        const sedeDestino =
          ubicacionDetectada?.sedeId ||
          (filtroSedeFinanciera === 'tovar' ? 'tovar' : (sedeId as any));
        const ubicacionMetodo = ubicacionDetectada?.metodo || 'wifi_ip';
        const docSeleccionado = odontologos.find((d) => d.id === xpressOdontologoId);
        const higSeleccionada = higienistas.find((h) => h.id === xpressHigienistaId);
        const doctorNombre = docSeleccionado?.nombres || 'Recepción OdontoSalud (Xpress)';

        const seal = await generateForensicSeal(
          `XPRESS|${cedulaFormateada}|${tratTrim}|${xpressOdontologoId}|${montoUsd}|${metodo}|${referencia.trim()}|${fechaRegistroSilenciosa}`,
          {
            pacienteId: cedulaFormateada,
            doctorNombre,
            tipoDocumento: 'comprobante_pago',
          }
        );

        const res = await ApiClient.registrarCobroXpress(
          {
            pacienteNombre: nombreTrim,
            pacienteCedula: cedulaFormateada,
            pacienteTelefono: xpressTelefono.trim() || undefined,
            tratamiento: tratTrim,
            odontologoId: xpressOdontologoId,
            odontologoNombre: docSeleccionado?.nombres,
            higienistaId: xpressHigienistaId || undefined,
            higienistaNombre: higSeleccionada?.nombres || undefined,
            montoUsd,
            tipoPago,
            montoTotalTratamientoUsd: tipoPago === 'abono' ? costoTotalTratamientoUsd : montoUsd,
            metodo,
            referencia: referencia.trim(),
            tasaBcv,
            fotoComprobanteData: fotoComprobante || undefined,
            sha256Hash: seal.sha256Hash,
            selladoUtc: seal.selladoUtc,
            fechaRegistroSilenciosa,
            sedeId: sedeDestino,
            ubicacionMetodo,
            ocrMetadata: ocrResultado
              ? {
                  ocrSugeridoRef: ocrResultado.referencia,
                  ocrSugeridoMonto: ocrResultado.monto,
                  ocrSugeridoMoneda: ocrResultado.moneda,
                  ocrSugeridoBanco: ocrResultado.banco,
                  capaUsada: ocrResultado.capaUsada || 'capa1_tesseract',
                  confianzaOcr: ocrResultado.confianza,
                  tiempoMs: ocrResultado.tiempoMs,
                }
              : undefined,
          },
          sedeDestino
        );

        if (!res.success) {
          setErrorCobro(res.error || 'Error al procesar Cobranza Xpress.');
          return;
        }

        const saldoRestanteReal =
          typeof res.saldoPendienteUsd === 'number'
            ? res.saldoPendienteUsd
            : tipoPago === 'abono'
              ? Math.max(0, Number((costoTotalTratamientoUsd - montoUsd).toFixed(2)))
              : 0;

        triggerClinicalConfetti();
        setReciboModalData({
          reciboId: res.reciboId,
          paciente: nombreTrim,
          cedula: cedulaFormateada,
          procedimiento: xpressEnabled ? `${tratTrim} (Xpress)` : tratTrim,
          odontologoNombre: docSeleccionado?.nombres || res.odontologoNombre || 'No especificado',
          montoUsd,
          montoBs: montoBsCalculado,
          metodo,
          tipoPago: saldoRestanteReal > 0 ? 'abono' : 'completo',
          referencia: referencia.trim() || undefined,
          fecha: new Date(fechaRegistroSilenciosa).toLocaleDateString('es-VE', {
            hour: '2-digit',
            minute: '2-digit',
          }),
          nuevoSaldoUsd: saldoRestanteReal,
        });

        setXpressNombre('');
        setXpressTelefono('');
        setXpressCedulaNum('');
        setXpressTratamiento('');
        setXpressOdontologoId('');
        setXpressHigienistaId('');
        setShowAllOdontologos(false);
        setShowAllHigienistas(false);
        setXpressPacienteEncontrado(null);
        setXpressCedulaConsultada('');
        setXpressModoDeuda('nuevo_cobro');
        setXpressDeudaPresupuestoId('');
        setMontoUsd(0);
        setCostoTotalTratamientoUsd(0);
        setTipoPago('completo');
        setMetodo('');
        setReferencia('');
        setFotoComprobante(null);
        setCalidadFotoComprobante(null);
        setOcrResultado(null);
        setOcrMontoAplicadoMsg(null);
        await Promise.all([
          cargarPresupuestosYResumen(filtroSedeFinanciera),
          cargarPagosRealizados(filtroSedeFinanciera),
        ]);
      } catch (err: any) {
        setErrorCobro(err?.message || 'Error de comunicación en Cobranza Xpress.');
      } finally {
        setIsProcessing(false);
      }
      return;
    }

    if (!selectedPresupuestoId) {
      setErrorCobro('Por favor selecciona el presupuesto clínico fijado para el paciente.');
      return;
    }

    if (montoUsd <= 0) {
      setErrorCobro('El monto a cobrar en USD debe ser mayor a 0.');
      focusAndScrollCobroField('cobro-monto-usd');
      return;
    }

    if (!metodo) {
      setErrorCobro('Selecciona el método de pago antes de registrar.');
      focusAndScrollCobroField('cobro-metodo-pago');
      return;
    }

    const esEfectivo = metodo === 'efectivo_usd' || metodo === 'efectivo_bs' || (metodo as any) === 'divisas_efectivo';
    if (!esEfectivo && !referencia.trim()) {
      setErrorCobro(`Se requiere el número de comprobante o referencia bancaria para pagos con ${
        metodo === 'pago_movil' ? 'Pago Móvil' : metodo === 'punto_venta' ? 'Punto de Venta' : 'Transferencia'
      }.`);
      focusAndScrollCobroField('cobro-referencia');
      return;
    }

    setIsProcessing(true);

    try {
      const seal = await generateForensicSeal(
        `${selectedPresupuestoId}|${montoUsd}|${metodo}|${referencia.trim()}|${fotoComprobante || ''}`,
        {
          pacienteId: presupuestoSeleccionado?.pacienteId || selectedPresupuestoId,
          doctorNombre: 'Caja Clínico-Financiera',
          tipoDocumento: 'comprobante_pago',
        }
      );

      const res = await ApiClient.registrarCobro(
        {
          presupuestoId: selectedPresupuestoId,
          montoUsd,
          metodo,
          referencia: referencia.trim(),
          tasaBcv,
          tipoPago,
          fotoComprobanteData: fotoComprobante || undefined,
          sha256Hash: seal.sha256Hash,
          selladoUtc: seal.selladoUtc,
          sedeId: presupuestoSeleccionado?.sedeId || (sedeId as any),
          ocrMetadata: ocrResultado
            ? {
                ocrSugeridoRef: ocrResultado.referencia,
                ocrSugeridoMonto: ocrResultado.monto,
                ocrSugeridoMoneda: ocrResultado.moneda,
                ocrSugeridoBanco: ocrResultado.banco,
                capaUsada: ocrResultado.capaUsada || 'capa1_tesseract',
                confianzaOcr: ocrResultado.confianza,
                tiempoMs: ocrResultado.tiempoMs,
              }
            : undefined,
        },
        presupuestoSeleccionado?.sedeId || (sedeId as any)
      );

      if (!res.success) {
        setErrorCobro(res.error || 'Error al procesar el cobro.');
        return;
      }

      if ((res.saldoPendienteUsd ?? 0) <= 0 || tipoPago === 'completo') {
        triggerClinicalConfetti();
      }

      // Preparar datos del voucher/recibo emitido
      setReciboModalData({
        reciboId: res.reciboId,
        paciente: presupuestoSeleccionado?.pacienteNombre || 'Paciente',
        cedula: presupuestoSeleccionado?.pacienteCedula,
        procedimiento: presupuestoSeleccionado?.procedimiento,
        odontologoNombre: presupuestoSeleccionado?.doctorTratante || 'Odontólogo Staff',
        montoUsd,
        montoBs: montoBsCalculado,
        metodo,
        tipoPago,
        referencia: referencia.trim() || undefined,
        fecha: new Date().toLocaleDateString('es-VE', { hour: '2-digit', minute: '2-digit' }),
        nuevoSaldoUsd: res.saldoPendienteUsd,
      });

      // Limpiar formulario y recargar datos frescos de D1
      setMetodo('');
      setReferencia('');
      setFotoComprobante(null);
      setCalidadFotoComprobante(null);
      setOcrResultado(null);
      setOcrMontoAplicadoMsg(null);
      await Promise.all([
        cargarPresupuestosYResumen(filtroSedeFinanciera),
        cargarPagosRealizados(filtroSedeFinanciera),
      ]);
    } catch (err: any) {
      setErrorCobro(err?.message || 'Error de comunicación con el servidor de cobros.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Registrar Cierre Diario de Caja en D1 por Turno (Optimización 4)
  const handleEjecutarCierreDiario = async () => {
    setIsSubmittingCierre(true);
    setCierreExitoMensaje(null);
    setCierreError(null);
    try {
      const etiquetaTurno =
        turnoParaCierre === 'manana'
          ? 'Turno Mañana (Pre-Cierre)'
          : turnoParaCierre === 'tarde'
          ? 'Turno Tarde'
          : 'Día Completo';
      const res = await ApiClient.registrarCierreDiario({
        sedeId: filtroSedeFinanciera,
        fecha: getFechaHoyVenezuelaIso(),
        turno: turnoParaCierre,
        tasaBcv,
        cerradoPor: `${cajeroNombre} • ${etiquetaTurno}`,
        observaciones: `[${etiquetaTurno}] ${observacionesCierre.trim() || 'Arqueo de caja conforme'}`,
      });

      if (res.success && res.cierre) {
        const c = res.cierre;
        const sedeLabel =
          filtroSedeFinanciera === 'ambas'
            ? 'Ambas Sedes (Consolidado)'
            : `Sede ${filtroSedeFinanciera === 'victoria' ? 'La Victoria' : 'Colonia Tovar'}`;
        setCierreExitoMensaje(
          `¡Cierre de caja registrado exitosamente (${c.id}) para el ${etiquetaTurno}! Total: $${c.totalUsd.toFixed(2)} USD (${c.totalBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.)`
        );
        setCierreImgFeedback(null);
        setCierreResumenModalData({
          id: c.id,
          fecha: c.fecha || getFechaHoyVenezuelaIso(),
          turnoEtiqueta: etiquetaTurno,
          esParcial: turnoParaCierre !== 'dia_completo',
          sedeLabel,
          tasaBcv: c.tasaBcv || tasaBcv,
          cerradoPor: c.cerradoPor || cajeroNombre,
          observaciones: c.observaciones || observacionesCierre.trim() || 'Arqueo de caja conforme',
          totalUsd: Number(c.totalUsd || 0),
          totalBs: Number(c.totalBs || 0),
          egresosCajaUsd: egresosCajaHoyUsd,
          netoEnCajaUsd: Number((Number(c.totalUsd || 0) - egresosCajaHoyUsd).toFixed(2)),
          cantidadPagos: Number(c.cantidadPagos || 0),
          efectivoUsd: Number(c.totalEfectivoUsd || 0),
          efectivoBs: Number(c.totalEfectivoBs || 0),
          pagoMovilBs: Number(c.totalPagoMovilBs || 0),
          puntoVentaBs: Number(c.totalPuntoVentaBs || 0),
          transferenciaBs: Number(c.totalTransferenciaBs || 0),
          totalVictoriaUsd:
            filtroSedeFinanciera === 'ambas' ? Number(c.totalVictoriaUsd || 0) : undefined,
          totalTovarUsd:
            filtroSedeFinanciera === 'ambas' ? Number(c.totalTovarUsd || 0) : undefined,
        });
        setModalCierreDiario(false);
        setObservacionesCierre('');
        await Promise.all([
          cargarPresupuestosYResumen(filtroSedeFinanciera),
          cargarPagosRealizados(filtroSedeFinanciera),
        ]);
        setTimeout(() => setCierreExitoMensaje(null), 7000);
      } else {
        setCierreError(res.error || 'Error al registrar el cierre diario.');
      }
    } catch (err: any) {
      setCierreError(err?.message || 'Error de comunicación al procesar el cierre.');
    } finally {
      setIsSubmittingCierre(false);
    }
  };

  // Filtrado de presupuestos vigentes (creados y fijados en consulta)
  const presupuestosVigentes = presupuestos.filter(
    (p) =>
      p.estado === 'en_espera' ||
      p.estado === 'aprobado_parcial' ||
      (p.saldoPendienteUsd !== undefined ? p.saldoPendienteUsd > 0 : p.montoTotalUsd - p.montoAbonadoUsd > 0)
  );

  // 2. Pacientes saliendo de Box Hoy (presupuestos en espera o activos hoy)
  const itemsBoxHoy = useMemo(() => {
    const hoyIso = getFechaHoyVenezuelaIso();
    const matchHoy = presupuestosVigentes.filter(
      (p) => p.estado === 'en_espera' || (p.createdAt && p.createdAt.includes(hoyIso))
    );
    if (matchHoy.length > 0) return matchHoy;
    return presupuestosVigentes.slice(0, 6);
  }, [presupuestosVigentes]);

  // 3. Saldos pendientes acumulados
  const itemsSaldosPendientes = useMemo(() => {
    return presupuestosVigentes.filter((p) => {
      const saldo = p.saldoPendienteUsd !== undefined ? p.saldoPendienteUsd : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd);
      return saldo > 0;
    });
  }, [presupuestosVigentes]);

  // Filtrado para la lista general
  const presupuestosFiltrados = presupuestos.filter((p) => {
    if (filtroEstadoPresupuestos !== 'todos' && p.estado !== filtroEstadoPresupuestos) {
      return false;
    }
    if (busquedaPresupuesto.trim()) {
      const q = busquedaPresupuesto.toLowerCase().trim();
      const matchNom = (p.pacienteNombre || '').toLowerCase().includes(q);
      const matchCed = (p.pacienteCedula || '').toLowerCase().includes(q);
      const matchCod = (p.codigo || '').toLowerCase().includes(q);
      const matchProc = (p.procedimiento || '').toLowerCase().includes(q);
      if (!matchNom && !matchCed && !matchCod && !matchProc) return false;
    }
    return true;
  });

  // Lista procesada para el Carrusel de Selección Rápida en Box (Propuesta 2)
  const itemsCarruselCobro = useMemo(() => {
    let baseList: any[] = [];
    if (carruselTab === 'box_hoy') {
      baseList = itemsBoxHoy.map((p: any) => {
        const saldo = p.saldoPendienteUsd !== undefined ? p.saldoPendienteUsd : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd);
        return {
          tipo: 'presupuesto' as const,
          id: p.id,
          rawItem: p,
          nombre: p.pacienteNombre,
          cedula: p.pacienteCedula || 'Sin Cédula',
          procedimiento: p.procedimiento || 'Tratamiento en Box',
          doctor: p.doctorTratante || 'Odontólogo Staff',
          saldoUsd: saldo,
          badgeText: '🟢 En Box Hoy',
          badgeColor: 'bg-emerald-50 text-emerald-800 border-emerald-300',
          codigo: p.codigo,
        };
      });
    } else if (carruselTab === 'reservas_citas') {
      baseList = reservasCitasPorConciliar.map((r: any) => ({
        tipo: 'reserva' as const,
        id: r.presupuestoId,
        rawItem: r,
        nombre: r.pacienteNombre,
        cedula: r.pacienteCedula,
        procedimiento: r.procedimiento,
        doctor: r.doctorTratante,
        saldoUsd: r.saldoPendienteUsd,
        badgeText: `🔵 ${r.badgeTexto}`,
        badgeColor: 'bg-sky-50 text-sky-800 border-sky-300',
        codigo: r.codigo,
      }));
    } else {
      baseList = itemsSaldosPendientes.map((p: any) => {
        const saldo = p.saldoPendienteUsd !== undefined ? p.saldoPendienteUsd : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd);
        const porcentaje = p.montoTotalUsd > 0 ? Math.round((p.montoAbonadoUsd / p.montoTotalUsd) * 100) : 0;
        return {
          tipo: 'presupuesto' as const,
          id: p.id,
          rawItem: p,
          nombre: p.pacienteNombre,
          cedula: p.pacienteCedula || 'Sin Cédula',
          procedimiento: p.procedimiento || 'Tratamiento en Curso',
          doctor: p.doctorTratante || 'Odontólogo Staff',
          saldoUsd: saldo,
          badgeText: porcentaje > 0 ? `🟡 Abono ${porcentaje}%` : '🔴 Saldo Total',
          badgeColor: porcentaje > 0 ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-rose-50 text-rose-900 border-rose-300',
          codigo: p.codigo,
        };
      });
    }

    if (!busquedaRapidaCobro.trim()) return baseList;
    const q = busquedaRapidaCobro.toLowerCase().trim();
    return baseList.filter(
      (item) =>
        item.nombre.toLowerCase().includes(q) ||
        item.cedula.toLowerCase().includes(q) ||
        item.codigo.toLowerCase().includes(q) ||
        item.procedimiento.toLowerCase().includes(q)
    );
  }, [carruselTab, itemsBoxHoy, reservasCitasPorConciliar, itemsSaldosPendientes, busquedaRapidaCobro]);

  // Historial completo de pagos por cada presupuesto deudor (sin tope global de 300 pagos)
  const [pagosPorDeudor, setPagosPorDeudor] = useState<Record<string, PagoItem[]>>({});
  const idsDeudoresKey = itemsSaldosPendientes.map((d: any) => d.id).join('|');
  useEffect(() => {
    if (!idsDeudoresKey) {
      setPagosPorDeudor({});
      return;
    }
    let active = true;
    const ids = idsDeudoresKey.split('|').filter(Boolean);
    Promise.all(
      ids.map(async (id) => [id, await ApiClient.getPagosPorPresupuesto(id)] as const)
    ).then((entries) => {
      if (!active) return;
      const map: Record<string, PagoItem[]> = {};
      entries.forEach(([id, list]) => {
        if (list.length > 0) map[id] = list;
      });
      setPagosPorDeudor(map);
    });
    return () => {
      active = false;
    };
  }, [idsDeudoresKey, pagosRealizados.length]);

  // Filtrado de tratamientos para honorarios
  const tratamientosFiltrados = tratamientosHonorarios.filter((t) => {
    if (selectedDoctorId !== 'todos' && t.odontologoId !== selectedDoctorId) return false;
    if (filtroEstadoHonorarios !== 'todos' && t.estadoPagoHonorario !== filtroEstadoHonorarios) return false;
    return true;
  });

  const totalProduccionFiltradaUsd = tratamientosFiltrados.reduce((acc, t) => acc + (t.costoTotalUsd || 0), 0);
  const totalHonorariosPendientesFiltradosUsd = tratamientosFiltrados
    .filter((t) => t.estadoPagoHonorario === 'pendiente')
    .reduce((acc, t) => acc + (t.montoHonorarioUsd || 0), 0);
  const totalHonorariosLiquidadosFiltradosUsd = tratamientosFiltrados
    .filter((t) => t.estadoPagoHonorario === 'liquidado')
    .reduce((acc, t) => acc + (t.montoHonorarioUsd || 0), 0);

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const seleccionarTodosPendientes = () => {
    const pendientes = tratamientosFiltrados
      .filter((t) => t.estadoPagoHonorario === 'pendiente')
      .map((t) => t.id);
    setSelectedIds(pendientes);
  };

  // Acción rápida desde la sub-tarjeta del doctor en Directorio Facultativo
  const handleLiquidarDoctorEspecifico = (docId: string) => {
    setSelectedDoctorId(docId);
    const pendientes = tratamientosHonorarios
      .filter((t) => t.odontologoId === docId && t.estadoPagoHonorario === 'pendiente')
      .map((t) => t.id);
    setSelectedIds(pendientes);
    setFotoComprobanteLiq(null);
    setRefLiquidacionInput(`LIQ-${Date.now().toString().slice(-6)}`);
    setModalLiquidacion(true);
  };

  const ejecutarLiquidacionLote = async () => {
    if (selectedIds.length === 0) return;
    setIsLiquidating(true);

    const ref = refLiquidacionInput.trim() || `LIQ-${Date.now().toString().slice(-6)}`;
    try {
      let sha256Hash: string | undefined = undefined;
      if (fotoComprobanteLiq) {
        const seal = await generateForensicSeal(
          `${selectedIds.join(',')}|${ref}|${fotoComprobanteLiq}`,
          {
            doctorNombre: 'Administración Clínica',
            tipoDocumento: 'comprobante_liquidacion_honorarios',
          }
        );
        sha256Hash = seal.sha256Hash;
      }

      const res = await ApiClient.liquidarHonorariosLote({
        ids: selectedIds,
        referencia: ref,
        comprobanteData: fotoComprobanteLiq || undefined,
        sha256Hash,
      });

      if (res.success) {
        triggerClinicalConfetti();
        setMensajeExitoHonorarios(
          `¡Se liquidaron exitosamente ${res.liquidados} honorarios con ref: ${res.referencia}! Comprobante archivado en D1.`
        );
        setSelectedIds([]);
        setRefLiquidacionInput('');
        setFotoComprobanteLiq(null);
        setModalLiquidacion(false);
        await cargarDatosHonorarios();
        setTimeout(() => setMensajeExitoHonorarios(null), 6000);
      }
    } catch (err) {
      console.error('Error al liquidar:', err);
    } finally {
      setIsLiquidating(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-28">
      {/* Alerta de Cierre Diario Exitoso */}
      {cierreExitoMensaje && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold flex items-center justify-between gap-2 shadow-sm animate-in slide-in-from-top-2">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[22px] text-emerald-600">task_alt</span>
            <span>{cierreExitoMensaje}</span>
          </div>
          <button
            type="button"
            onClick={() => setCierreExitoMensaje(null)}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
      )}

      {/* =========================================================================
          TARJETA HERO KPI: SEDES, PERÍODO + TASA, CIERRES Y SEMICÍRCULO COMPARATIVO
         ========================================================================= */}
      <div className="bg-dental-deep-navy rounded-2xl p-4 sm:p-5 text-surface-clean-white shadow-md relative overflow-hidden border border-primary">
        <div className="flex flex-col gap-2.5 text-xs">
          {/* Línea 1: Sedes en una sola línea ajustada y responsiva (en Modo Cajero solo muestra la sede detectada) */}
          {!vistaCajero && (
            <div className="grid grid-cols-3 gap-1 bg-white/10 backdrop-blur-xs p-1 rounded-xl border border-white/20 shadow-inner">
              {(['victoria', 'tovar', 'ambas'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setFiltroSedeFinanciera(s)}
                  className={`px-1.5 sm:px-3 py-1.5 rounded-lg text-[10.5px] sm:text-xs font-extrabold transition-all active:scale-95 cursor-pointer truncate text-center ${
                    filtroSedeFinanciera === s
                      ? 'bg-primary text-white shadow-sm ring-1 ring-white/30'
                      : 'text-surface-container hover:text-white hover:bg-white/10'
                  }`}
                >
                  {s === 'victoria' ? '📍 La Victoria' : s === 'tovar' ? '📍 Colonia Tovar' : '🌐 Ambas Sedes'}
                </button>
              ))}
            </div>
          )}

          {/* Línea 2: Pestañas Hoy | Semana | Mes + Selector discreto Vista Cajero + Tasa BCV en una sola línea */}
          <div className="flex items-center justify-between gap-1 sm:gap-2 flex-nowrap">
            {!vistaCajero ? (
              <div className="flex items-center gap-0.5 sm:gap-1 bg-white/10 backdrop-blur-xs p-0.5 sm:p-1 rounded-xl border border-white/20 shadow-inner shrink-0">
                {([
                  { id: 'hoy', label: 'Hoy' },
                  { id: 'semana', label: 'Semana' },
                  { id: 'mes', label: 'Mes' },
                ] as const).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPeriodoFinanciero(p.id)}
                    className={`px-1.5 sm:px-3 py-1 rounded-lg text-[10px] sm:text-xs font-extrabold transition-all active:scale-95 cursor-pointer whitespace-nowrap ${
                      periodoFinanciero === p.id
                        ? 'bg-primary text-white shadow-sm ring-1 ring-white/30'
                        : 'text-surface-container hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            ) : (
              <span className="px-2 py-1 rounded-lg bg-white/10 border border-white/20 text-[10px] sm:text-xs font-bold text-white whitespace-nowrap truncate">
                📍 {filtroSedeFinanciera === 'tovar' ? 'Colonia Tovar' : 'La Victoria'} • Hoy
              </span>
            )}

            <div className="flex items-center gap-1 sm:gap-1.5 ml-auto shrink-0">
              {!isRecepcionOnly && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !vistaCajero;
                    setVistaCajero(next);
                    if (next) {
                      setPeriodoFinanciero('hoy');
                      if (ubicacionDetectada?.sedeId) {
                        setFiltroSedeFinanciera(ubicacionDetectada.sedeId);
                      } else if (filtroSedeFinanciera === 'ambas') {
                        setFiltroSedeFinanciera('victoria');
                      }
                      setActiveTab('cobros');
                    }
                  }}
                  className={`inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-lg text-[9.5px] sm:text-[11px] font-semibold border transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                    vistaCajero
                      ? 'bg-white/20 text-white border-white/35'
                      : 'bg-transparent text-white/65 border-white/10 hover:bg-white/10 hover:text-white'
                  }`}
                  title="Alternar entre Vista Cajero simplificada (1 día) y Vista Completa"
                >
                  <span className="material-symbols-outlined text-[12px] sm:text-[13px]">point_of_sale</span>
                  <span className="sm:hidden">Cajero</span>
                  <span className="hidden sm:inline">Vista Cajero</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => actualizarTasaEnLinea(true)}
                className="inline-flex items-center gap-1 bg-primary hover:bg-white hover:text-dental-deep-navy text-white px-2 sm:px-2.5 py-1 rounded-lg sm:rounded-xl font-bold transition-all text-[9.5px] sm:text-xs active:scale-95 border border-border-subtle/30 cursor-pointer whitespace-nowrap shrink-0"
                title="Actualizar tasa oficial en vivo con el BCV"
              >
                <span className={`material-symbols-outlined text-[12px] sm:text-[13px] ${isRefreshing ? 'animate-spin' : ''}`}>
                  sync
                </span>
                <span>BCV: {Number(tasaBcv).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs/$</span>
              </button>
            </div>
          </div>
        </div>

        {/* Cuerpo KPI Reorganizado Responsivo: Izquierda (Totales + Fecha/Período + Ponderación) | Derecha (Semicírculo Superpuesto) */}
        <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          {/* Columna Izquierda: Monto Principal + Fecha/Período + Ponderación de Sedes */}
          <div className="lg:col-span-7 flex flex-col gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-surface-container uppercase tracking-wider font-extrabold">
                  {periodoFinanciero === 'hoy'
                    ? 'Ingresos de Hoy'
                    : periodoFinanciero === 'semana'
                      ? 'Ingresos de la Semana'
                      : 'Ingresos del Mes'}{' '}
                  {filtroSedeFinanciera === 'ambas'
                    ? '• Consolidado Ambas Sedes'
                    : `• ${filtroSedeFinanciera === 'victoria' ? 'La Victoria' : 'Colonia Tovar'}`}
                </span>

                {/* Indicador de Evaluación vs Período Anterior */}
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                    analiticaFinanciera.deltaActivo.trend === 'up'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                      : analiticaFinanciera.deltaActivo.trend === 'down'
                        ? 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                        : 'bg-white/10 text-surface-container border-white/20'
                  }`}
                >
                  <span className="material-symbols-outlined text-[13px]">
                    {analiticaFinanciera.deltaActivo.trend === 'up'
                      ? 'trending_up'
                      : analiticaFinanciera.deltaActivo.trend === 'down'
                        ? 'trending_down'
                        : 'trending_flat'}
                  </span>
                  <span>
                    {analiticaFinanciera.deltaActivo.hasBase
                      ? `${analiticaFinanciera.deltaActivo.pct >= 0 ? '+' : ''}${analiticaFinanciera.deltaActivo.pct.toFixed(1)}% vs ${
                          periodoFinanciero === 'hoy' ? 'ayer' : periodoFinanciero === 'semana' ? 'sem. ant.' : 'mes ant.'
                        }`
                      : analiticaFinanciera.totalActivoUsd > 0
                        ? 'Nuevo registro en período'
                        : 'Sin variación previa'}
                  </span>
                </span>
              </div>

              {/* Fecha o Período exacto en la línea siguiente */}
              <div className="text-[11px] text-vibrant-cyan font-bold mt-0.5 flex items-center gap-1">
                <span className="material-symbols-outlined text-[13px]">calendar_today</span>
                <span>{analiticaFinanciera.periodoEtiqueta}</span>
              </div>

              <div className="mt-1.5 flex flex-col gap-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-display font-black text-3xl sm:text-4xl text-white tracking-tight drop-shadow-[0_0_10px_rgba(255,255,255,0.22)]">
                    ${animTotalActivoUsd.toFixed(2)} USD
                  </span>
                  <span className="font-display font-black text-3xl sm:text-4xl text-vibrant-cyan tracking-tight drop-shadow-[0_0_10px_rgba(34,211,238,0.45)] tabular-nums">
                    {Math.round(animCountActivo)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs sm:text-sm text-surface-container font-semibold">
                    ≈ {analiticaFinanciera.totalActivoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                  </span>
                  <span className="text-xs sm:text-sm text-surface-container font-semibold">
                    Pacientes
                  </span>
                </div>
              </div>
            </div>

            {filtroSedeFinanciera === 'ambas' && (() => {
              const sumSedes = analiticaFinanciera.victoriaUsd + analiticaFinanciera.tovarUsd;
              const pctVictoria = sumSedes > 0 ? Math.round((analiticaFinanciera.victoriaUsd / sumSedes) * 100) : 50;
              const pctTovar = sumSedes > 0 ? 100 - pctVictoria : 50;
              return (
                <div className="p-3 rounded-xl bg-white/10 backdrop-blur-md border border-white/20 flex flex-col gap-2.5 text-xs animate-in fade-in">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full bg-vibrant-cyan shrink-0" />
                      <div className="min-w-0">
                        <span className="text-surface-container block text-[10px] uppercase font-bold truncate">
                          La Victoria ({pctVictoria}%)
                        </span>
                        <span className="font-extrabold text-white text-sm">
                          ${analiticaFinanciera.victoriaUsd.toFixed(2)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
                      <div className="min-w-0">
                        <span className="text-surface-container block text-[10px] uppercase font-bold truncate">
                          Colonia Tovar ({pctTovar}%)
                        </span>
                        <span className="font-extrabold text-white text-sm">
                          ${analiticaFinanciera.tovarUsd.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                  {/* Mini gráfico ponderado de ambas sedes */}
                  <div className="w-full h-2.5 rounded-full bg-white/15 overflow-hidden flex">
                    <div
                      style={{ width: `${sumSedes > 0 ? pctVictoria : 50}%` }}
                      className="h-full bg-vibrant-cyan transition-all duration-700"
                      title={`La Victoria: ${pctVictoria}%`}
                    />
                    <div
                      style={{ width: `${sumSedes > 0 ? pctTovar : 50}%` }}
                      className="h-full bg-amber-400 transition-all duration-700"
                      title={`Colonia Tovar: ${pctTovar}%`}
                    />
                  </div>
                </div>
              );
            })()}

            {/* Tarjetas KPI en la misma línea: Efectivo, Digital/Bs y Por Cobrar con Números Neón Animados */}
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/15 text-xs">
              <div className="bg-white/5 hover:bg-white/10 transition-colors rounded-xl p-2.5 border border-emerald-400/20">
                <span className="text-surface-container block text-[10px] font-bold">Efectivo Divisas</span>
                <span className="font-display font-black text-base sm:text-lg text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.65)] tabular-nums block mt-0.5">
                  ${animEfectivoUsd.toFixed(2)}
                </span>
              </div>
              <div className="bg-white/5 hover:bg-white/10 transition-colors rounded-xl p-2.5 border border-cyan-400/20">
                <span className="text-surface-container block text-[10px] font-bold">Digital / Bs</span>
                <span className="font-display font-black text-base sm:text-lg text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.65)] tabular-nums block mt-0.5">
                  ${animDigitalUsd.toFixed(2)}
                </span>
                <span className="text-[10.5px] text-cyan-200 font-bold drop-shadow-[0_0_6px_rgba(34,211,238,0.4)] tabular-nums block">
                  ≈ {animDigitalBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                </span>
              </div>
              <div className="bg-white/5 hover:bg-white/10 transition-colors rounded-xl p-2.5 border border-amber-400/20">
                <span className="text-surface-container block text-[10px] font-bold">Por Cobrar</span>
                <span className="font-display font-black text-base sm:text-lg text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.65)] tabular-nums block mt-0.5">
                  ${animPendientesUsd.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Segunda fila KPI: Gastos del Período y Balance Neto (Ingresos - Gastos) */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('gastos')}
                title="Ver detalle y registro de gastos"
                className="text-left bg-rose-500/10 hover:bg-rose-500/20 transition-colors rounded-xl p-2.5 border border-rose-400/30 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-surface-container text-[10px] font-bold">
                    Gastos ({analiticaFinanciera.gastosActivoStats.count})
                  </span>
                  <span className="material-symbols-outlined text-[13px] text-rose-300">receipt_long</span>
                </div>
                <span className="font-display font-black text-base sm:text-lg text-rose-300 drop-shadow-[0_0_8px_rgba(251,113,133,0.65)] tabular-nums block mt-0.5">
                  -${animGastosUsd.toFixed(2)}
                </span>
                <span className="text-[10.5px] text-rose-200/90 font-bold tabular-nums block">
                  ≈ {animGastosBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                </span>
              </button>

              <div
                className={`rounded-xl p-2.5 border transition-colors ${
                  analiticaFinanciera.balanceNetoActivoUsd >= 0
                    ? 'bg-emerald-500/10 border-emerald-400/30'
                    : 'bg-rose-500/15 border-rose-400/40'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-surface-container text-[10px] font-bold">Balance Neto</span>
                  <span className="text-[9px] font-extrabold uppercase text-white/70">Ing - Gas</span>
                </div>
                <span
                  className={`font-display font-black text-base sm:text-lg tabular-nums block mt-0.5 ${
                    analiticaFinanciera.balanceNetoActivoUsd >= 0
                      ? 'text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.65)]'
                      : 'text-rose-300 drop-shadow-[0_0_8px_rgba(251,113,133,0.65)]'
                  }`}
                >
                  {analiticaFinanciera.balanceNetoActivoUsd < 0 ? '-' : ''}${Math.abs(animBalanceNetoUsd).toFixed(2)}
                </span>
                <span className="text-[10.5px] text-surface-container font-semibold tabular-nums block">
                  ≈ {analiticaFinanciera.balanceNetoActivoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                </span>
              </div>
            </div>
          </div>

          {/* Columna Derecha: Semicírculo (Medio Círculo) con Métodos o Ingresos vs Gastos */}
          <div className="lg:col-span-5 bg-white/10 backdrop-blur-md rounded-2xl p-3.5 border border-white/15 flex flex-col items-center gap-2.5">
            <div className="w-full flex flex-wrap items-center justify-between gap-1.5 text-[10px] uppercase tracking-wider font-extrabold text-surface-container">
              <div className="inline-flex rounded-lg bg-black/25 p-0.5 border border-white/10">
                <button
                  type="button"
                  onClick={() => setGraficoKpiModo('metodos')}
                  className={`px-2 py-0.5 rounded-md text-[9.5px] font-extrabold transition-all cursor-pointer ${
                    graficoKpiModo === 'metodos' ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'
                  }`}
                >
                  Métodos
                </button>
                <button
                  type="button"
                  onClick={() => setGraficoKpiModo('flujo')}
                  className={`px-2 py-0.5 rounded-md text-[9.5px] font-extrabold transition-all cursor-pointer ${
                    graficoKpiModo === 'flujo' ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'
                  }`}
                >
                  Ing vs Gas
                </button>
              </div>
              <span className="text-white/80 font-mono">
                {graficoKpiModo === 'metodos'
                  ? `Ant: $${analiticaFinanciera.totalPrevioUsd.toFixed(0)} (${analiticaFinanciera.countPrevio})`
                  : `Ant: +$${analiticaFinanciera.totalPrevioUsd.toFixed(0)} / -$${analiticaFinanciera.gastosPrevioStats.totalUsd.toFixed(0)}`}
              </span>
            </div>

            {(() => {
              const activeSlices = graficoKpiModo === 'metodos' ? analiticaFinanciera.slices : analiticaFinanciera.flujoSlices;
              const activePrevioSlices = graficoKpiModo === 'metodos' ? analiticaFinanciera.previoSlices : analiticaFinanciera.flujoPrevioSlices;
              return (
                <>
                  <div className="relative w-44 h-24 flex items-end justify-center">
                    <svg viewBox="0 0 140 78" className="w-44 h-24 overflow-visible">
                      {/* Pista exterior (Período Actual) */}
                      <path
                        d="M 16 68 A 54 54 0 0 1 124 68"
                        fill="none"
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth="12"
                        strokeLinecap="round"
                      />
                      {(() => {
                        const semiLen = Math.PI * 54;
                        let offsetAcc = 0;
                        return activeSlices.map((s) => {
                          const segLen = (s.pct / 100) * semiLen;
                          const dashOffset = -offsetAcc;
                          offsetAcc += segLen;
                          return (
                            <path
                              key={`cur-${graficoKpiModo}-${s.id}`}
                              d="M 16 68 A 54 54 0 0 1 124 68"
                              fill="none"
                              stroke={s.color}
                              strokeWidth="12"
                              strokeDasharray={`${segLen} ${semiLen * 2}`}
                              strokeDashoffset={dashOffset}
                              className="transition-all duration-700 ease-out"
                            />
                          );
                        });
                      })()}

                      {/* Pista interior superpuesta (Período Anterior: Ayer / Sem. Ant. / Mes Ant.) */}
                      <path
                        d="M 33 68 A 37 37 0 0 1 107 68"
                        fill="none"
                        stroke="rgba(255,255,255,0.10)"
                        strokeWidth="7"
                        strokeLinecap="round"
                      />
                      {(() => {
                        const innerSemiLen = Math.PI * 37;
                        let offsetAcc = 0;
                        return activePrevioSlices.map((s) => {
                          const segLen = (s.pct / 100) * innerSemiLen;
                          const dashOffset = -offsetAcc;
                          offsetAcc += segLen;
                          return (
                            <path
                              key={`prev-${graficoKpiModo}-${s.id}`}
                              d="M 33 68 A 37 37 0 0 1 107 68"
                              fill="none"
                              stroke={s.color}
                              strokeOpacity={0.48}
                              strokeWidth="7"
                              strokeDasharray={`${segLen} ${innerSemiLen * 2}`}
                              strokeDashoffset={dashOffset}
                              className="transition-all duration-700 ease-out"
                            />
                          );
                        });
                      })()}
                    </svg>
                    <div className="absolute bottom-0.5 flex flex-col items-center text-center pointer-events-none">
                      {graficoKpiModo === 'metodos' ? (
                        <>
                          <span className="font-display font-black text-base text-white leading-none">
                            {analiticaFinanciera.countActivo}
                          </span>
                          <span className="text-[9px] uppercase font-bold text-surface-container">
                            {analiticaFinanciera.countActivo === 1 ? 'Pago' : 'Pagos'}
                          </span>
                        </>
                      ) : (
                        <>
                          <span
                            className={`font-display font-black text-sm leading-none ${
                              analiticaFinanciera.balanceNetoActivoUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {analiticaFinanciera.balanceNetoActivoUsd < 0 ? '-' : ''}${Math.abs(analiticaFinanciera.balanceNetoActivoUsd).toFixed(0)}
                          </span>
                          <span className="text-[9px] uppercase font-bold text-surface-container">Neto</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="w-full flex flex-col gap-1 text-[11px] border-t border-white/10 pt-2">
                    {activeSlices.length === 0 ? (
                      <span className="text-xs text-surface-container/80 italic text-center py-1">
                        {graficoKpiModo === 'metodos' ? 'Sin cobros en este período.' : 'Sin ingresos ni gastos en este período.'}
                      </span>
                    ) : (
                      activeSlices.map((s) => (
                        <div key={s.id} className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                            <span className="truncate font-semibold text-white">{s.label}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 font-mono">
                            <span className="text-surface-container">{s.pct.toFixed(0)}%</span>
                            <span className="font-bold text-white">${s.usd.toFixed(0)}</span>
                          </div>
                        </div>
                      ))
                    )}
                    <div className="flex items-center justify-between text-[9.5px] text-surface-container/80 pt-1">
                      <span>Arco ext: Actual</span>
                      <span>Arco int: {periodoFinanciero === 'hoy' ? 'Ayer' : periodoFinanciero === 'semana' ? 'Sem. Ant.' : 'Mes Ant.'}</span>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>

        {/* Botones de Cierre abajo de la tarjeta de gráficos con animación hover */}
        <div className="mt-4 pt-3 border-t border-white/15 grid grid-cols-2 sm:flex sm:items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setCierreError(null);
              setTurnoParaCierre('dia_completo');
              setModalCierreDiario(true);
            }}
            className="group inline-flex items-center justify-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-white px-4 py-2.5 rounded-xl font-extrabold transition-all duration-200 text-xs hover:-translate-y-0.5 hover:scale-[1.02] hover:shadow-[0_0_20px_rgba(16,185,129,0.5)] active:scale-95 shadow-sm border border-emerald-300/40 cursor-pointer"
            title="Registrar Cierre Completo de Caja en D1"
          >
            <span className="material-symbols-outlined text-[16px] transition-transform duration-200 group-hover:rotate-12">lock_clock</span>
            <span>Cierre de Caja</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setCierreError(null);
              setTurnoParaCierre(new Date().getHours() < 13 ? 'manana' : 'tarde');
              setModalCierreDiario(true);
            }}
            className="group inline-flex items-center justify-center gap-1.5 bg-amber-500/90 hover:bg-amber-400 text-slate-950 px-4 py-2.5 rounded-xl font-extrabold transition-all duration-200 text-xs hover:-translate-y-0.5 hover:scale-[1.02] hover:shadow-[0_0_20px_rgba(251,191,36,0.5)] active:scale-95 shadow-sm border border-amber-300/50 cursor-pointer"
            title="Registrar Cierre Parcial por Turno (Mañana o Tarde)"
          >
            <span className="material-symbols-outlined text-[16px] transition-transform duration-200 group-hover:rotate-12">hourglass_top</span>
            <span>Cierre Parcial</span>
          </button>
        </div>
      </div>

      {/* Selector de Pestañas Segmentado (Vista Cajero: Cobros + Gastos; Completo: 4 pestañas) */}
      <div
        className={`bg-surface-clean-white p-1.5 rounded-2xl border border-border-subtle shadow-xs grid gap-1.5 ${
          vistaCajero ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'
        }`}
      >
        <button
          type="button"
          onClick={() => setActiveTab('cobros')}
          className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer ${
            activeTab === 'cobros'
              ? 'bg-primary text-white shadow-sm'
              : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
          }`}
        >
          <span className="material-symbols-outlined text-[18px]">payments</span>
          <span>Cobros ({presupuestos.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('gastos')}
          className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer ${
            activeTab === 'gastos'
              ? 'bg-rose-600 text-white shadow-sm'
              : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
          }`}
        >
          <span className="material-symbols-outlined text-[18px]">receipt_long</span>
          <span>Gastos ({egresos.length})</span>
        </button>

        {!vistaCajero && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('honorarios')}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer ${
                activeTab === 'honorarios'
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">account_balance_wallet</span>
              <span>Honorarios</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('productividad_boxes')}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer ${
                activeTab === 'productividad_boxes'
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">chair</span>
              <span>Sillones &amp; Box</span>
            </button>
          </>
        )}
      </div>

      {/* PESTAÑA GASTOS Y EGRESOS (Fijos, Variables, Misceláneos + OCR + Conciliación) */}
      {activeTab === 'gastos' && (
        <ExpensesPanel
          sedeActivaId={filtroSedeFinanciera === 'tovar' ? 'tovar' : 'victoria'}
          tasaBcv={tasaBcv}
          vistaCajero={vistaCajero}
          canAuditar={canAuditarGastos}
          egresos={egresos}
          proveedores={proveedoresFiscales}
          onEgresoCreated={(nuevo) => {
            setEgresos((prev) => [nuevo, ...prev]);
            void ApiClient.getProveedoresFiscales().then(setProveedoresFiscales);
          }}
          onRefreshEgresos={cargarEgresosYProveedores}
          onPreviewFoto={(url) => setFotoAmpliadaModal(url)}
        />
      )}

      {/* =========================================================================
          PESTAÑA 1: COBROS EN BOX, PRESUPUESTOS Y PAGOS REALIZADOS (D1)
         ========================================================================= */}
      {activeTab === 'cobros' && (
        <div className="flex flex-col gap-4 animate-in fade-in duration-200">
          {/* =========================================================================
              CARRUSEL DE SELECCIÓN RÁPIDA: PACIENTES EN ESPERA DE COBRO (DEBAJO DE PESTAÑAS)
              - Operación táctil en 1 toque
              - Píldoras: Saliendo de Box Hoy | Reservas de Citas | Saldos Pendientes
             ========================================================================= */}
          <div className="flex flex-col gap-3 p-3.5 sm:p-4 rounded-2xl bg-surface-clean-white shadow-sm border border-border-subtle">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-primary text-white flex items-center justify-center shadow-2xs shrink-0">
                  <span className="material-symbols-outlined text-[18px]">touch_app</span>
                </div>
                <div>
                  <h4 className="font-display font-extrabold text-xs sm:text-sm text-dental-deep-navy">
                    Pacientes en Espera de Cobro (1 Toque)
                  </h4>
                  <p className="text-[10px] text-secondary">
                    Selecciona una tarjeta para autocompletar el saldo y cobrar en caja
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1 bg-surface-subtle-ice p-1 rounded-xl border border-border-subtle w-full sm:w-auto shadow-2xs">
                <button
                  type="button"
                  onClick={() => setCarruselTab('box_hoy')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer truncate text-center ${
                    carruselTab === 'box_hoy'
                      ? 'bg-status-success text-white shadow-xs'
                      : 'text-secondary hover:text-dental-deep-navy'
                  }`}
                >
                  🟢 Box Hoy ({itemsBoxHoy.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCarruselTab('reservas_citas')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer truncate text-center ${
                    carruselTab === 'reservas_citas'
                      ? 'bg-primary text-white shadow-xs'
                      : 'text-secondary hover:text-dental-deep-navy'
                  }`}
                >
                  🔵 Reservas ({reservasCitasPorConciliar.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCarruselTab('saldos_pendientes')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer truncate text-center ${
                    carruselTab === 'saldos_pendientes'
                      ? 'bg-amber-500 text-white shadow-xs'
                      : 'text-secondary hover:text-dental-deep-navy'
                  }`}
                >
                  🟡 Saldos ({itemsSaldosPendientes.length})
                </button>
              </div>
            </div>

            <div className="relative">
              <span className="material-symbols-outlined text-[16px] text-secondary absolute left-3 top-2.5">
                search
              </span>
              <input
                type="text"
                value={busquedaRapidaCobro}
                onChange={(e) => setBusquedaRapidaCobro(e.target.value)}
                placeholder="Buscar paciente en carrusel por nombre, cédula o código..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl bg-surface-subtle-ice border border-border-subtle focus:outline-none focus:ring-1 focus:ring-primary font-medium text-dental-deep-navy placeholder:text-secondary"
              />
            </div>

            <div className="flex gap-2.5 overflow-x-auto pb-2 pt-1 scrollbar-thin snap-x">
              {itemsCarruselCobro.length === 0 ? (
                <div className="w-full p-4 text-center text-xs text-secondary bg-surface-subtle-ice rounded-2xl border border-dashed border-border-subtle">
                  No hay pacientes en esta categoría con el filtro actual.
                </div>
              ) : (
                itemsCarruselCobro.map((item: any) => {
                  const isSelected = selectedPresupuestoId === item.id;

                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        setXpressEnabled(false);
                        if (item.tipo === 'reserva') {
                          seleccionarReservaParaCobro(item.rawItem);
                        } else {
                          seleccionarPresupuestoParaCobro(item.rawItem);
                        }
                      }}
                      className={`min-w-[245px] max-w-[270px] p-3 rounded-2xl border transition-all active:scale-95 cursor-pointer flex flex-col justify-between gap-2.5 shadow-2xs select-none snap-start shrink-0 ${
                        isSelected
                          ? 'bg-surface-clean-white border-primary ring-2 ring-primary/30 shadow-md'
                          : 'bg-surface-subtle-ice/60 border-border-subtle hover:border-primary/40 hover:bg-surface-container/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-dental-deep-navy text-white font-display font-black text-xs flex items-center justify-center shrink-0 shadow-2xs">
                            {item.nombre.replace(/Dra?\.?\s*/i, '').slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <h5 className="font-display font-bold text-xs text-dental-deep-navy truncate leading-tight">
                              {item.nombre}
                            </h5>
                            <span className="text-[10px] font-mono text-secondary truncate block">
                              {item.cedula}
                            </span>
                          </div>
                        </div>

                        {isSelected ? (
                          <span className="w-5 h-5 rounded-full bg-status-success text-white flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined text-[14px]">check</span>
                          </span>
                        ) : (
                          <span className="text-[9px] font-mono font-bold text-secondary shrink-0">
                            {item.codigo}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className={`px-2 py-0.5 rounded-full font-bold border ${item.badgeColor}`}>
                          {item.badgeText}
                        </span>
                        <span className="text-secondary truncate max-w-[110px] text-right">
                          {item.doctor}
                        </span>
                      </div>

                      <p className="text-[11px] text-dental-deep-navy font-medium truncate">
                        {item.procedimiento}
                      </p>

                      <div className="pt-2 border-t border-border-subtle/70 flex items-center justify-between">
                        <div>
                          <span className="text-[9px] font-black uppercase text-secondary block leading-none">
                            Por Cobrar
                          </span>
                          <span className="font-extrabold text-sm text-status-success font-mono block mt-0.5">
                            ${item.saldoUsd.toFixed(2)} USD
                          </span>
                        </div>

                        <button
                          type="button"
                          className={`px-2.5 py-1 rounded-xl text-[10px] font-black transition-all flex items-center gap-1 ${
                            isSelected
                              ? 'bg-primary text-white shadow-xs'
                              : 'bg-surface-clean-white text-primary hover:bg-primary hover:text-white border border-border-subtle'
                          }`}
                        >
                          <span>{item.tipo === 'reserva' ? 'Conciliar' : 'Cobrar'}</span>
                          <span className="material-symbols-outlined text-[13px]">arrow_forward</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Formulario de Cobro en Box */}
          <form
            id="form-cobro-box"
            onSubmit={handleCobro}
            noValidate
            className="bg-surface-clean-white rounded-2xl p-4 shadow-sm border border-border-subtle flex flex-col gap-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="material-symbols-outlined text-primary text-[21px] shrink-0">point_of_sale</span>
                <h3 className="font-display font-bold text-base text-dental-deep-navy truncate">
                  Cobranza
                </h3>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={xpressEnabled}
                onClick={() => {
                  setXpressEnabled((prev) => !prev);
                  setErrorCobro(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-bold border transition-all active:scale-95 cursor-pointer shrink-0 ${
                  xpressEnabled
                    ? 'bg-emerald-600/15 text-emerald-800 border-emerald-500/40'
                    : 'bg-surface-subtle-ice text-secondary border-border-subtle hover:border-primary/40 hover:text-dental-deep-navy'
                }`}
                title="Activar o apagar modo Cobranza Xpress"
              >
                <span
                  className={`w-5 h-3 rounded-full relative transition-colors flex items-center px-0.5 ${
                    xpressEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full bg-white transition-transform ${
                      xpressEnabled ? 'translate-x-2' : 'translate-x-0'
                    }`}
                  />
                </span>
                <span>Xpress</span>
              </button>
            </div>

            {(xpressEnabled || !presupuestoSeleccionado) && (() => {
              const listaDeudas = xpressPacienteEncontrado?.presupuestosPendientes || [];
              const tieneDeuda = listaDeudas.length > 0;
              const deudaSel = tieneDeuda
                ? listaDeudas.find((p) => p.id === xpressDeudaPresupuestoId) || listaDeudas[0]
                : undefined;
              const saldoDeudaSelUsd = deudaSel
                ? deudaSel.saldoPendienteUsd !== undefined
                  ? deudaSel.saldoPendienteUsd
                  : Math.max(0, Number((deudaSel.montoTotalUsd - deudaSel.montoAbonadoUsd).toFixed(2)))
                : 0;
              const saldoDeudaSelBs = (saldoDeudaSelUsd * tasaBcv).toLocaleString('es-VE', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              });
              const docSeleccionado = odontologos.find((d) => d.id === xpressOdontologoId);
              const mostrarGridDoctores = !docSeleccionado || showAllOdontologos;
              const higSeleccionada = higienistas.find((h) => h.id === xpressHigienistaId);
              const mostrarGridHigienistas = !higSeleccionada || showAllHigienistas;

              return (
              <div
                className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col gap-3 animate-in fade-in slide-in-from-top-2 duration-200 ${
                  xpressEnabled
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : 'bg-surface-subtle-ice border-border-subtle'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div
                      className={`w-8 h-8 rounded-xl text-white flex items-center justify-center shadow-xs ${
                        xpressEnabled ? 'bg-emerald-600' : 'bg-primary'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        {xpressEnabled ? 'bolt' : 'person_add'}
                      </span>
                    </div>
                    <h4
                      className={`font-display font-extrabold text-xs sm:text-sm ${
                        xpressEnabled ? 'text-emerald-950' : 'text-dental-deep-navy'
                      }`}
                    >
                      {xpressEnabled ? 'Cobranza Xpress en Recepción' : 'Datos del Paciente y Tratamiento'}
                    </h4>
                  </div>

                  {tieneDeuda && (
                    <button
                      type="button"
                      onClick={() =>
                        seleccionarModoDeudaXpress(
                          xpressModoDeuda === 'nuevo_cobro' ? 'pago_total' : 'nuevo_cobro',
                          deudaSel
                        )
                      }
                      className={`px-2.5 py-1.5 rounded-xl text-[10.5px] font-extrabold border flex items-center gap-1 transition-all active:scale-95 cursor-pointer shrink-0 ${
                        xpressModoDeuda === 'nuevo_cobro'
                          ? 'bg-dental-deep-navy text-white border-dental-deep-navy shadow-xs'
                          : 'bg-white text-dental-deep-navy border-border-subtle hover:bg-surface-subtle-ice'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[14px]">
                        {xpressModoDeuda === 'nuevo_cobro' ? 'account_balance_wallet' : 'add_circle'}
                      </span>
                      <span>{xpressModoDeuda === 'nuevo_cobro' ? 'Conciliar Deuda' : 'Cobro Nuevo Aparte'}</span>
                    </button>
                  )}
                </div>

                {/* 1er lugar: Cédula y Saldo (USD + Bs alineados al borde inferior del campo cédula, sin tasa BCV) */}
                <div className="grid grid-cols-12 gap-x-3 items-stretch">
                  <div className="col-span-7 flex flex-col justify-between gap-1">
                    <div className="flex items-center justify-between gap-1">
                      <label htmlFor="cobro-cedula" className="text-[11px] font-bold text-dental-deep-navy">
                        Nro. de Cédula
                      </label>
                      {isSearchingXpressCedula ? (
                        <span className="text-[9.5px] font-bold text-primary animate-pulse">Consultando...</span>
                      ) : xpressPacienteEncontrado && !tieneDeuda ? (
                        <span className="text-[9.5px] font-extrabold text-emerald-700">✓ Solvente</span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={xpressCedulaTipo}
                        onChange={(e) => setXpressCedulaTipo(e.target.value as any)}
                        aria-label="Tipo de documento"
                        className="h-10 px-2 rounded-xl bg-white border border-border-subtle text-xs font-extrabold text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary"
                      >
                        <option value="V">V</option>
                        <option value="E">E</option>
                        <option value="J">J</option>
                        <option value="G">G</option>
                      </select>
                      <input
                        id="cobro-cedula"
                        type="text"
                        inputMode="numeric"
                        required={xpressEnabled || !presupuestoSeleccionado}
                        value={xpressCedulaNum}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 10);
                          setXpressCedulaNum(digits);
                          if (missingFieldId === 'cobro-cedula') setMissingFieldId(null);
                        }}
                        onBlur={() => {
                          const digits = xpressCedulaNum.replace(/[^0-9]/g, '');
                          if (digits.length >= 5) {
                            void consultarPacienteYSaldoPorCedula(digits, true);
                          }
                        }}
                        placeholder="Ej: 18456789"
                        className={`flex-1 min-w-0 h-10 px-3 rounded-xl text-xs sm:text-sm font-mono font-bold text-dental-deep-navy focus:outline-none focus:ring-2 transition-all ${
                          missingFieldId === 'cobro-cedula'
                            ? 'bg-rose-50/70 border-2 border-rose-500 ring-2 ring-rose-500/30 focus:ring-rose-500'
                            : tieneDeuda && xpressModoDeuda !== 'nuevo_cobro'
                              ? 'bg-amber-50/60 border-2 border-amber-400 focus:ring-amber-500'
                              : 'bg-white border border-border-subtle focus:ring-primary'
                        }`}
                      />
                    </div>
                  </div>

                  <div
                    id="cobro-conciliacion-deuda"
                    tabIndex={-1}
                    className="col-span-5 flex flex-col justify-end items-end gap-1 text-right focus:outline-none pb-0.5"
                  >
                    <div className="flex items-baseline justify-end gap-1 leading-none">
                      <span
                        className={`font-display font-black text-xl sm:text-2xl font-mono leading-none tracking-tight ${
                          tieneDeuda && xpressModoDeuda !== 'nuevo_cobro'
                            ? 'text-rose-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        ${tieneDeuda && xpressModoDeuda !== 'nuevo_cobro' ? saldoDeudaSelUsd.toFixed(2) : '0.00'}
                      </span>
                      <span
                        className={`text-[10px] font-black uppercase leading-none ${
                          tieneDeuda && xpressModoDeuda !== 'nuevo_cobro'
                            ? 'text-rose-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        USD
                      </span>
                    </div>
                    <span className="text-xs sm:text-sm font-mono font-bold text-dental-deep-navy leading-none whitespace-nowrap">
                      ≈ {tieneDeuda && xpressModoDeuda !== 'nuevo_cobro' ? saldoDeudaSelBs : '0,00'} Bs.
                    </span>
                  </div>
                </div>

                {/* Selector si el paciente tiene más de 1 presupuesto pendiente + resumen compacto */}
                {tieneDeuda && xpressModoDeuda !== 'nuevo_cobro' && deudaSel && (
                  <div className="px-2.5 py-2 rounded-xl bg-amber-50/90 border border-amber-300/80 flex flex-col gap-1.5">
                    {listaDeudas.length > 1 && (
                      <select
                        value={deudaSel.id}
                        onChange={(e) => {
                          const next = listaDeudas.find((p) => p.id === e.target.value);
                          if (next) {
                            vincularCamposDeudaXpress(next);
                            if (xpressModoDeuda === 'pago_total' || xpressModoDeuda === 'amortizacion') {
                              seleccionarModoDeudaXpress(xpressModoDeuda, next);
                            }
                          }
                        }}
                        className="h-8 px-2 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-amber-500"
                      >
                        {listaDeudas.map((d) => {
                          const s =
                            d.saldoPendienteUsd !== undefined
                              ? d.saldoPendienteUsd
                              : Math.max(0, d.montoTotalUsd - d.montoAbonadoUsd);
                          return (
                            <option key={d.id} value={d.id}>
                              {d.codigo} • {d.procedimiento} (Debe ${s.toFixed(2)})
                            </option>
                          );
                        })}
                      </select>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
                      <span className="font-bold text-amber-950 truncate">
                        <span className="font-mono text-primary">{deudaSel.codigo}</span> • Total ${deudaSel.montoTotalUsd.toFixed(2)} · Abonado{' '}
                        <span className="text-emerald-700">${deudaSel.montoAbonadoUsd.toFixed(2)}</span>
                      </span>
                      <span className="text-[10px] font-semibold text-amber-900">
                        Usa <strong>Pago Completo</strong> o <strong>Abono Parcial</strong> abajo
                      </span>
                    </div>
                  </div>
                )}

                {/* Debajo: Nombre y Apellido + Teléfono en la misma línea */}
                <div className="grid grid-cols-12 gap-2">
                  <div className="col-span-7 flex flex-col gap-1">
                    <label htmlFor="cobro-nombre" className="text-[11px] font-bold text-dental-deep-navy">Nombre y Apellido</label>
                    <input
                      id="cobro-nombre"
                      type="text"
                      required={xpressEnabled || !presupuestoSeleccionado}
                      value={xpressNombre}
                      onChange={(e) => {
                        setXpressNombre(e.target.value);
                        if (missingFieldId === 'cobro-nombre') setMissingFieldId(null);
                      }}
                      placeholder="Ej: María Pérez"
                      className={`w-full h-10 px-3 rounded-xl text-xs font-semibold text-dental-deep-navy focus:outline-none focus:ring-2 transition-all ${
                        missingFieldId === 'cobro-nombre'
                          ? 'bg-rose-50/70 border-2 border-rose-500 ring-2 ring-rose-500/30 focus:ring-rose-500'
                          : 'bg-white border border-border-subtle focus:ring-primary'
                      }`}
                    />
                  </div>

                  <div className="col-span-5 flex flex-col gap-1">
                    <label htmlFor="cobro-telefono" className="text-[11px] font-bold text-dental-deep-navy">Teléfono</label>
                    <input
                      id="cobro-telefono"
                      type="tel"
                      inputMode="tel"
                      value={xpressTelefono}
                      onChange={(e) => setXpressTelefono(e.target.value.slice(0, 20))}
                      placeholder="0412-1234567"
                      className="w-full h-10 px-2.5 rounded-xl text-xs font-mono font-semibold text-dental-deep-navy bg-white border border-border-subtle focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </div>
                </div>

                {/* Tratamiento */}
                <div className="flex flex-col gap-1">
                  <label htmlFor="cobro-tratamiento" className="text-[11px] font-bold text-dental-deep-navy">Tratamiento</label>
                  <input
                    id="cobro-tratamiento"
                    type="text"
                    list="xpress-tratamientos-list"
                    required={xpressEnabled || !presupuestoSeleccionado}
                    value={xpressTratamiento}
                    onChange={(e) => {
                      setXpressTratamiento(e.target.value);
                      if (missingFieldId === 'cobro-tratamiento') setMissingFieldId(null);
                    }}
                    placeholder="Ej: Profilaxis Dental / Consulta"
                    className={`w-full h-10 px-3 rounded-xl text-xs font-semibold text-dental-deep-navy focus:outline-none focus:ring-2 transition-all ${
                      missingFieldId === 'cobro-tratamiento'
                        ? 'bg-rose-50/70 border-2 border-rose-500 ring-2 ring-rose-500/30 focus:ring-rose-500'
                        : 'bg-white border border-border-subtle focus:ring-primary'
                    }`}
                  />
                  <datalist id="xpress-tratamientos-list">
                    {tratamientosCatalogo.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </div>

                {/* Odontólogo Responsable: muestra solo la odontóloga resuelta/seleccionada al completar consulta */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold text-dental-deep-navy flex items-center justify-between">
                    <span>Odontólogo Responsable</span>
                    {!docSeleccionado ? (
                      <span className="text-[10px] text-amber-600 font-bold">Selecciona un profesional</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowAllOdontologos((prev) => !prev)}
                        className="text-[10px] text-primary hover:underline font-bold cursor-pointer"
                      >
                        {showAllOdontologos ? 'Ocultar lista' : 'Cambiar'}
                      </button>
                    )}
                  </label>

                  {!mostrarGridDoctores && docSeleccionado ? (
                    <div
                      id="cobro-odontologo"
                      tabIndex={-1}
                      className="p-2.5 rounded-xl bg-dental-deep-navy text-white flex items-center justify-between gap-2.5 shadow-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {docSeleccionado.avatar ? (
                          <img
                            src={docSeleccionado.avatar}
                            alt={docSeleccionado.nombres}
                            className="w-9 h-9 rounded-xl object-cover border border-white/40 shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-xl bg-primary text-white flex items-center justify-center font-display font-black text-xs shrink-0">
                            {docSeleccionado.nombres
                              .replace(/Dra?\.?\s*/i, '')
                              .trim()
                              .slice(0, 2)
                              .toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <span className="block text-xs font-extrabold leading-tight truncate">
                            {docSeleccionado.nombres}
                          </span>
                          <span className="block text-[10px] text-surface-container truncate">
                            {docSeleccionado.especialidad || 'Odontología'}
                          </span>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 text-[10px] font-bold shrink-0">
                        Asignada
                      </span>
                    </div>
                  ) : (
                    <div
                      id="cobro-odontologo"
                      tabIndex={-1}
                      className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 p-2 rounded-2xl border transition-all focus:outline-none ${
                        missingFieldId === 'cobro-odontologo'
                          ? 'bg-rose-50/70 border-2 border-rose-500 ring-2 ring-rose-500/30'
                          : 'bg-white/80 border-border-subtle'
                      }`}
                    >
                      {odontologos.map((doc) => {
                        const isSelected = xpressOdontologoId === doc.id;
                        const initials = doc.nombres
                          .replace(/Dra?\.?\s*/i, '')
                          .trim()
                          .slice(0, 2)
                          .toUpperCase();
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            data-active={isSelected ? 'true' : 'false'}
                            onClick={() => {
                              setXpressOdontologoId(doc.id);
                              setShowAllOdontologos(false);
                              if (missingFieldId === 'cobro-odontologo') setMissingFieldId(null);
                            }}
                            className={`motion-dock-item p-2 rounded-xl border text-left flex items-center gap-2 transition-all active:scale-95 cursor-pointer min-w-0 ${
                              isSelected
                                ? 'bg-dental-deep-navy text-white border-dental-deep-navy shadow-sm ring-2 ring-primary/40'
                                : 'bg-surface-subtle-ice/70 text-dental-deep-navy border-border-subtle hover:border-primary/40 hover:bg-white'
                            }`}
                          >
                            {doc.avatar ? (
                              <img
                                src={doc.avatar}
                                alt={doc.nombres}
                                className="w-9 h-9 rounded-xl object-cover border border-white/40 shrink-0 shadow-2xs"
                              />
                            ) : (
                              <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center font-display font-black text-xs shrink-0 ${
                                  isSelected ? 'bg-primary text-white' : 'bg-primary/15 text-primary'
                                }`}
                              >
                                {initials}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <span className="block text-[11px] font-extrabold leading-tight truncate">
                                {doc.nombres}
                              </span>
                              <span
                                className={`block text-[9.5px] truncate ${
                                  isSelected ? 'text-surface-container' : 'text-secondary'
                                }`}
                              >
                                {doc.especialidad || 'Odontología'}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Asistente / Higienista (mismo estilo compacto que Odontólogo Responsable, para métricas de tratamientos) */}
                {higienistas.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <label className="text-[11px] font-bold text-dental-deep-navy flex items-center justify-between">
                      <span>Asistente / Higienista (Métricas)</span>
                      {!higSeleccionada ? (
                        <span className="text-[10px] text-secondary font-semibold">Opcional • Apoyo en Box</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setXpressHigienistaId('');
                              setShowAllHigienistas(false);
                            }}
                            className="text-[10px] text-rose-600 hover:underline font-bold cursor-pointer"
                          >
                            Quitar
                          </button>
                          {higienistas.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setShowAllHigienistas((prev) => !prev)}
                              className="text-[10px] text-primary hover:underline font-bold cursor-pointer"
                            >
                              {showAllHigienistas ? 'Ocultar lista' : 'Cambiar'}
                            </button>
                          )}
                        </div>
                      )}
                    </label>

                    {!mostrarGridHigienistas && higSeleccionada ? (
                      <div className="p-2.5 rounded-xl bg-dental-deep-navy text-white flex items-center justify-between gap-2.5 shadow-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {higSeleccionada.avatar ? (
                            <img
                              src={higSeleccionada.avatar}
                              alt={higSeleccionada.nombres}
                              className="w-9 h-9 rounded-xl object-cover border border-white/40 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-xl bg-primary text-white flex items-center justify-center font-display font-black text-xs shrink-0">
                              {higSeleccionada.nombres.trim().slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <span className="block text-xs font-extrabold leading-tight truncate">
                              {higSeleccionada.nombres}
                            </span>
                            <span className="block text-[10px] text-surface-container truncate">
                              {higSeleccionada.areaEspecialidad || 'Asistente / Higienista'}
                            </span>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-200 text-[10px] font-bold shrink-0">
                          Apoyo
                        </span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 p-2 rounded-2xl border bg-white/80 border-border-subtle">
                        {higienistas.map((hig) => {
                          const isSelected = xpressHigienistaId === hig.id;
                          const initials = hig.nombres.trim().slice(0, 2).toUpperCase();
                          return (
                            <button
                              key={hig.id}
                              type="button"
                              data-active={isSelected ? 'true' : 'false'}
                              onClick={() => {
                                setXpressHigienistaId(isSelected ? '' : hig.id);
                                setShowAllHigienistas(false);
                              }}
                              className={`motion-dock-item p-2 rounded-xl border text-left flex items-center gap-2 transition-all active:scale-95 cursor-pointer min-w-0 ${
                                isSelected
                                  ? 'bg-dental-deep-navy text-white border-dental-deep-navy shadow-sm ring-2 ring-primary/40'
                                  : 'bg-surface-subtle-ice/70 text-dental-deep-navy border-border-subtle hover:border-primary/40 hover:bg-white'
                              }`}
                            >
                              {hig.avatar ? (
                                <img
                                  src={hig.avatar}
                                  alt={hig.nombres}
                                  className="w-9 h-9 rounded-xl object-cover border border-white/40 shrink-0 shadow-2xs"
                                />
                              ) : (
                                <div
                                  className={`w-9 h-9 rounded-xl flex items-center justify-center font-display font-black text-xs shrink-0 ${
                                    isSelected ? 'bg-primary text-white' : 'bg-primary/15 text-primary'
                                  }`}
                                >
                                  {initials}
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <span className="block text-[11px] font-extrabold leading-tight truncate">
                                  {hig.nombres}
                                </span>
                                <span
                                  className={`block text-[9.5px] truncate ${
                                    isSelected ? 'text-surface-container' : 'text-secondary'
                                  }`}
                                >
                                  {hig.areaEspecialidad || 'Higienista'}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
              );
            })()}

            {/* Alerta de Error / Prevención de Duplicados */}
            {errorCobro && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-start gap-2 animate-in fade-in">
                <span className="material-symbols-outlined text-[18px] text-red-600 shrink-0">error</span>
                <span>{errorCobro}</span>
              </div>
            )}

            {/* Ficha Rica del Paciente / Presupuesto Seleccionado */}
            {!xpressEnabled && presupuestoSeleccionado && (
              <div className="p-3.5 rounded-2xl bg-primary/5 border border-primary/20 flex flex-col gap-2 text-xs animate-in fade-in">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-dental-deep-navy text-sm">
                      👤 {presupuestoSeleccionado.pacienteNombre}
                    </span>
                    {presupuestoSeleccionado.pacienteCedula && (
                      <span className="font-mono text-[11px] bg-surface-container text-dental-deep-navy px-2 py-0.5 rounded-md font-bold">
                        {presupuestoSeleccionado.pacienteCedula}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] bg-primary text-white px-2 py-0.5 rounded-full font-bold">
                      {presupuestoSeleccionado.codigo}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPresupuestoId('');
                        setMontoUsd(0);
                        setReferencia('');
                      }}
                      className="text-[11px] text-red-600 hover:underline font-bold cursor-pointer"
                    >
                      Cambiar
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-secondary">
                  <span>📅 Cita: <strong>{presupuestoSeleccionado.createdAt ? presupuestoSeleccionado.createdAt.split('T')[0] : 'Hoy'}</strong></span>
                  <span>•</span>
                  <span>🦷 Tratamiento: <strong className="text-dental-deep-navy">{presupuestoSeleccionado.procedimiento}</strong></span>
                  <span>•</span>
                  <span>📍 Sede: <strong className="capitalize">{presupuestoSeleccionado.sedeId}</strong></span>
                </div>

                {presupuestoSeleccionado.referenciaReservaCita && (
                  <div className="p-2 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px] flex items-center justify-between">
                    <span className="flex items-center gap-1 font-bold">
                      <span className="material-symbols-outlined text-[14px] text-sky-600">info</span>
                      <span>Abono de Reserva registrado en solicitud de cita</span>
                    </span>
                    <span className="font-mono font-bold text-sky-700">Ref: {presupuestoSeleccionado.referenciaReservaCita}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-primary/10 text-xs">
                  <span className="text-secondary">
                    Total: <strong className="text-dental-deep-navy">${presupuestoSeleccionado.montoTotalUsd} USD</strong> | Ya Abonado: <strong className="text-status-success">${presupuestoSeleccionado.montoAbonadoUsd} USD</strong>
                  </span>
                  <div className="text-right">
                    <span className="text-[10px] text-secondary block font-semibold">Saldo Neto a Cobrar</span>
                    <span className="font-extrabold text-sm sm:text-base text-primary font-mono">
                      ${presupuestoSeleccionado.saldoPendienteUsd !== undefined ? presupuestoSeleccionado.saldoPendienteUsd : Math.max(0, presupuestoSeleccionado.montoTotalUsd - presupuestoSeleccionado.montoAbonadoUsd)} USD
                      <span className="text-[11px] font-normal text-secondary ml-1">
                        (≈ {((presupuestoSeleccionado.saldoPendienteUsd !== undefined ? presupuestoSeleccionado.saldoPendienteUsd : Math.max(0, presupuestoSeleccionado.montoTotalUsd - presupuestoSeleccionado.montoAbonadoUsd)) * tasaBcv).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.)
                      </span>
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Selector de Modalidad: Pago Completo vs Abono + Botón Compacto OCR Cámara/Imagen en la misma línea */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-dental-deep-navy flex items-center justify-between">
                <span>Tipo de Cobro</span>
                <span className="text-[10px] text-secondary">Modalidad y Comprobante OCR</span>
              </label>
              <input
                type="file"
                accept="image/*"
                id="foto-comprobante-ocr"
                onChange={handleSubirComprobante}
                className="hidden"
              />
              <div className="flex items-stretch gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (esConciliacionDeudaXpress && xpressPresupuestoDeudaActivo) {
                      seleccionarModoDeudaXpress('pago_total', xpressPresupuestoDeudaActivo);
                      return;
                    }
                    setTipoPago('completo');
                    if (presupuestoSeleccionado) {
                      const saldo = presupuestoSeleccionado.saldoPendienteUsd !== undefined ? presupuestoSeleccionado.saldoPendienteUsd : Math.max(0, presupuestoSeleccionado.montoTotalUsd - presupuestoSeleccionado.montoAbonadoUsd);
                      setMontoUsd(saldo > 0 ? saldo : presupuestoSeleccionado.montoTotalUsd);
                    }
                  }}
                  className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all active:scale-95 cursor-pointer ${
                    tipoPago === 'completo'
                      ? 'bg-dental-deep-navy text-white border-dental-deep-navy shadow-xs'
                      : 'bg-surface-clean-white border-border-subtle text-dental-deep-navy hover:bg-surface-subtle-ice'
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">verified</span>
                  <span className="truncate">Pago Completo</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (esConciliacionDeudaXpress && xpressPresupuestoDeudaActivo) {
                      seleccionarModoDeudaXpress('amortizacion', xpressPresupuestoDeudaActivo);
                      return;
                    }
                    setTipoPago('abono');
                    if (presupuestoSeleccionado) {
                      const saldo = presupuestoSeleccionado.saldoPendienteUsd !== undefined ? presupuestoSeleccionado.saldoPendienteUsd : Math.max(0, presupuestoSeleccionado.montoTotalUsd - presupuestoSeleccionado.montoAbonadoUsd);
                      if (montoUsd === 0 || montoUsd >= saldo) {
                        setMontoUsd(Math.max(10, Math.round(saldo / 2)));
                      }
                    }
                  }}
                  className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all active:scale-95 cursor-pointer ${
                    tipoPago === 'abono'
                      ? 'bg-dental-deep-navy text-white border-dental-deep-navy shadow-xs'
                      : 'bg-surface-clean-white border-border-subtle text-dental-deep-navy hover:bg-surface-subtle-ice'
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">pie_chart</span>
                  <span className="truncate">Abono Parcial</span>
                </button>

                <label
                  htmlFor="foto-comprobante-ocr"
                  title="Cámara o adjuntar imagen para lectura OCR"
                  className={`px-3 py-2 rounded-xl border border-dashed flex items-center justify-center gap-1.5 text-xs font-extrabold cursor-pointer transition-all active:scale-95 shrink-0 ${
                    fotoComprobante
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                      : 'bg-primary/5 border-primary/50 text-primary hover:bg-primary/10'
                  }`}
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {isScanningOcr || isCompressingFoto ? 'sync' : 'add_a_photo'}
                  </span>
                  <span className="hidden sm:inline">
                    {isScanningOcr ? `${ocrProgreso}%` : fotoComprobante ? 'OCR ✓' : 'OCR'}
                  </span>
                </label>
              </div>
            </div>

            {/* Estado compacto de OCR / Comprobante adjunto (solo visible al escanear o adjuntar) */}
            {(isScanningOcr || ocrResultado || fotoComprobante) && (
              <div className="p-2.5 rounded-2xl bg-surface-subtle-ice border border-border-subtle flex flex-col gap-2 animate-in fade-in">
                {isScanningOcr && (
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-primary animate-pulse">
                    <span className="flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[16px] animate-spin">sync</span>
                      <span>Escaneando voucher OCR ({ocrProgreso}%)...</span>
                    </span>
                    <span className="text-[10px] font-black">Cero Servidor</span>
                  </div>
                )}

                {fotoComprobante && (
                  <div className="flex items-center gap-2.5 p-1.5 rounded-xl bg-white border border-primary/20">
                    <img
                      src={fotoComprobante}
                      alt="Comprobante Bancario"
                      onClick={() => setFotoAmpliadaModal(fotoComprobante)}
                      className="w-11 h-11 rounded-lg object-cover border border-border-subtle cursor-pointer shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-[11px] font-extrabold truncate ${
                          calidadFotoComprobante?.apta === false ? 'text-amber-900' : 'text-emerald-800'
                        }`}
                      >
                        {calidadFotoComprobante
                          ? calidadFotoComprobante.apta
                            ? '✓ Comprobante apto'
                            : '⚠️ Mejorar foto'
                          : 'Comprobante adjunto'}
                        {ocrResultado?.banco ? ` • ${ocrResultado.banco}` : ''}
                      </p>
                      <p className="text-[10px] text-secondary font-mono truncate">
                        {ocrResultado?.referencia ? `Ref: ${ocrResultado.referencia}` : 'Sin ref. OCR'}
                        {ocrResultado?.monto ? ` · ${ocrResultado.monto.toFixed(2)} ${ocrResultado.moneda || 'Bs'}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setFotoAmpliadaModal(fotoComprobante)}
                        className="p-1.5 rounded-lg bg-surface-subtle-ice text-dental-deep-navy hover:bg-primary hover:text-white transition-colors cursor-pointer"
                        title="Ampliar"
                      >
                        <span className="material-symbols-outlined text-[15px]">zoom_in</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFotoComprobante(null);
                          setOcrResultado(null);
                          setOcrMontoAplicadoMsg(null);
                          setCalidadFotoComprobante(null);
                        }}
                        className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white transition-colors cursor-pointer"
                        title="Quitar imagen"
                      >
                        <span className="material-symbols-outlined text-[15px]">delete</span>
                      </button>
                    </div>
                  </div>
                )}

                {ocrMontoAplicadoMsg && (
                  <div
                    className={`text-[10.5px] font-bold px-2.5 py-1.5 rounded-lg border ${
                      ocrMontoAplicadoMsg.startsWith('⚠️')
                        ? 'text-amber-950 bg-amber-100/90 border-amber-300'
                        : 'text-emerald-950 bg-emerald-100/90 border-emerald-300'
                    }`}
                  >
                    {ocrMontoAplicadoMsg}
                  </div>
                )}

                {ocrResultado && ocrResultado.coherenciaMonto === false && ocrResultado.monto && !ocrMontoAplicadoMsg && (
                  <div className="text-[10px] font-bold text-amber-900 bg-amber-100/90 px-2 py-1 rounded-lg border border-amber-300">
                    ⚠️ El monto OCR ({ocrResultado.monto} {ocrResultado.moneda || 'Bs'}) difiere del monto en caja — verifica antes de registrar.
                  </div>
                )}
              </div>
            )}

            {/* Costo Total del Tratamiento y Medición de Deuda (visible en Abono Parcial) */}
            {tipoPago === 'abono' && (() => {
              const presupuestoBase = esConciliacionDeudaXpress
                ? xpressPresupuestoDeudaActivo
                : !xpressEnabled
                  ? presupuestoSeleccionado
                  : undefined;
              const tienePresupuesto = Boolean(presupuestoBase);
              const totalTratamiento = tienePresupuesto
                ? Number(presupuestoBase!.montoTotalUsd || 0)
                : Number(costoTotalTratamientoUsd || 0);
              const abonadoPrevio = tienePresupuesto
                ? Number(presupuestoBase!.montoAbonadoUsd || 0)
                : 0;
              const deudaDespuesPago = Math.max(0, Number((totalTratamiento - abonadoPrevio - Number(montoUsd || 0)).toFixed(2)));
              const deudaDespuesBs = deudaDespuesPago * tasaBcv;

              return (
                <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-300/80 flex flex-col gap-2 animate-in fade-in">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                    <div className="flex flex-col gap-1">
                      <label htmlFor="cobro-costo-total" className="text-[11px] font-bold text-amber-950 flex items-center justify-between gap-1">
                        <span>Costo Total del Tratamiento (USD) *</span>
                      </label>
                      <div className="relative flex items-center">
                        <span className="absolute left-3 text-amber-700 text-sm font-black">$</span>
                        <input
                          id="cobro-costo-total"
                          type="number"
                          min="1"
                          step="any"
                          readOnly={tienePresupuesto}
                          value={totalTratamiento || ''}
                          onChange={(e) => {
                            setCostoTotalTratamientoUsd(parseFloat(e.target.value) || 0);
                            if (missingFieldId === 'cobro-costo-total') setMissingFieldId(null);
                          }}
                          placeholder="Ej: 150.00"
                          className={`w-full h-11 pl-7 pr-3 rounded-xl text-sm font-black text-dental-deep-navy focus:outline-none focus:ring-2 transition-all ${
                            tienePresupuesto
                              ? 'bg-white/70 border border-amber-200 cursor-not-allowed'
                              : missingFieldId === 'cobro-costo-total'
                                ? 'bg-rose-50 border-2 border-rose-500 ring-2 ring-rose-500/30 focus:ring-rose-500'
                                : 'bg-white border border-amber-300 focus:ring-amber-500'
                          }`}
                        />
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-white/85 border border-amber-200 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-amber-900 block">
                          Deuda Restante
                        </span>
                        <span className="font-display font-black text-base text-rose-700 tabular-nums">
                          ${deudaDespuesPago.toFixed(2)} USD
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] font-bold text-secondary block">Equivalente</span>
                        <span className="font-mono font-bold text-xs text-dental-deep-navy">
                          {deudaDespuesBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                        </span>
                      </div>
                    </div>
                  </div>
                  {abonadoPrevio > 0 && (
                    <span className="text-[10.5px] font-semibold text-amber-900">
                      Abonado previamente: <strong>${abonadoPrevio.toFixed(2)} USD</strong> • Este abono reduce el saldo pendiente.
                    </span>
                  )}
                </div>
              );
            })()}



            {/* Montos en USD y Equivalente en Bs en la misma línea con divisa en fuente más grande */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] sm:text-xs font-bold text-dental-deep-navy flex items-center justify-between gap-1">
                  <span className="truncate">Monto a Cobrar (USD)</span>
                  {tipoPago === 'abono' && <span className="text-[9.5px] text-amber-600 font-bold shrink-0">Abono</span>}
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3 text-primary text-base sm:text-lg font-black">$</span>
                  <input
                    id="cobro-monto-usd"
                    type="number"
                    min="1"
                    step="any"
                    required
                    value={montoUsd || ''}
                    onChange={(e) => {
                      setMontoUsd(parseFloat(e.target.value) || 0);
                      if (missingFieldId === 'cobro-monto-usd') setMissingFieldId(null);
                    }}
                    placeholder="0.00"
                    className={`w-full h-12 pl-7 pr-2.5 rounded-xl text-base sm:text-lg font-black text-dental-deep-navy focus:outline-none focus:ring-2 shadow-xs transition-all ${
                      missingFieldId === 'cobro-monto-usd'
                        ? 'bg-rose-50/70 border-2 border-rose-500 ring-2 ring-rose-500/30 focus:ring-rose-500'
                        : 'bg-surface-subtle-ice border border-border-subtle focus:ring-primary'
                    }`}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] sm:text-xs font-bold text-dental-deep-navy flex items-center justify-between gap-1">
                  <span className="truncate">Equivalente Bs.</span>
                  <span className="text-[9.5px] text-secondary font-mono shrink-0">{tasaBcv.toFixed(2)} Bs/$</span>
                </label>
                <input
                  type="text"
                  readOnly
                  value={`${montoBsCalculado} Bs.`}
                  className="w-full h-12 px-3 rounded-xl bg-surface-container border border-border-subtle text-sm sm:text-base font-extrabold text-dental-deep-navy focus:outline-none"
                />
              </div>
            </div>

            {/* Selector de Método de Pago (sin selección inicial para evitar registros incorrectos) */}
            <div
              id="cobro-metodo-pago"
              tabIndex={-1}
              className={`flex flex-col gap-1.5 rounded-2xl p-2 transition-all focus:outline-none ${
                missingFieldId === 'cobro-metodo-pago'
                  ? 'bg-rose-50/70 border-2 border-rose-500 ring-2 ring-rose-500/30'
                  : 'border border-transparent'
              }`}
            >
              <label className="text-xs font-bold text-dental-deep-navy flex items-center justify-between">
                <span>Método de Pago</span>
                {!metodo && (
                  <span className={`text-[10px] font-bold ${missingFieldId === 'cobro-metodo-pago' ? 'text-rose-600' : 'text-amber-600'}`}>
                    Selecciona una opción
                  </span>
                )}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {METODOS_PAGO.map((m) => {
                  const isSelected = metodo === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setMetodo(m.id);
                        if (missingFieldId === 'cobro-metodo-pago') setMissingFieldId(null);
                      }}
                      className={`px-2 py-2 rounded-xl border text-[11px] sm:text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight transition-all active:scale-95 cursor-pointer ${
                        isSelected
                          ? 'bg-primary text-surface-clean-white border-primary shadow-sm'
                          : 'bg-surface-clean-white border-border-subtle text-dental-deep-navy hover:bg-surface-subtle-ice'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[17px] shrink-0">{m.icon}</span>
                      <span className="truncate max-w-full">{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Número de Referencia o Comprobante */}
            <div className="flex flex-col gap-1">
              <label htmlFor="cobro-referencia" className="text-xs font-bold text-dental-deep-navy flex items-center justify-between">
                <span>Número de Referencia / Serial Bancario</span>
                {metodo && metodo !== 'efectivo_usd' && metodo !== 'efectivo_bs' && (
                  <span className="text-[10px] text-amber-600 font-bold">Obligatorio (Prevención Doble Cobro)</span>
                )}
              </label>
              <input
                id="cobro-referencia"
                type="text"
                value={referencia}
                onChange={(e) => {
                  setReferencia(e.target.value);
                  if (missingFieldId === 'cobro-referencia') setMissingFieldId(null);
                }}
                placeholder={
                  metodo === 'efectivo_usd' || metodo === 'efectivo_bs'
                    ? 'Opcional para pagos en efectivo'
                    : 'Ej: PM-592810 (Últimos dígitos o serial de aprobación)'
                }
                className={`w-full h-11 px-3.5 rounded-xl text-xs text-dental-deep-navy focus:outline-none focus:ring-2 font-bold shadow-xs transition-all ${
                  missingFieldId === 'cobro-referencia'
                    ? 'bg-rose-50/70 border-2 border-rose-500 ring-2 ring-rose-500/30 focus:ring-rose-500'
                    : 'bg-surface-subtle-ice border border-border-subtle focus:ring-primary'
                }`}
              />
            </div>

            {/* Botón de Envío */}
            <button
              id="btn-registrar-cobro"
              type="submit"
              disabled={isProcessing}
              className={`w-full mt-1 py-3.5 px-4 rounded-xl text-surface-clean-white font-bold text-xs shadow-md active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 ${
                xpressEnabled
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-primary hover:bg-dental-deep-navy'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                {xpressEnabled ? 'bolt' : 'receipt_long'}
              </span>
              {isProcessing
                ? 'Validando y Conciliando en D1...'
                : xpressEnabled
                ? ocrResultado && (ocrResultado.referencia || ocrResultado.monto)
                  ? 'Confirmar Cobro Xpress (OCR Verificado)'
                  : 'Registrar Cobro Xpress en Recepción'
                : 'Registrar Pago y Emitir Recibo'}
            </button>
          </form>

          {/* =========================================================================
              TARJETA: HISTORIAL DE PAGOS REALIZADOS DEL DÍA EN CURSO (2 COLUMNAS)
             ========================================================================= */}
          {(() => {
            const hoyYmd = getFechaHoyVenezuelaIso();
            const toTimestamp = (raw?: string): number => {
              if (!raw) return 0;
              const norm = raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`;
              const t = new Date(norm).getTime();
              return isNaN(t) ? 0 : t;
            };
            const toCaracasYmdPago = (raw?: string): string => {
              if (!raw) return '';
              const d = new Date(raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`);
              if (isNaN(d.getTime())) return String(raw).slice(0, 10);
              return new Date(d.getTime() - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
            };
            const pagosDelDia = pagosRealizados
              .filter((p) => toCaracasYmdPago(p.selladoUtc || p.fechaPago) === hoyYmd)
              .sort((a, b) => toTimestamp(b.selladoUtc || b.fechaPago) - toTimestamp(a.selladoUtc || a.fechaPago));

            return (
              <div className="bg-surface-clean-white rounded-2xl p-4 shadow-sm border border-border-subtle flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border-subtle pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shadow-xs">
                      <span className="material-symbols-outlined text-[22px]">receipt_long</span>
                    </div>
                    <div>
                      <h3 className="font-display font-bold text-base text-dental-deep-navy">
                        Pagos Realizados
                      </h3>
                      <p className="text-xs text-secondary">
                        {pagosDelDia.length} {pagosDelDia.length === 1 ? 'pago registrado' : 'pagos registrados'} hoy ({hoyYmd}) • Más reciente primero
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => cargarPagosRealizados(filtroSedeFinanciera)}
                    className="px-3 py-1.5 rounded-xl bg-surface-subtle-ice hover:bg-border-subtle text-dental-deep-navy text-xs font-bold transition-all flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                  >
                    <span className={`material-symbols-outlined text-[15px] ${isLoadingPagos ? 'animate-spin' : ''}`}>
                      refresh
                    </span>
                    <span>Actualizar</span>
                  </button>
                </div>

                {isLoadingPagos ? (
                  <div className="p-8 text-center text-secondary text-xs flex items-center justify-center gap-2">
                    <span className="material-symbols-outlined animate-spin text-[18px]">sync</span>
                    <span>Cargando transacciones del día...</span>
                  </div>
                ) : pagosDelDia.length === 0 ? (
                  <div className="p-8 text-center text-secondary text-xs bg-surface-subtle-ice rounded-xl border border-border-subtle">
                    No hay pagos registrados en el día en curso ({hoyYmd}).
                  </div>
                ) : (
                  <>
                  {shareFeedback && !reciboModalData && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center justify-between gap-2">
                      <span>{shareFeedback}</span>
                      <button
                        type="button"
                        onClick={() => setShareFeedback(null)}
                        className="text-emerald-700 hover:text-emerald-900 font-black cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 sm:gap-3">
                    {pagosDelDia.map((pago) => {
                      const rawTs = pago.selladoUtc || pago.fechaPago || '';
                      const parsedDate = new Date(rawTs.includes('T') || rawTs.endsWith('Z') ? rawTs : `${rawTs.replace(' ', 'T')}Z`);
                      const fechaHoraLegible = !isNaN(parsedDate.getTime())
                        ? parsedDate.toLocaleString('es-VE', {
                            timeZone: 'America/Caracas',
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })
                        : (pago.fechaPago ? pago.fechaPago.replace('T', ' ').slice(0, 16) : 'Hoy');

                      const metodoLabel =
                        pago.metodo === 'pago_movil'
                          ? 'Pago Móvil'
                          : pago.metodo === 'efectivo_usd' || pago.metodo === 'divisas_efectivo'
                          ? 'Efectivo USD'
                          : pago.metodo === 'efectivo_bs'
                          ? 'Efectivo Bs.'
                          : pago.metodo === 'punto_venta'
                          ? 'Punto Venta'
                          : pago.metodo === 'transferencia'
                          ? 'Transferencia'
                          : pago.metodo === 'binance'
                          ? 'Binance'
                          : pago.metodo;

                      return (
                        <div
                          key={pago.id}
                          className="motion-card-enter motion-card-interactive rounded-2xl border border-border-subtle bg-surface-subtle-ice/60 hover:bg-surface-clean-white hover:border-primary/35 p-2.5 sm:p-3.5 flex flex-col justify-between gap-2 transition-all shadow-2xs"
                        >
                          {/* Cabecera: Monto prominente + Foto comprobante */}
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="min-w-0">
                              <span className="font-display font-black text-sm sm:text-base text-status-success leading-none block">
                                ${pago.montoUsd.toFixed(2)} USD
                              </span>
                              <span className="text-[10px] sm:text-[11px] font-semibold text-secondary block mt-0.5 truncate">
                                ≈ {(pago.montoBs || pago.montoUsd * (pago.tasaBcv || tasaBcv)).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                              </span>
                            </div>

                            {pago.fotoComprobanteData ? (
                              <button
                                type="button"
                                onClick={() => setFotoAmpliadaModal(pago.fotoComprobanteData!)}
                                className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg overflow-hidden border border-primary/30 shrink-0 hover:scale-105 transition-transform cursor-pointer"
                                title="Ver comprobante"
                              >
                                <img
                                  src={pago.fotoComprobanteData}
                                  alt="Comprobante"
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded-md bg-primary/10 text-primary text-[9px] sm:text-[10px] font-bold shrink-0">
                                {metodoLabel}
                              </span>
                            )}
                          </div>

                          {/* Tratamiento y Odontólogo */}
                          <div className="flex flex-col gap-1 min-w-0">
                            <p className="text-[11px] sm:text-xs font-bold text-dental-deep-navy leading-snug line-clamp-2">
                              {pago.procedimiento || 'Tratamiento'}
                            </p>
                            <p className="text-[10px] sm:text-[11px] font-bold text-emerald-800 truncate">
                              👨‍⚕️ {pago.odontologoNombre || 'Odontólogo por asignar'}
                            </p>
                            <p className="text-[10px] text-secondary truncate">
                              {pago.pacienteNombre || 'Paciente'}
                              {pago.referencia ? ` • Ref: ${pago.referencia}` : ''}
                            </p>
                          </div>

                          {/* Pie: Fecha y hora + Sede + Compartir Imagen */}
                          <div className="pt-1.5 border-t border-border-subtle/70 flex items-center justify-between gap-1 text-[9.5px] sm:text-[10px] text-secondary">
                            <span className="font-semibold text-dental-deep-navy truncate">
                              🕒 {fechaHoraLegible}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isSharingReceipt}
                                onClick={() =>
                                  handleCompartirComprobante({
                                    reciboId: pago.id,
                                    paciente: pago.pacienteNombre || 'Paciente',
                                    cedula: pago.pacienteCedula,
                                    procedimiento: pago.procedimiento || 'Tratamiento Odontológico',
                                    odontologoNombre: pago.odontologoNombre,
                                    montoUsd: Number(pago.montoUsd || 0),
                                    montoBs: (pago.montoBs || pago.montoUsd * (pago.tasaBcv || tasaBcv)).toLocaleString('es-VE', {
                                      minimumFractionDigits: 2,
                                      maximumFractionDigits: 2,
                                    }),
                                    metodo: pago.metodo,
                                    tipoPago: pago.tipoPago || 'completo',
                                    referencia: pago.referencia,
                                    fecha: fechaHoraLegible,
                                    sedeNombre: pago.sedeId === 'tovar' ? 'Colonia Tovar' : 'La Victoria',
                                    tasaUsada: pago.tasaBcv || tasaBcv,
                                  })
                                }
                                title="Compartir imagen PNG del pago conciliado"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 font-bold transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <span className="material-symbols-outlined text-[12px]">share</span>
                                <span>Imagen</span>
                              </button>
                              <span className="font-bold text-primary">
                                {pago.sedeId === 'tovar' ? 'Tovar' : 'Victoria'}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  </>
                )}
              </div>
            );
          })()}

          {/* =========================================================================
              TARJETA: PACIENTES CON ABONOS Y DEUDAS (KPI + DONUT + FILAS COMPACTAS + MODAL)
             ========================================================================= */}
          {!vistaCajero && (() => {
            const totalDeudaGlobalUsd = Number(
              itemsSaldosPendientes
                .reduce(
                  (acc: number, p: any) =>
                    acc + Number(p.saldoPendienteUsd ?? Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd)),
                  0
                )
                .toFixed(2)
            );
            const totalAbonadoGlobalUsd = Number(
              itemsSaldosPendientes
                .reduce((acc: number, p: any) => acc + Number(p.montoAbonadoUsd || 0), 0)
                .toFixed(2)
            );
            const totalBaseGlobalUsd = totalDeudaGlobalUsd + totalAbonadoGlobalUsd;
            const pctPagadoGlobal =
              totalBaseGlobalUsd > 0 ? Math.round((totalAbonadoGlobalUsd / totalBaseGlobalUsd) * 100) : 0;
            const radio = 17;
            const circunferencia = 2 * Math.PI * radio;
            const dashPagado = (pctPagadoGlobal / 100) * circunferencia;

            const formatFechaCortaRow = (raw?: string) => {
              if (!raw) return 'Hoy';
              const norm = raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`;
              const d = new Date(norm);
              if (isNaN(d.getTime())) return String(raw).slice(0, 10);
              return d.toLocaleDateString('es-VE', {
                timeZone: 'America/Caracas',
                day: '2-digit',
                month: '2-digit',
                year: '2-digit',
              });
            };

            return (
              <div className="bg-surface-clean-white rounded-2xl p-4 shadow-sm border border-amber-300/60 flex flex-col gap-3">
                {/* Título + KPI de cantidad de pacientes y gráfico circular Deuda vs Pagos */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-subtle pb-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-800 flex items-center justify-center shadow-xs shrink-0">
                      <span className="material-symbols-outlined text-[22px]">account_balance_wallet</span>
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display font-bold text-base text-dental-deep-navy truncate">
                        Pacientes con abonos y deudas
                      </h3>
                      <p className="text-xs text-secondary truncate">
                        Seguimiento de saldos pendientes y pagos ejecutados
                      </p>
                    </div>
                  </div>

                  {/* KPI + Círculo Gráfico a la altura del título */}
                  <div className="flex items-center gap-3 bg-surface-subtle-ice px-3 py-2 rounded-2xl border border-border-subtle shrink-0">
                    <div className="relative w-11 h-11 flex items-center justify-center shrink-0">
                      <svg viewBox="0 0 44 44" className="w-11 h-11 -rotate-90">
                        <circle
                          cx="22"
                          cy="22"
                          r={radio}
                          fill="none"
                          stroke="#fecdd3"
                          strokeWidth="5"
                        />
                        <circle
                          cx="22"
                          cy="22"
                          r={radio}
                          fill="none"
                          stroke="#10b981"
                          strokeWidth="5"
                          strokeLinecap="round"
                          strokeDasharray={`${dashPagado} ${circunferencia}`}
                        />
                      </svg>
                      <span className="absolute text-[9.5px] font-black text-dental-deep-navy font-mono">
                        {pctPagadoGlobal}%
                      </span>
                    </div>

                    <div className="flex flex-col text-[11px] leading-tight">
                      <span className="font-extrabold text-dental-deep-navy">
                        {itemsSaldosPendientes.length}{' '}
                        {itemsSaldosPendientes.length === 1 ? 'paciente' : 'pacientes'}
                      </span>
                      <span className="font-mono text-rose-700 font-bold">
                        Deuda: ${totalDeudaGlobalUsd.toFixed(2)}
                      </span>
                      <span className="font-mono text-emerald-700 font-bold">
                        Pagado: ${totalAbonadoGlobalUsd.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>

                {itemsSaldosPendientes.length === 0 ? (
                  <div className="p-5 text-center text-xs text-secondary bg-surface-subtle-ice rounded-xl border border-dashed border-border-subtle">
                    Sin pacientes con saldo pendiente en este momento.
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {itemsSaldosPendientes.map((deudor: any) => {
                      const totalUsd = Number(deudor.montoTotalUsd || 0);
                      const abonadoUsd = Number(deudor.montoAbonadoUsd || 0);
                      const saldoUsd = Number(
                        deudor.saldoPendienteUsd !== undefined
                          ? deudor.saldoPendienteUsd
                          : Math.max(0, totalUsd - abonadoUsd)
                      );

                      return (
                        <div
                          key={deudor.id}
                          className="p-3 rounded-xl bg-surface-subtle-ice border border-amber-200/80 flex items-center justify-between gap-2.5 hover:border-amber-400 transition-all"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-1.5 py-0.5 rounded-md bg-white border border-border-subtle text-[10px] font-mono font-bold text-secondary shrink-0">
                                {formatFechaCortaRow(deudor.createdAt)}
                              </span>
                              <h4 className="font-display font-extrabold text-xs sm:text-sm text-dental-deep-navy truncate">
                                {deudor.pacienteNombre || 'Paciente'}
                              </h4>
                            </div>
                            <span className="text-[11px] font-mono text-secondary block mt-0.5 truncate">
                              {deudor.pacienteCedula || 'Sin cédula'} • {deudor.procedimiento || 'Tratamiento'}
                            </span>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="text-right">
                              <span className="font-display font-black text-sm sm:text-base text-rose-700 font-mono block leading-none">
                                ${saldoUsd.toFixed(2)}
                              </span>
                              <span className="text-[9.5px] font-bold text-secondary uppercase">Pendiente</span>
                            </div>

                            <button
                              type="button"
                              onClick={() => setDeudorModalItem(deudor)}
                              className="px-2.5 py-1.5 rounded-xl bg-dental-deep-navy hover:bg-primary text-white text-[11px] font-bold flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[15px]">visibility</span>
                              <span>Ver detalles</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Ventana Flotante: Detalles de Deuda, Historial de Abonos y Cobranza WhatsApp */}
          {deudorModalItem && (() => {
            const deudor: any = deudorModalItem;
            const totalUsd = Number(deudor.montoTotalUsd || 0);
            const abonadoUsd = Number(deudor.montoAbonadoUsd || 0);
            const saldoUsd = Number(
              deudor.saldoPendienteUsd !== undefined
                ? deudor.saldoPendienteUsd
                : Math.max(0, totalUsd - abonadoUsd)
            );
            const saldoBs = saldoUsd * tasaBcv;

            const historialPagos = [
              ...(pagosPorDeudor[deudor.id] ||
                pagosRealizados.filter((pg) => pg.presupuestoId === deudor.id)),
            ].sort((a, b) => {
              const ta = new Date((a.selladoUtc || a.fechaPago || '').replace(' ', 'T')).getTime() || 0;
              const tb = new Date((b.selladoUtc || b.fechaPago || '').replace(' ', 'T')).getTime() || 0;
              return tb - ta;
            });

            const formatFechaHoraCaracas = (raw?: string) => {
              if (!raw) return 'Sin fecha';
              const norm = raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`;
              const d = new Date(norm);
              if (isNaN(d.getTime())) return raw;
              return d.toLocaleString('es-VE', {
                timeZone: 'America/Caracas',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                hour12: true,
              });
            };

            const formatMetodoLabel = (m?: string) => {
              if (m === 'pago_movil') return 'Pago Móvil';
              if (m === 'efectivo_usd' || m === 'divisas_efectivo') return 'Efectivo USD';
              if (m === 'efectivo_bs') return 'Efectivo Bs.';
              if (m === 'punto_venta') return 'Punto de Venta';
              if (m === 'transferencia') return 'Transferencia';
              if (m === 'binance') return 'Binance Pay';
              return m || 'Pago';
            };

            const buildPayloadDeudor = (): DebtorBalanceSharePayload => ({
              codigo: deudor.codigo || 'PRE-ABONO',
              sedeNombre: deudor.sedeId === 'tovar' ? 'Colonia Tovar' : 'La Victoria',
              paciente: deudor.pacienteNombre || 'Paciente',
              cedula: deudor.pacienteCedula || 'Sin cédula',
              procedimiento: deudor.procedimiento || 'Tratamiento Odontológico',
              costoTotalUsd: totalUsd,
              abonadoUsd,
              saldoPendienteUsd: saldoUsd,
              saldoPendienteBs: saldoBs.toLocaleString('es-VE', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }),
              tasaBcv,
              pagos: historialPagos.map((pg) => ({
                fechaHora: formatFechaHoraCaracas(pg.selladoUtc || pg.fechaPago),
                metodo: formatMetodoLabel(pg.metodo),
                referencia: pg.referencia || undefined,
                montoUsd: Number(pg.montoUsd || 0),
              })),
            });

            const handleCompartirCualquierApp = async () => {
              try {
                const res = await shareOrDownloadDebtorBalance(buildPayloadDeudor());
                if (res.status === 'shared') {
                  setShareFeedback(`Estado de cuenta de ${deudor.pacienteNombre} compartido con imagen PNG.`);
                } else if (res.status === 'downloaded') {
                  setShareFeedback(`Imagen PNG de saldo pendiente descargada y mensaje copiado para ${deudor.pacienteNombre}.`);
                }
              } catch (err: any) {
                setShareFeedback(err?.message || 'No se pudo generar la imagen de saldo pendiente.');
              }
            };

            const handleWhatsappRecordatorio = async () => {
              const payload = buildPayloadDeudor();
              const mensaje = buildDebtorWhatsappMessage(payload);
              try {
                const blob = await generateDebtorBalancePngBlob(payload);
                const safeId = (payload.codigo || 'saldo').replace(/[^a-zA-Z0-9_-]/g, '_');
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `EstadoCuenta_OdontoSalud_${safeId}.png`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                window.setTimeout(() => URL.revokeObjectURL(url), 1500);
              } catch {}

              if (navigator.clipboard) {
                await navigator.clipboard.writeText(mensaje).catch(() => {});
              }

              const telDigits = String(deudor.pacienteTelefono || '').replace(/[^0-9]/g, '');
              if (telDigits.length >= 10) {
                const waNum = telDigits.startsWith('58') ? telDigits : `58${telDigits.replace(/^0+/, '')}`;
                window.open(`https://wa.me/${waNum}?text=${encodeURIComponent(mensaje)}`, '_blank', 'noopener,noreferrer');
                setShareFeedback(`WhatsApp abierto con recordatorio amable para ${deudor.pacienteNombre} e imagen PNG descargada.`);
              } else {
                window.open(`https://wa.me/?text=${encodeURIComponent(mensaje)}`, '_blank', 'noopener,noreferrer');
                setShareFeedback(`WhatsApp abierto con el mensaje listo (elige el contacto) e imagen PNG descargada.`);
              }
            };

            return (
              <div
                className="fixed inset-0 z-[70] bg-dental-deep-navy/75 motion-focus-backdrop flex items-center justify-center p-3 animate-in fade-in duration-200"
                onClick={() => setDeudorModalItem(null)}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="motion-shared-modal bg-surface-clean-white w-full max-w-md rounded-2xl overflow-hidden shadow-2xl border border-border-subtle flex flex-col max-h-[90vh]"
                >
                  <div className="px-4 py-3 bg-gradient-to-r from-[#17121D] via-amber-800 to-amber-500 text-white flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-mono font-black uppercase tracking-wider text-amber-100 block">
                        Estado de Cuenta • {deudor.codigo}
                      </span>
                      <h4 className="font-display font-extrabold text-sm sm:text-base truncate">
                        {deudor.pacienteNombre || 'Paciente'}
                      </h4>
                      <span className="text-[11px] font-mono text-white/90 block">
                        {deudor.pacienteCedula || 'Sin cédula'} • Sede {deudor.sedeId === 'tovar' ? 'Colonia Tovar' : 'La Victoria'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDeudorModalItem(null)}
                      className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label="Cerrar detalle"
                    >
                      <span className="material-symbols-outlined text-[18px]">close</span>
                    </button>
                  </div>

                  <div className="p-4 flex flex-col gap-3 overflow-y-auto">
                    <div className="p-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle">
                      <span className="text-[10px] font-bold uppercase text-secondary block">Tratamiento</span>
                      <span className="text-xs font-extrabold text-dental-deep-navy">
                        {deudor.procedimiento || 'Tratamiento Odontológico'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-surface-subtle-ice border border-border-subtle">
                        <span className="text-[9.5px] font-bold uppercase text-secondary block">Total</span>
                        <span className="font-display font-black text-sm text-dental-deep-navy font-mono">
                          ${totalUsd.toFixed(2)}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200">
                        <span className="text-[9.5px] font-bold uppercase text-emerald-900 block">Abonado</span>
                        <span className="font-display font-black text-sm text-emerald-700 font-mono">
                          ${abonadoUsd.toFixed(2)}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-rose-50 border border-rose-200">
                        <span className="text-[9.5px] font-bold uppercase text-rose-900 block">Pendiente</span>
                        <span className="font-display font-black text-sm text-rose-700 font-mono">
                          ${saldoUsd.toFixed(2)}
                        </span>
                        <span className="text-[9px] font-mono text-rose-800 block">
                          ≈ {saldoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <span className="text-[10px] font-black uppercase tracking-wider text-secondary">
                        Historial de Pagos (Fecha y Hora)
                      </span>
                      {historialPagos.length === 0 ? (
                        <span className="text-[11px] text-secondary italic">
                          Abono inicial registrado (${abonadoUsd.toFixed(2)} USD)
                        </span>
                      ) : (
                        <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto pr-1">
                          {historialPagos.map((pg) => (
                            <div
                              key={pg.id}
                              className="px-2.5 py-1.5 rounded-lg bg-surface-subtle-ice border border-border-subtle text-[11px] flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <span className="font-mono font-bold text-dental-deep-navy block truncate">
                                  {formatFechaHoraCaracas(pg.selladoUtc || pg.fechaPago)}
                                </span>
                                <span className="text-[10px] text-secondary">
                                  {formatMetodoLabel(pg.metodo)}{pg.referencia ? ` • Ref: ${pg.referencia}` : ''}
                                </span>
                              </div>
                              <span className="font-mono font-extrabold text-emerald-700 shrink-0">
                                +${Number(pg.montoUsd || 0).toFixed(2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleWhatsappRecordatorio}
                        className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[17px]">chat</span>
                        <span>Enviar WhatsApp (Recordatorio de Cobranza)</span>
                      </button>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={handleCompartirCualquierApp}
                          className="py-2 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">share</span>
                          <span>Compartir PNG</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const item = deudor;
                            setDeudorModalItem(null);
                            setXpressEnabled(false);
                            seleccionarPresupuestoParaCobro(item);
                            document.getElementById('cobro-monto-usd')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          }}
                          className="py-2 px-2.5 rounded-xl bg-primary hover:bg-dental-deep-navy text-white text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">payments</span>
                          <span>Abonar / Liquidar</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Tarjeta de Estadísticas en Función del Tiempo (oculta en Vista Cajero de 1 día) */}
          {!vistaCajero && (
          <div className="bg-surface-clean-white rounded-2xl p-4 sm:p-5 shadow-sm border border-border-subtle flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-[20px]">monitoring</span>
                <div>
                  <h3 className="font-display font-bold text-base text-dental-deep-navy">
                    Balance Financiero en Función del Tiempo
                  </h3>
                  <span className="text-xs text-secondary">
                    Evaluación comparativa (Hoy vs Ayer • Semana vs Anterior • Mes vs Anterior)
                  </span>
                </div>
              </div>
              <span className="text-[11px] font-bold bg-surface-subtle-ice text-dental-deep-navy px-2.5 py-1 rounded-full border border-border-subtle w-fit">
                {filtroSedeFinanciera === 'ambas' ? 'Consolidado Ambas Sedes' : filtroSedeFinanciera === 'victoria' ? 'Sede La Victoria' : 'Sede Colonia Tovar'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {[
                {
                  title: 'Hoy vs Ayer',
                  actual: analiticaFinanciera.hoyStats,
                  previo: analiticaFinanciera.ayerStats,
                  gastos: analiticaFinanciera.gastosHoyStats,
                  delta: analiticaFinanciera.deltaHoy,
                },
                {
                  title: 'Semana Actual vs Anterior',
                  actual: analiticaFinanciera.semanaStats,
                  previo: analiticaFinanciera.semanaAntStats,
                  gastos: analiticaFinanciera.gastosSemanaStats,
                  delta: analiticaFinanciera.deltaSemana,
                },
                {
                  title: 'Mes Actual vs Anterior',
                  actual: analiticaFinanciera.mesStats,
                  previo: analiticaFinanciera.mesAntStats,
                  gastos: analiticaFinanciera.gastosMesStats,
                  delta: analiticaFinanciera.deltaMes,
                },
              ].map((card) => {
                const netoUsd = card.actual.totalUsd - card.gastos.totalUsd;
                return (
                  <div
                    key={card.title}
                    className="p-3.5 rounded-2xl bg-surface-subtle-ice/60 border border-border-subtle flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-dental-deep-navy">{card.title}</span>
                      <span
                        className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                          card.delta.trend === 'up'
                            ? 'bg-emerald-100 text-emerald-800'
                            : card.delta.trend === 'down'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[12px]">
                          {card.delta.trend === 'up' ? 'arrow_upward' : card.delta.trend === 'down' ? 'arrow_downward' : 'remove'}
                        </span>
                        <span>{card.delta.hasBase ? `${card.delta.pct >= 0 ? '+' : ''}${card.delta.pct.toFixed(1)}%` : '—'}</span>
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="font-display font-black text-xl text-dental-deep-navy">
                        ${card.actual.totalUsd.toFixed(2)}
                      </span>
                      <span className="text-[11px] font-bold text-rose-600">
                        Gastos: -${card.gastos.totalUsd.toFixed(2)}
                      </span>
                    </div>
                    <div className="text-[10px] text-secondary flex items-center justify-between border-t border-border-subtle pt-1.5">
                      <span>{card.actual.count} cobros • {card.gastos.count} gastos</span>
                      <span className={`font-extrabold ${netoUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        Neto: {netoUsd < 0 ? '-' : ''}${Math.abs(netoUsd).toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Evolución Diaria (Últimos 7 días: Ingresos vs Gastos) */}
            <div className="p-3.5 rounded-2xl bg-surface-subtle-ice/40 border border-border-subtle">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span className="text-[11px] font-extrabold text-dental-deep-navy uppercase tracking-wider">
                  Tendencia Ingresos vs Gastos — Últimos 7 Días (USD)
                </span>
                <div className="flex items-center gap-3 text-[10px] font-bold text-secondary">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                    Ingresos
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                    Gastos
                  </span>
                </div>
              </div>
              {(() => {
                const maxUsd = Math.max(
                  1,
                  ...analiticaFinanciera.serie7Dias.map((d) => Math.max(d.usd, d.gastosUsd))
                );
                return (
                  <div className="grid grid-cols-7 gap-2 items-end h-32">
                    {analiticaFinanciera.serie7Dias.map((d) => {
                      const pctIng = Math.max(6, Math.round((d.usd / maxUsd) * 100));
                      const pctGas = Math.max(6, Math.round((d.gastosUsd / maxUsd) * 100));
                      return (
                        <div key={d.ymd} className="flex flex-col items-center gap-1 h-full justify-end">
                          <span className="text-[8.5px] font-mono font-bold text-dental-deep-navy leading-tight text-center">
                            +${d.usd.toFixed(0)}
                            {d.gastosUsd > 0 && (
                              <span className="block text-rose-600">-${d.gastosUsd.toFixed(0)}</span>
                            )}
                          </span>
                          <div className="w-full max-w-[38px] flex-1 flex items-end justify-center gap-0.5">
                            <div
                              style={{ height: `${pctIng}%` }}
                              title={`${d.label} Ingresos: $${d.usd.toFixed(2)} USD (${d.count} pagos)`}
                              className="flex-1 rounded-t-md bg-gradient-to-t from-primary to-emerald-400 transition-all duration-700 ease-out"
                            />
                            <div
                              style={{ height: `${pctGas}%` }}
                              title={`${d.label} Gastos: $${d.gastosUsd.toFixed(2)} USD (${d.gastosCount} egresos)`}
                              className="flex-1 rounded-t-md bg-gradient-to-t from-rose-600 to-rose-400 transition-all duration-700 ease-out"
                            />
                          </div>
                          <span className="text-[9px] text-secondary font-semibold truncate max-w-full">
                            {d.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
          )}

          {/* Lista de Presupuestos Activos */}
          <div className="bg-surface-clean-white rounded-2xl p-4 shadow-sm border border-border-subtle flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-bold text-base text-dental-deep-navy">
                  Presupuestos Clínicos Registrados
                </h3>
                <span className="text-xs text-secondary">
                  {presupuestosFiltrados.length} presupuestos registrados
                </span>
              </div>

              {/* Buscador Rápido */}
              <input
                type="text"
                value={busquedaPresupuesto}
                onChange={(e) => setBusquedaPresupuesto(e.target.value)}
                placeholder="Buscar por paciente, cédula o código..."
                className="h-9 px-3 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary shadow-xs"
              />
            </div>

            {/* Píldoras de Filtro por Estado */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {(['todos', 'en_espera', 'aprobado_parcial', 'pagado'] as const).map((est) => (
                <button
                  key={est}
                  type="button"
                  onClick={() => setFiltroEstadoPresupuestos(est)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all capitalize active:scale-95 cursor-pointer ${
                    filtroEstadoPresupuestos === est
                      ? 'bg-dental-deep-navy text-white shadow-xs'
                      : 'bg-surface-subtle-ice text-secondary hover:text-dental-deep-navy'
                  }`}
                >
                  {est === 'todos'
                    ? `Todos (${presupuestos.length})`
                    : est === 'en_espera'
                    ? `En Espera (${presupuestos.filter((p) => p.estado === 'en_espera').length})`
                    : est === 'aprobado_parcial'
                    ? `Parciales (${presupuestos.filter((p) => p.estado === 'aprobado_parcial').length})`
                    : `Pagados (${presupuestos.filter((p) => p.estado === 'pagado').length})`}
                </button>
              ))}
            </div>

            {isLoadingPresupuestos ? (
              <div className="p-8 text-center text-secondary text-xs flex items-center justify-center gap-2">
                <span className="material-symbols-outlined animate-spin text-[18px]">sync</span>
                <span>Cargando presupuestos desde Cloudflare D1...</span>
              </div>
            ) : presupuestosFiltrados.length === 0 ? (
              <div className="p-8 text-center text-secondary text-xs bg-surface-subtle-ice rounded-xl border border-border-subtle">
                No se encontraron presupuestos con el filtro aplicado.
              </div>
            ) : (
              <div className="space-y-2.5">
                {presupuestosFiltrados.map((p) => {
                  const saldo = p.saldoPendienteUsd !== undefined ? p.saldoPendienteUsd : Math.max(0, p.montoTotalUsd - p.montoAbonadoUsd);
                  const porcentaje = p.montoTotalUsd > 0 ? Math.min(100, Math.round((p.montoAbonadoUsd / p.montoTotalUsd) * 100)) : 100;
                  const isPagado = p.estado === 'pagado' || saldo === 0;

                  return (
                    <div
                      key={p.id}
                      className={`p-3.5 rounded-xl border transition-all flex flex-col gap-2 shadow-xs ${
                        selectedPresupuestoId === p.id
                          ? 'border-primary ring-2 ring-primary/20 bg-primary/5'
                          : 'bg-surface-subtle-ice border-border-subtle hover:border-primary/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-xs text-dental-deep-navy block">
                              {p.pacienteNombre}
                            </span>
                            {p.pacienteCedula && (
                              <span className="font-mono text-[10px] text-secondary font-bold">
                                ({p.pacienteCedula})
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] font-mono text-primary font-bold">{p.codigo}</span>
                        </div>

                        <div className="text-right">
                          <span className="font-bold text-xs text-dental-deep-navy">
                            ${p.montoTotalUsd} USD
                          </span>
                          <span className="text-[10px] text-status-success font-semibold block">
                            Abonado: ${p.montoAbonadoUsd} USD
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-secondary line-clamp-1">{p.procedimiento}</p>

                      <div className="w-full h-2 rounded-full bg-surface-container overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isPagado ? 'bg-status-success' : 'bg-gradient-to-r from-electric-blue to-primary'
                          }`}
                          style={{ width: `${porcentaje}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-border-subtle text-[11px]">
                        <div>
                          {isPagado ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px] inline-flex items-center gap-1">
                              <span className="material-symbols-outlined text-[12px]">verified</span>
                              Pagado Totalmente
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-dental-deep-navy">
                              Saldo Restante: <strong className="text-primary">${saldo} USD</strong>
                              <span className="text-[10px] text-secondary ml-1">
                                (≈ {(saldo * tasaBcv).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.)
                              </span>
                            </span>
                          )}
                        </div>

                        {!isPagado && (
                          <button
                            type="button"
                            onClick={() => seleccionarPresupuestoParaCobro(p)}
                            className="px-3 py-1 rounded-lg bg-primary hover:bg-dental-deep-navy text-white text-[11px] font-bold shadow-xs active:scale-95 transition-all flex items-center gap-1 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[13px]">add_card</span>
                            <span>Cobrar en Box</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          PESTAÑA 2: LIQUIDACIÓN DE HONORARIOS A ODONTÓLOGOS (CLOUDFLARE D1)
         ========================================================================= */}
      {activeTab === 'honorarios' && (
        <div className="flex flex-col gap-4 animate-in fade-in duration-200">
          {/* Notificación de Éxito */}
          {mensajeExitoHonorarios && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2 shadow-xs animate-in slide-in-from-top-2">
              <span className="material-symbols-outlined text-[20px] text-emerald-600">verified</span>
              <span>{mensajeExitoHonorarios}</span>
            </div>
          )}

          {/* Tarjeta de Control y Selección de Odontólogo */}
          <div className="bg-surface-clean-white rounded-2xl p-4 shadow-sm border border-border-subtle flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h3 className="font-display font-extrabold text-base text-dental-deep-navy">
                  Honorarios Profesionales
                </h3>
                <p className="text-xs text-secondary">
                  Tratamientos realizados y comisiones calculadas en Cloudflare D1
                </p>
              </div>

              {/* Selector de Facultativo */}
              <select
                value={selectedDoctorId}
                onChange={(e) => setSelectedDoctorId(e.target.value)}
                className="h-10 px-3 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-bold text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary shadow-xs"
              >
                <option value="todos">Todos los Odontólogos del Staff</option>
                {odontologos.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.nombres} ({doc.porcentajeHonorarios}%)
                  </option>
                ))}
              </select>
            </div>

            {/* Métricas de Honorarios */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-border-subtle">
              <div className="p-3 rounded-xl bg-surface-subtle-ice border border-border-subtle">
                <span className="text-[10px] font-bold text-secondary uppercase block">Producción Total</span>
                <span className="font-display font-extrabold text-lg text-dental-deep-navy">
                  ${totalProduccionFiltradaUsd.toFixed(2)} USD
                </span>
                <span className="text-[10px] text-secondary block mt-0.5">
                  {tratamientosFiltrados.length} procedimientos registrados
                </span>
              </div>

              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80">
                <span className="text-[10px] font-bold text-amber-800 uppercase block">Pendiente por Liquidar</span>
                <span className="font-display font-extrabold text-lg text-amber-900">
                  ${totalHonorariosPendientesFiltradosUsd.toFixed(2)} USD
                </span>
                <span className="text-[10px] text-amber-700 font-semibold block mt-0.5">
                  ≈ {(totalHonorariosPendientesFiltradosUsd * tasaBcv).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.
                </span>
              </div>

              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
                <span className="text-[10px] font-bold text-emerald-800 uppercase block">Ya Liquidado</span>
                <span className="font-display font-extrabold text-lg text-emerald-900">
                  ${totalHonorariosLiquidadosFiltradosUsd.toFixed(2)} USD
                </span>
                <span className="text-[10px] text-emerald-700 font-semibold block mt-0.5">
                  Histórico conciliado en D1
                </span>
              </div>
            </div>

            {/* Barra de Filtros y Acciones por Lote */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-subtle">
              <div className="flex items-center gap-1.5">
                {(['todos', 'pendiente', 'liquidado'] as const).map((est) => (
                  <button
                    key={est}
                    type="button"
                    onClick={() => setFiltroEstadoHonorarios(est)}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all capitalize active:scale-95 cursor-pointer ${
                      filtroEstadoHonorarios === est
                        ? 'bg-dental-deep-navy text-white shadow-xs'
                        : 'bg-surface-subtle-ice text-secondary hover:text-dental-deep-navy'
                    }`}
                  >
                    {est === 'todos' ? 'Todos' : est === 'pendiente' ? 'Pendientes' : 'Liquidados'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={seleccionarTodosPendientes}
                  className="px-2.5 py-1 rounded-xl bg-surface-subtle-ice border border-border-subtle text-[11px] font-bold text-primary hover:bg-primary hover:text-white transition-all active:scale-95 cursor-pointer"
                >
                  Seleccionar Pendientes
                </button>

                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setModalLiquidacion(true)}
                    className="px-3.5 py-1 rounded-xl bg-status-success text-white text-[11px] font-bold shadow-md hover:bg-dental-deep-navy transition-all active:scale-95 flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">check_circle</span>
                    <span>Liquidar ({selectedIds.length})</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Lista de Tratamientos Realizados */}
          <div className="space-y-2.5">
            {tratamientosFiltrados.length === 0 ? (
              <div className="p-8 text-center text-secondary text-xs bg-surface-clean-white rounded-2xl border border-border-subtle">
                No hay tratamientos registrados bajo este filtro.
              </div>
            ) : (
              tratamientosFiltrados.map((t) => {
                const isSelected = selectedIds.includes(t.id);
                const isPendiente = t.estadoPagoHonorario === 'pendiente';

                return (
                  <div
                    key={t.id}
                    className={`p-3.5 rounded-2xl bg-surface-clean-white border transition-all flex flex-col gap-2.5 shadow-xs ${
                      isSelected
                        ? 'border-status-success ring-1 ring-status-success/30 bg-emerald-50/20'
                        : 'border-border-subtle hover:border-primary/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {isPendiente && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectId(t.id)}
                            className="mt-1 h-4 w-4 rounded text-primary focus:ring-primary border-border-subtle cursor-pointer shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] font-black px-1.5 py-0.5 rounded bg-surface-container text-dental-deep-navy">
                              {t.tratamientoCodigo || 'OD'}
                            </span>
                            <h4 className="font-bold text-xs sm:text-sm text-dental-deep-navy truncate">
                              {t.tratamientoNombre || 'Procedimiento'}
                            </h4>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-secondary mt-1">
                            <span className="font-bold text-dental-deep-navy">
                              👤 {t.pacienteNombre || 'Paciente'}
                            </span>
                            <span>•</span>
                            <span>👨‍⚕️ {t.odontologoNombre || 'Doctor'}</span>
                            {t.dienteNumero && (
                              <>
                                <span>•</span>
                                <span className="bg-surface-subtle-ice px-1.5 py-0.2 rounded font-mono font-bold text-primary">
                                  Diente #{t.dienteNumero} {t.superficie ? `(${t.superficie})` : ''}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="font-mono font-extrabold text-sm text-dental-deep-navy block">
                          ${t.montoHonorarioUsd?.toFixed(2)} USD
                        </span>
                        <span className="text-[10px] text-secondary block">
                          Comisión ({t.porcentajeHonorario}% de ${t.costoTotalUsd})
                        </span>
                      </div>
                    </div>

                    {t.observaciones && (
                      <p className="text-[11px] text-secondary bg-surface-subtle-ice px-2.5 py-1.5 rounded-xl border border-border-subtle/50">
                        {t.observaciones}
                      </p>
                    )}

                    <div className="flex items-center justify-between pt-1 border-t border-border-subtle text-[11px]">
                      <span className="text-secondary flex items-center gap-1 font-mono text-[10px]">
                        <span className="material-symbols-outlined text-[13px]">calendar_today</span>
                        {t.fechaRealizacion ? t.fechaRealizacion.split('T')[0] : 'Hoy'}
                      </span>

                      {isPendiente ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                          Pendiente de Liquidación
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px] flex items-center gap-1">
                          <span className="material-symbols-outlined text-[12px]">verified</span>
                          Liquidado ({t.referenciaLiquidacion || 'Ref'})
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          PESTAÑA 3: MONITOR DE RENDIMIENTO & RENTABILIDAD POR SILLÓN / BOX (OPT. 5)
         ========================================================================= */}
      {activeTab === 'productividad_boxes' && (
        <div className="flex flex-col gap-4 animate-in fade-in duration-200">
          <BoxProductivityDashboard sedeInicial={filtroSedeFinanciera === 'tovar' ? 'tovar' : 'victoria'} />
        </div>
      )}

      {/* =========================================================================
          MODAL: REGISTRAR CIERRE DIARIO DE CAJA (Compacto móvil, sin scroll)
         ========================================================================= */}
      {modalCierreDiario && (
        <div
          className="fixed inset-0 z-50 bg-dental-deep-navy/70 motion-focus-backdrop flex items-center justify-center p-3 animate-in fade-in duration-200"
          onClick={() => {
            setCierreError(null);
            setModalCierreDiario(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="motion-shared-modal bg-surface-clean-white w-full max-w-md rounded-2xl shadow-2xl animate-in zoom-in-95 border border-border-subtle p-3.5 flex flex-col gap-2.5"
          >
            {/* Cabecera compacta */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-border-subtle">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[20px]">lock_clock</span>
                </div>
                <div className="min-w-0">
                  <h4 className="font-display font-extrabold text-sm text-dental-deep-navy leading-tight truncate">
                    Cierre Diario de Caja
                  </h4>
                  <p className="text-[11px] text-secondary truncate">
                    {filtroSedeFinanciera === 'ambas'
                      ? 'Ambas Sedes'
                      : `Sede ${filtroSedeFinanciera === 'victoria' ? 'La Victoria' : 'Colonia Tovar'}`}{' '}
                    • {getFechaHoyVenezuelaIso()} • BCV {tasaBcv.toFixed(2)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCierreError(null);
                  setModalCierreDiario(false);
                }}
                className="w-7 h-7 rounded-full bg-surface-subtle-ice text-secondary hover:text-dental-deep-navy flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Cerrar"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Arqueo Neto Real en Caja */}
            <div className="p-2 rounded-xl bg-surface-subtle-ice border border-border-subtle grid grid-cols-3 gap-1.5 text-center">
              <div>
                <span className="text-[10px] font-bold text-secondary block">Ingresos Hoy</span>
                <span className="text-sm font-black text-emerald-700 leading-tight">
                  +${resumenCobros.cobradoHoyUsd.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-bold text-secondary block">Gastos Caja</span>
                <span className="text-sm font-black text-rose-700 leading-tight">
                  -${egresosCajaHoyUsd.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-bold text-secondary block">Neto Caja</span>
                <span className="text-sm font-black text-dental-deep-navy leading-tight">
                  ${(resumenCobros.cobradoHoyUsd - egresosCajaHoyUsd).toFixed(2)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-emerald-50/70 border border-emerald-200/70 text-emerald-900">
              <span className="font-semibold">Equivalente Bs. hoy</span>
              <strong className="font-mono">
                {(resumenCobros.cobradoHoyBs || resumenCobros.cobradoHoyUsd * tasaBcv).toLocaleString('es-VE', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}{' '}
                Bs.
              </strong>
            </div>

            {filtroSedeFinanciera === 'ambas' && (
              <div className="flex items-center justify-between text-[11px] px-2.5 py-1 rounded-lg bg-surface-subtle-ice border border-border-subtle text-secondary">
                <span>La Victoria: <strong className="text-dental-deep-navy">${Number(resumenCobros.victoria?.cobradoHoyUsd || 0).toFixed(2)}</strong></span>
                <span>Colonia Tovar: <strong className="text-dental-deep-navy">${Number(resumenCobros.tovar?.cobradoHoyUsd || 0).toFixed(2)}</strong></span>
              </div>
            )}

            {/* Selector de Turno */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-surface-subtle-ice border border-border-subtle">
              <button
                type="button"
                onClick={() => setTurnoParaCierre('manana')}
                className={`py-1.5 px-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  turnoParaCierre === 'manana'
                    ? 'bg-primary text-white shadow-xs'
                    : 'text-dental-deep-navy hover:bg-white/80'
                }`}
              >
                🌅 Mañana
              </button>
              <button
                type="button"
                onClick={() => setTurnoParaCierre('tarde')}
                className={`py-1.5 px-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  turnoParaCierre === 'tarde'
                    ? 'bg-primary text-white shadow-xs'
                    : 'text-dental-deep-navy hover:bg-white/80'
                }`}
              >
                🌆 Tarde
              </button>
              <button
                type="button"
                onClick={() => setTurnoParaCierre('dia_completo')}
                className={`py-1.5 px-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  turnoParaCierre === 'dia_completo'
                    ? 'bg-dental-deep-navy text-white shadow-xs'
                    : 'text-dental-deep-navy hover:bg-white/80'
                }`}
              >
                📅 Día Completo
              </button>
            </div>

            {/* Cajero + Nota compactos */}
            <div className="grid grid-cols-1 gap-2">
              <input
                type="text"
                value={cajeroNombre}
                onChange={(e) => setCajeroNombre(e.target.value)}
                placeholder="Cajero / Recepcionista responsable"
                className="w-full h-9 px-3 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary font-bold"
              />
              <input
                type="text"
                value={observacionesCierre}
                onChange={(e) => setObservacionesCierre(e.target.value)}
                placeholder="Observación / Nota de caja (opcional)"
                className="w-full h-9 px-3 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary font-medium"
              />
            </div>

            {cierreError && (
              <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[15px] shrink-0">error</span>
                <span>{cierreError}</span>
              </div>
            )}

            {/* Acciones */}
            <div className="flex flex-col gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  const etiquetaTurno =
                    turnoParaCierre === 'manana'
                      ? 'Turno Mañana (Pre-Cierre)'
                      : turnoParaCierre === 'tarde'
                      ? 'Turno Tarde'
                      : 'Día Completo';
                  const hoyYmd = getFechaHoyVenezuelaIso();
                  const toCaracasYmd = (raw?: string): string => {
                    if (!raw) return '';
                    const d = new Date(raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`);
                    if (isNaN(d.getTime())) return String(raw).slice(0, 10);
                    return new Date(d.getTime() - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
                  };
                  const pagosHoy = pagosRealizados.filter((p) => toCaracasYmd(p.selladoUtc || p.fechaPago) === hoyYmd);
                  const sumBs = (pred: (m: string) => boolean) =>
                    pagosHoy
                      .filter((p) => pred(p.metodo))
                      .reduce((acc, p) => acc + Number(p.montoBs || Number(p.montoUsd || 0) * (p.tasaBcv || tasaBcv)), 0);
                  const totalUsdHoy = pagosHoy.reduce((acc, p) => acc + Number(p.montoUsd || 0), 0);
                  const totalUsdCalc = Math.max(totalUsdHoy, Number(resumenCobros.cobradoHoyUsd || 0));
                  const totalBsCalc = pagosHoy.length > 0
                    ? pagosHoy.reduce((acc, p) => acc + Number(p.montoBs || Number(p.montoUsd || 0) * (p.tasaBcv || tasaBcv)), 0)
                    : Number(resumenCobros.cobradoHoyBs || totalUsdCalc * tasaBcv);
                  setCierreImgFeedback(null);
                  setCierreResumenModalData({
                    id: `PREV-${hoyYmd}`,
                    fecha: hoyYmd,
                    turnoEtiqueta: etiquetaTurno,
                    esParcial: turnoParaCierre !== 'dia_completo',
                    sedeLabel:
                      filtroSedeFinanciera === 'ambas'
                        ? 'Ambas Sedes (Consolidado)'
                        : `Sede ${filtroSedeFinanciera === 'victoria' ? 'La Victoria' : 'Colonia Tovar'}`,
                    tasaBcv,
                    cerradoPor: `${cajeroNombre} • Vista Previa`,
                    observaciones: observacionesCierre.trim() || 'Resumen preliminar antes de confirmar cierre',
                    totalUsd: totalUsdCalc,
                    totalBs: totalBsCalc,
                    egresosCajaUsd: egresosCajaHoyUsd,
                    netoEnCajaUsd: Number((totalUsdCalc - egresosCajaHoyUsd).toFixed(2)),
                    cantidadPagos: pagosHoy.length,
                    efectivoUsd: pagosHoy
                      .filter((p) => p.metodo === 'efectivo_usd' || (p.metodo as string) === 'divisas_efectivo')
                      .reduce((acc, p) => acc + Number(p.montoUsd || 0), 0),
                    efectivoBs: sumBs((m) => m === 'efectivo_bs'),
                    pagoMovilBs: sumBs((m) => m === 'pago_movil'),
                    puntoVentaBs: sumBs((m) => m === 'punto_venta'),
                    transferenciaBs: sumBs((m) => m === 'transferencia'),
                    totalVictoriaUsd:
                      filtroSedeFinanciera === 'ambas' ? Number(resumenCobros.victoria?.cobradoHoyUsd || 0) : undefined,
                    totalTovarUsd:
                      filtroSedeFinanciera === 'ambas' ? Number(resumenCobros.tovar?.cobradoHoyUsd || 0) : undefined,
                    esVistaPrevia: true,
                  });
                }}
                className="w-full py-2 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 font-bold text-xs transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">image</span>
                <span>Ver Resumen / Imagen PNG</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCierreError(null);
                    setModalCierreDiario(false);
                  }}
                  className="py-2.5 rounded-xl bg-surface-subtle-ice text-secondary font-bold text-xs hover:bg-border-subtle transition-all active:scale-95 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isSubmittingCierre}
                  onClick={handleEjecutarCierreDiario}
                  className="py-2.5 rounded-xl bg-status-success hover:bg-emerald-600 text-white font-bold text-xs shadow-md transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[16px]">check_circle</span>
                  <span>{isSubmittingCierre ? 'Guardando...' : 'Confirmar Cierre'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Ventana Flotante: Resumen de Cierre Total / Parcial (Una sola pantalla en móvil, sin scroll vertical) */}
      {cierreResumenModalData && (
        <div
          className="fixed inset-0 z-[70] bg-dental-deep-navy/75 motion-focus-backdrop flex items-center justify-center p-3 animate-in fade-in duration-200"
          onClick={() => setCierreResumenModalData(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="motion-shared-modal bg-surface-clean-white w-full max-w-md rounded-2xl overflow-hidden shadow-2xl border border-border-subtle flex flex-col"
          >
            {/* Cabecera compacta diferenciada Total vs Parcial */}
            <div
              className={`px-3.5 py-2.5 text-white flex items-center justify-between gap-2.5 ${
                cierreResumenModalData.esParcial
                  ? 'bg-gradient-to-r from-[#17121D] via-amber-800 to-amber-500'
                  : 'bg-gradient-to-r from-[#17121D] via-teal-800 to-emerald-500'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white p-1 flex items-center justify-center shrink-0 shadow-sm">
                  <img
                    src="/brand/logo-odontosalud-vertical.png"
                    alt="OdontoSalud"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] font-mono font-black uppercase tracking-wider text-white/90 block leading-tight">
                    {cierreResumenModalData.esParcial ? 'Cierre Parcial' : 'Cierre Total'}
                    {cierreResumenModalData.esVistaPrevia ? ' • Previa' : ' • Auditado D1'}
                  </span>
                  <h4 className="font-display font-extrabold text-sm truncate leading-tight">
                    {cierreResumenModalData.sedeLabel}
                  </h4>
                  <span className="text-[11px] text-white/90 block truncate leading-tight">
                    {cierreResumenModalData.fecha} • {cierreResumenModalData.turnoEtiqueta}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCierreResumenModalData(null)}
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Cerrar resumen"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            {/* Cuerpo compacto legible en una sola vista sin scroll */}
            <div className="p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-[11px] text-secondary font-mono border-b border-border-subtle pb-1.5">
                <span className="truncate">Ref: <strong className="text-dental-deep-navy">{cierreResumenModalData.id}</strong></span>
                <span className="shrink-0">BCV: <strong className="text-primary">{cierreResumenModalData.tasaBcv.toFixed(2)} Bs/$</strong></span>
              </div>

              {/* 3 KPIs principales */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="py-2 px-1.5 rounded-xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[10px] font-bold uppercase text-emerald-900 block leading-tight">Ingresos</span>
                  <span className="font-display font-black text-sm text-emerald-800 block mt-0.5">
                    ${cierreResumenModalData.totalUsd.toFixed(2)}
                  </span>
                </div>
                <div className="py-2 px-1.5 rounded-xl bg-rose-50 border border-rose-200">
                  <span className="text-[10px] font-bold uppercase text-rose-900 block leading-tight">Gastos</span>
                  <span className="font-display font-black text-sm text-rose-700 block mt-0.5">
                    -${cierreResumenModalData.egresosCajaUsd.toFixed(2)}
                  </span>
                </div>
                <div className="py-2 px-1.5 rounded-xl bg-surface-subtle-ice border border-border-subtle">
                  <span className="text-[10px] font-bold uppercase text-dental-deep-navy block leading-tight">Neto Caja</span>
                  <span className={`font-display font-black text-sm block mt-0.5 ${cierreResumenModalData.netoEnCajaUsd >= 0 ? 'text-dental-deep-navy' : 'text-rose-700'}`}>
                    {cierreResumenModalData.netoEnCajaUsd < 0 ? '-' : ''}${Math.abs(cierreResumenModalData.netoEnCajaUsd).toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Desglose en grilla 2 columnas (3 filas compactas) */}
              <div className="p-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-dental-deep-navy">
                    Desglose por Método
                  </span>
                  <span className="text-[10px] font-bold text-secondary">
                    {cierreResumenModalData.cantidadPagos} pagos
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <div className="bg-white/80 rounded-lg px-2 py-1.5 border border-border-subtle/70">
                    <span className="text-[10px] text-secondary block leading-tight">Efectivo USD</span>
                    <strong className="font-mono text-emerald-700 text-xs">${cierreResumenModalData.efectivoUsd.toFixed(2)}</strong>
                  </div>
                  <div className="bg-white/80 rounded-lg px-2 py-1.5 border border-border-subtle/70">
                    <span className="text-[10px] text-secondary block leading-tight">Efectivo Bs</span>
                    <strong className="font-mono text-amber-700 text-xs">Bs. {cierreResumenModalData.efectivoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </div>
                  <div className="bg-white/80 rounded-lg px-2 py-1.5 border border-border-subtle/70">
                    <span className="text-[10px] text-secondary block leading-tight">Pago Móvil</span>
                    <strong className="font-mono text-sky-700 text-xs">Bs. {cierreResumenModalData.pagoMovilBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </div>
                  <div className="bg-white/80 rounded-lg px-2 py-1.5 border border-border-subtle/70">
                    <span className="text-[10px] text-secondary block leading-tight">Punto de Venta</span>
                    <strong className="font-mono text-indigo-700 text-xs">Bs. {cierreResumenModalData.puntoVentaBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </div>
                  <div className="bg-white/80 rounded-lg px-2 py-1.5 border border-border-subtle/70">
                    <span className="text-[10px] text-secondary block leading-tight">Transferencia</span>
                    <strong className="font-mono text-pink-700 text-xs">Bs. {cierreResumenModalData.transferenciaBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </div>
                  <div className="bg-white/80 rounded-lg px-2 py-1.5 border border-border-subtle/70">
                    <span className="text-[10px] text-secondary block leading-tight">Equiv. Total Bs</span>
                    <strong className="font-mono text-dental-deep-navy text-xs">Bs. {cierreResumenModalData.totalBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </div>
                </div>
              </div>

              {cierreResumenModalData.observaciones && (
                <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 truncate">
                  <strong>Nota:</strong> {cierreResumenModalData.observaciones}
                </div>
              )}

              {cierreImgFeedback && (
                <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-bold truncate">
                  {cierreImgFeedback}
                </div>
              )}

              {/* Una sola fila de botones siempre alcanzables */}
              <div className="grid grid-cols-3 gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={isExportingCierreImg}
                  onClick={async () => {
                    setIsExportingCierreImg(true);
                    try {
                      const status = await shareCierreResumenImage(cierreResumenModalData);
                      if (status === 'shared') setCierreImgFeedback('✅ Resumen PNG compartido.');
                      else if (status === 'downloaded') setCierreImgFeedback('✅ PNG descargado y texto copiado.');
                    } catch (err: any) {
                      setCierreImgFeedback(err?.message || 'Error al generar imagen.');
                    } finally {
                      setIsExportingCierreImg(false);
                    }
                  }}
                  className="h-10 px-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">share</span>
                  <span>{isExportingCierreImg ? '...' : 'Compartir'}</span>
                </button>

                <button
                  type="button"
                  disabled={isExportingCierreImg}
                  onClick={async () => {
                    setIsExportingCierreImg(true);
                    try {
                      const fn = await downloadCierreResumenImage(cierreResumenModalData);
                      setCierreImgFeedback(`✅ Descargado: ${fn}`);
                    } catch (err: any) {
                      setCierreImgFeedback(err?.message || 'Error al descargar imagen.');
                    } finally {
                      setIsExportingCierreImg(false);
                    }
                  }}
                  className="h-10 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">download</span>
                  <span>PNG</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCierreResumenModalData(null)}
                  className="h-10 px-2 rounded-xl bg-dental-deep-navy hover:bg-primary text-white font-bold text-xs active:scale-95 transition-all cursor-pointer"
                >
                  Listo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Liquidación de Honorarios */}
      {modalLiquidacion && (
        <div className="fixed inset-0 z-50 bg-dental-deep-navy/70 motion-focus-backdrop flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="motion-shared-modal bg-surface-clean-white w-full max-w-sm rounded-3xl p-5 flex flex-col gap-3.5 shadow-2xl animate-in zoom-in-95 border border-border-subtle">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <span className="material-symbols-outlined text-[28px]">account_balance_wallet</span>
            </div>

            <div>
              <h4 className="font-display font-extrabold text-base text-dental-deep-navy">
                Liquidar Honorarios Seleccionados
              </h4>
              <p className="text-xs text-secondary mt-0.5">
                Se marcarán {selectedIds.length} procedimientos clínicos como liquidados en Cloudflare D1.
              </p>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold text-dental-deep-navy">
                Número de Comprobante / Referencia Bancaria
              </label>
              <input
                type="text"
                value={refLiquidacionInput}
                onChange={(e) => setRefLiquidacionInput(e.target.value)}
                placeholder="Ej. LIQ-PAGOMOVIL-884910"
                className="w-full h-11 px-3.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary font-bold"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModalLiquidacion(false)}
                className="flex-1 py-3 rounded-xl bg-surface-subtle-ice text-secondary font-bold text-xs hover:bg-border-subtle transition-all active:scale-95"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isLiquidating}
                onClick={ejecutarLiquidacionLote}
                className="flex-1 py-3 rounded-xl bg-status-success hover:bg-dental-deep-navy text-white font-bold text-xs shadow-md transition-all active:scale-95 flex items-center justify-center gap-1.5"
              >
                <span>{isLiquidating ? 'Liquidando...' : 'Confirmar'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Foto de Comprobante Ampliada */}
      {fotoAmpliadaModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 motion-focus-backdrop flex items-center justify-center p-4 animate-in fade-in"
          onClick={() => setFotoAmpliadaModal(null)}
        >
          <div className="motion-shared-modal relative max-w-2xl max-h-[85vh] bg-surface-clean-white p-3 rounded-3xl shadow-2xl flex flex-col items-center">
            <button
              type="button"
              onClick={() => setFotoAmpliadaModal(null)}
              className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
            <img
              src={fotoAmpliadaModal}
              alt="Comprobante Bancario Ampliado"
              className="max-h-[75vh] object-contain rounded-2xl"
            />
            <span className="text-xs font-mono text-secondary mt-2">
              Comprobante de Pago • Verificación OCR y Conciliación
            </span>
          </div>
        </div>
      )}

      {/* Modal de Recibo Digital Generado (Voucher Informativo) */}
      {reciboModalData && (
        <div className="fixed inset-0 z-50 bg-dental-deep-navy/70 motion-focus-backdrop flex items-center justify-center p-4 animate-in fade-in duration-200 overflow-y-auto">
          <div className="motion-shared-modal bg-surface-clean-white w-full max-w-md rounded-3xl p-6 flex flex-col items-center text-center gap-3.5 shadow-2xl animate-in zoom-in-95 border border-border-subtle relative my-auto">
            <img
              src="/brand/logo-odontosalud-vertical.png"
              alt="OdontoSalud La Victoria"
              className="h-14 w-auto object-contain mx-auto"
            />

            <div>
              <span className="text-[10px] uppercase font-mono tracking-widest text-primary font-bold block">
                COMPROBANTE DE INGRESO
              </span>
              <h4 className="font-display font-black text-lg text-dental-deep-navy mt-0.5">
                ¡Pago Conciliado en Box!
              </h4>
              <p className="text-xs text-slate-600 font-medium mt-0.5">
                OdontoSalud • Sede {sedeActiva.nombre}
              </p>
            </div>

            {/* Recibo Voucher Container */}
            <div className="w-full bg-surface-subtle-ice p-4 rounded-2xl text-xs space-y-2.5 text-left border border-border-subtle">
              <div className="flex justify-between items-center gap-2 pb-2 border-b border-border-subtle">
                <span className="text-slate-600 font-medium shrink-0">N° Comprobante:</span>
                <span className="font-mono font-bold text-dental-deep-navy text-xs text-right break-all">{reciboModalData.reciboId}</span>
              </div>

              <div className="flex justify-between items-start gap-2">
                <span className="text-slate-600 font-medium shrink-0">Fecha & Hora:</span>
                <span className="font-semibold text-dental-deep-navy text-right">{reciboModalData.fecha}</span>
              </div>

              <div className="flex justify-between items-start gap-2">
                <span className="text-slate-600 font-medium shrink-0">Paciente:</span>
                <span className="font-bold text-dental-deep-navy text-right break-words">
                  {reciboModalData.paciente}
                </span>
              </div>

              <div className="flex justify-between items-start gap-2">
                <span className="text-slate-600 font-medium shrink-0">Nro. de Cédula:</span>
                <span className="font-mono font-bold text-dental-deep-navy text-right">
                  {reciboModalData.cedula || 'No registrada'}
                </span>
              </div>

              <div className="flex justify-between items-start gap-2">
                <span className="text-slate-600 font-medium shrink-0">Tratamiento:</span>
                <span className="font-bold text-dental-deep-navy text-right break-words leading-snug">
                  {reciboModalData.procedimiento || 'Tratamiento Odontológico'}
                </span>
              </div>

              <div className="flex justify-between items-start gap-2">
                <span className="text-slate-600 font-medium shrink-0">Odontólogo:</span>
                <span className="font-bold text-emerald-800 text-right break-words">
                  {reciboModalData.odontologoNombre || 'Odontólogo Staff'}
                </span>
              </div>

              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-600 font-medium shrink-0">Tipo de Cobro:</span>
                <span className="font-bold text-primary uppercase text-right">
                  {reciboModalData.tipoPago === 'abono' ? 'Abono Parcial' : 'Pago Completo'}
                </span>
              </div>

              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-600 font-medium shrink-0">Método:</span>
                <span className="font-bold text-dental-deep-navy uppercase text-right">
                  {reciboModalData.metodo.replace('_', ' ')}
                </span>
              </div>

              {reciboModalData.referencia && (
                <div className="flex justify-between items-center gap-2">
                  <span className="text-slate-600 font-medium shrink-0">Referencia Bancaria:</span>
                  <span className="font-mono font-bold text-primary text-right break-all">{reciboModalData.referencia}</span>
                </div>
              )}

              <div className="pt-2 border-t border-border-subtle flex justify-between items-baseline">
                <span className="text-slate-700 font-bold text-xs">Monto Pagado:</span>
                <div className="text-right">
                  <span className="font-extrabold text-base text-status-success block">
                    ${reciboModalData.montoUsd.toFixed(2)} USD
                  </span>
                  <span className="text-[11px] text-slate-600 font-medium">
                    ≈ {reciboModalData.montoBs} Bs. (Tasa: {tasaBcv.toFixed(2)})
                  </span>
                </div>
              </div>

              {reciboModalData.nuevoSaldoUsd !== undefined && (
                <div className="pt-1.5 border-t border-dashed border-border-subtle flex justify-between text-[11px]">
                  <span className="text-slate-600 font-medium">Saldo Restante Presupuesto:</span>
                  <span className={`font-bold ${reciboModalData.nuevoSaldoUsd === 0 ? 'text-status-success' : 'text-primary'}`}>
                    ${reciboModalData.nuevoSaldoUsd.toFixed(2)} USD {reciboModalData.nuevoSaldoUsd === 0 ? '(SOLVENTE)' : ''}
                  </span>
                </div>
              )}
            </div>

            {/* Nota Informativa Sin Valor Fiscal */}
            <div className="w-full px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-900 leading-snug">
              Documento sin valor fiscal — Comprobante de uso exclusivamente informativo y de control clínico interno.
            </div>

            {shareFeedback && (
              <div className="w-full px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
                {shareFeedback}
              </div>
            )}

            <div className="w-full grid grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.print()}
                className="py-3 px-2 rounded-xl bg-surface-subtle-ice border border-border-subtle text-dental-deep-navy font-bold text-xs hover:bg-border-subtle transition-all active:scale-95 flex items-center justify-center gap-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">print</span>
                <span>Imprimir</span>
              </button>

              <button
                type="button"
                disabled={isSharingReceipt}
                onClick={() =>
                  handleCompartirComprobante({
                    reciboId: reciboModalData.reciboId,
                    paciente: reciboModalData.paciente,
                    cedula: reciboModalData.cedula,
                    procedimiento: reciboModalData.procedimiento,
                    odontologoNombre: reciboModalData.odontologoNombre,
                    montoUsd: reciboModalData.montoUsd,
                    montoBs: reciboModalData.montoBs,
                    metodo: reciboModalData.metodo,
                    tipoPago: reciboModalData.tipoPago,
                    referencia: reciboModalData.referencia,
                    fecha: reciboModalData.fecha,
                    nuevoSaldoUsd: reciboModalData.nuevoSaldoUsd,
                  })
                }
                className="py-3 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition-all active:scale-95 flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[16px]">share</span>
                <span>{isSharingReceipt ? 'Generando...' : 'Compartir'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShareFeedback(null);
                  setReciboModalData(null);
                }}
                className="py-3 px-2 rounded-xl bg-primary hover:bg-dental-deep-navy text-surface-clean-white font-bold text-xs shadow-md active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1"
              >
                <span className="material-symbols-outlined text-[16px]">done_all</span>
                <span>Listo</span>
              </button>
            </div>
          </div>
        </div>
      )}
      <ToothLoadingOverlay
        open={isProcessing}
        title={xpressEnabled ? 'Registrando Cobro Xpress...' : 'Registrando Cobro en Box...'}
        subtitle="Sellando comprobante SHA-256 y conciliando en Cloudflare D1"
      />
    </div>
  );
};
