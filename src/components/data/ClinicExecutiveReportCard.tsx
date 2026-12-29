import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiClient } from '../../services/api';
import {
  buildClinicReportTextSummary,
  openClinicReportPrintPdf,
} from '../../utils/clinicReportPdf';
import type {
  InformeCompletoPayload,
  InformeKpiEstado,
  InformeKpiItem,
  InformePeriodoTipo,
  InformePilar,
  InformeSedeFiltro,
} from '../../types/clinical';

interface ClinicExecutiveReportCardProps {
  inventarioTotal: number;
  inventarioAlertaCount: number;
  laboratoriosTotal: number;
  laboratoriosPendientesCount: number;
  onNotify?: (msg: string) => void;
}

type AcordeonSectionKey = 'finanzas' | 'odontologos' | 'agenda' | 'deudores' | 'diagnostico';

const PILAR_TABS: Array<{ key: 'todos' | InformePilar; label: string; icon: string }> = [
  { key: 'todos', label: 'Todos', icon: 'apps' },
  { key: 'finanzas', label: 'Finanzas', icon: 'account_balance' },
  { key: 'cobranza', label: 'Cobranza', icon: 'payments' },
  { key: 'clinica', label: 'Clínica', icon: 'dentistry' },
  { key: 'operacion', label: 'Operación', icon: 'inventory_2' },
];

/**
 * Animación numérica suave 0 -> valor objetivo en cada carga/recarga,
 * respetando prefers-reduced-motion (AGENTS.md Capa 4).
 */
function useCountUp(target: number, triggerKey: number, durationMs = 780): number {
  const [value, setValue] = useState<number>(0);

  useEffect(() => {
    const safeTarget = Number.isFinite(target) ? target : 0;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || durationMs <= 0) {
      setValue(safeTarget);
      return;
    }

    let rafId = 0;
    let startTs = 0;
    setValue(0);

    const step = (ts: number) => {
      if (!startTs) startTs = ts;
      const progress = Math.min(1, (ts - startTs) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(safeTarget * eased);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        setValue(safeTarget);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [target, triggerKey, durationMs]);

  return value;
}

function estadoPillStyles(estado: InformeKpiEstado): { chip: string; dot: string; label: string } {
  if (estado === 'optimo') {
    return {
      chip: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      dot: 'bg-emerald-500',
      label: 'Óptimo',
    };
  }
  if (estado === 'observacion') {
    return {
      chip: 'bg-amber-50 text-amber-800 border-amber-200',
      dot: 'bg-amber-500',
      label: 'Observar',
    };
  }
  if (estado === 'alerta') {
    return {
      chip: 'bg-rose-50 text-rose-800 border-rose-200',
      dot: 'bg-rose-500',
      label: 'Ajustar',
    };
  }
  return {
    chip: 'bg-slate-100 text-slate-600 border-slate-200',
    dot: 'bg-slate-400',
    label: 'Sin datos',
  };
}

function formatUsd(n: number): string {
  return `$${(Number.isFinite(n) ? n : 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatBs(n: number): string {
  return `${(Number.isFinite(n) ? n : 0).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} Bs.`;
}

function cleanPhoneForWa(raw: string): string {
  const digits = (raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('58')) return digits;
  if (digits.startsWith('0')) return `58${digits.slice(1)}`;
  return `58${digits}`;
}

export const ClinicExecutiveReportCard: React.FC<ClinicExecutiveReportCardProps> = ({
  inventarioTotal,
  inventarioAlertaCount,
  laboratoriosTotal,
  laboratoriosPendientesCount,
  onNotify,
}) => {
  const [sede, setSede] = useState<InformeSedeFiltro>('ambas');
  const [periodo, setPeriodo] = useState<InformePeriodoTipo>('mes');
  const [desdeCustom, setDesdeCustom] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 14);
    return d.toISOString().slice(0, 10);
  });
  const [hastaCustom, setHastaCustom] = useState<string>(() => new Date().toISOString().slice(0, 10));

  const [report, setReport] = useState<InformeCompletoPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [animTick, setAnimTick] = useState<number>(0);
  const [barsReady, setBarsReady] = useState<boolean>(false);

  const [analyzingVictoria, setAnalyzingVictoria] = useState<boolean>(false);
  const [victoriaCached, setVictoriaCached] = useState<boolean>(false);

  const [expandedInteractive, setExpandedInteractive] = useState<boolean>(false);
  const [pilarFilter, setPilarFilter] = useState<'todos' | InformePilar>('todos');
  const [selectedKpiId, setSelectedKpiId] = useState<string | null>(null);
  const [openSection, setOpenSection] = useState<AcordeonSectionKey>('diagnostico');

  const cargarInforme = useCallback(async () => {
    setLoading(true);
    setBarsReady(false);
    setError(null);
    setVictoriaCached(false);
    const res = await ApiClient.getInformeCompleto({
      sede,
      periodo,
      desde: periodo === 'rango' ? desdeCustom : undefined,
      hasta: periodo === 'rango' ? hastaCustom : undefined,
      invTotal: inventarioTotal,
      invAlerta: inventarioAlertaCount,
      labTotal: laboratoriosTotal,
      labPend: laboratoriosPendientesCount,
    });
    if (res.data) {
      setReport(res.data);
      setAnimTick((t) => t + 1);
      window.requestAnimationFrame(() => setBarsReady(true));
    } else {
      setError(res.error || 'No se pudo generar el informe consolidado desde D1.');
    }
    setLoading(false);
  }, [
    sede,
    periodo,
    desdeCustom,
    hastaCustom,
    inventarioTotal,
    inventarioAlertaCount,
    laboratoriosTotal,
    laboratoriosPendientesCount,
  ]);

  useEffect(() => {
    cargarInforme();
  }, [cargarInforme]);

  const handleAnalizarConVictoria = async (forceRefresh = false) => {
    if (!report || analyzingVictoria) return;
    setAnalyzingVictoria(true);
    try {
      const res = await ApiClient.analizarInformeConVictoria({
        sede,
        periodo,
        desde: periodo === 'rango' ? desdeCustom : undefined,
        hasta: periodo === 'rango' ? hastaCustom : undefined,
        forceRefresh,
        invTotal: inventarioTotal,
        invAlerta: inventarioAlertaCount,
        labTotal: laboratoriosTotal,
        labPend: laboratoriosPendientesCount,
      });
      if (res.diagnostico) {
        setReport((prev) => (prev ? { ...prev, diagnosticoBase: res.diagnostico! } : prev));
        setVictoriaCached(Boolean(res.cached));
        setExpandedInteractive(true);
        setOpenSection('diagnostico');
        onNotify?.(
          res.diagnostico.fuente === 'victoria_ai'
            ? `✨ Análisis redactado por VictorIA${res.cached ? ' (desde caché KV)' : ''}. Listo también en el PDF.`
            : '📊 Diagnóstico actualizado con el Motor Analítico D1 (respaldo local/cuota protegida).'
        );
      } else {
        onNotify?.(`⚠️ ${res.error || 'No se pudo completar el análisis con VictorIA.'}`);
      }
    } finally {
      setAnalyzingVictoria(false);
    }
  };

  // Valores numéricos animados desde 0 hasta la cifra real
  const animScore = Math.round(useCountUp(report?.scoreGlobal.puntaje ?? 0, animTick, 850));
  const animIngresosUsd = useCountUp(report?.resumenFinanciero.ingresosUsd ?? 0, animTick, 820);
  const animIngresosBs = useCountUp(report?.resumenFinanciero.ingresosBs ?? 0, animTick, 820);
  const animEgresosUsd = useCountUp(report?.resumenFinanciero.egresosUsd ?? 0, animTick, 820);
  const animNetoUsd = useCountUp(report?.resumenFinanciero.balanceNetoUsd ?? 0, animTick, 860);
  const animMargenPct = useCountUp(report?.resumenFinanciero.margenNetoPct ?? 0, animTick, 860);
  const animPorCobrarUsd = useCountUp(report?.carteraDeudores.totalPorCobrarUsd ?? 0, animTick, 820);

  const animSubFinanzas = Math.round(useCountUp(report?.scoreGlobal.subscores.finanzas ?? 0, animTick, 780));
  const animSubCobranza = Math.round(useCountUp(report?.scoreGlobal.subscores.cobranza ?? 0, animTick, 780));
  const animSubClinica = Math.round(useCountUp(report?.scoreGlobal.subscores.agenda ?? 0, animTick, 780));
  const animSubOperacion = Math.round(useCountUp(report?.scoreGlobal.subscores.operacion ?? 0, animTick, 780));

  const kpisFiltrados = useMemo<InformeKpiItem[]>(() => {
    if (!report) return [];
    if (pilarFilter === 'todos') return report.kpis;
    return report.kpis.filter((k) => k.pilar === pilarFilter);
  }, [report, pilarFilter]);

  const selectedKpi = useMemo(
    () => report?.kpis.find((k) => k.id === selectedKpiId) || null,
    [report, selectedKpiId]
  );

  // Distribución visual de los 12 KPIs por color/estado para la barra combinada animada
  const kpiDistribution = useMemo(() => {
    const list = report?.kpis || [];
    const total = Math.max(1, list.length);
    const optimo = list.filter((k) => k.estado === 'optimo').length;
    const observacion = list.filter((k) => k.estado === 'observacion').length;
    const alerta = list.filter((k) => k.estado === 'alerta').length;
    const sinDatos = list.filter((k) => k.estado === 'sin_datos').length;
    return {
      optimo,
      observacion,
      alerta,
      sinDatos,
      pctOptimo: (optimo / total) * 100,
      pctObservacion: (observacion / total) * 100,
      pctAlerta: (alerta / total) * 100,
      pctSinDatos: (sinDatos / total) * 100,
    };
  }, [report]);

  const handleExportPdf = () => {
    if (!report) return;
    const ok = openClinicReportPrintPdf(report);
    if (!ok) {
      onNotify?.('⚠️ Permite ventanas emergentes en tu navegador para imprimir o guardar el PDF.');
    } else {
      onNotify?.('📄 Informe PDF ejecutivo listo para imprimir o guardar.');
    }
  };

  const handleCopySummary = async () => {
    if (!report) return;
    const text = buildClinicReportTextSummary(report);
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Informe Gerencial OdontoSalud (${report.meta.desde} a ${report.meta.hasta})`,
          text,
        });
        onNotify?.('📤 Resumen del informe compartido.');
        return;
      }
      await navigator.clipboard.writeText(text);
      onNotify?.('📋 Resumen ejecutivo copiado al portapapeles (listo para WhatsApp).');
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        onNotify?.('📋 Resumen ejecutivo copiado al portapapeles.');
      } catch {
        onNotify?.('⚠️ No se pudo copiar automáticamente el resumen.');
      }
    }
  };

  const scoreRingStroke =
    report?.scoreGlobal.estado === 'optimo'
      ? '#34d399'
      : report?.scoreGlobal.estado === 'observacion'
      ? '#fbbf24'
      : '#fb7185';
  const circumference = 2 * Math.PI * 26;
  const strokeOffset =
    circumference - (Math.min(100, Math.max(0, barsReady ? animScore : 0)) / 100) * circumference;

  return (
    <section className="rounded-3xl bg-surface-clean-white text-dental-deep-navy shadow-soft-elevated border border-border-subtle overflow-hidden relative">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-dental-deep-navy to-primary" />

      <div className="relative z-10 p-4 sm:p-5 flex flex-col gap-3.5">
        {/* Cabecera destacada + Anillo de Salud Clínica */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
              <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeWidth="6"
                />
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  fill="none"
                  stroke={scoreRingStroke}
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={loading ? circumference : strokeOffset}
                  className="transition-[stroke-dashoffset] duration-700 ease-out"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-display font-black text-lg leading-none tabular-nums text-dental-deep-navy">
                  {loading ? '--' : animScore}
                </span>
                <span className="text-[9px] font-bold uppercase text-secondary">/100</span>
              </div>
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-primary/10 border border-primary/20 text-primary">
                  Informes Gerenciales
                </span>
                {report && (
                  <span
                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                      report.scoreGlobal.estado === 'optimo'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : report.scoreGlobal.estado === 'observacion'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    {report.scoreGlobal.etiqueta}
                  </span>
                )}
                {kpiDistribution.alerta > 0 && (
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                    {kpiDistribution.alerta} KPI en ajuste
                  </span>
                )}
              </div>
              <h2 className="font-display font-black text-lg sm:text-xl leading-tight mt-1 text-dental-deep-navy">
                Informe Integral del Consultorio
              </h2>
              <p className="text-[11px] text-secondary mt-0.5 truncate">
                {report
                  ? `${report.meta.desde} al ${report.meta.hasta} • BCV ${report.meta.tasaBcv.toFixed(2)} Bs/$`
                  : 'Consolidando indicadores financieros, agenda, odontólogos y cartera en D1...'}
              </p>
            </div>
          </div>

          {/* Botones principales de salida + Análisis VictorIA */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading || !report || analyzingVictoria}
              onClick={() => handleAnalizarConVictoria(false)}
              className="h-10 px-3 rounded-xl bg-primary hover:bg-dental-deep-navy disabled:opacity-50 text-white font-extrabold text-xs shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className={`material-symbols-outlined text-[17px] ${analyzingVictoria ? 'animate-spin' : ''}`}>
                {analyzingVictoria ? 'progress_activity' : 'auto_awesome'}
              </span>
              <span>{analyzingVictoria ? 'Analizando...' : 'VictorIA'}</span>
            </button>

            <button
              type="button"
              disabled={loading || !report}
              onClick={handleExportPdf}
              className="h-10 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-xs shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
              <span>PDF</span>
            </button>

            <button
              type="button"
              disabled={loading || !report}
              onClick={() => setExpandedInteractive((v) => !v)}
              className="h-10 px-3 rounded-xl bg-surface-subtle-ice hover:bg-surface-container disabled:opacity-50 text-dental-deep-navy border border-border-subtle font-bold text-xs active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px] text-primary">
                {expandedInteractive ? 'expand_less' : 'analytics'}
              </span>
              <span>{expandedInteractive ? 'Compactar' : 'Interactivo'}</span>
            </button>

            <button
              type="button"
              disabled={loading || !report}
              onClick={handleCopySummary}
              className="h-10 px-3 rounded-xl bg-surface-subtle-ice hover:bg-surface-container disabled:opacity-50 text-dental-deep-navy border border-border-subtle font-bold text-xs active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px] text-primary">share</span>
              <span>Compartir</span>
            </button>
          </div>
        </div>

        {/* Filtros de Sede + Período */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 bg-surface-subtle-ice border border-border-subtle rounded-2xl p-2.5">
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'ambas', label: 'Ambas Sedes' },
                { id: 'victoria', label: 'La Victoria' },
                { id: 'tovar', label: 'Colonia Tovar' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSede(opt.id)}
                className={`py-1.5 px-2.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer active:scale-95 ${
                  sede === opt.id
                    ? 'bg-dental-deep-navy text-white shadow-sm'
                    : 'bg-white text-secondary hover:text-dental-deep-navy border border-border-subtle'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'hoy', label: 'Hoy' },
                { id: 'semana', label: '7 Días' },
                { id: 'mes', label: '30 Días' },
                { id: 'rango', label: 'Rango' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriodo(p.id)}
                className={`py-1.5 px-2.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer active:scale-95 ${
                  periodo === p.id
                    ? 'bg-primary text-white shadow-sm'
                    : 'bg-white text-secondary hover:text-dental-deep-navy border border-border-subtle'
                }`}
              >
                {p.label}
              </button>
            ))}

            <button
              type="button"
              onClick={cargarInforme}
              disabled={loading}
              className="py-1.5 px-2.5 rounded-xl bg-white hover:bg-surface-container text-dental-deep-navy border border-border-subtle text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95"
              title="Actualizar informe desde D1"
            >
              <span className={`material-symbols-outlined text-[15px] ${loading ? 'animate-spin' : ''}`}>
                refresh
              </span>
            </button>
          </div>
        </div>

        {periodo === 'rango' && (
          <div className="grid grid-cols-2 gap-2 bg-surface-subtle-ice border border-border-subtle rounded-2xl p-2.5">
            <label className="flex flex-col gap-1 text-[10px] font-bold text-dental-deep-navy">
              <span>Desde</span>
              <input
                type="date"
                value={desdeCustom}
                onChange={(e) => setDesdeCustom(e.target.value)}
                className="h-9 px-2.5 rounded-xl bg-white border border-border-subtle text-dental-deep-navy text-xs font-bold"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10px] font-bold text-dental-deep-navy">
              <span>Hasta</span>
              <input
                type="date"
                value={hastaCustom}
                onChange={(e) => setHastaCustom(e.target.value)}
                className="h-9 px-2.5 rounded-xl bg-white border border-border-subtle text-dental-deep-navy text-xs font-bold"
              />
            </label>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={cargarInforme}
              className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-800 text-[11px] font-bold cursor-pointer"
            >
              Reintentar
            </button>
          </div>
        )}

        {/* 4 Cifras Maestras en 1 sola fila */}
        {report && (
          <div className="grid grid-cols-4 gap-1.5 sm:gap-2.5">
            <div className="rounded-xl sm:rounded-2xl bg-surface-subtle-ice border border-border-subtle p-2 sm:p-3 min-w-0">
              <span className="text-[8.5px] sm:text-[10px] font-bold uppercase text-secondary block truncate">Ingresos</span>
              <span className="font-display font-black text-xs sm:text-xl text-emerald-700 block mt-0.5 tabular-nums truncate">
                {formatUsd(animIngresosUsd)}
              </span>
              <span className="text-[9px] sm:text-[11px] text-secondary block truncate tabular-nums">
                {formatBs(animIngresosBs)}
              </span>
            </div>

            <div className="rounded-xl sm:rounded-2xl bg-surface-subtle-ice border border-border-subtle p-2 sm:p-3 min-w-0">
              <span className="text-[8.5px] sm:text-[10px] font-bold uppercase text-secondary block truncate">Egresos</span>
              <span className="font-display font-black text-xs sm:text-xl text-rose-700 block mt-0.5 tabular-nums truncate">
                {animEgresosUsd > 0 ? `-${formatUsd(animEgresosUsd)}` : formatUsd(0)}
              </span>
              <span className="text-[9px] sm:text-[11px] text-secondary block truncate">
                F:{formatUsd(report.resumenFinanciero.egresosFijosUsd)} · V:{formatUsd(report.resumenFinanciero.egresosVariablesUsd)}
              </span>
            </div>

            <div className="rounded-xl sm:rounded-2xl bg-surface-subtle-ice border border-border-subtle p-2 sm:p-3 min-w-0">
              <span className="text-[8.5px] sm:text-[10px] font-bold uppercase text-secondary block truncate">Neto</span>
              <span
                className={`font-display font-black text-xs sm:text-xl block mt-0.5 tabular-nums truncate ${
                  report.resumenFinanciero.balanceNetoUsd >= 0 ? 'text-dental-deep-navy' : 'text-rose-700'
                }`}
              >
                {formatUsd(animNetoUsd)}
              </span>
              <span className="text-[9px] sm:text-[11px] text-secondary block truncate tabular-nums">
                {animMargenPct.toFixed(0)}% • {report.embudoAgenda.completadas} cit.
              </span>
            </div>

            <div className="rounded-xl sm:rounded-2xl bg-surface-subtle-ice border border-border-subtle p-2 sm:p-3 min-w-0">
              <span className="text-[8.5px] sm:text-[10px] font-bold uppercase text-secondary block truncate">Por Cobrar</span>
              <span className="font-display font-black text-xs sm:text-xl text-amber-700 block mt-0.5 tabular-nums truncate">
                {formatUsd(animPorCobrarUsd)}
              </span>
              <span className="text-[9px] sm:text-[11px] text-secondary block truncate">
                {report.carteraDeudores.cantidadDeudores} pac. saldo
              </span>
            </div>
          </div>
        )}

        {/* GRÁFICO COMBINADO EXPLÍCITO DE LOS 12 KPIS + 4 PILARES */}
        {report && (
          <div className="rounded-2xl bg-surface-subtle-ice border border-border-subtle p-3.5 flex flex-col gap-3">
            {/* 1. Termómetro Combinado Explícito */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-primary block">
                    Termómetro Combinado de Efectividad
                  </span>
                  <span className="text-[11px] text-secondary">
                    Distribución real de los 12 indicadores según cumplimiento de meta
                  </span>
                </div>
                <span className="text-[11px] font-mono font-black px-2.5 py-1 rounded-full bg-white border border-border-subtle text-dental-deep-navy tabular-nums">
                  Índice: {animScore}/100
                </span>
              </div>

              {/* Barra combinada explícita con etiquetas porcentuales internas */}
              <div className="relative pt-1">
                <div className="h-7 w-full rounded-xl bg-white overflow-hidden flex gap-1 p-1 border border-border-subtle shadow-inner">
                  {kpiDistribution.optimo > 0 && (
                    <div
                      className="h-full rounded-lg bg-gradient-to-r from-emerald-500 to-teal-400 transition-[width] duration-700 ease-out flex items-center justify-center overflow-hidden px-1"
                      style={{ width: barsReady ? `${kpiDistribution.pctOptimo}%` : '0%' }}
                      title={`Óptimo: ${kpiDistribution.optimo} de 12 KPIs (${Math.round(kpiDistribution.pctOptimo)}%)`}
                    >
                      {kpiDistribution.pctOptimo >= 16 && (
                        <span className="text-[10px] font-black text-white whitespace-nowrap tabular-nums">
                          {Math.round(kpiDistribution.pctOptimo)}% ({kpiDistribution.optimo})
                        </span>
                      )}
                    </div>
                  )}
                  {kpiDistribution.observacion > 0 && (
                    <div
                      className="h-full rounded-lg bg-gradient-to-r from-amber-400 to-yellow-300 transition-[width] duration-700 ease-out flex items-center justify-center overflow-hidden px-1"
                      style={{ width: barsReady ? `${kpiDistribution.pctObservacion}%` : '0%' }}
                      title={`Observar: ${kpiDistribution.observacion} de 12 KPIs (${Math.round(kpiDistribution.pctObservacion)}%)`}
                    >
                      {kpiDistribution.pctObservacion >= 16 && (
                        <span className="text-[10px] font-black text-slate-900 whitespace-nowrap tabular-nums">
                          {Math.round(kpiDistribution.pctObservacion)}% ({kpiDistribution.observacion})
                        </span>
                      )}
                    </div>
                  )}
                  {kpiDistribution.alerta > 0 && (
                    <div
                      className="h-full rounded-lg bg-gradient-to-r from-rose-500 to-pink-400 transition-[width] duration-700 ease-out flex items-center justify-center overflow-hidden px-1"
                      style={{ width: barsReady ? `${kpiDistribution.pctAlerta}%` : '0%' }}
                      title={`Ajustar: ${kpiDistribution.alerta} de 12 KPIs (${Math.round(kpiDistribution.pctAlerta)}%)`}
                    >
                      {kpiDistribution.pctAlerta >= 16 && (
                        <span className="text-[10px] font-black text-white whitespace-nowrap tabular-nums">
                          {Math.round(kpiDistribution.pctAlerta)}% ({kpiDistribution.alerta})
                        </span>
                      )}
                    </div>
                  )}
                  {kpiDistribution.sinDatos > 0 && (
                    <div
                      className="h-full rounded-lg bg-slate-300 transition-[width] duration-700 ease-out flex items-center justify-center overflow-hidden px-1"
                      style={{ width: barsReady ? `${kpiDistribution.pctSinDatos}%` : '0%' }}
                      title={`Sin datos: ${kpiDistribution.sinDatos} de 12 KPIs (${Math.round(kpiDistribution.pctSinDatos)}%)`}
                    >
                      {kpiDistribution.pctSinDatos >= 16 && (
                        <span className="text-[10px] font-black text-slate-800 whitespace-nowrap tabular-nums">
                          {Math.round(kpiDistribution.pctSinDatos)}% ({kpiDistribution.sinDatos})
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Escala de referencia 0% - 50% - 100% */}
                <div className="flex justify-between text-[9px] font-mono text-secondary mt-1 px-0.5">
                  <span>0% Crítico</span>
                  <span>50% En Observación</span>
                  <span>100% Óptimo</span>
                </div>
              </div>

              {/* Leyenda explícita por estado con conteo y porcentaje */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
                <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                    Óptimo
                  </span>
                  <span className="font-mono tabular-nums">{kpiDistribution.optimo} ({Math.round(kpiDistribution.pctOptimo)}%)</span>
                </div>
                <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                    Observar
                  </span>
                  <span className="font-mono tabular-nums">{kpiDistribution.observacion} ({Math.round(kpiDistribution.pctObservacion)}%)</span>
                </div>
                <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                    Ajustar
                  </span>
                  <span className="font-mono tabular-nums">{kpiDistribution.alerta} ({Math.round(kpiDistribution.pctAlerta)}%)</span>
                </div>
                <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-white border border-border-subtle text-secondary font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" />
                    Sin datos
                  </span>
                  <span className="font-mono tabular-nums">{kpiDistribution.sinDatos} ({Math.round(kpiDistribution.pctSinDatos)}%)</span>
                </div>
              </div>
            </div>

            {/* 2. Barras animadas por pilar (Finanzas, Cobranza, Clínica, Operación) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-border-subtle">
              {[
                {
                  pilar: 'finanzas' as const,
                  label: 'Finanzas',
                  peso: '35%',
                  score: animSubFinanzas,
                  bar: 'from-emerald-500 to-teal-400',
                  text: 'text-emerald-700',
                },
                {
                  pilar: 'cobranza' as const,
                  label: 'Cobranza',
                  peso: '25%',
                  score: animSubCobranza,
                  bar: 'from-primary to-dental-deep-navy',
                  text: 'text-primary',
                },
                {
                  pilar: 'clinica' as const,
                  label: 'Clínica',
                  peso: '25%',
                  score: animSubClinica,
                  bar: 'from-sky-500 to-cyan-400',
                  text: 'text-sky-700',
                },
                {
                  pilar: 'operacion' as const,
                  label: 'Operación',
                  peso: '15%',
                  score: animSubOperacion,
                  bar: 'from-amber-500 to-orange-400',
                  text: 'text-amber-700',
                },
              ].map((item) => (
                <button
                  key={item.pilar}
                  type="button"
                  onClick={() => {
                    setPilarFilter(item.pilar);
                    setExpandedInteractive(true);
                  }}
                  className="text-left rounded-xl bg-white hover:bg-surface-container border border-border-subtle p-2 transition-all active:scale-95 cursor-pointer"
                >
                  <div className="flex items-center justify-between text-[10px] font-bold gap-1">
                    <span className="text-dental-deep-navy truncate">
                      {item.label} <span className="text-secondary font-normal">({item.peso})</span>
                    </span>
                    <span className={`font-mono font-black tabular-nums shrink-0 ${item.text}`}>{item.score}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-surface-subtle-ice overflow-hidden mt-1.5">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${item.bar} transition-[width] duration-700 ease-out`}
                      style={{ width: barsReady ? `${Math.min(100, Math.max(4, item.score))}%` : '0%' }}
                    />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Vista previa rápida del Diagnóstico + Botón expandir móvil interactivo */}
        {report && !expandedInteractive && (
          <div className="rounded-2xl bg-surface-subtle-ice border border-border-subtle p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0">
              <span className="text-[10px] font-black uppercase tracking-wider text-primary block">
                {report.diagnosticoBase.fuente === 'victoria_ai'
                  ? '✨ Dictamen redactado por VictorIA (Edge AI)'
                  : 'Lectura Gerencial Rápida • Toca «VictorIA» para redactar análisis IA'}
              </span>
              <p className="text-xs text-dental-deep-navy mt-0.5 leading-relaxed line-clamp-2">
                {report.diagnosticoBase.resumenEjecutivo}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setExpandedInteractive(true)}
              className="shrink-0 py-2 px-3.5 rounded-xl bg-dental-deep-navy text-white font-extrabold text-xs hover:bg-primary transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1"
            >
              <span>Abrir Informe Móvil</span>
              <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
            </button>
          </div>
        )}
      </div>

      {/* =====================================================================
          PANEL INTERACTIVO MÓVIL & DESKTOP (12 KPIs + DRILL-DOWN + ACORDEONES)
         ===================================================================== */}
      {expandedInteractive && report && (
        <div className="bg-surface-clean-white text-dental-deep-navy p-4 sm:p-5 border-t border-border-subtle flex flex-col gap-4 animate-in fade-in duration-200">
          {/* Barra horizontal responsiva de pestañas con animación tipo Dock (pie de página) */}
          <div className="grid grid-cols-5 gap-1 p-1.5 rounded-2xl bg-surface-subtle-ice border border-border-subtle">
            {PILAR_TABS.map((tab) => {
              const isActive = pilarFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => setPilarFilter(tab.key)}
                  className={`motion-dock-item flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 py-2 px-1 sm:px-2.5 rounded-xl text-[10px] sm:text-xs font-bold transition-all active:scale-95 cursor-pointer min-h-[44px] ${
                    isActive
                      ? 'bg-primary text-white shadow-sm font-extrabold'
                      : 'text-secondary hover:text-dental-deep-navy hover:bg-white/70'
                  }`}
                >
                  <span className="material-symbols-outlined text-[18px] sm:text-[17px] leading-none">
                    {tab.icon}
                  </span>
                  <span className="truncate max-w-full tracking-tight leading-tight">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Grilla interactiva de KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5">
            {kpisFiltrados.map((kpi) => {
              const st = estadoPillStyles(kpi.estado);
              const isSelected = selectedKpiId === kpi.id;
              return (
                <button
                  key={kpi.id}
                  type="button"
                  onClick={() => setSelectedKpiId(isSelected ? null : kpi.id)}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer active:scale-[0.98] flex flex-col justify-between gap-1.5 ${
                    isSelected
                      ? 'bg-indigo-50/70 border-primary ring-2 ring-primary/25 shadow-sm'
                      : 'bg-surface-subtle-ice/70 border-border-subtle hover:border-primary/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <span className="text-[11px] font-extrabold text-dental-deep-navy leading-tight">
                      {kpi.titulo}
                    </span>
                    <span className={`shrink-0 inline-flex items-center gap-1 text-[9px] font-black px-1.5 py-0.5 rounded-full border ${st.chip}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                      {st.label}
                    </span>
                  </div>

                  <div>
                    <div className="flex items-baseline gap-1.5 flex-wrap">
                      <span className="font-display font-black text-lg text-dental-deep-navy leading-none tabular-nums">
                        {kpi.valorFormateado}
                      </span>
                      {kpi.deltaPct !== null && (
                        <span
                          className={`text-[10px] font-extrabold ${
                            kpi.deltaPct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {kpi.deltaPct >= 0 ? '▲' : '▼'} {Math.abs(kpi.deltaPct).toFixed(1)}%
                        </span>
                      )}
                    </div>
                    {kpi.subvalor && (
                      <span className="text-[10px] text-secondary font-medium block mt-0.5 truncate">
                        {kpi.subvalor}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-border-subtle/70 text-[10px]">
                    <span className="font-semibold text-secondary">{kpi.metaTexto}</span>
                    <span className="font-bold text-primary">{isSelected ? 'Ocultar' : 'Qué ajustar'}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Drill-down del KPI seleccionado */}
          {selectedKpi && (
            <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-start justify-between gap-3 animate-in fade-in duration-150">
              <div className="min-w-0">
                <span className="text-[10px] font-black uppercase tracking-wider text-indigo-800 block">
                  Palanca de Ajuste • {selectedKpi.titulo} ({selectedKpi.valorFormateado} | {selectedKpi.metaTexto})
                </span>
                <p className="text-xs font-semibold text-indigo-950 mt-1 leading-relaxed">
                  {selectedKpi.palancaAjuste}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedKpiId(null)}
                className="w-7 h-7 rounded-full bg-white text-indigo-900 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Cerrar detalle KPI"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          )}

          {/* Acordeones de Detalle por Dimensión */}
          <div className="flex flex-col gap-2.5">
            {/* 1. Diagnóstico Ejecutivo con VictorIA */}
            <div className="rounded-2xl border border-border-subtle overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenSection(openSection === 'diagnostico' ? 'finanzas' : 'diagnostico')}
                className="w-full px-4 py-3 bg-surface-subtle-ice flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="material-symbols-outlined text-[20px] text-fuchsia-700">auto_awesome</span>
                  <div className="min-w-0">
                    <span className="font-display font-extrabold text-sm text-dental-deep-navy block">
                      Diagnóstico Gerencial &amp; Plan de 3 Ajustes (7 días)
                    </span>
                    <span className="text-[11px] text-secondary block truncate">
                      {report.diagnosticoBase.fuente === 'victoria_ai'
                        ? `Redactado por VictorIA (${report.diagnosticoBase.modelo || 'Workers AI'})${victoriaCached ? ' • Caché KV' : ''}`
                        : 'Motor Analítico Base D1 • Pulsa «Redactar con VictorIA» para enriquecer con IA'}
                    </span>
                  </div>
                </div>
                <span className="material-symbols-outlined text-[20px] text-secondary shrink-0">
                  {openSection === 'diagnostico' ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              {openSection === 'diagnostico' && (
                <div className="p-4 bg-white flex flex-col gap-3 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap pb-2 border-b border-border-subtle">
                    <span
                      className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full border ${
                        report.diagnosticoBase.fuente === 'victoria_ai'
                          ? 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {report.diagnosticoBase.fuente === 'victoria_ai'
                        ? `✨ VictorIA Edge (${report.diagnosticoBase.modelo || 'Workers AI'})`
                        : '📊 Motor Determinista D1 (0 Neurons)'}
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={analyzingVictoria}
                        onClick={() => handleAnalizarConVictoria(report.diagnosticoBase.fuente === 'victoria_ai')}
                        className="py-1.5 px-3 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-700 disabled:opacity-50 text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer active:scale-95"
                      >
                        <span className={`material-symbols-outlined text-[15px] ${analyzingVictoria ? 'animate-spin' : ''}`}>
                          {analyzingVictoria ? 'progress_activity' : 'auto_awesome'}
                        </span>
                        <span>
                          {analyzingVictoria
                            ? 'Redactando...'
                            : report.diagnosticoBase.fuente === 'victoria_ai'
                            ? 'Regenerar con VictorIA'
                            : 'Redactar con VictorIA'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <p className="text-dental-deep-navy leading-relaxed font-medium">
                    {report.diagnosticoBase.resumenEjecutivo}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                      <span className="text-[11px] font-black uppercase text-rose-900 block mb-1.5">
                        Alertas y Fugas Detectadas
                      </span>
                      <ul className="space-y-1 text-rose-950 list-disc pl-4">
                        {report.diagnosticoBase.alertasClave.map((a, idx) => (
                          <li key={idx}>{a}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                      <span className="text-[11px] font-black uppercase text-emerald-900 block mb-1.5">
                        Oportunidades de Ingreso Inmediato
                      </span>
                      <ul className="space-y-1 text-emerald-950 list-disc pl-4">
                        {report.diagnosticoBase.oportunidadesIngreso.map((o, idx) => (
                          <li key={idx}>{o}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {report.diagnosticoBase.ajustes7Dias.map((aj, i) => (
                      <div key={i} className="p-3 rounded-xl bg-surface-subtle-ice border border-border-subtle flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-black uppercase text-primary">Ajuste 0{i + 1}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-border-subtle text-dental-deep-navy">
                            {aj.impacto}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-dental-deep-navy leading-snug">{aj.accion}</p>
                        <span className="text-[10px] text-secondary font-bold mt-auto pt-1">
                          Responsable: {aj.responsable}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* 2. Finanzas, Métodos y Sedes */}
            <div className="rounded-2xl border border-border-subtle overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenSection(openSection === 'finanzas' ? 'diagnostico' : 'finanzas')}
                className="w-full px-4 py-3 bg-surface-subtle-ice flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[20px] text-emerald-700">account_balance_wallet</span>
                  <span className="font-display font-extrabold text-sm text-dental-deep-navy">
                    Finanzas, Mix de Pagos &amp; Comparativa de Sedes
                  </span>
                </div>
                <span className="material-symbols-outlined text-[20px] text-secondary">
                  {openSection === 'finanzas' ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              {openSection === 'finanzas' && (
                <div className="p-4 bg-white grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="flex flex-col gap-2">
                    <span className="text-[11px] font-black uppercase text-dental-deep-navy">
                      Mix de Métodos de Pago ({report.resumenFinanciero.cantidadPagos} cobros)
                    </span>
                    {report.resumenFinanciero.metodosPago.length === 0 ? (
                      <p className="text-secondary italic">Sin cobros registrados en este período.</p>
                    ) : (
                      report.resumenFinanciero.metodosPago.map((m) => (
                        <div key={m.metodo} className="flex flex-col gap-1">
                          <div className="flex justify-between font-bold">
                            <span>{m.etiqueta} ({m.cantidad})</span>
                            <span className="font-mono">{formatUsd(m.totalUsd)} ({m.porcentaje.toFixed(0)}%)</span>
                          </div>
                          <div className="h-2 rounded-full bg-surface-subtle-ice overflow-hidden">
                            <div
                              className="h-full rounded-full bg-primary transition-all duration-500"
                              style={{ width: `${Math.min(100, Math.max(4, m.porcentaje))}%` }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="flex flex-col gap-2.5">
                    <span className="text-[11px] font-black uppercase text-dental-deep-navy">
                      Comparativa Multisede &amp; Control Fiscal
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-3 rounded-xl bg-surface-subtle-ice border border-border-subtle">
                        <span className="text-[10px] font-black uppercase text-primary block">La Victoria</span>
                        <strong className="text-sm font-black text-emerald-700 block mt-0.5">
                          +{formatUsd(report.resumenFinanciero.porSede.victoria.ingresosUsd)}
                        </strong>
                        <span className="text-[10px] text-rose-700 block">
                          Gastos: -{formatUsd(report.resumenFinanciero.porSede.victoria.egresosUsd)}
                        </span>
                        <span className="text-[10px] text-secondary block mt-0.5">
                          {report.resumenFinanciero.porSede.victoria.citasCompletadas} citas completadas
                        </span>
                      </div>
                      <div className="p-3 rounded-xl bg-surface-subtle-ice border border-border-subtle">
                        <span className="text-[10px] font-black uppercase text-primary block">Colonia Tovar</span>
                        <strong className="text-sm font-black text-emerald-700 block mt-0.5">
                          +{formatUsd(report.resumenFinanciero.porSede.tovar.ingresosUsd)}
                        </strong>
                        <span className="text-[10px] text-rose-700 block">
                          Gastos: -{formatUsd(report.resumenFinanciero.porSede.tovar.egresosUsd)}
                        </span>
                        <span className="text-[10px] text-secondary block mt-0.5">
                          {report.resumenFinanciero.porSede.tovar.citasCompletadas} citas completadas
                        </span>
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex flex-wrap justify-between gap-2">
                      <span>IVA Acum.: <strong>{formatBs(report.resumenFinanciero.ivaTotalBs)}</strong></span>
                      <span>Ret. ISLR: <strong>{formatBs(report.resumenFinanciero.retencionIslrBs)}</strong></span>
                      <span>Cierres D1: <strong>{report.resumenFinanciero.cierresCount}</strong></span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 3. Productividad por Odontólogo */}
            <div className="rounded-2xl border border-border-subtle overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenSection(openSection === 'odontologos' ? 'diagnostico' : 'odontologos')}
                className="w-full px-4 py-3 bg-surface-subtle-ice flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[20px] text-indigo-700">clinical_notes</span>
                  <span className="font-display font-extrabold text-sm text-dental-deep-navy">
                    Productividad Clínica por Odontólogo ({report.rankingOdontologos.length})
                  </span>
                </div>
                <span className="material-symbols-outlined text-[20px] text-secondary">
                  {openSection === 'odontologos' ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              {openSection === 'odontologos' && (
                <div className="p-4 bg-white flex flex-col gap-2 text-xs">
                  {report.rankingOdontologos.length === 0 ? (
                    <p className="text-secondary italic">Sin actividad facturada o citas completadas en este período.</p>
                  ) : (
                    report.rankingOdontologos.map((doc, idx) => (
                      <div
                        key={doc.nombre}
                        className="p-3 rounded-xl bg-surface-subtle-ice border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-extrabold text-dental-deep-navy">
                            #{idx + 1} {doc.nombre}
                          </span>
                          <span className="text-[11px] text-secondary block">
                            {doc.pacientesUnicos} pac. • {doc.citasCompletadas} citas ok • Ticket prom. {formatUsd(doc.ticketPromedioUsd)}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono text-[11px]">
                          <div>
                            <span className="text-secondary block text-[9px] uppercase">Producción</span>
                            <strong className="text-emerald-700">{formatUsd(doc.produccionUsd)} ({doc.participacionPct.toFixed(0)}%)</strong>
                          </div>
                          <div>
                            <span className="text-secondary block text-[9px] uppercase">Honorarios</span>
                            <strong className="text-amber-700">{formatUsd(doc.honorariosUsd)}</strong>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* 4. Embudo de Agenda */}
            <div className="rounded-2xl border border-border-subtle overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenSection(openSection === 'agenda' ? 'diagnostico' : 'agenda')}
                className="w-full px-4 py-3 bg-surface-subtle-ice flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[20px] text-sky-700">event_available</span>
                  <span className="font-display font-extrabold text-sm text-dental-deep-navy">
                    Embudo de Agenda &amp; Conversión ({report.embudoAgenda.total} citas)
                  </span>
                </div>
                <span className="material-symbols-outlined text-[20px] text-secondary">
                  {openSection === 'agenda' ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              {openSection === 'agenda' && (
                <div className="p-4 bg-white grid grid-cols-3 sm:grid-cols-6 gap-2 text-center text-xs">
                  <div className="p-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle">
                    <span className="text-[10px] text-secondary block">Pendientes</span>
                    <strong className="text-base font-black">{report.embudoAgenda.pendientes}</strong>
                  </div>
                  <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200">
                    <span className="text-[10px] text-sky-800 block">Confirmadas</span>
                    <strong className="text-base font-black text-sky-900">{report.embudoAgenda.confirmadas}</strong>
                  </div>
                  <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200">
                    <span className="text-[10px] text-indigo-800 block">En Sillón</span>
                    <strong className="text-base font-black text-indigo-900">{report.embudoAgenda.enSillon}</strong>
                  </div>
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[10px] text-emerald-800 block">Completadas</span>
                    <strong className="text-base font-black text-emerald-800">{report.embudoAgenda.completadas}</strong>
                  </div>
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                    <span className="text-[10px] text-rose-800 block">Canceladas</span>
                    <strong className="text-base font-black text-rose-800">{report.embudoAgenda.canceladas}</strong>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                    <span className="text-[10px] text-amber-800 block">No-Show</span>
                    <strong className="text-base font-black text-amber-900">{report.embudoAgenda.tasaNoShowPct.toFixed(1)}%</strong>
                  </div>
                </div>
              )}
            </div>

            {/* 5. Cartera de Deudores con WhatsApp directo */}
            <div className="rounded-2xl border border-border-subtle overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenSection(openSection === 'deudores' ? 'diagnostico' : 'deudores')}
                className="w-full px-4 py-3 bg-surface-subtle-ice flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[20px] text-amber-700">request_quote</span>
                  <span className="font-display font-extrabold text-sm text-dental-deep-navy">
                    Cartera de Deudores ({report.carteraDeudores.cantidadDeudores} • {formatUsd(report.carteraDeudores.totalPorCobrarUsd)})
                  </span>
                </div>
                <span className="material-symbols-outlined text-[20px] text-secondary">
                  {openSection === 'deudores' ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              {openSection === 'deudores' && (
                <div className="p-4 bg-white flex flex-col gap-2 text-xs">
                  {report.carteraDeudores.topDeudores.length === 0 ? (
                    <p className="text-emerald-800 font-semibold">✅ Cartera al día: sin saldos pendientes activos.</p>
                  ) : (
                    report.carteraDeudores.topDeudores.map((d) => {
                      const waPhone = cleanPhoneForWa(d.pacienteTelefono);
                      const waMsg = encodeURIComponent(
                        `Hola ${d.pacienteNombre}, le saludamos de OdontoSalud. Le recordamos amablemente que mantiene un saldo pendiente de $${d.saldoPendienteUsd.toFixed(2)} USD por su tratamiento "${d.procedimiento}" (${d.codigo}). Quedamos atentos para coordinar su abono o próxima cita.`
                      );
                      return (
                        <div
                          key={d.presupuestoId}
                          className="p-3 rounded-xl bg-surface-subtle-ice border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-extrabold text-dental-deep-navy block truncate">
                              {d.pacienteNombre} <span className="font-mono text-secondary font-normal">({d.pacienteCedula || 'S/C'})</span>
                            </span>
                            <span className="text-[11px] text-secondary block truncate">
                              {d.procedimiento} • Abonado {formatUsd(d.montoAbonadoUsd)} de {formatUsd(d.montoTotalUsd)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-black text-rose-700 text-sm">
                              {formatUsd(d.saldoPendienteUsd)}
                            </span>
                            {waPhone && (
                              <a
                                href={`https://wa.me/${waPhone}?text=${waMsg}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1"
                              >
                                <span className="material-symbols-outlined text-[14px]">chat</span>
                                <span>WhatsApp</span>
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
