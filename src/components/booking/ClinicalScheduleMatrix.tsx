import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  SolicitudCita,
  parseHoraToMinutes,
  formatMinutesToHora,
  calcularHoraFin,
  obtenerTratamientoTexto,
  obtenerNivelRiesgo,
  obtenerEdadPaciente,
} from './AppointmentCoordinationView';
import { SedeId } from '../../types/clinical';
import { useSede } from '../../context/SedeContext';

interface ClinicalScheduleMatrixProps {
  solicitudes: SolicitudCita[];
  todasSolicitudes?: SolicitudCita[];
  sedeSeleccionada: SedeId;
  onCambiarSede: (sede: SedeId) => void;
  turnoSeleccionado: 'manana' | 'tarde' | 'completo';
  onCambiarTurno: (turno: 'manana' | 'tarde' | 'completo') => void;
  filtroDia: 'ayer' | 'hoy' | 'manana' | 'todos';
  onSeleccionarCita: (citaId: string) => void;
  onAsignarHuecoLibre?: (box: number, hora: string) => void;
  onAsignarCitaAHora?: (citaId: string, boxNumero: number, hora: string) => void;
  onCambiarDuracionCita?: (citaId: string, nuevaDuracion: number) => void;
  onLiberarSlotCita?: (citaId: string) => void;
  onEnviarWhatsApp?: (sol: SolicitudCita) => void;
  onToggleConfirmacion?: (sol: SolicitudCita) => void;
  onVerHistoriaClinica?: (sol: SolicitudCita) => void;
  onAplicarCascadaHorarios?: (citasActualizadas: { id: string; horaTexto: string; duracionMinutos: number }[]) => void;
  onRestablecerPosicionInicial?: () => void;
}

const DURACIONES_DISPONIBLES = [15, 30, 45, 60, 90];

const HORAS_MANANA = [
  '08:00 AM',
  '08:30 AM',
  '09:00 AM',
  '09:30 AM',
  '10:00 AM',
  '10:30 AM',
  '11:00 AM',
  '11:30 AM',
  '12:00 PM',
  '12:30 PM',
];

const HORAS_TARDE = [
  '01:00 PM',
  '01:30 PM',
  '02:00 PM',
  '02:30 PM',
  '03:00 PM',
  '03:30 PM',
  '04:00 PM',
  '04:30 PM',
  '05:00 PM',
];

export const ClinicalScheduleMatrix: React.FC<ClinicalScheduleMatrixProps> = ({
  solicitudes,
  todasSolicitudes,
  sedeSeleccionada,
  onCambiarSede,
  turnoSeleccionado,
  onCambiarTurno,
  onSeleccionarCita,
  onAsignarCitaAHora,
  onCambiarDuracionCita,
  onLiberarSlotCita,
  onEnviarWhatsApp,
  onToggleConfirmacion,
  onVerHistoriaClinica,
  onRestablecerPosicionInicial,
}) => {
  const { sedesDisponibles } = useSede();

  // 1. Configuración de Bioseguridad y Almuerzo Flexible
  const [delayBioseguridad, setDelayBioseguridad] = useState<number>(10); // 5 o 10 min
  const [almuerzoInicioMinutos, setAlmuerzoInicioMinutos] = useState<number>(12 * 60 + 30); // 12:30 PM (750m)
  const duracionAlmuerzoMinutos = 30; // 30 min fijos/estimados

  // 2. Filtro de Box para La Victoria (Permite ver Box 01, Box 02 a ancho completo en móviles o ambos)
  const [filtroBoxVictoria, setFiltroBoxVictoria] = useState<'todos' | 1 | 2>(1);

  // Estado del dropdown activo para asignación de citas
  const [openAsignarSlot, setOpenAsignarSlot] = useState<{ boxNumero: number; hora: string } | null>(null);

  // Estado lúdico de Objetos Flotantes (Drag & Drop + Agarrar & Soltar en móvil)
  const [floatingCitaId, setFloatingCitaId] = useState<string | null>(null);
  const [draggedCitaId, setDraggedCitaId] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [showFloatingDock, setShowFloatingDock] = useState<boolean>(true);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.dropdown-asignar-cita-container')) {
        setOpenAsignarSlot(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const [floatingDateFilter, setFloatingDateFilter] = useState<'hoy' | 'manana' | 'semana' | 'todas'>('todas');

  // Configuración de boxes según sede (La Victoria 2 Boxes, Colonia Tovar 1 Box)
  const allBoxes = useMemo(() => {
    if (sedeSeleccionada === 'tovar') {
      return [
        {
          numero: 1,
          nombre: 'Box 01',
          pill: 'Box 01 (Integral / Urgencias)',
          especialidad: 'Atención Integral & Urgencias',
          doctorDefault: 'Dra. María Alejandra Domínguez',
        },
      ];
    }
    return [
      {
        numero: 1,
        nombre: 'Box 01',
        pill: 'Box 01 (Principal / Rx)',
        especialidad: 'Operatoria, Diagnóstico & Radiología RVG',
        doctorDefault: 'Dra. María Alejandra Domínguez',
      },
      {
        numero: 2,
        nombre: 'Box 02',
        pill: 'Box 02 (Ortodoncia & Integrada)',
        especialidad: 'Ortodoncia, Prótesis & Estética',
        doctorDefault: 'Od. Miriel Morillo / Od. Julianny Ramos',
      },
    ];
  }, [sedeSeleccionada]);

  // Boxes visibles según el filtro seleccionado
  const boxesVisibles = useMemo(() => {
    if (sedeSeleccionada === 'tovar') {
      return allBoxes;
    }
    if (filtroBoxVictoria === 1) {
      return allBoxes.filter((b) => b.numero === 1);
    }
    if (filtroBoxVictoria === 2) {
      return allBoxes.filter((b) => b.numero === 2);
    }
    return allBoxes; // 'todos'
  }, [allBoxes, sedeSeleccionada, filtroBoxVictoria]);

  // Lista de horas activas según turno (incluye dinámicamente horarios exactos generados por cascada o ajustes)
  const horasActivas = useMemo(() => {
    const baseHoras =
      turnoSeleccionado === 'manana'
        ? HORAS_MANANA
        : turnoSeleccionado === 'tarde'
        ? HORAS_TARDE
        : [...HORAS_MANANA, ...HORAS_TARDE];

    const horasSet = new Set<string>(baseHoras);

    solicitudes.forEach((s) => {
      if (!s.horaTexto || s.horaTexto === 'Por asignar') return;
      const mins = parseHoraToMinutes(s.horaTexto);
      if (turnoSeleccionado === 'manana' && mins >= 13 * 60) return;
      if (turnoSeleccionado === 'tarde' && mins < 13 * 60) return;
      horasSet.add(s.horaTexto);
    });

    return Array.from(horasSet).sort((a, b) => parseHoraToMinutes(a) - parseHoraToMinutes(b));
  }, [turnoSeleccionado, solicitudes]);

  // Citas disponibles pendientes de asignación cargadas en orden estricto de solicitud en Reserva
  const floatingDateBounds = useMemo(() => {
    const now = new Date();
    const toLocalIso = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };
    const manana = new Date(now.getTime() + 86400000);
    const semana = new Date(now.getTime() + 6 * 86400000);
    return {
      hoyIso: toLocalIso(now),
      mananaIso: toLocalIso(manana),
      semanaFinIso: toLocalIso(semana),
    };
  }, []);

  const citasDisponiblesParaAsignar = useMemo(() => {
    const listado = todasSolicitudes || solicitudes;
    const ubicadasEnMatriz = new Set(
      solicitudes
        .filter((s) => s.horaTexto && s.horaTexto !== 'Por asignar')
        .map((s) => s.id)
    );
    const sinAsignar = listado.filter((s) => {
      if ((s.estado as string) === 'cancelada' || (s.estado as string) === 'completada') return false;
      if (s.sedeId && s.sedeId !== sedeSeleccionada) return false;
      if (ubicadasEnMatriz.has(s.id) && s.horaTexto !== 'Por asignar') return false;

      if (floatingDateFilter === 'hoy') {
        return s.fechaIso === floatingDateBounds.hoyIso || s.fechaTexto === 'Hoy';
      }
      if (floatingDateFilter === 'manana') {
        return s.fechaIso === floatingDateBounds.mananaIso || s.fechaTexto === 'Mañana';
      }
      if (floatingDateFilter === 'semana') {
        return (
          !s.fechaIso ||
          (s.fechaIso >= floatingDateBounds.hoyIso && s.fechaIso <= floatingDateBounds.semanaFinIso)
        );
      }
      return true;
    });
    // Deduplicar respetando el orden cronológico de reserva
    const vistas = new Set<string>();
    return sinAsignar.filter((s) => {
      const cleanCed = (s.pacienteCedula || '').replace(/[^0-9]/g, '');
      const clave = cleanCed ? `${cleanCed}-${s.pacienteNombre}` : s.id;
      if (vistas.has(clave)) return false;
      vistas.add(clave);
      return true;
    });
  }, [todasSolicitudes, solicitudes, sedeSeleccionada, floatingDateFilter, floatingDateBounds]);

  // Manejar cambio de duración con cascada
  const handleCambiarDuracion = useCallback(
    (citaId: string, duracion: number) => {
      if (onCambiarDuracionCita) {
        onCambiarDuracionCita(citaId, duracion);
      }
    },
    [onCambiarDuracionCita]
  );

  // Cita actualmente "en la mano" (objeto flotante activo)
  const floatingCita = useMemo(() => {
    if (!floatingCitaId) return null;
    return (
      (todasSolicitudes || solicitudes).find((s) => s.id === floatingCitaId) || null
    );
  }, [floatingCitaId, todasSolicitudes, solicitudes]);

  // Soltar o asignar una cita flotante/arrastrada a un Box y Hora
  const handleDropOnCell = useCallback(
    (boxNumero: number, hora: string, explicitId?: string) => {
      const targetId = explicitId || draggedCitaId || floatingCitaId;
      setDragOverKey(null);
      setDraggedCitaId(null);
      if (!targetId || !onAsignarCitaAHora) return;
      onAsignarCitaAHora(targetId, boxNumero, hora);
      setFloatingCitaId(null);
    },
    [draggedCitaId, floatingCitaId, onAsignarCitaAHora]
  );

  // Mover un paso arriba o abajo en el horario del mismo Box (soporta horarios dinámicos fuera de grilla 30m)
  const handleMoveStep = useCallback(
    (sol: SolicitudCita, direction: -1 | 1) => {
      if (!onAsignarCitaAHora) return;
      const horasDisponibles = horasActivas.filter((h) => {
        const mins = parseHoraToMinutes(h);
        return !(mins >= almuerzoInicioMinutos && mins < almuerzoInicioMinutos + duracionAlmuerzoMinutos);
      });
      if (sol.horaTexto && sol.horaTexto !== 'Por asignar' && !horasDisponibles.includes(sol.horaTexto)) {
        horasDisponibles.push(sol.horaTexto);
        horasDisponibles.sort((a, b) => parseHoraToMinutes(a) - parseHoraToMinutes(b));
      }
      const currentIdx = horasDisponibles.indexOf(sol.horaTexto);
      if (currentIdx === -1) return;
      const nextIdx = currentIdx + direction;
      if (nextIdx < 0 || nextIdx >= horasDisponibles.length) return;
      onAsignarCitaAHora(sol.id, sol.boxSugerido || 1, horasDisponibles[nextIdx]);
    },
    [onAsignarCitaAHora, horasActivas, almuerzoInicioMinutos, duracionAlmuerzoMinutos]
  );

  return (
    <section className="bg-surface-clean-white rounded-3xl p-3 sm:p-5 shadow-soft-elevated border border-border-subtle relative overflow-hidden flex flex-col gap-3">
      {/* =========================================================================
          1. CABECERA: TÍTULO, SELECTOR DE SEDES Y CONTROLES DE BIOSEGURIDAD
         ========================================================================= */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-dental-deep-navy text-white flex items-center justify-center shrink-0 shadow-xs">
            <span className="material-symbols-outlined text-[18px] text-vibrant-cyan">view_column</span>
          </div>
          <div>
            <h2 className="font-display font-black text-sm sm:text-base text-dental-deep-navy leading-tight">
              Distribución de Sillones Clínicos
            </h2>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-[10px] font-bold text-secondary">
                {sedeSeleccionada === 'victoria' ? 'La Victoria (2 Boxes)' : 'Colonia Tovar (1 Box)'}
              </span>
              <span className="w-1 h-1 rounded-full bg-secondary/40" />
              <span className="text-[10px] font-black text-teal-700 bg-teal-50 px-1.5 py-0.2 rounded border border-teal-200">
                Limpieza: {delayBioseguridad}m
              </span>
            </div>
          </div>
        </div>

        {/* Conmutador de Sede + Botón Posición Inicial */}
        <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-auto">
          {onRestablecerPosicionInicial && (
            <button
              type="button"
              onClick={onRestablecerPosicionInicial}
              className="px-2.5 py-1.5 rounded-2xl text-[11px] font-black transition-all cursor-pointer flex items-center gap-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs active:scale-95"
              title="Enviar citas no confirmadas a la bandeja flotante para empezar desde una posición inicial limpia"
            >
              <span className="material-symbols-outlined text-[14px] text-amber-700">restart_alt</span>
              <span>Posición Inicial</span>
            </button>
          )}

          <div className="flex items-center gap-1 p-1 rounded-2xl bg-surface-subtle-ice border border-border-subtle shadow-2xs">
          <button
            type="button"
            onClick={() => onCambiarSede('victoria')}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1 ${
              sedeSeleccionada === 'victoria'
                ? 'bg-dental-deep-navy text-white shadow-xs'
                : 'text-dental-deep-navy hover:bg-white/80'
            }`}
          >
            <span className="material-symbols-outlined text-[14px] text-primary">location_on</span>
            <span>La Victoria</span>
          </button>

          <button
            type="button"
            onClick={() => onCambiarSede('tovar')}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1 ${
              sedeSeleccionada === 'tovar'
                ? 'bg-dental-deep-navy text-white shadow-xs'
                : 'text-dental-deep-navy hover:bg-white/80'
            }`}
          >
            <span className="material-symbols-outlined text-[14px] text-amber-500">terrain</span>
            <span>Colonia Tovar</span>
          </button>
          </div>
        </div>
      </div>

      {/* =========================================================================
          2. FILTRO DE BOXES PARA LA VICTORIA (RESPONSIVIDAD MÓVIL ÓPTIMA)
         ========================================================================= */}
      {sedeSeleccionada === 'victoria' && (
        <div className="flex items-center justify-between gap-2 p-1.5 rounded-2xl bg-surface-subtle-ice border border-border-subtle">
          <div className="flex items-center gap-1 text-[11px] font-black text-dental-deep-navy pl-1">
            <span className="material-symbols-outlined text-[16px] text-primary">chair</span>
            <span className="hidden xs:inline">Vista de Sillón:</span>
          </div>

          <div className="flex items-center gap-1 bg-white p-0.5 rounded-xl border border-border-subtle">
            <button
              type="button"
              onClick={() => setFiltroBoxVictoria(1)}
              className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1 ${
                filtroBoxVictoria === 1
                  ? 'bg-dental-deep-navy text-white shadow-xs'
                  : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-vibrant-cyan" />
              <span>Box 01 (Principal)</span>
            </button>

            <button
              type="button"
              onClick={() => setFiltroBoxVictoria(2)}
              className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1 ${
                filtroBoxVictoria === 2
                  ? 'bg-dental-deep-navy text-white shadow-xs'
                  : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              <span>Box 02 (Ortodoncia)</span>
            </button>

            <button
              type="button"
              onClick={() => setFiltroBoxVictoria('todos')}
              className={`px-2 py-1 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1 ${
                filtroBoxVictoria === 'todos'
                  ? 'bg-dental-deep-navy text-white shadow-xs'
                  : 'text-secondary hover:bg-surface-subtle-ice'
              }`}
              title="Comparativa de ambos sillones lado a lado"
            >
              <span className="material-symbols-outlined text-[14px]">view_column</span>
              <span className="hidden sm:inline">Ambos</span>
            </button>
          </div>
        </div>
      )}

      {/* =========================================================================
          3. BARRA DE TURNOS (MAÑANA / TARDE / DÍA COMPLETO) + AJUSTES
         ========================================================================= */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2 p-2 rounded-2xl bg-surface-subtle-ice border border-border-subtle">
        {/* Selector de Turnos */}
        <div className="flex items-center flex-wrap gap-1 p-0.5 bg-white rounded-xl border border-border-subtle self-start">
          <button
            type="button"
            onClick={() => onCambiarTurno('manana')}
            className={`px-2 py-1 text-xs font-black rounded-lg transition-all cursor-pointer flex items-center gap-1 ${
              turnoSeleccionado === 'manana'
                ? 'bg-dental-deep-navy text-white shadow-2xs'
                : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            <span className="material-symbols-outlined text-[13px]">wb_sunny</span>
            <span>Mañana (08:00 AM - 01:00 PM)</span>
          </button>

          <button
            type="button"
            onClick={() => onCambiarTurno('tarde')}
            className={`px-2 py-1 text-xs font-black rounded-lg transition-all cursor-pointer flex items-center gap-1 ${
              turnoSeleccionado === 'tarde'
                ? 'bg-dental-deep-navy text-white shadow-2xs'
                : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            <span className="material-symbols-outlined text-[13px]">wb_twilight</span>
            <span>Tarde (01:00 PM - 05:00 PM)</span>
          </button>

          <button
            type="button"
            onClick={() => onCambiarTurno('completo')}
            className={`px-2 py-1 text-xs font-black rounded-lg transition-all cursor-pointer ${
              turnoSeleccionado === 'completo'
                ? 'bg-dental-deep-navy text-white shadow-2xs'
                : 'text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            Día
          </button>
        </div>

        {/* Controles de Bioseguridad y Almuerzo Flexible */}
        <div className="flex items-center gap-2 flex-wrap text-xs">
          {/* Selector de Bioseguridad */}
          <div className="flex items-center gap-1 bg-white px-2 py-0.5 rounded-xl border border-border-subtle">
            <span className="material-symbols-outlined text-teal-600 text-[13px]">sanitizer</span>
            <span className="text-[10px] font-bold text-secondary">Bio:</span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setDelayBioseguridad(5)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-black transition-all cursor-pointer ${
                  delayBioseguridad === 5
                    ? 'bg-teal-600 text-white'
                    : 'text-secondary hover:bg-surface-subtle-ice'
                }`}
              >
                5m
              </button>
              <button
                type="button"
                onClick={() => setDelayBioseguridad(10)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-black transition-all cursor-pointer ${
                  delayBioseguridad === 10
                    ? 'bg-teal-600 text-white'
                    : 'text-secondary hover:bg-surface-subtle-ice'
                }`}
              >
                10m
              </button>
            </div>
          </div>

          {/* Selector de Almuerzo Flexible */}
          <div className="flex items-center gap-1 bg-white px-2 py-0.5 rounded-xl border border-border-subtle">
            <span className="material-symbols-outlined text-amber-600 text-[13px]">restaurant</span>
            <span className="text-[10px] font-bold text-secondary">Almuerzo:</span>
            <select
              value={almuerzoInicioMinutos}
              onChange={(e) => setAlmuerzoInicioMinutos(Number(e.target.value))}
              className="text-[10px] font-black text-dental-deep-navy bg-transparent outline-none cursor-pointer"
            >
              <option value={12 * 60}>12:00 PM</option>
              <option value={12 * 60 + 30}>12:30 PM (Habitual)</option>
              <option value={13 * 60}>01:00 PM</option>
              <option value={13 * 60 + 30}>01:30 PM</option>
            </select>
          </div>
        </div>
      </div>

      {/* =========================================================================
          4. LEYENDA VISUAL SEGÚN EL DISEÑO DEL SISTEMA
         ========================================================================= */}
      <div className="flex items-center gap-2.5 sm:gap-4 flex-wrap px-1 text-[10px] sm:text-[11px] font-black text-secondary">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-rose-500" />
          <span>Urgencia</span>
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-sky-500" />
          <span>Control / Ortod.</span>
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span>Confirmada</span>
        </span>
        <span className="flex items-center gap-1">
          <span className="w-3 h-3 rounded border border-dashed border-emerald-400 bg-emerald-50/50" />
          <span>Disponible</span>
        </span>
      </div>

      {/* =========================================================================
          4B. BANDEJA FLOTANTE LÚDICA (ARRASTRAR O TOCAR PARA SOLTAR EN SILLÓN)
         ========================================================================= */}
      <div className="rounded-2xl bg-gradient-to-r from-surface-subtle-ice via-white to-surface-subtle-ice border border-primary/25 p-2.5 flex flex-col gap-2 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-6 h-6 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[15px]">pan_tool_alt</span>
            </span>
            <div className="min-w-0">
              <span className="text-[11px] font-black text-dental-deep-navy block leading-tight truncate">
                Objetos Flotantes • Cola por Ubicar ({citasDisponiblesParaAsignar.length})
              </span>
              <span className="text-[9.5px] text-secondary block truncate">
                Arrastra o toca una tarjeta y luego pulsa un horario libre (o intercambia tarjetas)
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-white border border-border-subtle">
              {(
                [
                  { id: 'hoy', label: 'Hoy' },
                  { id: 'manana', label: 'Mañana' },
                  { id: 'semana', label: 'Semana' },
                  { id: 'todas', label: 'Todas' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFloatingDateFilter(f.id)}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                    floatingDateFilter === f.id
                      ? 'bg-dental-deep-navy text-white shadow-2xs'
                      : 'text-secondary hover:text-dental-deep-navy'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowFloatingDock((prev) => !prev)}
              className="px-2 py-1 rounded-lg bg-white border border-border-subtle text-[10px] font-bold text-dental-deep-navy shrink-0 cursor-pointer"
            >
              {showFloatingDock ? 'Ocultar' : 'Mostrar'}
            </button>
          </div>
        </div>

        {showFloatingDock && (
          citasDisponiblesParaAsignar.length === 0 ? (
            <div className="py-2.5 px-3 rounded-xl bg-white/80 border border-dashed border-border-subtle text-[11px] text-secondary text-center">
              Sin citas pendientes en este filtro ({floatingDateFilter}). Cambia el rango (<strong className="text-dental-deep-navy">Hoy / Mañana / Semana / Todas</strong>) o usa <strong className="text-dental-deep-navy">↑ ↓</strong> en la grilla.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {citasDisponiblesParaAsignar.map((c) => {
                const isFloating = floatingCitaId === c.id;
                const isUrg = c.tipo === 'urgencia';
                const isConfirmada = c.estado === 'confirmada';
                const isEnlaceEnviado = !isConfirmada && c.confirmacionPaciente === 'enlace_enviado';
                const tratamiento = obtenerTratamientoTexto(c.motivo);
                const sedeLabel = c.sedeId === 'tovar' ? 'Colonia Tovar' : 'La Victoria';
                return (
                  <div
                    key={c.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', c.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDraggedCitaId(c.id);
                      setFloatingCitaId(c.id);
                    }}
                    onDragEnd={() => {
                      setDraggedCitaId(null);
                      setDragOverKey(null);
                    }}
                    onClick={() => setFloatingCitaId((prev) => (prev === c.id ? null : c.id))}
                    className={`w-full p-3 rounded-2xl border text-left transition-all duration-200 select-none cursor-grab active:cursor-grabbing flex flex-col justify-between gap-1.5 ${
                      isFloating
                        ? 'bg-electric-blue text-white border-electric-blue shadow-lg -translate-y-0.5 ring-2 ring-electric-blue/30'
                        : isUrg
                        ? 'bg-rose-50 border-rose-300 text-rose-950 shadow-sm hover:-translate-y-0.5 hover:shadow-md'
                        : isConfirmada
                        ? 'bg-emerald-50/90 border-emerald-300 text-emerald-950 shadow-sm hover:-translate-y-0.5 hover:shadow-md'
                        : isEnlaceEnviado
                        ? 'bg-sky-50/90 border-sky-300 text-sky-950 shadow-sm hover:-translate-y-0.5 hover:shadow-md'
                        : 'bg-amber-50/85 border-amber-300 text-amber-950 shadow-sm hover:-translate-y-0.5 hover:shadow-md'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1 min-w-0">
                        <span className="material-symbols-outlined text-[14px] opacity-75 shrink-0">
                          drag_indicator
                        </span>
                        <span className="font-display font-extrabold text-xs truncate">
                          {c.pacienteNombre}
                        </span>
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[9px] font-black shrink-0 ${
                          isFloating ? 'bg-white/20 text-white' : 'bg-white/80 text-dental-deep-navy border border-black/10'
                        }`}
                      >
                        {c.duracionMinutos || 45}m
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 text-[9.5px] font-bold">
                      <span
                        className={`px-1.5 py-0.5 rounded-md inline-flex items-center gap-0.5 ${
                          isFloating
                            ? 'bg-white/20 text-white'
                            : c.sedeId === 'tovar'
                            ? 'bg-amber-200/70 text-amber-950'
                            : 'bg-teal-100 text-teal-900'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[11px]">location_on</span>
                        <span>{sedeLabel}</span>
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md ${
                          isFloating ? 'bg-white/15 text-white' : 'bg-white/75 text-slate-700'
                        }`}
                      >
                        {c.fechaIso || c.fechaTexto} • {c.horaTexto}
                      </span>
                    </div>

                    <p
                      className={`text-[10.5px] line-clamp-1 font-medium ${
                        isFloating ? 'text-white/90' : 'text-slate-700'
                      }`}
                    >
                      {tratamiento}
                    </p>

                    <div className="flex items-center justify-between gap-1 text-[9.5px] font-bold pt-0.5">
                      <span className={isFloating ? 'text-white/90' : 'text-dental-deep-navy'}>
                        {isFloating ? '👇 Toca un hueco libre' : '✋ Toca o arrastra'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md ${
                          isFloating
                            ? 'bg-white/20 text-white'
                            : isUrg
                            ? 'bg-rose-200 text-rose-900'
                            : isConfirmada
                            ? 'bg-emerald-200 text-emerald-900'
                            : isEnlaceEnviado
                            ? 'bg-sky-200 text-sky-900'
                            : 'bg-amber-200 text-amber-900'
                        }`}
                      >
                        {isUrg ? 'Urgencia' : isConfirmada ? 'Citado' : isEnlaceEnviado ? 'WhatsApp Env.' : 'Por Confirmar'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}

        {/* Pill flotante de estado cuando hay una tarjeta agarrada */}
        {floatingCita && (
          <div className="px-3 py-2 rounded-xl bg-dental-deep-navy text-white text-xs font-bold flex items-center justify-between gap-2 shadow-md">
            <span className="truncate flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[16px] text-vibrant-cyan animate-bounce">
                open_with
              </span>
              <span>
                Moviendo a <strong>{floatingCita.pacienteNombre}</strong> • Toca un horario{' '}
                <strong className="text-emerald-300">Disponible</strong> o una tarjeta para intercambiar
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setFloatingCitaId(null);
                setDraggedCitaId(null);
              }}
              className="px-2 py-0.5 rounded-lg bg-white/15 hover:bg-white/25 text-[10px] font-extrabold shrink-0 cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        )}
      </div>

      {/* =========================================================================
          5. TABLA HORARIA MATRICIAL CON INDICADOR DE HORARIO VERTICAL 90°
             (ULTRA-COMPACTA PARA MÁXIMA LEGIBILIDAD EN TELÉFONOS MÓVILES)
         ========================================================================= */}
      <div className="w-full overflow-x-hidden rounded-2xl border border-border-subtle bg-white shadow-2xs">
        <table className="w-full table-fixed border-collapse text-left">
          {/* Cabecera de la Tabla: HORA VERTICAL + Headers de Boxes */}
          <thead>
            <tr className="border-b border-border-subtle bg-surface-subtle-ice">
              {/* Columna 1: Indicador de HORA en vertical rotado a 90° (Ocupa mínimo ancho ~28px) */}
              <th className="p-1 sm:p-2 text-[9px] sm:text-[10px] font-black uppercase tracking-tighter text-secondary border-r border-border-subtle w-7 sm:w-10 text-center shrink-0">
                <span className="[writing-mode:vertical-rl] rotate-180 inline-block py-1">
                  HORA
                </span>
              </th>

              {/* Columnas de los Boxes Visibles */}
              {boxesVisibles.map((box) => (
                <th
                  key={box.numero}
                  className="p-2 sm:p-3 border-r last:border-r-0 border-border-subtle"
                >
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-1 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-dental-deep-navy text-white text-[9px] sm:text-[10px] font-black w-fit">
                        {box.pill}
                      </span>
                      {sedeSeleccionada === 'victoria' && boxesVisibles.length === 1 && (
                        <span className="text-[9px] font-black text-primary bg-primary/10 px-1.5 py-0.2 rounded">
                          Vista Completa
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] sm:text-xs font-black text-dental-deep-navy truncate leading-snug mt-0.5">
                      {box.especialidad}
                    </p>
                    <p className="text-[9px] sm:text-[10px] font-semibold text-secondary truncate">
                      {box.doctorDefault}
                    </p>
                  </div>
                </th>
              ))}
            </tr>
          </thead>

          {/* Cuerpo de la Tabla */}
          <tbody className="divide-y divide-border-subtle/70">
            {horasActivas.map((hora) => {
              const minutosHora = parseHoraToMinutes(hora);
              const isAlmuerzo =
                minutosHora >= almuerzoInicioMinutos &&
                minutosHora < almuerzoInicioMinutos + duracionAlmuerzoMinutos;

              // Franja de almuerzo
              if (isAlmuerzo && minutosHora === almuerzoInicioMinutos) {
                return (
                  <tr key={`row-almuerzo-${hora}`} className="bg-amber-50/80 border-y border-amber-300">
                    <td className="p-1 text-center border-r border-amber-200 w-7 sm:w-10 shrink-0">
                      <span className="[writing-mode:vertical-rl] rotate-180 font-mono font-black text-[9px] sm:text-[10px] text-amber-900 py-1">
                        {hora}
                      </span>
                    </td>
                    <td
                      colSpan={boxesVisibles.length}
                      className="p-2 sm:p-2.5 text-center text-amber-950 font-black text-[10px] sm:text-xs"
                    >
                      <div className="flex items-center justify-center gap-1.5">
                        <span className="material-symbols-outlined text-[15px] text-amber-700">restaurant</span>
                        <span>
                          Almuerzo & Bioseguridad ({duracionAlmuerzoMinutos}m) •{' '}
                          {formatMinutesToHora(almuerzoInicioMinutos)} a{' '}
                          {formatMinutesToHora(almuerzoInicioMinutos + duracionAlmuerzoMinutos)}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              }

              if (isAlmuerzo) {
                return null;
              }

              // Colapsar filas intermedias donde TODOS los boxes visibles están cubiertos por una cita activa en curso
              // (evita filas fantasma de "En atención" y mantiene el tablero dinámico y legible).
              const todosBoxesEnCurso =
                boxesVisibles.length > 0 &&
                boxesVisibles.every((box) => {
                  const tieneCitaAqui = solicitudes.some(
                    (s) => (s.boxSugerido || 1) === box.numero && s.horaTexto === hora
                  );
                  if (tieneCitaAqui) return false;
                  return solicitudes.some((s) => {
                    const bNum = s.boxSugerido || 1;
                    if (bNum !== box.numero || s.horaTexto === 'Por asignar') return false;
                    const start = parseHoraToMinutes(s.horaTexto);
                    const duracion = s.duracionMinutos || 30;
                    const endWithDelay = start + duracion + delayBioseguridad;
                    return start < minutosHora && minutosHora < endWithDelay;
                  });
                });

              if (todosBoxesEnCurso) {
                return null;
              }

              return (
                <tr key={`row-${hora}`} className="hover:bg-slate-50/50 transition-colors">
                  {/* Celda de Horario Vertical a 90°: Ocupa apenas 28px de ancho */}
                  <td className="p-1 text-center border-r border-border-subtle bg-surface-subtle-ice/60 align-middle w-7 sm:w-10 shrink-0">
                    <div className="flex flex-col items-center justify-center h-full py-1">
                      <span className="[writing-mode:vertical-rl] rotate-180 font-mono font-black text-[10px] sm:text-xs text-dental-deep-navy tracking-tight whitespace-nowrap select-none">
                        {hora}
                      </span>
                    </div>
                  </td>

                  {/* Celdas de los Boxes Visibles */}
                  {boxesVisibles.map((box) => {
                    const citaEnEsteSlot = solicitudes.find((s) => {
                      const bNum = s.boxSugerido || 1;
                      return bNum === box.numero && s.horaTexto === hora;
                    });

                    const citaEnCurso = !citaEnEsteSlot
                      ? solicitudes.find((s) => {
                          const bNum = s.boxSugerido || 1;
                          if (bNum !== box.numero || s.horaTexto === 'Por asignar') return false;
                          const start = parseHoraToMinutes(s.horaTexto);
                          const duracion = s.duracionMinutos || 30;
                          const endWithDelay = start + duracion + delayBioseguridad;
                          return start < minutosHora && minutosHora < endWithDelay;
                        })
                      : null;

                    return (
                      <td
                        key={`cell-${box.numero}-${hora}`}
                        className="p-1.5 sm:p-2 border-r last:border-r-0 border-border-subtle align-top"
                      >
                        {/* CASO A: Cita Asignada en este Horario */}
                        {citaEnEsteSlot ? (
                          (() => {
                            const sol = citaEnEsteSlot;
                            const isUrgencia = sol.tipo === 'urgencia';
                            const isControl = sol.tipo === 'control';
                            const isConfirmada =
                              sol.estado === 'confirmada' || sol.confirmacionPaciente === 'confirmado';
                            const isPendiente = sol.confirmacionPaciente === 'pendiente';
                            const isFloatingSelected = floatingCitaId === sol.id;
                            const cellKey = `${box.numero}-${hora}`;
                            const isDropTarget = dragOverKey === cellKey || (Boolean(floatingCitaId) && floatingCitaId !== sol.id);

                            return (
                              <div
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.setData('text/plain', sol.id);
                                  e.dataTransfer.effectAllowed = 'move';
                                  setDraggedCitaId(sol.id);
                                  setFloatingCitaId(sol.id);
                                }}
                                onDragEnd={() => {
                                  setDraggedCitaId(null);
                                  setDragOverKey(null);
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  if (dragOverKey !== cellKey) setDragOverKey(cellKey);
                                }}
                                onDragLeave={() => {
                                  if (dragOverKey === cellKey) setDragOverKey(null);
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  const dtId = e.dataTransfer.getData('text/plain');
                                  handleDropOnCell(box.numero, hora, dtId || undefined);
                                }}
                                onClick={() => {
                                  if (floatingCitaId && floatingCitaId !== sol.id) {
                                    handleDropOnCell(box.numero, hora, floatingCitaId);
                                  }
                                }}
                                className={`rounded-2xl p-2 sm:p-2.5 border transition-all duration-200 text-left flex flex-col gap-1.5 cursor-grab active:cursor-grabbing ${
                                  isFloatingSelected
                                    ? 'ring-2 ring-electric-blue shadow-xl -translate-y-0.5 scale-[1.01]'
                                    : dragOverKey === cellKey
                                    ? 'ring-2 ring-primary border-primary shadow-lg scale-[1.01]'
                                    : 'shadow-sm hover:shadow-md hover:-translate-y-0.5'
                                } ${
                                  isUrgencia
                                    ? 'bg-rose-50/95 border-rose-300 text-rose-950'
                                    : isControl
                                    ? 'bg-sky-50/95 border-sky-300 text-sky-950'
                                    : isConfirmada
                                    ? 'bg-emerald-50/95 border-emerald-300 text-emerald-950'
                                    : 'bg-amber-50/90 border-amber-300 text-amber-950'
                                }`}
                              >
                                {/* Fila 1: Grip Flotante + Badges + Reordenar ↑↓ + Duración + Liberar */}
                                <div className="flex items-center justify-between gap-1">
                                  <div className="flex items-center gap-1 min-w-0">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setFloatingCitaId((prev) => (prev === sol.id ? null : sol.id));
                                      }}
                                      className={`w-5 h-5 rounded-md flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                                        isFloatingSelected
                                          ? 'bg-electric-blue text-white'
                                          : 'bg-white/70 hover:bg-white text-secondary'
                                      }`}
                                      title="Agarrar tarjeta para mover o intercambiar"
                                    >
                                      <span className="material-symbols-outlined text-[13px]">
                                        {isFloatingSelected ? 'open_with' : 'drag_indicator'}
                                      </span>
                                    </button>
                                    <span
                                      className={`text-[8px] sm:text-[9px] font-black uppercase px-1.5 py-0.2 rounded truncate ${
                                        isUrgencia
                                          ? 'bg-rose-200 text-rose-900'
                                          : isControl
                                          ? 'bg-sky-200 text-sky-900'
                                          : isConfirmada
                                          ? 'bg-emerald-200 text-emerald-900'
                                          : 'bg-amber-200 text-amber-900'
                                      }`}
                                    >
                                      {isUrgencia ? '🚨 URGENCIA' : isControl ? 'CONTROL' : isConfirmada ? 'CONFIRMADA' : 'CITA'}
                                    </span>
                                    {isDropTarget && floatingCitaId && floatingCitaId !== sol.id && (
                                      <span className="text-[8px] font-black text-electric-blue bg-electric-blue/10 px-1 rounded hidden sm:inline">
                                        ↔ Intercambiar
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-0.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleMoveStep(sol, -1);
                                      }}
                                      className="w-5 h-5 rounded-md bg-white/70 hover:bg-white text-dental-deep-navy flex items-center justify-center cursor-pointer"
                                      title="Subir al bloque anterior"
                                    >
                                      <span className="material-symbols-outlined text-[13px]">arrow_upward</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleMoveStep(sol, 1);
                                      }}
                                      className="w-5 h-5 rounded-md bg-white/70 hover:bg-white text-dental-deep-navy flex items-center justify-center cursor-pointer"
                                      title="Bajar al bloque siguiente"
                                    >
                                      <span className="material-symbols-outlined text-[13px]">arrow_downward</span>
                                    </button>
                                    <span className="text-[9px] sm:text-[10px] font-black font-mono opacity-85 px-0.5">
                                      {sol.duracionMinutos || 30}m
                                    </span>
                                    {onLiberarSlotCita && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onLiberarSlotCita(sol.id);
                                        }}
                                        className="w-5 h-5 rounded-full hover:bg-black/10 text-secondary hover:text-rose-600 flex items-center justify-center transition-colors cursor-pointer"
                                        title="Devolver a la bandeja flotante"
                                      >
                                        <span className="material-symbols-outlined text-[12px]">close</span>
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* Fila 2: Horario Dinámico + Nombre del Paciente & Motivo */}
                                <div
                                  onClick={() => onSeleccionarCita(sol.id)}
                                  className="cursor-pointer"
                                  title="Toca para ver detalle del paciente"
                                >
                                  <div className="flex items-center gap-1.5 mb-0.5 text-[9px] sm:text-[10px] font-mono font-black text-dental-deep-navy/80">
                                    <span className="material-symbols-outlined text-[12px] text-primary">schedule</span>
                                    <span>
                                      {sol.horaTexto} – {calcularHoraFin(sol.horaTexto, sol.duracionMinutos || 30)}
                                    </span>
                                    <span className="text-[8px] sm:text-[9px] font-bold opacity-70">
                                      (+{delayBioseguridad}m bio)
                                    </span>
                                  </div>
                                  <p className="font-display font-black text-xs sm:text-sm leading-tight truncate hover:underline">
                                    {sol.pacienteNombre}
                                  </p>
                                  <p className="text-[9px] sm:text-[10px] opacity-85 truncate mt-0.5 font-medium">
                                    {sol.motivo}
                                  </p>
                                </div>

                                {/* Fila 3: Botones Rápidos de Duración con Cascada */}
                                <div className="flex items-center justify-between gap-1 pt-0.5 border-t border-black/5">
                                  <span className="text-[8px] font-black uppercase opacity-70 shrink-0">
                                    Duración:
                                  </span>
                                  <div className="flex items-center gap-0.5 flex-wrap justify-end">
                                    {DURACIONES_DISPONIBLES.map((dur) => {
                                      const isCur = (sol.duracionMinutos || 30) === dur;
                                      return (
                                        <button
                                          key={dur}
                                          type="button"
                                          onClick={() => handleCambiarDuracion(sol.id, dur)}
                                          className={`px-1 py-0.2 rounded text-[8px] sm:text-[9px] font-black transition-all cursor-pointer ${
                                            isCur
                                              ? 'bg-dental-deep-navy text-white shadow-2xs scale-105'
                                              : 'bg-white/70 hover:bg-white text-dental-deep-navy border border-black/10'
                                          }`}
                                          title={`Ajustar a ${dur} min (recalcula citas siguientes)`}
                                        >
                                          {dur}m
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>

                                {/* Fila 4: 03 BOTONES RÁPIDOS 100% RESPONSIVOS SIN TRUNCAMIENTO */}
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  {/* Botón 1: WhatsApp Directo */}
                                  <button
                                    type="button"
                                    onClick={() => onEnviarWhatsApp && onEnviarWhatsApp(sol)}
                                    className="flex-1 min-w-0 px-1 py-1 sm:px-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[8px] sm:text-[9px] transition-all flex items-center justify-center gap-0.5 shadow-2xs active:scale-95 cursor-pointer"
                                    title="Enviar horario exacto y enlace de confirmación por WhatsApp directo sin agregar a contactos"
                                  >
                                    <span className="material-symbols-outlined text-[11px] shrink-0">chat</span>
                                    <span className="truncate">WhatsApp</span>
                                  </button>

                                  {/* Botón 2: Historia Clínica en la Misma Interfaz */}
                                  <button
                                    type="button"
                                    onClick={() => onVerHistoriaClinica && onVerHistoriaClinica(sol)}
                                    className="flex-1 min-w-0 px-1 py-1 sm:px-1.5 rounded-lg bg-dental-deep-navy hover:bg-primary text-white font-black text-[8px] sm:text-[9px] transition-all flex items-center justify-center gap-0.5 shadow-2xs active:scale-95 cursor-pointer"
                                    title="Ver Historia Clínica Digital del paciente en esta misma interfaz"
                                  >
                                    <span className="material-symbols-outlined text-[11px] text-vibrant-cyan shrink-0">clinical_notes</span>
                                    <span className="truncate">Historia</span>
                                  </button>

                                  {/* Botón 3: Confirmar con Colores de Estado */}
                                  <button
                                    type="button"
                                    onClick={() => onToggleConfirmacion && onToggleConfirmacion(sol)}
                                    className={`flex-1 min-w-0 px-1 py-1 sm:px-1.5 rounded-lg font-black text-[8px] sm:text-[9px] transition-all flex items-center justify-center gap-0.5 shadow-2xs active:scale-95 cursor-pointer border ${
                                      isConfirmada
                                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200'
                                        : isPendiente
                                        ? 'bg-amber-100 text-amber-900 border-amber-300 hover:bg-amber-200'
                                        : 'bg-sky-100 text-sky-900 border-sky-300 hover:bg-sky-200'
                                    }`}
                                    title={`Estado: ${isConfirmada ? 'Confirmado' : isPendiente ? 'Pendiente' : 'Por Confirmar'}. Toca para alternar.`}
                                  >
                                    <span className="material-symbols-outlined text-[11px] shrink-0">
                                      {isConfirmada ? 'check_circle' : isPendiente ? 'hourglass_empty' : 'send'}
                                    </span>
                                    <span className="truncate">
                                      {isConfirmada ? 'Conf.' : isPendiente ? 'Pend.' : 'Por C.'}
                                    </span>
                                  </button>
                                </div>
                              </div>
                            );
                          })()
                        ) : citaEnCurso ? (
                          /* CASO B: Cita en Curso */
                          <div className="p-1.5 rounded-xl bg-surface-subtle-ice border border-border-subtle/80 flex flex-col gap-0.5 text-[9px] text-secondary">
                            <div className="flex items-center gap-1 font-bold text-dental-deep-navy truncate">
                              <span className="material-symbols-outlined text-[13px] text-primary">schedule</span>
                              <span className="truncate">En atención: {citaEnCurso.pacienteNombre}</span>
                            </div>
                            <span className="text-[8px] font-mono text-secondary">
                              Hasta {calcularHoraFin(citaEnCurso.horaTexto, citaEnCurso.duracionMinutos)} (+{delayBioseguridad}m bio)
                            </span>
                          </div>
                        ) : (
                          /* CASO C: Disponible con Drop Flotante (Drag & Tap) + Selector Clásico */
                          (() => {
                            const cellKey = `${box.numero}-${hora}`;
                            const isDragHover = dragOverKey === cellKey;
                            const isReadyToDrop = Boolean(floatingCitaId);

                            return (
                              <div
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  if (dragOverKey !== cellKey) setDragOverKey(cellKey);
                                }}
                                onDragLeave={() => {
                                  if (dragOverKey === cellKey) setDragOverKey(null);
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  const dtId = e.dataTransfer.getData('text/plain');
                                  handleDropOnCell(box.numero, hora, dtId || undefined);
                                }}
                                className={`p-1.5 sm:p-2 rounded-2xl border border-dashed transition-all flex flex-col gap-1 text-left relative dropdown-asignar-cita-container ${
                                  isDragHover
                                    ? 'border-electric-blue bg-electric-blue/10 ring-2 ring-electric-blue/30 scale-[1.01]'
                                    : isReadyToDrop
                                    ? 'border-emerald-500 bg-emerald-50/70 hover:bg-emerald-100/70 shadow-xs'
                                    : 'border-emerald-300/80 bg-emerald-50/20 hover:bg-emerald-50/50'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <span className="text-[10px] sm:text-xs font-black text-emerald-800 flex items-center gap-1">
                                    <span className="material-symbols-outlined text-[13px] text-emerald-600">
                                      {isReadyToDrop ? 'place_item' : 'add_circle'}
                                    </span>
                                    <span>{isReadyToDrop ? 'Soltar aquí' : 'Disponible'}</span>
                                  </span>
                                  <span className="text-[9px] font-mono text-emerald-700 font-bold">{hora}</span>
                                </div>

                                {isReadyToDrop && floatingCita ? (
                                  <button
                                    type="button"
                                    onClick={() => handleDropOnCell(box.numero, hora, floatingCita.id)}
                                    className="w-full text-[10px] font-black py-1.5 px-2 rounded-xl bg-electric-blue text-white shadow-sm flex items-center justify-center gap-1 cursor-pointer active:scale-95 transition-all"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">download</span>
                                    <span className="truncate">
                                      Ubicar a {floatingCita.pacienteNombre.split(' ')[0]} ({hora})
                                    </span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenAsignarSlot((prev) =>
                                        prev?.boxNumero === box.numero && prev?.hora === hora
                                          ? null
                                          : { boxNumero: box.numero, hora }
                                      );
                                    }}
                                    className="w-full text-[9px] sm:text-[10px] font-bold py-1 px-1.5 rounded-lg bg-white border border-emerald-300 hover:border-emerald-500 text-dental-deep-navy flex items-center justify-between gap-1 cursor-pointer transition-all shadow-2xs active:scale-98"
                                  >
                                    <span className="truncate flex items-center gap-1">
                                      <span className="text-emerald-700 font-bold">➕ Asignar Cita a las {hora}...</span>
                                    </span>
                                    <span className="material-symbols-outlined text-[14px] text-secondary shrink-0">
                                      {openAsignarSlot?.boxNumero === box.numero && openAsignarSlot?.hora === hora
                                        ? 'expand_less'
                                        : 'expand_more'}
                                    </span>
                                  </button>
                                )}

                            {/* Dropdown Flotante con 2 Líneas Estructuradas: 
                                Línea 1: Tratamiento y Duración en NEGRITAS 
                                Línea 2: Nombre del paciente, edad y nivel de riesgo */}
                            {openAsignarSlot?.boxNumero === box.numero && openAsignarSlot?.hora === hora && (
                              <div className="absolute left-0 sm:left-auto sm:right-0 lg:left-0 top-full mt-1.5 z-50 w-72 sm:w-80 max-w-[calc(100vw-3rem)] bg-white rounded-2xl shadow-xl border border-border-subtle p-2 max-h-64 overflow-y-auto scrollbar-thin animate-in fade-in zoom-in-95 duration-150 divide-y divide-border-subtle/50">
                                <div className="px-2 py-1 text-[9px] font-black uppercase tracking-wider text-secondary flex items-center justify-between bg-surface-subtle-ice rounded-lg mb-1.5">
                                  <span>Solicitudes de Reserva ({citasDisponiblesParaAsignar.length})</span>
                                  <span className="text-[8.5px] font-bold text-primary">Orden cronológico</span>
                                </div>

                                {citasDisponiblesParaAsignar.length === 0 ? (
                                  <div className="p-3 text-center text-xs text-secondary italic">
                                    No hay citas pendientes de asignación
                                  </div>
                                ) : (
                                  citasDisponiblesParaAsignar.map((c) => {
                                    const tratamiento = obtenerTratamientoTexto(c.motivo);
                                    const duracion = c.duracionMinutos || 45;
                                    const edad = obtenerEdadPaciente(c);
                                    const riesgo = obtenerNivelRiesgo(c);

                                    return (
                                      <button
                                        key={c.id}
                                        type="button"
                                        onClick={() => {
                                          if (onAsignarCitaAHora) {
                                            onAsignarCitaAHora(c.id, box.numero, hora);
                                          }
                                          setOpenAsignarSlot(null);
                                        }}
                                        className="w-full text-left p-2 rounded-xl hover:bg-emerald-50/70 active:bg-emerald-100 transition-colors cursor-pointer group flex flex-col gap-0.5"
                                      >
                                        {/* 1ra Línea: Tratamiento y Duración en NEGRITAS */}
                                        <div className="flex items-center justify-between gap-1.5">
                                          <span className="font-display font-extrabold text-xs text-dental-deep-navy group-hover:text-primary transition-colors truncate">
                                            {tratamiento}
                                          </span>
                                          <span className="font-mono font-black text-[10px] text-primary shrink-0 bg-primary/10 px-1.5 py-0.2 rounded-md">
                                            {duracion}m
                                          </span>
                                        </div>

                                        {/* 2da Línea: Nombre del paciente, edad y nivel de riesgo */}
                                        <div className="flex items-center gap-1.5 text-[10px] text-secondary flex-wrap">
                                          <span className="font-semibold text-dental-deep-navy/90">{c.pacienteNombre}</span>
                                          <span>•</span>
                                          <span>{edad} años</span>
                                          <span>•</span>
                                          <span
                                            className={`px-1.5 py-0.2 rounded font-black text-[8.5px] uppercase tracking-wider border ${
                                              riesgo === 'Alto'
                                                ? 'bg-rose-100 text-rose-800 border-rose-300/70'
                                                : riesgo === 'Moderado'
                                                ? 'bg-amber-100 text-amber-800 border-amber-300/70'
                                                : 'bg-emerald-100 text-emerald-800 border-emerald-300/70'
                                            }`}
                                          >
                                            Riesgo {riesgo}
                                          </span>
                                        </div>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            )}
                              </div>
                            );
                          })()
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};
