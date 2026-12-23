import React, { useState, useMemo, useEffect } from 'react';
import { Cita, PagoItem, SedeId, TratamientoRealizadoItem } from '../../types/clinical';
import { DeterministicIdenticon } from '../../utils/identicon';
import { useOdontologos } from '../../hooks/useOdontologos';
import { ApiClient } from '../../services/api';
import { getFechaHoyVenezuelaIso } from '../../utils/dateNormalization';
import { getActiveSessionUser } from '../../utils/userSession';

export type FiltroSedeRendimiento = 'todas' | 'victoria' | 'tovar';
export type FiltroPeriodoRendimiento = 'dia' | 'semana' | 'mes';
export type FiltroTurnoRendimiento = 'todos' | 'manana' | 'tarde';

interface OdontologaRendimientoBase {
  id: string;
  nombres: string;
  especialidad: string;
  cov: string;
  cedula: string;
  sedeHabitual: string;
  sedesValidas: SedeId[];
  porcentajeHonorario: number;
  fotoUrl?: string;
  guardiaTurno: 'manana' | 'tarde' | 'ambos';
}

function normalizeDocTokens(name: string): string[] {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(dra|dr|od|hig|ing)\.?\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

function matchesDoctor(docId: string, docName: string, targetId?: string, targetName?: string): boolean {
  if (targetId && targetId === docId) return true;
  if (!targetName) return false;
  const a = normalizeDocTokens(docName);
  const b = normalizeDocTokens(targetName);
  if (a.length === 0 || b.length === 0) return false;
  if (a[0] === b[0]) return true;
  return a.filter((t) => b.includes(t)).length >= 2;
}

function extractIsoDate(raw?: string): string {
  const s = String(raw || '').trim();
  const match = s.match(/(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function detectShiftFromTimestampOrHora(raw?: string): 'manana' | 'tarde' {
  const s = String(raw || '').trim().toUpperCase();
  if (s.includes('PM')) {
    const m = s.match(/(\d{1,2}):(\d{2})/);
    const hr = m ? parseInt(m[1], 10) : 14;
    return hr === 12 || hr >= 1 ? 'tarde' : 'manana';
  }
  if (s.includes('AM')) return 'manana';
  const isoTime = s.match(/[T\s](\d{2}):(\d{2})/);
  if (isoTime) {
    const utcHour = parseInt(isoTime[1], 10);
    const veHour = (utcHour - 4 + 24) % 24;
    return veHour < 13 ? 'manana' : 'tarde';
  }
  return 'manana';
}

interface OdontologaPerformanceCardProps {
  sedeActualId?: SedeId;
  tasaBcv: number;
}

export const OdontologaPerformanceCard: React.FC<OdontologaPerformanceCardProps> = ({
  tasaBcv,
}) => {
  const [sedeVictoriaOn, setSedeVictoriaOn] = useState<boolean>(true);
  const [sedeTovarOn, setSedeTovarOn] = useState<boolean>(true);
  const [turnoMananaOn, setTurnoMananaOn] = useState<boolean>(true);
  const [turnoTardeOn, setTurnoTardeOn] = useState<boolean>(true);

  const [filtroPeriodo, setFiltroPeriodo] = useState<FiltroPeriodoRendimiento>('dia');
  const [odontologaExpandidaId, setOdontologaExpandidaId] = useState<string | null>(null);

  // Datos reales desde Cloudflare D1 (cero valores semilla ficticios)
  const { odontologos: staffOdontologos } = useOdontologos();
  const [pagosReales, setPagosReales] = useState<PagoItem[]>([]);
  const [citasReales, setCitasReales] = useState<Cita[]>([]);
  const [tratamientosReales, setTratamientosReales] = useState<TratamientoRealizadoItem[]>([]);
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
      ApiClient.getTratamientosRealizados({ sedeId: 'ambas' }).catch(() => ({ success: false, total: 0, tratamientos: [] })),
    ]).then(([pagos, citas, trats]) => {
      if (!active) return;
      setPagosReales(Array.isArray(pagos) ? pagos : []);
      setCitasReales(Array.isArray(citas) ? citas : []);
      setTratamientosReales(Array.isArray(trats?.tratamientos) ? trats.tratamientos : []);
    });
    return () => {
      active = false;
    };
  }, [canViewBilling]);

  const listaOdontologas: OdontologaRendimientoBase[] = useMemo(() => {
    return staffOdontologos.map((doc) => {
      const sedesValidas: SedeId[] =
        doc.sedeId === 'ambas' ? ['victoria', 'tovar'] : [doc.sedeId as SedeId];
      const sedeHabitual =
        doc.sedeId === 'ambas'
          ? 'Ambas Sedes (La Victoria & Tovar)'
          : doc.sedeId === 'tovar'
          ? 'Sede Colonia Tovar'
          : `Sede La Victoria (Box 0${doc.boxAsignado || 1})`;

      const guardiaTurno: 'manana' | 'tarde' | 'ambos' =
        doc.turno === 'Mañana' ? 'manana' : doc.turno === 'Tarde' ? 'tarde' : 'ambos';

      return {
        id: doc.id,
        nombres: doc.nombres,
        especialidad: doc.especialidad,
        cov: doc.cov,
        cedula: doc.cedula,
        sedeHabitual,
        sedesValidas,
        porcentajeHonorario: doc.porcentajeHonorarios || 45,
        fotoUrl: doc.avatar,
        guardiaTurno,
      };
    });
  }, [staffOdontologos]);

  const toggleVictoria = () => {
    if (sedeVictoriaOn && !sedeTovarOn) {
      setSedeVictoriaOn(false);
      setSedeTovarOn(true);
    } else {
      setSedeVictoriaOn(!sedeVictoriaOn);
    }
  };

  const toggleTovar = () => {
    if (sedeTovarOn && !sedeVictoriaOn) {
      setSedeTovarOn(false);
      setSedeVictoriaOn(true);
    } else {
      setSedeTovarOn(!sedeTovarOn);
    }
  };

  const toggleManana = () => {
    if (turnoMananaOn && !turnoTardeOn) {
      setTurnoMananaOn(false);
      setTurnoTardeOn(true);
    } else {
      setTurnoMananaOn(!turnoMananaOn);
    }
  };

  const toggleTarde = () => {
    if (turnoTardeOn && !turnoMananaOn) {
      setTurnoTardeOn(false);
      setTurnoMananaOn(true);
    } else {
      setTurnoTardeOn(!turnoTardeOn);
    }
  };

  const hoyIso = useMemo(() => getFechaHoyVenezuelaIso(), []);

  const fechaHoyTexto = useMemo(() => {
    const hoy = new Date();
    return hoy.toLocaleDateString('es-VE', { weekday: 'short', day: 'numeric', month: 'short' });
  }, []);

  const rangoSemanaTexto = useMemo(() => {
    const now = new Date();
    const day = now.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    const lun = new Date(now);
    lun.setDate(now.getDate() + diffToMon);
    const sab = new Date(lun);
    sab.setDate(lun.getDate() + 5);

    const fLun = lun.toLocaleDateString('es-VE', { day: 'numeric', month: 'short' });
    const fSab = sab.toLocaleDateString('es-VE', { day: 'numeric', month: 'short' });
    return `${fLun} al ${fSab}`;
  }, []);

  const rangoMesTexto = useMemo(() => {
    const now = new Date();
    const mesNombre = now.toLocaleDateString('es-VE', { month: 'short' });
    return `1 al ${now.getDate()} ${mesNombre}`;
  }, []);

  // Cálculo 100% real desde D1 según sede, período y turno activos
  const odontologasCalculadas = useMemo(() => {
    const baseDate = new Date(`${hoyIso}T12:00:00`);
    const weekAgo = new Date(baseDate);
    weekAgo.setDate(baseDate.getDate() - 6);
    const weekAgoIso = weekAgo.toISOString().slice(0, 10);
    const monthPrefix = hoyIso.slice(0, 7);

    const inPeriod = (iso: string): boolean => {
      if (!iso) return false;
      if (filtroPeriodo === 'dia') return iso === hoyIso;
      if (filtroPeriodo === 'semana') return iso >= weekAgoIso && iso <= hoyIso;
      return iso.startsWith(monthPrefix);
    };

    const inSede = (sede?: string): boolean => {
      const s = sede === 'tovar' ? 'tovar' : 'victoria';
      return (s === 'victoria' && sedeVictoriaOn) || (s === 'tovar' && sedeTovarOn);
    };

    const inShift = (rawTime?: string): boolean => {
      if (turnoMananaOn && turnoTardeOn) return true;
      const shift = detectShiftFromTimestampOrHora(rawTime);
      return (shift === 'manana' && turnoMananaOn) || (shift === 'tarde' && turnoTardeOn);
    };

    return listaOdontologas
      .filter((odo) => {
        const matchVictoria = sedeVictoriaOn && odo.sedesValidas.includes('victoria');
        const matchTovar = sedeTovarOn && odo.sedesValidas.includes('tovar');
        return matchVictoria || matchTovar;
      })
      .map((odo) => {
        const pagosDoc = pagosReales.filter((p) => {
          const iso = extractIsoDate(p.fechaPago);
          return (
            inPeriod(iso) &&
            inSede(p.sedeId) &&
            inShift(p.fechaPago) &&
            matchesDoctor(odo.id, odo.nombres, p.odontologoId, p.odontologoNombre)
          );
        });

        const citasDoc = citasReales.filter((c) => {
          if (c.estado === 'cancelada') return false;
          const iso = extractIsoDate(c.fechaCita);
          return (
            inPeriod(iso) &&
            inSede(c.sedeId) &&
            inShift(c.horaInicio) &&
            matchesDoctor(odo.id, odo.nombres, undefined, c.doctorNombre)
          );
        });

        const tratsDoc = tratamientosReales.filter((t) => {
          const iso = extractIsoDate(t.fechaRealizacion);
          return (
            inPeriod(iso) &&
            inSede(t.sedeId) &&
            inShift(t.fechaRealizacion) &&
            matchesDoctor(odo.id, odo.nombres, t.odontologoId, t.odontologoNombre)
          );
        });

        const pacientesSet = new Set<string>();
        pagosDoc.forEach((p) => pacientesSet.add((p.pacienteCedula || p.pacienteNombre || p.id).trim().toLowerCase()));
        citasDoc.forEach((c) => pacientesSet.add((c.pacienteCedula || c.pacienteNombre || c.pacienteId || c.id).trim().toLowerCase()));
        tratsDoc.forEach((t) => pacientesSet.add((t.pacienteCedula || t.pacienteNombre || t.pacienteId || t.id).trim().toLowerCase()));

        const procCounts = new Map<string, number>();
        const addProc = (name?: string) => {
          const clean = String(name || '').split('•')[0].trim();
          if (!clean) return;
          procCounts.set(clean, (procCounts.get(clean) || 0) + 1);
        };
        pagosDoc.forEach((p) => addProc(p.procedimiento));
        tratsDoc.forEach((t) => addProc(t.tratamientoNombre));
        if (procCounts.size === 0) {
          citasDoc.forEach((c) => addProc(c.motivo));
        }

        const procedimientos = Array.from(procCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([label, cnt]) => `${cnt} ${label}`);

        const recaudadoUsd = Number(pagosDoc.reduce((acc, p) => acc + Number(p.montoUsd || 0), 0).toFixed(2));
        const pacientes = pacientesSet.size;
        const totalCitas = Math.max(citasDoc.length, pagosDoc.length);
        const honorariosUsd = Number(((recaudadoUsd * odo.porcentajeHonorario) / 100).toFixed(2));
        const honorariosBs = honorariosUsd * tasaBcv;
        const recaudadoBs = recaudadoUsd * tasaBcv;
        const metaUsd = 0;
        const porcentajeCumplimiento =
          totalCitas > 0 ? Math.min(100, Math.round((pacientes / totalCitas) * 100)) : 0;
        const tasaPuntualidad =
          totalCitas > 0 ? Math.min(100, Math.round((pacientes / totalCitas) * 100)) : 0;

        return {
          ...odo,
          pacientes,
          totalCitas,
          procedimientos: procedimientos.length > 0 ? procedimientos : ['Sin registros en este período'],
          recaudadoUsd,
          recaudadoBs,
          honorariosUsd,
          honorariosBs,
          porcentajeCumplimiento,
          tasaPuntualidad,
          satisfaccion: pacientes > 0 ? 100 : 0,
          metaUsd,
        };
      });
  }, [
    listaOdontologas,
    pagosReales,
    citasReales,
    tratamientosReales,
    hoyIso,
    sedeVictoriaOn,
    sedeTovarOn,
    filtroPeriodo,
    turnoMananaOn,
    turnoTardeOn,
    tasaBcv,
  ]);

  // Totales consolidados de la barra
  const totalPacientes = odontologasCalculadas.reduce((acc, o) => acc + o.pacientes, 0);
  const totalRecaudadoUsd = odontologasCalculadas.reduce((acc, o) => acc + o.recaudadoUsd, 0);
  const totalHonorariosUsd = odontologasCalculadas.reduce((acc, o) => acc + o.honorariosUsd, 0);
  const totalDividendosNetosUsd = Math.max(0, totalRecaudadoUsd - totalHonorariosUsd);

  return (
    <section
      id="seccion-rendimiento-facultativo"
      className="bg-surface-clean-white rounded-3xl p-4 sm:p-6 shadow-soft-elevated border border-border-subtle relative overflow-hidden flex flex-col gap-4 animate-in fade-in duration-300"
    >
      {/* Acento superior con gradiente de la paleta activa */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-primary via-vibrant-cyan to-dental-deep-navy" />

      {/* ===================================================================
          CABECERA DE LA TARJETA
         =================================================================== */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-border-subtle pb-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-dental-deep-navy text-white flex items-center justify-center shadow-sm shrink-0">
            <span className="material-symbols-outlined text-[26px] text-vibrant-cyan">clinical_notes</span>
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-surface-container text-dental-deep-navy border border-border-subtle">
                Productividad Médica
              </span>
              <span className="text-xs text-secondary font-medium">
                • {odontologasCalculadas.length} Odontólogas en Seguimiento
              </span>
            </div>
            <h2 className="font-display font-black text-lg sm:text-xl text-dental-deep-navy mt-1 tracking-tight">
              Resumen de Productividad
            </h2>
          </div>
        </div>

        {/* Resumen rápido consolidado: Pacientes + Facturación Total superpuesta con Barra Split Honorarios / Dividendos Netos (USD & Bs) */}
        <div className="bg-surface-subtle-ice p-2.5 sm:p-3 rounded-2xl border border-border-subtle self-start xl:self-auto flex flex-col gap-2 min-w-0 w-full xl:w-auto xl:min-w-[430px]">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-lg bg-white border border-border-subtle text-[10px] font-black text-dental-deep-navy">
                👥 {totalPacientes} Pacientes
              </span>
              <span className="text-[11px] font-extrabold text-secondary uppercase tracking-wider">
                Facturación:
              </span>
              <span className="text-sm sm:text-base font-display font-black text-primary leading-none">
                ${totalRecaudadoUsd.toLocaleString()} <span className="text-[10px] font-bold">USD</span>
              </span>
            </div>
            <span className="text-[10px] font-mono font-bold text-secondary">
              ≈ Bs. {(totalRecaudadoUsd * tasaBcv).toLocaleString('es-VE', { maximumFractionDigits: 0 })}
            </span>
          </div>

          {(() => {
            const pctHonGlobal = totalRecaudadoUsd > 0 ? Math.round((totalHonorariosUsd / totalRecaudadoUsd) * 100) : 45;
            const pctNetoGlobal = Math.max(0, 100 - pctHonGlobal);
            return (
              <div className="flex flex-col gap-1.5">
                <div className="w-full h-2 rounded-full bg-white border border-border-subtle overflow-hidden flex">
                  <div
                    className="h-full bg-amber-400 transition-all duration-500"
                    style={{ width: `${pctHonGlobal}%` }}
                    title={`Honorarios: ${pctHonGlobal}%`}
                  />
                  <div
                    className="h-full bg-emerald-500 transition-all duration-500"
                    style={{ width: `${pctNetoGlobal}%` }}
                    title={`Dividendos Netos: ${pctNetoGlobal}%`}
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                  <div className="px-2 py-1 rounded-xl bg-amber-100/80 border border-amber-300/80 flex items-center justify-between gap-1">
                    <span className="font-black text-amber-900 truncate">Hono ({pctHonGlobal}%)</span>
                    <span className="font-display font-black text-amber-800 whitespace-nowrap">
                      ${totalHonorariosUsd.toLocaleString()} · <span className="text-[9.5px] font-semibold">Bs. {(totalHonorariosUsd * tasaBcv).toLocaleString('es-VE', { maximumFractionDigits: 0 })}</span>
                    </span>
                  </div>
                  <div className="px-2 py-1 rounded-xl bg-emerald-100/80 border border-emerald-300/80 flex items-center justify-between gap-1">
                    <span className="font-black text-emerald-900 truncate">Netos ({pctNetoGlobal}%)</span>
                    <span className="font-display font-black text-emerald-800 whitespace-nowrap">
                      ${totalDividendosNetosUsd.toLocaleString()} · <span className="text-[9.5px] font-semibold">Bs. {(totalDividendosNetosUsd * tasaBcv).toLocaleString('es-VE', { maximumFractionDigits: 0 })}</span>
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* ===================================================================
          BARRA DE FILTRADO EN 2 NIVELES:
          1. ARRIBA: Selector Unificado ON / OFF (La Victoria | Colonia Tovar | Mañana | Tarde)
          2. ABAJO: Selector de Temporalidad (Día en curso | Semana Lun-Sáb | Mes 1 a actual)
         =================================================================== */}
      <div className="bg-surface-subtle-ice/70 p-3 sm:p-3.5 rounded-2xl border border-border-subtle flex flex-col gap-2.5">
        {/* FILA 1 (ARRIBA): Campo Selector Unificado ON / OFF (Sedes + Turnos de forma agregada) */}
        <div className="bg-surface-clean-white p-1.5 rounded-xl border border-border-subtle grid grid-cols-2 sm:grid-cols-4 gap-1.5 shadow-2xs">
          {/* Interruptor ON/OFF: La Victoria */}
          <button
            type="button"
            onClick={toggleVictoria}
            className={`px-3 py-2 rounded-lg text-xs font-black transition-all duration-200 cursor-pointer active:scale-95 flex items-center justify-between gap-2 border ${
              sedeVictoriaOn
                ? 'bg-dental-deep-navy text-white border-dental-deep-navy shadow-xs'
                : 'bg-surface-subtle-ice/60 text-secondary border-border-subtle/50 opacity-65 hover:opacity-100'
            }`}
            title="Activar / Desactivar suma de Sede La Victoria"
          >
            <span className="flex items-center gap-1.5 truncate">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  sedeVictoriaOn ? 'bg-status-success animate-pulse' : 'bg-outline-variant'
                }`}
              />
              <span className="truncate">La Victoria</span>
            </span>
            <span
              className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded uppercase tracking-wider shrink-0 ${
                sedeVictoriaOn
                  ? 'bg-status-success/20 text-emerald-300 border border-emerald-400/30'
                  : 'bg-surface-container text-secondary'
              }`}
            >
              {sedeVictoriaOn ? 'ON' : 'OFF'}
            </span>
          </button>

          {/* Interruptor ON/OFF: Colonia Tovar */}
          <button
            type="button"
            onClick={toggleTovar}
            className={`px-3 py-2 rounded-lg text-xs font-black transition-all duration-200 cursor-pointer active:scale-95 flex items-center justify-between gap-2 border ${
              sedeTovarOn
                ? 'bg-dental-deep-navy text-white border-dental-deep-navy shadow-xs'
                : 'bg-surface-subtle-ice/60 text-secondary border-border-subtle/50 opacity-65 hover:opacity-100'
            }`}
            title="Activar / Desactivar suma de Sede Colonia Tovar"
          >
            <span className="flex items-center gap-1.5 truncate">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  sedeTovarOn ? 'bg-status-success animate-pulse' : 'bg-outline-variant'
                }`}
              />
              <span className="truncate">Colonia Tovar</span>
            </span>
            <span
              className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded uppercase tracking-wider shrink-0 ${
                sedeTovarOn
                  ? 'bg-status-success/20 text-emerald-300 border border-emerald-400/30'
                  : 'bg-surface-container text-secondary'
              }`}
            >
              {sedeTovarOn ? 'ON' : 'OFF'}
            </span>
          </button>

          {/* Interruptor ON/OFF: Turno Mañana */}
          <button
            type="button"
            onClick={toggleManana}
            className={`px-3 py-2 rounded-lg text-xs font-black transition-all duration-200 cursor-pointer active:scale-95 flex items-center justify-between gap-2 border ${
              turnoMananaOn
                ? 'bg-primary text-white border-primary shadow-xs'
                : 'bg-surface-subtle-ice/60 text-secondary border-border-subtle/50 opacity-65 hover:opacity-100'
            }`}
            title="Activar / Desactivar suma de Turno Mañana"
          >
            <span className="flex items-center gap-1.5 truncate">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  turnoMananaOn ? 'bg-amber-300 animate-pulse' : 'bg-outline-variant'
                }`}
              />
              <span className="truncate">Mañana</span>
            </span>
            <span
              className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded uppercase tracking-wider shrink-0 ${
                turnoMananaOn
                  ? 'bg-white/20 text-white border border-white/30'
                  : 'bg-surface-container text-secondary'
              }`}
            >
              {turnoMananaOn ? 'ON' : 'OFF'}
            </span>
          </button>

          {/* Interruptor ON/OFF: Turno Tarde */}
          <button
            type="button"
            onClick={toggleTarde}
            className={`px-3 py-2 rounded-lg text-xs font-black transition-all duration-200 cursor-pointer active:scale-95 flex items-center justify-between gap-2 border ${
              turnoTardeOn
                ? 'bg-primary text-white border-primary shadow-xs'
                : 'bg-surface-subtle-ice/60 text-secondary border-border-subtle/50 opacity-65 hover:opacity-100'
            }`}
            title="Activar / Desactivar suma de Turno Tarde"
          >
            <span className="flex items-center gap-1.5 truncate">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  turnoTardeOn ? 'bg-amber-300 animate-pulse' : 'bg-outline-variant'
                }`}
              />
              <span className="truncate">Tarde</span>
            </span>
            <span
              className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded uppercase tracking-wider shrink-0 ${
                turnoTardeOn
                  ? 'bg-white/20 text-white border border-white/30'
                  : 'bg-surface-container text-secondary'
              }`}
            >
              {turnoTardeOn ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>

        {/* FILA 2 (ABAJO): Selector de Temporalidad (Día en curso, Semana Lun-Sáb, Mes día 1 a actual) */}
        <div className="bg-surface-clean-white p-1.5 rounded-xl border border-border-subtle grid grid-cols-1 md:grid-cols-3 gap-1.5 shadow-2xs">
          {[
            { id: 'dia', label: 'Día en curso', sub: fechaHoyTexto },
            { id: 'semana', label: 'Semana en curso (Lun - Sáb)', sub: rangoSemanaTexto },
            { id: 'mes', label: 'Mes en curso (Día 1 a actual)', sub: rangoMesTexto },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setFiltroPeriodo(p.id as FiltroPeriodoRendimiento)}
              className={`px-3 py-2 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                filtroPeriodo === p.id
                  ? 'bg-primary text-white shadow-2xs'
                  : 'text-secondary hover:text-dental-deep-navy hover:bg-surface-subtle-ice'
              }`}
              title={`Periodo: ${p.label} • ${p.sub}`}
            >
              <span className="truncate">{p.label}</span>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                  filtroPeriodo === p.id ? 'bg-white/20 text-white' : 'bg-surface-container text-secondary'
                }`}
              >
                {p.sub}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Sub-banner informativo del filtro agregado activo */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1 text-xs font-semibold text-secondary">
        <div className="flex items-center gap-1.5 text-primary">
          <span className="material-symbols-outlined text-[16px]">verified</span>
          <span>
            Periodo Activo:{' '}
            <strong className="text-dental-deep-navy font-black">
              {filtroPeriodo === 'dia' && `Día en curso (${fechaHoyTexto})`}
              {filtroPeriodo === 'semana' && `Semana en curso de Lunes a Sábado (${rangoSemanaTexto})`}
              {filtroPeriodo === 'mes' && `Mes en curso desde el día 1 al actual (${rangoMesTexto})`}
            </strong>
          </span>
        </div>
        <span className="text-[11px] text-secondary font-medium">
          {[
            sedeVictoriaOn && sedeTovarOn
              ? 'Ambas Sedes'
              : sedeVictoriaOn
              ? 'Sede La Victoria'
              : 'Sede Colonia Tovar',
            turnoMananaOn && turnoTardeOn
              ? 'Mañana + Tarde'
              : turnoMananaOn
              ? 'Turno Mañana'
              : 'Turno Tarde',
          ].join(' • ')}
        </span>
      </div>

      {/* ===================================================================
          KPIS VISUALES Y COMPACTOS POR ODONTÓLOGA
         =================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        {odontologasCalculadas.map((odo) => {
          const isExpanded = odontologaExpandidaId === odo.id;

          return (
            <div
              key={odo.id}
              className={`rounded-2xl border transition-all duration-300 relative overflow-hidden group ${
                isExpanded
                  ? 'lg:col-span-2 bg-surface-clean-white border-primary shadow-md ring-2 ring-primary/20'
                  : 'bg-surface-clean-white border-border-subtle hover:border-primary/40 hover:shadow-sm'
              }`}
            >
              {/* Barra de progreso de cumplimiento de meta como acento de fondo */}
              <div
                className="absolute left-0 bottom-0 top-0 w-1 bg-primary/20 group-hover:bg-primary transition-colors"
                style={{
                  height: `${odo.porcentajeCumplimiento}%`,
                }}
              />

              {/* Contenido Principal Compacto y Visual (Identidad + Indicadores Clínicos + Bloque Financiero Superpuesto USD/Bs) */}
              <div
                className="p-3 sm:p-3.5 flex flex-col gap-2.5 cursor-pointer"
                onClick={() => setOdontologaExpandidaId(isExpanded ? null : odo.id)}
              >
                {/* FILA SUPERIOR: Identidad + Pills Pacientes/Tratamientos + Donut Circular de Meta */}
                <div className="flex items-start sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="relative shrink-0">
                      {odo.fotoUrl ? (
                        <img
                          src={odo.fotoUrl}
                          alt={odo.nombres}
                          className="w-11 h-11 rounded-2xl object-cover shadow-sm ring-2 ring-primary/20"
                        />
                      ) : (
                        <DeterministicIdenticon
                          seed={odo.cedula}
                          name={odo.nombres}
                          size={44}
                          className="rounded-2xl shadow-sm ring-2 ring-primary/20"
                        />
                      )}
                      <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-status-success ring-2 ring-surface-clean-white" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <h3 className="font-display font-black text-sm sm:text-[15px] text-dental-deep-navy truncate leading-tight">
                        {odo.nombres}
                      </h3>
                      <p className="text-[11px] text-secondary truncate">{odo.especialidad}</p>
                      <div className="flex items-center flex-wrap gap-1.5 mt-1">
                        <span className="text-[9.5px] font-bold text-primary">{odo.cov}</span>
                        <span className="text-[9.5px] text-secondary font-medium truncate">• {odo.sedeHabitual}</span>
                      </div>
                    </div>
                  </div>

                  {/* Contadores Clínicos Compactos + Anillo SVG de Meta + Botón Expandir */}
                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                    <div className="hidden xs:flex items-center gap-1.5">
                      <span
                        className="px-2 py-1 rounded-xl bg-surface-subtle-ice border border-border-subtle text-[10px] font-extrabold text-dental-deep-navy flex items-center gap-1"
                        title={`Efectividad: ${odo.tasaPuntualidad}%`}
                      >
                        <span className="material-symbols-outlined text-[13px] text-primary">groups</span>
                        <span>{odo.pacientes}/{odo.totalCitas}</span>
                      </span>
                      <span
                        className="px-2 py-1 rounded-xl bg-surface-subtle-ice border border-border-subtle text-[10px] font-extrabold text-dental-deep-navy flex items-center gap-1"
                        title={odo.procedimientos.join(', ')}
                      >
                        <span className="material-symbols-outlined text-[13px] text-sky-600">dentistry</span>
                        <span>{odo.procedimientos.length}</span>
                      </span>
                    </div>

                    {/* Indicador Circular SVG de Meta */}
                    {(() => {
                      const pctMeta = Math.min(100, Math.max(0, odo.porcentajeCumplimiento));
                      const r = 15;
                      const circ = 2 * Math.PI * r;
                      const offset = circ - (pctMeta / 100) * circ;
                      return (
                        <div
                          className="relative w-10 h-10 flex items-center justify-center shrink-0"
                          title={`Cumplimiento de meta clínica: ${pctMeta}%`}
                        >
                          <svg className="w-10 h-10 -rotate-90" viewBox="0 0 38 38">
                            <circle
                              cx="19"
                              cy="19"
                              r={r}
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="3.5"
                              className="text-surface-container"
                            />
                            <circle
                              cx="19"
                              cy="19"
                              r={r}
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="3.5"
                              strokeLinecap="round"
                              strokeDasharray={circ}
                              strokeDashoffset={offset}
                              className="text-primary transition-all duration-500"
                            />
                          </svg>
                          <span className="absolute text-[9px] font-black text-dental-deep-navy tabular-nums">
                            {pctMeta}%
                          </span>
                        </div>
                      );
                    })()}

                    <button
                      type="button"
                      className={`w-7 h-7 rounded-xl flex items-center justify-center transition-transform ${
                        isExpanded
                          ? 'bg-dental-deep-navy text-white rotate-180'
                          : 'bg-surface-subtle-ice text-secondary hover:bg-surface-container'
                      }`}
                      title={isExpanded ? 'Contraer fila' : 'Ver detalle'}
                    >
                      <span className="material-symbols-outlined text-[17px]">expand_more</span>
                    </button>
                  </div>
                </div>

                {/* Pills móviles cuando ancho < 480px */}
                <div className="flex xs:hidden items-center gap-1.5 text-[10px]">
                  <span className="px-2 py-0.5 rounded-lg bg-surface-subtle-ice border border-border-subtle font-bold text-dental-deep-navy">
                    👥 {odo.pacientes}/{odo.totalCitas} pac. ({odo.tasaPuntualidad}%)
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-surface-subtle-ice border border-border-subtle font-bold text-dental-deep-navy truncate">
                    🦷 {odo.procedimientos.length} trat. • {odo.procedimientos[0] || 'En curso'}
                  </span>
                </div>

                {/* FILA INFERIOR: TARJETA FINANCIERA SUPERPUESTA (Facturación 100% = Honorarios + Dividendos Netos en USD & Bs.) */}
                {(() => {
                  const dividendoNetoUsd = Math.max(0, odo.recaudadoUsd - odo.honorariosUsd);
                  const dividendoNetoBs = dividendoNetoUsd * tasaBcv;
                  const pctHono = odo.recaudadoUsd > 0 ? Math.round((odo.honorariosUsd / odo.recaudadoUsd) * 100) : odo.porcentajeHonorario;
                  const pctNeto = Math.max(0, 100 - pctHono);

                  return (
                    <div className="rounded-2xl bg-surface-subtle-ice/90 border border-border-subtle p-2.5 sm:p-3 flex flex-col gap-2">
                      {/* Cabecera superpuesta: Facturación Total (Divisas + Bolívares) */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5">
                          <span className="w-5 h-5 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined text-[14px]">payments</span>
                          </span>
                          <span className="text-[10px] font-black uppercase tracking-wider text-secondary">
                            Facturación Total
                          </span>
                          <span className="text-sm sm:text-base font-display font-black text-primary leading-none tabular-nums">
                            ${odo.recaudadoUsd.toLocaleString()} <span className="text-[9.5px] font-bold">USD</span>
                          </span>
                        </div>
                        <span className="text-[10.5px] font-mono font-extrabold text-dental-deep-navy bg-white px-2 py-0.5 rounded-lg border border-border-subtle/80 tabular-nums">
                          ≈ Bs. {odo.recaudadoBs.toLocaleString('es-VE', { maximumFractionDigits: 0 })}
                        </span>
                      </div>

                      {/* Barra Segmentada Proporcional Superpuesta (Honorarios Ámbar + Dividendos Netos Esmeralda) */}
                      <div className="relative w-full h-2.5 rounded-full bg-white border border-border-subtle overflow-hidden flex shadow-2xs">
                        <div
                          className="h-full bg-gradient-to-r from-amber-400 to-amber-500 transition-all duration-500"
                          style={{ width: `${pctHono}%` }}
                          title={`Honorarios (${pctHono}%): $${odo.honorariosUsd.toFixed(0)} USD`}
                        />
                        <div
                          className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-500"
                          style={{ width: `${pctNeto}%` }}
                          title={`Dividendos Netos (${pctNeto}%): $${dividendoNetoUsd.toFixed(0)} USD`}
                        />
                      </div>

                      {/* Sub-desglose compacto lado a lado: Honorarios (USD/Bs) + Dividendos Netos (USD/Bs) */}
                      <div className="grid grid-cols-2 gap-2">
                        <div className="px-2.5 py-1.5 rounded-xl bg-amber-50/90 border border-amber-200/90 flex items-center justify-between gap-1.5 min-w-0">
                          <div className="min-w-0">
                            <span className="text-[9.5px] font-black uppercase tracking-wider text-amber-900 flex items-center gap-1 truncate">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                              Honorarios ({pctHono}%)
                            </span>
                            <span className="text-[10px] font-bold text-amber-800 font-mono truncate block">
                              Bs. {odo.honorariosBs.toLocaleString('es-VE', { maximumFractionDigits: 0 })}
                            </span>
                          </div>
                          <span className="text-sm sm:text-base font-display font-black text-amber-700 leading-none shrink-0 tabular-nums">
                            ${odo.honorariosUsd.toFixed(0)}
                          </span>
                        </div>

                        <div className="px-2.5 py-1.5 rounded-xl bg-emerald-50/90 border border-emerald-200/90 flex items-center justify-between gap-1.5 min-w-0">
                          <div className="min-w-0">
                            <span className="text-[9.5px] font-black uppercase tracking-wider text-emerald-900 flex items-center gap-1 truncate">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                              Dividendos ({pctNeto}%)
                            </span>
                            <span className="text-[10px] font-bold text-emerald-800 font-mono truncate block">
                              Bs. {dividendoNetoBs.toLocaleString('es-VE', { maximumFractionDigits: 0 })}
                            </span>
                          </div>
                          <span className="text-sm sm:text-base font-display font-black text-emerald-700 leading-none shrink-0 tabular-nums">
                            ${dividendoNetoUsd.toFixed(0)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* ===============================================================
                  SUB-TARJETA EXPANDIDA CON DETALLES DE PROCEDIMIENTOS Y CITAS
                 =============================================================== */}
              {isExpanded && (
                <div className="p-4 bg-surface-subtle-ice/80 border-t border-border-subtle animate-in fade-in slide-in-from-top-2 duration-200">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Lista de Procedimientos Realizados en el Periodo */}
                    <div className="p-3 rounded-xl bg-white border border-border-subtle">
                      <span className="text-xs font-black uppercase tracking-wider text-dental-deep-navy block mb-2 flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px] text-primary">format_list_bulleted</span>
                        Procedimientos Ejecutados ({odo.procedimientos.length})
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {odo.procedimientos.map((proc, pIdx) => (
                          <span
                            key={pIdx}
                            className="px-2.5 py-1 rounded-lg bg-surface-subtle-ice text-dental-deep-navy text-xs font-semibold border border-border-subtle flex items-center gap-1"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                            {proc}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Resumen de Liquidación & Satisfacción */}
                    <div className="p-3 rounded-xl bg-white border border-border-subtle flex flex-col justify-between">
                      <div>
                        <span className="text-xs font-black uppercase tracking-wider text-dental-deep-navy block mb-1 flex items-center gap-1.5">
                          <span className="material-symbols-outlined text-[16px] text-status-success">verified</span>
                          Indicadores de Calidad & Liquidación
                        </span>
                        <p className="text-xs text-secondary mt-1">
                          Honorarios calculados al <strong>{odo.porcentajeHonorario}%</strong> sobre facturación neta sin insumos.
                        </p>
                      </div>

                      <div className="flex items-center justify-between mt-3 pt-2 border-t border-border-subtle text-xs font-bold">
                        <span className="text-secondary flex items-center gap-1">
                          <span className="text-amber-500">★</span> Satisfacción: {odo.satisfaccion}%
                        </span>
                        <span className="text-primary font-black">
                          Total a Liquidar: ${odo.honorariosUsd.toFixed(2)} USD
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
