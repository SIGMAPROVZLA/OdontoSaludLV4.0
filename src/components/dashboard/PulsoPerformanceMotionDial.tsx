import React, { useEffect, useMemo, useState } from 'react';
import { useOdontologos } from '../../hooks/useOdontologos';
import { useSede } from '../../context/SedeContext';
import { ApiClient } from '../../services/api';
import { Cita, PagoItem } from '../../types/clinical';
import { getActiveSessionUser } from '../../utils/userSession';

interface OdontologaRankingItem {
  id: string;
  rank: number;
  nombreCorto: string;
  nombreCompleto: string;
  especialidad: string;
  sedeTexto: string;
  pacientes: number;
  barClass: string;
  badgeClass: string;
}

interface PulsoPerformanceMotionDialProps {
  tasaBcv?: number;
  onOpenPerformance?: () => void;
}

function normalizeNameTokens(name: string): string[] {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(dra|dr|od|hig|ing)\.?\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

function doctorMatches(docId: string, docName: string, targetId?: string, targetName?: string): boolean {
  if (targetId && targetId === docId) return true;
  if (!targetName) return false;
  const a = normalizeNameTokens(docName);
  const b = normalizeNameTokens(targetName);
  if (a.length === 0 || b.length === 0) return false;
  if (a[0] === b[0]) return true;
  return a.filter((t) => b.includes(t)).length >= 2;
}

export const PulsoPerformanceMotionDial: React.FC<PulsoPerformanceMotionDialProps> = ({
  onOpenPerformance,
}) => {
  useSede();
  const { odontologos: staffOdontologos } = useOdontologos();
  const [pagosReales, setPagosReales] = useState<PagoItem[]>([]);
  const [citasReales, setCitasReales] = useState<Cita[]>([]);
  const activeUser = getActiveSessionUser();
  const canViewBilling = Boolean(
    activeUser &&
      (activeUser.rol === 'superadmin' ||
        activeUser.rol === 'directora_clinica' ||
        activeUser.rol === 'recepcion' ||
        activeUser.permisosModulos?.includes('cobros'))
  );

  useEffect(() => {
    let active = true;
    Promise.all([
      canViewBilling ? ApiClient.getPagos('ambas', 500).catch(() => []) : Promise.resolve([]),
      ApiClient.getCitas('ambas', 'all').catch(() => []),
    ]).then(([pagos, citas]) => {
      if (!active) return;
      setPagosReales(Array.isArray(pagos) ? pagos : []);
      setCitasReales(Array.isArray(citas) ? citas : []);
    });
    return () => {
      active = false;
    };
  }, [canViewBilling]);

  // Ranking 100% real calculado desde pagos y citas registradas en D1
  const rankingOdontologos: OdontologaRankingItem[] = useMemo(() => {
    const rankStyles = [
      { barClass: 'from-primary to-dental-deep-navy', badgeClass: 'bg-amber-400/25 text-amber-900 border-amber-400/60' },
      { barClass: 'from-sky-500 to-sky-700', badgeClass: 'bg-slate-200 text-slate-800 border-slate-300' },
      { barClass: 'from-emerald-500 to-emerald-700', badgeClass: 'bg-orange-100 text-orange-900 border-orange-300' },
      { barClass: 'from-secondary to-primary', badgeClass: 'bg-surface-container text-dental-deep-navy border-border-subtle' },
      { barClass: 'from-indigo-500 to-purple-600', badgeClass: 'bg-purple-100 text-purple-900 border-purple-300' },
    ];

    return staffOdontologos
      .map((doc, idx) => {
        const sinPrefijo = doc.nombres.replace(/^(Dra\.|Dr\.|Od\.)\s*/i, '').trim();
        const palabras = sinPrefijo.split(/\s+/);
        const primerNombre = palabras[0] || '';
        const primerApellido = palabras.length > 2 ? palabras[palabras.length - 1] : palabras[1] || '';
        const nombreCorto = `Dra. ${primerNombre} ${primerApellido}`.trim();

        const pacientesUnicos = new Set<string>();
        pagosReales.forEach((p) => {
          if (doctorMatches(doc.id, doc.nombres, p.odontologoId, p.odontologoNombre)) {
            const key = (p.pacienteCedula || p.pacienteNombre || p.id).trim().toLowerCase();
            if (key) pacientesUnicos.add(key);
          }
        });
        citasReales.forEach((c) => {
          if (c.estado !== 'cancelada' && doctorMatches(doc.id, doc.nombres, undefined, c.doctorNombre)) {
            const key = (c.pacienteCedula || c.pacienteNombre || c.pacienteId || c.id).trim().toLowerCase();
            if (key) pacientesUnicos.add(key);
          }
        });

        const style = rankStyles[idx % rankStyles.length];
        const sedeTexto =
          doc.sedeId === 'ambas'
            ? 'Multisede'
            : doc.sedeId === 'tovar'
            ? 'Colonia Tovar'
            : 'La Victoria';

        return {
          id: doc.id,
          rank: idx + 1,
          nombreCorto,
          nombreCompleto: doc.nombres,
          especialidad: (doc.especialidad || '').split('•')[0].trim(),
          sedeTexto,
          pacientes: pacientesUnicos.size,
          barClass: style.barClass,
          badgeClass: style.badgeClass,
        };
      })
      .sort((a, b) => b.pacientes - a.pacientes)
      .map((item, index) => ({
        ...item,
        rank: index + 1,
      }));
  }, [staffOdontologos, pagosReales, citasReales]);

  const maxPacientes = Math.max(...rankingOdontologos.map((o) => o.pacientes), 1);
  const totalPacientes = rankingOdontologos.reduce((acc, o) => acc + o.pacientes, 0);

  return (
    <div
      onClick={onOpenPerformance}
      className="bg-surface-clean-white rounded-2xl p-3 sm:p-3.5 shadow-sm border border-border-subtle hover:border-primary/50 transition-all cursor-pointer group"
      title="Toca para ir al Resumen de Productividad"
    >
      <div className="flex items-center justify-between gap-2 mb-2.5 pb-2 border-b border-border-subtle/50">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-surface-container-low text-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[17px]">leaderboard</span>
          </span>
          <div className="min-w-0">
            <h3 className="font-display font-extrabold text-xs sm:text-sm text-dental-deep-navy truncate leading-tight">
              Ranking de Pacientes por Odontólogo
            </h3>
            <span className="text-[10px] text-secondary font-medium block truncate">
              {canViewBilling ? 'Datos reales en D1' : 'Vista Clínica (sin montos)'} • {rankingOdontologos.length} Odontólogas en Ranking
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="px-2 py-0.5 rounded-full bg-surface-subtle-ice border border-border-subtle text-[10px] font-black text-dental-deep-navy">
            {totalPacientes} pac. reales
          </span>
          <span className="material-symbols-outlined text-[15px] text-secondary group-hover:text-primary group-hover:translate-x-0.5 transition-all">
            arrow_downward
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
        {rankingOdontologos.map((item) => {
          const widthPct = totalPacientes > 0 ? Math.round((item.pacientes / maxPacientes) * 100) : 0;
          const sharePct = totalPacientes > 0 ? Math.round((item.pacientes / totalPacientes) * 100) : 0;

          return (
            <div
              key={item.id}
              className="flex items-center gap-2.5 py-1 px-2 rounded-xl bg-surface-subtle-ice/60 hover:bg-surface-container/40 border border-border-subtle/40 transition-colors"
            >
              <span
                className={`w-6 h-6 rounded-lg text-[10px] font-black flex items-center justify-center shrink-0 border ${item.badgeClass}`}
              >
                {item.rank}°
              </span>

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-bold text-xs text-dental-deep-navy truncate">
                      {item.nombreCorto}
                    </span>
                    <span className="text-[10px] text-secondary hidden md:inline truncate">
                      • {item.especialidad} ({item.sedeTexto})
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="font-display font-black text-xs text-dental-deep-navy">
                      {item.pacientes} pac.
                    </span>
                    <span className="text-[9px] font-bold text-secondary">
                      ({sharePct}%)
                    </span>
                  </div>
                </div>

                <div className="w-full h-2 rounded-full bg-white border border-border-subtle/50 overflow-hidden">
                  <div
                    className={`h-full rounded-full bg-gradient-to-r ${item.barClass} transition-all duration-500`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
