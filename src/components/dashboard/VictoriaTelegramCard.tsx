import React, { useEffect, useMemo, useState } from 'react';
import { ApiClient } from '../../services/api';
import type { InformeCompletoPayload } from '../../types/clinical';
import type { TabId } from '../layout/BottomNavigation';

interface VictoriaTelegramCardProps {
  onNavigateTab?: (tab: TabId) => void;
}

const TELEGRAM_COMMANDS = [
  { cmd: '/resumen', desc: 'Cifras e ingresos de hoy (Ambas Sedes)', badge: 'Diario' },
  { cmd: '/semana', desc: 'Balance y KPIs de los últimos 7 días', badge: '7 días' },
  { cmd: '/mes', desc: 'Informe ejecutivo de los últimos 30 días', badge: '30 días' },
  { cmd: '/deudores', desc: 'Top saldos pendientes por cobrar', badge: 'Cartera' },
  { cmd: '/analisis', desc: 'Dictamen gerencial redactado por VictorIA', badge: 'IA 70B' },
  { cmd: '/ayuda', desc: 'Lista completa de comandos y alertas', badge: 'Guía' },
] as const;

export const VictoriaTelegramCard: React.FC<VictoriaTelegramCardProps> = ({ onNavigateTab }) => {
  const [report, setReport] = useState<InformeCompletoPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [barsReady, setBarsReady] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    ApiClient.getInformeCompleto({ periodo: 'mes', sede: 'ambas' })
      .then((res) => {
        if (!alive) return;
        if (res.data) {
          setReport(res.data);
          requestAnimationFrame(() => setBarsReady(true));
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const dist = useMemo(() => {
    const kpis = report?.kpis || [];
    const total = Math.max(1, kpis.length);
    const optimo = kpis.filter((k) => k.estado === 'optimo').length;
    const observacion = kpis.filter((k) => k.estado === 'observacion').length;
    const alerta = kpis.filter((k) => k.estado === 'alerta').length;
    return {
      total: kpis.length,
      optimo,
      observacion,
      alerta,
      pctOptimo: (optimo / total) * 100,
      pctObservacion: (observacion / total) * 100,
      pctAlerta: (alerta / total) * 100,
    };
  }, [report]);

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 1500);
    } catch {}
  };

  return (
    <section className="bg-surface-clean-white rounded-3xl p-4 sm:p-5 border border-border-subtle shadow-soft-elevated flex flex-col gap-3.5 relative overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-dental-deep-navy to-primary" />

      {/* Cabecera estandarizada con la jerarquía visual de Inicio */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 text-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[20px]">send</span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-black uppercase tracking-wider text-primary">
                Telegram &amp; VictorIA
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-status-success">
                <span className="w-1.5 h-1.5 rounded-full bg-status-success animate-pulse" />
                Enlace Directo
              </span>
            </div>
            <h3 className="font-display font-extrabold text-sm sm:text-base text-dental-deep-navy leading-tight">
              Comandos de Telegram &amp; Termómetro Ejecutivo
            </h3>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('data')}
              className="h-8 px-2.5 rounded-xl bg-surface-subtle-ice hover:bg-surface-container text-dental-deep-navy border border-border-subtle text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
            >
              <span className="material-symbols-outlined text-[15px] text-primary">analytics</span>
              <span>Ver Informe</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('open-victoria-assistant'))}
            className="h-8 px-3 rounded-xl bg-primary text-surface-clean-white text-[11px] font-bold shadow-xs flex items-center gap-1 cursor-pointer active:scale-95 transition-transform"
          >
            <span className="material-symbols-outlined text-[15px]">smart_toy</span>
            <span>VictorIA</span>
          </button>
        </div>
      </div>

      {/* Barra Resumida Animada (Termómetro Combinado de Efectividad) */}
      <div className="rounded-2xl bg-surface-subtle-ice border border-border-subtle p-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-[10.5px] font-extrabold uppercase tracking-wide text-dental-deep-navy">
              Termómetro Combinado (30d)
            </span>
            {report && (
              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-white border border-border-subtle text-dental-deep-navy tabular-nums shadow-2xs">
                Índice: {report.scoreGlobal.puntaje}/100
              </span>
            )}
          </div>
          {loading ? (
            <span className="text-[10px] text-secondary animate-pulse">Sincronizando KPIs...</span>
          ) : report ? (
            <span className="text-[10px] font-bold text-secondary">
              {dist.optimo} Óptimos • {dist.observacion} Ajuste • {dist.alerta} Críticos
            </span>
          ) : null}
        </div>

        <div className="h-6 w-full rounded-xl bg-white overflow-hidden flex gap-1 p-0.5 border border-border-subtle shadow-inner">
          {dist.optimo > 0 && (
            <div
              className="h-full rounded-lg bg-gradient-to-r from-emerald-500 to-teal-400 transition-[width] duration-700 ease-out flex items-center justify-center overflow-hidden px-1"
              style={{ width: barsReady ? `${dist.pctOptimo}%` : '0%' }}
              title={`Óptimo: ${dist.optimo} de ${dist.total} KPIs (${Math.round(dist.pctOptimo)}%)`}
            >
              {dist.pctOptimo >= 16 && (
                <span className="text-[9.5px] font-black text-white whitespace-nowrap tabular-nums">
                  {Math.round(dist.pctOptimo)}% ({dist.optimo})
                </span>
              )}
            </div>
          )}
          {dist.observacion > 0 && (
            <div
              className="h-full rounded-lg bg-gradient-to-r from-amber-400 to-yellow-300 transition-[width] duration-700 ease-out flex items-center justify-center overflow-hidden px-1"
              style={{ width: barsReady ? `${dist.pctObservacion}%` : '0%' }}
              title={`En ajuste: ${dist.observacion} de ${dist.total} KPIs (${Math.round(dist.pctObservacion)}%)`}
            >
              {dist.pctObservacion >= 16 && (
                <span className="text-[9.5px] font-black text-slate-900 whitespace-nowrap tabular-nums">
                  {Math.round(dist.pctObservacion)}% ({dist.observacion})
                </span>
              )}
            </div>
          )}
          {dist.alerta > 0 && (
            <div
              className="h-full rounded-lg bg-gradient-to-r from-rose-500 to-pink-400 transition-[width] duration-700 ease-out flex items-center justify-center overflow-hidden px-1"
              style={{ width: barsReady ? `${dist.pctAlerta}%` : '0%' }}
              title={`Crítico: ${dist.alerta} de ${dist.total} KPIs (${Math.round(dist.pctAlerta)}%)`}
            >
              {dist.pctAlerta >= 16 && (
                <span className="text-[9.5px] font-black text-white whitespace-nowrap tabular-nums">
                  {Math.round(dist.pctAlerta)}% ({dist.alerta})
                </span>
              )}
            </div>
          )}
          {!loading && dist.total === 0 && (
            <div className="h-full w-full rounded-lg bg-surface-subtle-ice flex items-center justify-center text-[10px] text-secondary font-semibold">
              Sin KPIs cargados aún
            </div>
          )}
        </div>
      </div>

      {/* Grilla 2x3 / 3x2 de Comandos Telegram (armonizada con paleta activa) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {TELEGRAM_COMMANDS.map((item) => {
          const isCopied = copiedCmd === item.cmd;
          return (
            <button
              key={item.cmd}
              type="button"
              onClick={() => handleCopyCommand(item.cmd)}
              className="text-left p-2.5 rounded-2xl bg-surface-subtle-ice hover:bg-white border border-border-subtle hover:border-primary/40 transition-all active:scale-95 flex flex-col justify-between gap-1 cursor-pointer group"
              title={`Toca para copiar ${item.cmd}`}
            >
              <div className="flex items-center justify-between gap-1.5 w-full">
                <code className="font-mono font-black text-xs text-primary">
                  {item.cmd}
                </code>
                <span
                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${
                    isCopied
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-white text-secondary border-border-subtle'
                  }`}
                >
                  {isCopied ? '¡Copiado!' : item.badge}
                </span>
              </div>
              <span className="text-[10.5px] text-secondary leading-snug line-clamp-2">
                {item.desc}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
