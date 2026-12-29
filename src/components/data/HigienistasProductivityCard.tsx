import React, { useCallback, useEffect, useState } from 'react';
import { ApiClient } from '../../services/api';
import type {
  HigienistasProductividadPayload,
  HigienistaProductividadPeriodo,
  InformeSedeFiltro,
} from '../../types/clinical';

interface HigienistasProductivityCardProps {
  onNotify?: (msg: string) => void;
}

const PERIODOS: Array<{ id: HigienistaProductividadPeriodo; label: string }> = [
  { id: 'hoy', label: 'Hoy' },
  { id: 'semana', label: 'Semana' },
  { id: 'mes', label: 'Mes' },
  { id: 'todo', label: 'Todo' },
];

const SEDES: Array<{ id: InformeSedeFiltro; label: string }> = [
  { id: 'ambas', label: 'Ambas Sedes' },
  { id: 'victoria', label: 'La Victoria' },
  { id: 'tovar', label: 'Colonia Tovar' },
];

function sedeLabel(sedeId: string): string {
  if (sedeId === 'victoria') return 'La Victoria';
  if (sedeId === 'tovar') return 'Colonia Tovar';
  return 'Ambas Sedes';
}

export const HigienistasProductivityCard: React.FC<HigienistasProductivityCardProps> = ({
  onNotify,
}) => {
  const [periodo, setPeriodo] = useState<HigienistaProductividadPeriodo>('mes');
  const [sede, setSede] = useState<InformeSedeFiltro>('ambas');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<HigienistasProductividadPayload | null>(null);

  const cargar = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await ApiClient.getHigienistasProductividad({ periodo, sede });
    if (res.data) {
      setData(res.data);
    } else {
      setError(res.error || 'No se pudieron cargar las métricas de higienistas.');
    }
    setLoading(false);
  }, [periodo, sede]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const maxCobrado = Math.max(
    1,
    ...(data?.items || []).map((i) => i.cobradoUsd),
    ...(data?.items || []).map((i) => i.cobrosCount)
  );

  return (
    <section className="bg-surface-clean-white rounded-3xl p-4 sm:p-5 border border-border-subtle shadow-soft-elevated flex flex-col gap-4 relative overflow-hidden">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-teal-500 via-primary to-indigo-500" />

      {/* Encabezado y controles */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-teal-600 to-primary text-white flex items-center justify-center shrink-0 shadow-sm">
            <span className="material-symbols-outlined text-[21px]">diversity_3</span>
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-black uppercase tracking-wider text-primary block">
              Productividad de Asistencia Clínica
            </span>
            <h3 className="font-display font-black text-base text-dental-deep-navy leading-tight">
              Métricas de Higienistas &amp; Asistentes
            </h3>
            <p className="text-[11px] text-secondary truncate">
              Calculado desde los cobros y presupuestos etiquetados en Cobranza Xpress (D1 en vivo)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Selector de Sede */}
          <div className="inline-flex items-center p-0.5 rounded-xl bg-surface-subtle-ice border border-border-subtle">
            {SEDES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSede(s.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  sede === s.id
                    ? 'bg-dental-deep-navy text-white shadow-xs'
                    : 'text-secondary hover:text-dental-deep-navy'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* Selector de Período */}
          <div className="inline-flex items-center p-0.5 rounded-xl bg-surface-subtle-ice border border-border-subtle">
            {PERIODOS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriodo(p.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  periodo === p.id
                    ? 'bg-primary text-white shadow-xs'
                    : 'text-secondary hover:text-dental-deep-navy'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => {
              cargar();
              onNotify?.('Métricas de higienistas actualizadas');
            }}
            className="w-8 h-8 rounded-xl bg-surface-subtle-ice hover:bg-surface-container border border-border-subtle flex items-center justify-center text-dental-deep-navy cursor-pointer active:scale-95 transition-transform"
            title="Refrescar métricas"
          >
            <span className={`material-symbols-outlined text-[16px] ${loading ? 'animate-spin' : ''}`}>
              refresh
            </span>
          </button>
        </div>
      </div>

      {/* KPIs Resumen */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-2xl bg-surface-subtle-ice border border-border-subtle">
            <span className="text-[10px] font-bold uppercase text-secondary block">Asistentes Activas</span>
            <span className="font-display font-black text-xl text-dental-deep-navy tabular-nums mt-0.5 block">
              {data.resumen.totalHigienistas}
            </span>
            <span className="text-[10px] text-secondary">
              Con registros: {data.items.filter((i) => i.cobrosCount > 0 || i.presupuestosCount > 0).length}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-surface-subtle-ice border border-border-subtle">
            <span className="text-[10px] font-bold uppercase text-secondary block">Cobros Asistidos</span>
            <span className="font-display font-black text-xl text-primary tabular-nums mt-0.5 block">
              {data.resumen.totalCobrosAsignados}
            </span>
            <span className="text-[10px] text-secondary">
              Sin etiqueta: {data.resumen.sinAsignarCobros}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-surface-subtle-ice border border-border-subtle">
            <span className="text-[10px] font-bold uppercase text-secondary block">Monto Asistido (USD)</span>
            <span className="font-display font-black text-xl text-emerald-700 tabular-nums mt-0.5 block">
              ${data.resumen.totalCobradoUsd.toFixed(2)}
            </span>
            <span className="text-[10px] text-secondary tabular-nums">
              ≈ Bs. {data.resumen.totalCobradoBs.toLocaleString('es-VE', { maximumFractionDigits: 0 })}
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-surface-subtle-ice border border-border-subtle">
            <span className="text-[10px] font-bold uppercase text-secondary block">Cobertura de Registro</span>
            <span className="font-display font-black text-xl text-indigo-700 tabular-nums mt-0.5 block">
              {data.resumen.coberturaEtiquetadoPct.toFixed(1)}%
            </span>
            <span className="text-[10px] text-secondary">
              Del total de cobros del período
            </span>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={cargar} className="underline cursor-pointer">
            Reintentar
          </button>
        </div>
      )}

      {/* Ranking / Barras de Productividad */}
      {loading && !data ? (
        <div className="py-6 text-center text-xs text-secondary font-semibold">
          Calculando métricas de higienistas desde D1...
        </div>
      ) : data && data.items.length === 0 ? (
        <div className="p-4 rounded-2xl bg-surface-subtle-ice border border-dashed border-border-subtle text-center text-xs text-secondary">
          No hay higienistas ni asistentes registradas para este filtro de sede.
        </div>
      ) : (
        data && (
          <div className="flex flex-col gap-2.5">
            {data.items.map((item, idx) => {
              const barPct =
                item.cobradoUsd > 0
                  ? Math.max(4, Math.min(100, Math.round((item.cobradoUsd / maxCobrado) * 100)))
                  : item.cobrosCount > 0
                  ? Math.max(4, Math.min(100, Math.round((item.cobrosCount / maxCobrado) * 100)))
                  : 0;

              return (
                <div
                  key={item.id}
                  className="p-3 rounded-2xl bg-surface-subtle-ice border border-border-subtle flex flex-col gap-2 transition-colors hover:border-primary/40"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-lg bg-dental-deep-navy text-white text-[11px] font-black flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-xs text-dental-deep-navy truncate">
                            {item.nombres}
                          </span>
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-white border border-border-subtle text-secondary">
                            {sedeLabel(item.sedeId)}
                          </span>
                        </div>
                        <span className="text-[10px] text-secondary block truncate">
                          {item.cargo}
                          {item.ultimaActividad ? ` • Último: ${item.ultimaActividad.slice(0, 10)}` : ''}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 text-right">
                      <div>
                        <span className="text-[10px] text-secondary block leading-none">Cobros / Pres.</span>
                        <span className="font-mono font-bold text-xs text-dental-deep-navy tabular-nums">
                          {item.cobrosCount} / {item.presupuestosCount}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-secondary block leading-none">Asistido USD</span>
                        <span className="font-display font-black text-sm text-emerald-700 tabular-nums">
                          ${item.cobradoUsd.toFixed(2)}
                        </span>
                      </div>
                      <span className="min-w-[44px] text-center text-[10px] font-black px-1.5 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 tabular-nums">
                        {item.participacionPct.toFixed(0)}%
                      </span>
                    </div>
                  </div>

                  {/* Barra de progreso */}
                  <div className="h-2 rounded-full bg-white border border-border-subtle overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-teal-500 to-primary transition-all duration-500"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}

            {data.resumen.sinAsignarCobros > 0 && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 font-medium">
                Hay <strong>{data.resumen.sinAsignarCobros}</strong> cobro(s) ({'$'}
                {data.resumen.sinAsignarUsd.toFixed(2)} USD) en este período sin higienista/asistente asignada. Etiquétalos desde <strong>Cobranza Xpress</strong> para completar la trazabilidad.
              </p>
            )}
          </div>
        )
      )}
    </section>
  );
};
