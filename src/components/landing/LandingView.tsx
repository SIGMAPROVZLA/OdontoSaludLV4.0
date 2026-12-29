import React, { useEffect, useMemo, useState } from 'react';
import { ApiClient } from '../../services/api';
import { useSede } from '../../context/SedeContext';
import {
  DIAS_SEMANA_CLINICOS,
  INITIAL_ODONTOLOGOS,
  LOCAL_STORAGE_ODONTOLOGOS_KEY,
  normalizarListaOdontologos,
} from '../../hooks/useOdontologos';
import { OdontologoItem, SedeId, TratamientoItem } from '../../types/clinical';
import {
  buildAppLoginHref,
  buildLandingBookingHref,
  resolveGoogleMapsEmbedUrl,
  resolveGoogleMapsExternalUrl,
} from '../../utils/publicPortalUrl';

// Respaldo sincronizado exactamente con la tabla catalogo_tratamientos de Data (app.odontosaludlv.com)
const FALLBACK_TRATAMIENTOS: TratamientoItem[] = [
  {
    id: 'trat-1',
    codigo: 'OD-101',
    nombre: 'Evaluación Integral & Diagnóstico Digital',
    categoria: 'Diagnóstico & RX',
    descripcion: 'Inspección FDI de 5 caras, odontograma digital y plan de atención personalizado.',
    duracionMinutos: 45,
    costoUsd: 25,
    costoInsumosUsd: 4,
    requiereRx: false,
    activo: true,
  },
  {
    id: 'trat-2',
    codigo: 'PR-102',
    nombre: 'Profilaxis Ultrasónica & Pulido Coronario',
    categoria: 'Prevención & Profilaxis',
    descripcion: 'Destartraje ultrasónico completo, eliminación de cálculo y aplicación de flúor.',
    duracionMinutos: 40,
    costoUsd: 35,
    costoInsumosUsd: 6,
    requiereRx: false,
    activo: true,
  },
  {
    id: 'trat-3',
    codigo: 'OP-201',
    nombre: 'Restauración Estética en Resina Nanohíbrida (Simple)',
    categoria: 'Operatoria & Estética',
    descripcion: 'Obturación adhesiva fotocurada 3M Z350 XT en 1 superficie.',
    duracionMinutos: 45,
    costoUsd: 40,
    costoInsumosUsd: 9,
    requiereRx: false,
    activo: true,
  },
  {
    id: 'trat-4',
    codigo: 'OP-202',
    nombre: 'Restauración Compuesta Compleja (2 o más caras)',
    categoria: 'Operatoria & Estética',
    descripcion: 'Reconstrucción anatómica mesio-ocluso-distal con aislamiento absoluto.',
    duracionMinutos: 60,
    costoUsd: 55,
    costoInsumosUsd: 13,
    requiereRx: false,
    activo: true,
  },
  {
    id: 'trat-5',
    codigo: 'EN-301',
    nombre: 'Endodoncia Birradicular / Multirradicular (Molar)',
    categoria: 'Endodoncia',
    descripcion: 'Instrumentación rotatoria, irrigación ultrasónica y obturación termoplástica.',
    duracionMinutos: 75,
    costoUsd: 160,
    costoInsumosUsd: 38,
    requiereRx: false,
    activo: true,
  },
  {
    id: 'trat-6',
    codigo: 'OR-401',
    nombre: 'Control Mensual de Ortodoncia (Brackets MBT / Autoligado)',
    categoria: 'Ortodoncia',
    descripcion: 'Cambio de arcos NiTi, ligaduras, cadenas elásticas y ajuste oclusal.',
    duracionMinutos: 30,
    costoUsd: 40,
    costoInsumosUsd: 7,
    requiereRx: false,
    activo: true,
  },
  {
    id: 'trat-7',
    codigo: 'CI-501',
    nombre: 'Exodoncia Quirúrgica / Tercer Molar Impactado',
    categoria: 'Cirugía & Exodoncia',
    descripcion: 'Cirugía menor con osteotomía, odontosección y sutura reabsorbible.',
    duracionMinutos: 60,
    costoUsd: 120,
    costoInsumosUsd: 25,
    requiereRx: false,
    activo: true,
  },
];

const RESENAS_VERIFICADAS = [
  {
    id: 'rev-1',
    autor: 'Laura M.',
    sede: 'La Victoria',
    cita: 'Excelente atención, la doctora es muy profesional y explica todo con detalle. Me sentí muy segura.',
  },
  {
    id: 'rev-2',
    autor: 'Carlos T.',
    sede: 'La Victoria',
    cita: 'El mejor diseño de sonrisa. Las instalaciones son impecables y el trato humano es incomparable.',
  },
  {
    id: 'rev-3',
    autor: 'Ana S.',
    sede: 'Colonia Tovar',
    cita: 'Llevé a mi hijo para su primera consulta y la paciencia de la Dra. María fue increíble. Totalmente recomendada.',
  },
];

const FAQ_ITEMS = [
  {
    q: '¿Cómo funciona la atención bajo cita previa?',
    a: 'Trabajamos con agenda programada por sillón clínico para evitar largas esperas y garantizar puntualidad. Si necesitas reprogramar o cancelar, agradecemos avisar con al menos 24 horas de anticipación.',
  },
  {
    q: '¿Qué necesito para registrarme por primera vez en línea?',
    a: 'Solo tu número de cédula, nombre completo, teléfono WhatsApp y fecha de nacimiento. Al reservar en citas.odontosaludlv.com recibirás un pase digital con código QR para agilizar tu ingreso en recepción.',
  },
  {
    q: '¿Atienden niños (Odontopediatría) y urgencias dentales?',
    a: 'Sí. Atendemos a niños desde sus primeros años con enfoque preventivo amigable, además de contar con cupos prioritarios para urgencias de dolor agudo o inflamación.',
  },
  {
    q: '¿Qué métodos de pago aceptan en ambas sedes?',
    a: 'Aceptamos Divisas en efectivo (USD/EUR), Pago Móvil, Transferencias Bancarias, Punto de Venta, Binance, Zinli, Wally y Kontigo.',
  },
];

function sanitizarTextoPublico(texto: string): string {
  return String(texto || '')
    .replace(/\b(y\s+)?(radiolog[íi]a|radiovisiograf[íi]a|radiograf[íi]a(\s+periapical)?)\s*(rvg)?(\s*2\.0)?/gi, '')
    .replace(/\s*&?\s*(cirug[íi]a\s*)?\brvg\b(\s*2\.0)?/gi, '')
    .replace(/\brx\b/gi, '')
    .replace(/\s*\/\s*(?=[),.]|$)/g, '')
    .replace(/\(\s*\/\s*/g, '(')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,)])/g, '$1')
    .replace(/[&•/]\s*$/g, '')
    .trim();
}

function sanitizarCategoriaPublica(cat: string): string {
  return cat === 'Diagnóstico & RX' ? 'Evaluación & Diagnóstico' : cat;
}

function formatPhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('58')) return digits;
  if (digits.startsWith('0')) return `58${digits.slice(1)}`;
  return digits || '584128365687';
}

function getInitials(nombre: string): string {
  const parts = nombre
    .replace(/^dra?\.\s*/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || 'OD';
}

function getTreatmentQuerySlug(nombre: string): string {
  const lower = nombre.toLowerCase();
  if (lower.includes('evaluación') || lower.includes('diagnóstico')) return 'evaluacion';
  if (lower.includes('profilaxis') || lower.includes('limpieza')) return 'limpieza';
  if (lower.includes('urgencia') || lower.includes('dolor')) return 'urgencia';
  if (lower.includes('ortodoncia')) return 'ortodoncia';
  if (lower.includes('endodoncia')) return 'endodoncia';
  if (lower.includes('resina') || lower.includes('estética')) return 'estetica';
  return nombre;
}

function resolveDoctorAvatar(doc: OdontologoItem, broken: boolean): string | null {
  if (!broken && doc.avatar && doc.avatar.trim()) {
    const raw = doc.avatar.trim();
    if (raw.startsWith('/api/')) {
      const apiBase = ((import.meta as any).env?.VITE_API_BASE_URL || '').trim().replace(/\/api\/?$/, '');
      return apiBase ? `${apiBase}${raw}` : raw;
    }
    return raw;
  }
  const lower = (doc.nombres || '').toLowerCase();
  if (lower.includes('maría') || lower.includes('maria') || lower.includes('domínguez')) {
    return '/brand/dra-maria-alejandra-cover.jpg';
  }
  return null;
}

function loadLocalDataTratamientos(): TratamientoItem[] {
  try {
    const saved = localStorage.getItem('odontosalud_data_tratamientos');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((t: TratamientoItem) => t.activo !== false);
      }
    }
  } catch {}
  return FALLBACK_TRATAMIENTOS;
}

function loadLocalDataOdontologos(): OdontologoItem[] {
  try {
    const saved = localStorage.getItem(LOCAL_STORAGE_ODONTOLOGOS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return normalizarListaOdontologos(parsed);
      }
    }
  } catch {}
  return normalizarListaOdontologos(INITIAL_ODONTOLOGOS);
}

export const LandingView: React.FC = () => {
  const { sedesDisponibles, sedeId, cambiarSede, recargarConfigSedes } = useSede();

  const [sedeActivaLanding, setSedeActivaLanding] = useState<SedeId>(sedeId || 'victoria');
  const [odontologos, setOdontologos] = useState<OdontologoItem[]>(loadLocalDataOdontologos);
  const [tratamientos, setTratamientos] = useState<TratamientoItem[]>(loadLocalDataTratamientos);
  const [categoriaFiltro, setCategoriaFiltro] = useState<string>('Todas');
  const [expandedTratIds, setExpandedTratIds] = useState<Record<string, boolean>>({});
  const [faqAbierta, setFaqAbierta] = useState<number | null>(0);
  const [menuMovilAbierto, setMenuMovilAbierto] = useState<boolean>(false);
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({});
  const [mapaInteractivoActivo, setMapaInteractivoActivo] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;
    const syncFromApi = () => {
      ApiClient.getPublicBookingCatalog().then((catalog) => {
        if (!mounted || !catalog) return;
        if (catalog.odontologos && catalog.odontologos.length > 0) {
          const localDocs = loadLocalDataOdontologos();
          const localAvatarMap = new Map(
            localDocs.filter((d) => d.avatar).map((d) => [d.id, d.avatar!])
          );
          const merged = normalizarListaOdontologos(
            catalog.odontologos.map((d) => ({
              ...d,
              avatar: d.avatar || localAvatarMap.get(d.id),
            }))
          );
          setOdontologos(merged);
          try {
            localStorage.setItem(LOCAL_STORAGE_ODONTOLOGOS_KEY, JSON.stringify(merged));
          } catch (_) {}
        }
        if (catalog.tratamientos && catalog.tratamientos.length > 0) {
          setTratamientos(catalog.tratamientos.filter((t) => t.activo !== false));
        }
      });
    };

    syncFromApi();
    recargarConfigSedes();

    // Telemetría anónima de visita + Google Core Web Vitals (LCP / CLS) sin PII
    let sentBeacon = false;
    let lcpMs: number | undefined;
    let clsVal = 0;
    let lcpObs: PerformanceObserver | undefined;
    let clsObs: PerformanceObserver | undefined;
    const sendVisit = () => {
      if (sentBeacon) return;
      sentBeacon = true;
      ApiClient.trackPublicMetric({ event: 'landing_view', lcpMs, cls: clsVal });
      lcpObs?.disconnect();
      clsObs?.disconnect();
    };
    try {
      if (typeof PerformanceObserver !== 'undefined') {
        lcpObs = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) lcpMs = Math.round(last.startTime);
        });
        lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });

        clsObs = new PerformanceObserver((list) => {
          for (const e of list.getEntries() as Array<PerformanceEntry & { value?: number; hadRecentInput?: boolean }>) {
            if (!e.hadRecentInput && typeof e.value === 'number') clsVal += e.value;
          }
        });
        clsObs.observe({ type: 'layout-shift', buffered: true });
      }
    } catch {}
    const timer = window.setTimeout(sendVisit, 2200);
    window.addEventListener('pagehide', sendVisit, { once: true });

    const onDataUpdated = () => {
      setOdontologos(loadLocalDataOdontologos());
      setTratamientos(loadLocalDataTratamientos());
      recargarConfigSedes();
    };
    window.addEventListener('odontosalud_data_updated', onDataUpdated);
    window.addEventListener('storage', onDataUpdated);
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', sendVisit);
      lcpObs?.disconnect();
      clsObs?.disconnect();
      window.removeEventListener('odontosalud_data_updated', onDataUpdated);
      window.removeEventListener('storage', onDataUpdated);
    };
  }, [recargarConfigSedes]);

  const sedeVictoria = sedesDisponibles.victoria;
  const sedeTovar = sedesDisponibles.tovar;
  const sedeSeleccionada = sedeActivaLanding === 'tovar' ? sedeTovar : sedeVictoria;

  const categorias = useMemo(() => {
    const uniq = Array.from(
      new Set(tratamientos.map((t) => sanitizarCategoriaPublica(t.categoria)).filter(Boolean))
    );
    return ['Todas', ...uniq];
  }, [tratamientos]);

  const tratamientosVisibles = useMemo(() => {
    if (categoriaFiltro === 'Todas') return tratamientos;
    return tratamientos.filter(
      (t) => sanitizarCategoriaPublica(t.categoria) === categoriaFiltro
    );
  }, [tratamientos, categoriaFiltro]);

  const todosExpandidos =
    tratamientosVisibles.length > 0 &&
    tratamientosVisibles.every((t) => Boolean(expandedTratIds[t.id]));

  const toggleTratamientoCard = (id: string) => {
    setExpandedTratIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleExpandirTodos = () => {
    if (todosExpandidos) {
      setExpandedTratIds({});
    } else {
      const next: Record<string, boolean> = {};
      tratamientosVisibles.forEach((t) => {
        next[t.id] = true;
      });
      setExpandedTratIds(next);
    }
  };

  const handleSelectSede = (id: SedeId) => {
    setSedeActivaLanding(id);
    cambiarSede(id);
  };

  const whatsappUrl = `https://wa.me/${formatPhoneDigits(
    sedeSeleccionada.whatsapp || sedeSeleccionada.telefono
  )}?text=${encodeURIComponent(
    `¡Hola OdontoSalud (${sedeSeleccionada.nombre})! Vengo desde la web oficial y deseo orientación directa o consultar disponibilidad en esta sede.`
  )}`;

  const bookingUrlPrincipal = buildLandingBookingHref({
    sede: sedeActivaLanding,
    src: 'landing',
  });

  const mapsExternalUrl = resolveGoogleMapsExternalUrl(sedeSeleccionada);
  const mapsEmbedUrl = resolveGoogleMapsEmbedUrl(sedeSeleccionada);
  const victoriaMapsUrl = resolveGoogleMapsExternalUrl(sedeVictoria);
  const tovarMapsUrl = resolveGoogleMapsExternalUrl(sedeTovar);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] font-sans antialiased">
      {/* Skip link accesible (WCAG 2.4.1) */}
      <a
        href="#landing-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-[#0F172A] focus:text-white focus:font-bold focus:text-xs focus:shadow-lg"
      >
        Saltar al contenido principal
      </a>

      {/* =====================================================================
          HEADER PÚBLICO GLASSMORPHIC CON SELECTOR DE SEDE Y CTA ÚNICO
         ===================================================================== */}
      <header className="sticky top-0 z-40 bg-white/88 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-3">
          <a
            href="#top"
            className="flex items-center gap-2.5 min-w-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700 rounded-xl"
          >
            <img
              src="/brand/logo-odontosalud-vertical.png"
              alt="OdontoSalud La Victoria y Colonia Tovar"
              width={44}
              height={44}
              className="w-10 h-10 sm:w-11 sm:h-11 object-contain shrink-0"
            />
            <div className="min-w-0">
              <span className="font-display font-extrabold text-sm sm:text-base tracking-tight text-[#0F172A] block truncate">
                OdontoSalud
              </span>
              <span className="text-[10px] sm:text-[11px] font-semibold text-teal-800 block truncate">
                La Victoria • Colonia Tovar
              </span>
            </div>
          </a>

          <nav aria-label="Navegación principal" className="hidden lg:flex items-center gap-6 text-xs font-bold text-slate-700">
            <a href="#especialidades" className="hover:text-teal-800 transition-colors py-1">
              Tratamientos
            </a>
            <a href="#equipo" className="hover:text-teal-800 transition-colors py-1">
              Especialistas
            </a>
            <a href="#sedes" className="hover:text-teal-800 transition-colors py-1">
              Sedes &amp; Horarios
            </a>
            <a href="#testimonios" className="hover:text-teal-800 transition-colors py-1">
              Pacientes
            </a>
            <a href="#preguntas" className="hover:text-teal-800 transition-colors py-1">
              Preguntas
            </a>
          </nav>

          <div className="flex items-center gap-2">
            {/* Selector compacto de sede en header */}
            <div className="hidden sm:inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200/80 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => handleSelectSede('victoria')}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  sedeActivaLanding === 'victoria'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                La Victoria
              </button>
              <button
                type="button"
                onClick={() => handleSelectSede('tovar')}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  sedeActivaLanding === 'tovar'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                Colonia Tovar
              </button>
            </div>

            <a
              href={bookingUrlPrincipal}
              className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs shadow-sm transition-transform active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                calendar_month
              </span>
              <span>Agendar Cita</span>
            </a>

            <button
              type="button"
              onClick={() => setMenuMovilAbierto((prev) => !prev)}
              aria-expanded={menuMovilAbierto}
              aria-controls="landing-mobile-nav"
              aria-label="Abrir menú de navegación"
              className="lg:hidden w-10 h-10 rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                {menuMovilAbierto ? 'close' : 'menu'}
              </span>
            </button>
          </div>
        </div>

        {menuMovilAbierto && (
          <nav
            id="landing-mobile-nav"
            aria-label="Navegación móvil"
            className="lg:hidden border-t border-slate-200 bg-white px-4 py-3 flex flex-col gap-2 text-xs font-bold text-slate-700"
          >
            <div className="grid grid-cols-2 gap-2 pb-2 border-b border-slate-100">
              <button
                type="button"
                onClick={() => handleSelectSede('victoria')}
                className={`py-2 rounded-xl border text-center cursor-pointer ${
                  sedeActivaLanding === 'victoria'
                    ? 'bg-teal-50 border-teal-600 text-teal-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                Sede La Victoria
              </button>
              <button
                type="button"
                onClick={() => handleSelectSede('tovar')}
                className={`py-2 rounded-xl border text-center cursor-pointer ${
                  sedeActivaLanding === 'tovar'
                    ? 'bg-teal-50 border-teal-600 text-teal-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                Sede Colonia Tovar
              </button>
            </div>
            <a href="#especialidades" onClick={() => setMenuMovilAbierto(false)} className="py-1.5 hover:text-teal-800">
              Tratamientos y Tarifas Referenciales
            </a>
            <a href="#equipo" onClick={() => setMenuMovilAbierto(false)} className="py-1.5 hover:text-teal-800">
              Equipo Odontológico y Horarios
            </a>
            <a href="#sedes" onClick={() => setMenuMovilAbierto(false)} className="py-1.5 hover:text-teal-800">
              Sedes, Horarios &amp; Mapas
            </a>
            <a href="#preguntas" onClick={() => setMenuMovilAbierto(false)} className="py-1.5 hover:text-teal-800">
              Preguntas Frecuentes
            </a>
          </nav>
        )}
      </header>

      <main id="top">
        {/* ===================================================================
            HERO EDITORIAL CON CONTENIDO RENOVADO Y FOTO PRINCIPAL
           =================================================================== */}
        <section className="relative overflow-hidden bg-gradient-to-br from-white via-[#F0FDFA] to-[#ECFEFF] border-b border-slate-200/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-7 flex flex-col gap-5">
              <div className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-full bg-teal-900/5 border border-teal-700/20 text-teal-900 text-xs font-extrabold">
                <span className="w-2 h-2 rounded-full bg-emerald-600 motion-safe:animate-pulse" aria-hidden="true" />
                <span>Odontología Digital • Historia Clínica FDI &amp; Pase QR</span>
              </div>

              <h1
                id="landing-main"
                tabIndex={-1}
                className="font-display font-extrabold text-[#0F172A] tracking-tight leading-[1.08] focus:outline-none"
                style={{ fontSize: 'clamp(2rem, 1.35rem + 2.6vw, 3.5rem)' }}
              >
                Cuidado dental moderno con calidez humana y atención personalizada.
              </h1>

              <p className="text-sm sm:text-base text-slate-700 leading-relaxed max-w-2xl">
                En <strong className="text-[#0F172A]">La Victoria</strong> y{' '}
                <strong className="text-[#0F172A]">Colonia Tovar</strong> cuidamos la salud y estética de tu sonrisa con un equipo multidisciplinario liderado por la{' '}
                <strong className="text-teal-900">Dra. María Alejandra Domínguez</strong> (UNERG 2012). Agenda tu consulta en línea sin llamadas ni filas de espera.
              </p>

              {/* Botones de Acción Principales */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={bookingUrlPrincipal}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-sm shadow-lg shadow-teal-900/15 motion-safe:transition-transform motion-safe:hover:-translate-y-0.5 active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    event_available
                  </span>
                  <span>Agendar Cita Online</span>
                </a>

                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-white hover:bg-slate-50 text-[#0F172A] border border-slate-300 font-bold text-sm shadow-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700"
                >
                  <span className="material-symbols-outlined text-[19px] text-emerald-700" aria-hidden="true">
                    chat
                  </span>
                  <span>Chatea con nosotros</span>
                </a>
              </div>

              {/* Métricas Clínicas Reales (Sin Tasa BCV) */}
              <dl className="grid grid-cols-3 gap-3 sm:gap-5 pt-4 border-t border-slate-200/80 max-w-xl">
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Sedes Activas</dt>
                  <dd className="font-display font-extrabold text-lg sm:text-xl text-[#0F172A] mt-0.5">
                    2 Clínicas
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Staff Clínico</dt>
                  <dd className="font-display font-extrabold text-lg sm:text-xl text-[#0F172A] mt-0.5">
                    {odontologos.length} Especialistas
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Trayectoria</dt>
                  <dd className="font-display font-extrabold text-lg sm:text-xl text-teal-800 mt-0.5">
                    +12 Años
                  </dd>
                </div>
              </dl>
            </div>

            {/* Tarjeta Visual Hero de la Directora Clínica (LCP Optimizado) */}
            <div className="lg:col-span-5">
              <div className="relative rounded-3xl overflow-hidden bg-white border border-slate-200/90 shadow-xl p-3">
                <div className="relative aspect-[4/4.3] w-full rounded-2xl overflow-hidden bg-slate-100">
                  <img
                    src="/brand/dra-maria-alejandra-cover.jpg"
                    alt="Dra. María Alejandra Domínguez, Directora Clínica de OdontoSalud en consultorio dental"
                    width={512}
                    height={512}
                    loading="eager"
                    decoding="async"
                    {...({ fetchpriority: 'high' } as Record<string, string>)}
                    className="w-full h-full object-cover object-top"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-transparent p-4 sm:p-5 text-white">
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-300/40 text-emerald-100 text-[10px] font-extrabold uppercase tracking-wider mb-1.5">
                      Fundadora &amp; Directora Clínica
                    </span>
                    <p className="font-display font-extrabold text-base sm:text-lg leading-tight">
                      Dra. María Alejandra Domínguez
                    </p>
                    <p className="text-xs text-slate-200 mt-0.5">
                      C.O.V. 24.891 • Egresada UNERG 2012 • Odontología Integral &amp; Estética
                    </p>
                  </div>
                </div>

                {/* Franja informativa en vivo de la sede seleccionada */}
                <div className="mt-3 px-2 py-1.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                      Horario {sedeSeleccionada.ciudad}
                    </span>
                    <span className="font-bold text-[#0F172A] truncate block">
                      {sedeSeleccionada.diasAtencion} • {sedeSeleccionada.horarioApertura} – {sedeSeleccionada.horarioCierre}
                    </span>
                  </div>
                  <span className="shrink-0 px-2.5 py-1 rounded-xl bg-teal-50 text-teal-900 font-extrabold text-[11px] border border-teal-200">
                    {sedeSeleccionada.totalBoxes} {sedeSeleccionada.totalBoxes > 1 ? 'Boxes' : 'Box'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================
            PILARES DE ATENCIÓN CLÍNICA (SIN RX RVG)
           =================================================================== */}
        <section className="bg-white border-b border-slate-200/80 py-8">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-teal-700 text-white flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[22px]" aria-hidden="true">clinical_notes</span>
              </div>
              <div>
                <h2 className="font-display font-bold text-sm text-[#0F172A]">Historia Clínica &amp; Odontograma FDI</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Diagnóstico dental detallado pieza por pieza y plan de tratamiento transparente desde tu primera evaluación.
                </p>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-[#0F172A] text-white flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[22px]" aria-hidden="true">qr_code_2</span>
              </div>
              <div>
                <h2 className="font-display font-bold text-sm text-[#0F172A]">Check-in Digital con Código QR</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Al agendar en{' '}
                  <span className="font-mono text-teal-800 font-semibold">citas.odontosaludlv.com</span> recibes tu pase QR directo para recepción.
                </p>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[22px]" aria-hidden="true">payments</span>
              </div>
              <div>
                <h2 className="font-display font-bold text-sm text-[#0F172A]">Múltiples Métodos de Pago</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Efectivo USD/EUR, Pago Móvil, Transferencias Bancarias, Punto de Venta, Binance, Zinli, Wally y Kontigo.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================
            TRATAMIENTOS DESPLEGABLES SINCRONIZADOS CON DATA DE APP
           =================================================================== */}
        <section id="especialidades" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-wider text-teal-800 block mb-1">
                Catálogo Oficial de Servicios
              </span>
              <h2
                className="font-display font-extrabold text-[#0F172A] tracking-tight"
                style={{ fontSize: 'clamp(1.5rem, 1.15rem + 1.4vw, 2.25rem)' }}
              >
                Tratamientos y tarifas referenciales
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                Toca cualquier procedimiento para ver detalles clínicos, duración y reservar tu turno directo.
              </p>
            </div>

            <button
              type="button"
              onClick={toggleExpandirTodos}
              className="self-start md:self-auto px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[16px] text-teal-700" aria-hidden="true">
                {todosExpandidos ? 'unfold_less' : 'unfold_more'}
              </span>
              <span>{todosExpandidos ? 'Contraer todos' : 'Desplegar todos'}</span>
            </button>
          </div>

          {/* Filtros por categoría */}
          <div className="flex flex-wrap gap-1.5 mb-6" role="group" aria-label="Filtrar tratamientos por categoría">
            {categorias.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoriaFiltro(cat)}
                aria-pressed={categoriaFiltro === cat}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  categoriaFiltro === cat
                    ? 'bg-[#0F172A] text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Grilla compacta desplegable (items-start evita estirar tarjetas vecinas) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-start">
            {tratamientosVisibles.map((t) => {
              const nombreLimpio = sanitizarTextoPublico(t.nombre);
              const descLimpia = sanitizarTextoPublico(t.descripcion);
              const categoriaLimpia = sanitizarCategoriaPublica(t.categoria);
              const isOpen = Boolean(expandedTratIds[t.id]);
              const tratHref = buildLandingBookingHref({
                sede: sedeActivaLanding,
                trat: getTreatmentQuerySlug(nombreLimpio),
                src: 'landing',
              });

              return (
                <article
                  key={t.id}
                  className={`rounded-2xl border bg-white motion-safe:transition-all motion-safe:duration-200 ${
                    isOpen
                      ? 'border-teal-500/70 shadow-md ring-2 ring-teal-500/10'
                      : 'border-slate-200/90 shadow-2xs hover:border-teal-300'
                  }`}
                >
                  <h3>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={`trat-panel-${t.id}`}
                      onClick={() => toggleTratamientoCard(t.id)}
                      className="w-full p-4 sm:p-5 text-left flex items-center justify-between gap-3 cursor-pointer rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-900 font-extrabold text-[10px] border border-teal-200/70">
                            {categoriaLimpia}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                            {t.duracionMinutos} min
                          </span>
                        </div>
                        <span className="font-display font-bold text-sm sm:text-base text-[#0F172A] block leading-snug">
                          {nombreLimpio}
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="text-right">
                          <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500 block">
                            Ref.
                          </span>
                          <span className="font-display font-extrabold text-sm sm:text-base text-teal-800 tabular-nums">
                            ${Number(t.costoUsd || 0).toFixed(0)} USD
                          </span>
                        </div>
                        <span
                          className={`w-8 h-8 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700 motion-safe:transition-transform motion-safe:duration-200 ${
                            isOpen ? 'rotate-180 bg-teal-50 text-teal-800' : ''
                          }`}
                          aria-hidden="true"
                        >
                          <span className="material-symbols-outlined text-[19px]">expand_more</span>
                        </span>
                      </div>
                    </button>
                  </h3>

                  {isOpen && (
                    <div
                      id={`trat-panel-${t.id}`}
                      className="px-4 sm:px-5 pb-4 sm:pb-5 pt-2 border-t border-slate-100 flex flex-col gap-3"
                    >
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        {descLimpia || 'Evaluación y procedimiento odontológico realizado bajo protocolo clínico.'}
                      </p>
                      <div className="flex items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] font-medium text-slate-500">
                          Código clínico: <strong className="text-slate-700 font-mono">{t.codigo}</strong>
                        </span>
                        <a
                          href={tratHref}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs shadow-xs motion-safe:transition-transform active:scale-95"
                        >
                          <span>Reservar este servicio</span>
                          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                            arrow_forward
                          </span>
                        </a>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>

        {/* ===================================================================
            EQUIPO ODONTOLÓGICO Y HORARIOS VISUALES CON FOTOS DE #DATA
           =================================================================== */}
        <section id="equipo" className="bg-white border-y border-slate-200/80 py-12 sm:py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-8">
              <span className="text-xs font-extrabold uppercase tracking-wider text-teal-800 block mb-1">
                Nuestro Equipo Médico
              </span>
              <h2
                className="font-display font-extrabold text-[#0F172A] tracking-tight"
                style={{ fontSize: 'clamp(1.5rem, 1.15rem + 1.4vw, 2.25rem)' }}
              >
                Especialistas y horarios semanales por sede
              </h2>
              <p className="text-sm text-slate-600 mt-2">
                Disponibilidad y fotografías sincronizadas directamente con el directorio clínico activo.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              {odontologos.map((doc) => {
                const avatarUrl = resolveDoctorAvatar(doc, Boolean(brokenAvatars[doc.id]));
                const docSedeTarget: SedeId =
                  doc.sedeId === 'tovar'
                    ? 'tovar'
                    : doc.sedeId === 'victoria'
                    ? 'victoria'
                    : sedeActivaLanding;
                const docBookingHref = buildLandingBookingHref({
                  sede: docSedeTarget,
                  doc: doc.id,
                  src: 'landing',
                });
                const activeVic = new Set(doc.diasVictoria || []);
                const activeTov = new Set(doc.diasTovar || []);
                const resolveHorasTurno = (sede: typeof sedeVictoria) => {
                  if (doc.turno === 'Mañana') return sede.turnoManana || `${sede.horarioApertura} - 12:00`;
                  if (doc.turno === 'Tarde') return sede.turnoTarde || `13:00 - ${sede.horarioCierre}`;
                  return `${sede.horarioApertura} - ${sede.horarioCierre}`;
                };
                const horarioVictoria = resolveHorasTurno(sedeVictoria);
                const horarioTovar = resolveHorasTurno(sedeTovar);

                return (
                  <article
                    key={doc.id}
                    className="group rounded-3xl border border-slate-200/90 bg-gradient-to-b from-white to-[#F8FAFC] p-5 flex flex-col justify-between gap-4 shadow-xs motion-safe:transition-all motion-safe:duration-300 motion-safe:hover:-translate-y-1 motion-safe:hover:shadow-lg motion-safe:hover:border-teal-300"
                  >
                    <div className="space-y-4">
                      {/* Cabecera Visual con Foto de #Data y Aro Animado */}
                      <div className="flex items-center gap-3.5">
                        <div className="relative shrink-0">
                          <div className="w-16 h-16 rounded-2xl overflow-hidden border-2 border-emerald-500/60 bg-teal-900 text-white shadow-sm ring-4 ring-emerald-500/10 motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105">
                            {avatarUrl ? (
                              <img
                                src={avatarUrl}
                                alt={`Fotografía de ${doc.nombres}`}
                                width={64}
                                height={64}
                                loading="lazy"
                                onError={() =>
                                  setBrokenAvatars((prev) => ({ ...prev, [doc.id]: true }))
                                }
                                className="w-full h-full object-cover object-top"
                              />
                            ) : (
                              <div
                                aria-hidden="true"
                                className="w-full h-full font-display font-extrabold text-lg flex items-center justify-center"
                              >
                                {getInitials(doc.nombres)}
                              </div>
                            )}
                          </div>
                          <span
                            title="Agenda activa"
                            className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-white motion-safe:animate-pulse"
                            aria-hidden="true"
                          />
                        </div>

                        <div className="min-w-0">
                          <h3 className="font-display font-bold text-sm text-[#0F172A] leading-snug">
                            {doc.nombres}
                          </h3>
                          <p className="text-[11px] font-bold text-teal-800 mt-0.5">{doc.cov}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold">
                              Turno {doc.turno || 'Completo'}
                            </span>
                            {doc.estado === 'en_guardia' && (
                              <span className="inline-block px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                Previa cita
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700 font-medium leading-snug line-clamp-2 min-h-[2.2rem]">
                        {sanitizarTextoPublico(doc.especialidad)}
                      </p>

                      {/* Matriz Visual Compacta de Horarios Semanales */}
                      <div className="space-y-2 pt-1">
                        {activeVic.size > 0 && (
                          <div className="bg-white rounded-2xl p-2.5 border border-slate-200/80">
                            <div className="flex items-center justify-between text-[10px] font-extrabold text-teal-900 mb-1">
                              <span>La Victoria</span>
                              <span className="text-teal-700 tabular-nums">{horarioVictoria}</span>
                            </div>
                            <div className="grid grid-cols-6 gap-1">
                              {DIAS_SEMANA_CLINICOS.map((dia) => {
                                const on = activeVic.has(dia);
                                return (
                                  <span
                                    key={`vic-${doc.id}-${dia}`}
                                    title={`${dia}: ${on ? horarioVictoria : 'No atiende en La Victoria'}`}
                                    className={`py-1 rounded-md text-center text-[9px] font-extrabold motion-safe:transition-transform motion-safe:duration-200 ${
                                      on
                                        ? 'bg-teal-700 text-white shadow-2xs motion-safe:group-hover:scale-[1.03]'
                                        : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    {dia}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {activeTov.size > 0 && (
                          <div className="bg-white rounded-2xl p-2.5 border border-slate-200/80">
                            <div className="flex items-center justify-between text-[10px] font-extrabold text-emerald-900 mb-1">
                              <span>Colonia Tovar</span>
                              <span className="text-emerald-700 tabular-nums">{horarioTovar}</span>
                            </div>
                            <div className="grid grid-cols-6 gap-1">
                              {DIAS_SEMANA_CLINICOS.map((dia) => {
                                const on = activeTov.has(dia);
                                return (
                                  <span
                                    key={`tov-${doc.id}-${dia}`}
                                    title={`${dia}: ${on ? horarioTovar : 'No atiende en Colonia Tovar'}`}
                                    className={`py-1 rounded-md text-center text-[9px] font-extrabold motion-safe:transition-transform motion-safe:duration-200 ${
                                      on
                                        ? 'bg-emerald-700 text-white shadow-2xs motion-safe:group-hover:scale-[1.03]'
                                        : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    {dia}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <a
                      href={docBookingHref}
                      className="w-full py-2.5 px-3 rounded-xl bg-white group-hover:bg-teal-700 text-[#0F172A] group-hover:text-white border border-slate-300 group-hover:border-teal-700 font-bold text-xs text-center transition-colors inline-flex items-center justify-center gap-1.5"
                    >
                      <span>Agendar Cita</span>
                      <span
                        className="material-symbols-outlined text-[15px] motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5"
                        aria-hidden="true"
                      >
                        arrow_forward
                      </span>
                    </a>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* ===================================================================
            SEDES, BOXES CLÍNICOS, EXTERIOR Y MAPA INTERACTIVO
           =================================================================== */}
        <section id="sedes" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-wider text-teal-800 block mb-1">
                Ubicaciones &amp; Sedes Clínicas
              </span>
              <h2
                className="font-display font-extrabold text-[#0F172A] tracking-tight"
                style={{ fontSize: 'clamp(1.5rem, 1.15rem + 1.4vw, 2.25rem)' }}
              >
                Visítanos en La Victoria o la Colonia Tovar
              </h2>
            </div>

            <div className="inline-flex bg-white p-1 rounded-2xl border border-slate-200 shadow-2xs self-start">
              <button
                type="button"
                onClick={() => handleSelectSede('victoria')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  sedeActivaLanding === 'victoria'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Sede La Victoria
              </button>
              <button
                type="button"
                onClick={() => handleSelectSede('tovar')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  sedeActivaLanding === 'tovar'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Sede Colonia Tovar
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Ficha Detallada de la Sede (sin menciones Rx/RVG) */}
            <div className="lg:col-span-5 bg-white rounded-3xl p-6 border border-slate-200 shadow-xs flex flex-col justify-between gap-5">
              <div className="space-y-4">
                <div>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-teal-800 block">
                    {sedeSeleccionada.estadoVzla}
                  </span>
                  <h3 className="font-display font-extrabold text-xl text-[#0F172A] mt-0.5">
                    {sedeSeleccionada.nombre}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    {sanitizarTextoPublico(sedeSeleccionada.subtitulo)}
                  </p>
                </div>

                <div className="space-y-2.5 text-xs text-slate-700 pt-2 border-t border-slate-100">
                  <p className="flex items-start gap-2">
                    <span className="material-symbols-outlined text-[18px] text-teal-700 shrink-0" aria-hidden="true">
                      location_on
                    </span>
                    <span>{sedeSeleccionada.direccion}</span>
                  </p>
                  <p className="flex items-start gap-2">
                    <span className="material-symbols-outlined text-[18px] text-teal-700 shrink-0" aria-hidden="true">
                      schedule
                    </span>
                    <span>
                      <strong className="text-[#0F172A]">{sedeSeleccionada.diasAtencion}:</strong> Mañana{' '}
                      {sedeSeleccionada.turnoManana} · Tarde {sedeSeleccionada.turnoTarde}
                    </span>
                  </p>
                  <p className="flex items-start gap-2">
                    <span className="material-symbols-outlined text-[18px] text-teal-700 shrink-0" aria-hidden="true">
                      call
                    </span>
                    <span>
                      Tel: {sedeSeleccionada.telefono} · WhatsApp: {sedeSeleccionada.whatsapp}
                    </span>
                  </p>
                </div>

                <div className="space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                    Unidades Clínicas Habilitadas
                  </span>
                  {(sedeSeleccionada.boxes || []).map((box) => (
                    <div
                      key={box.numero}
                      className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs"
                    >
                      <p className="font-bold text-[#0F172A]">{sanitizarTextoPublico(box.nombre)}</p>
                      <p className="text-slate-600 mt-0.5">{sanitizarTextoPublico(box.especialidad)}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <a
                  href={bookingUrlPrincipal}
                  className="py-3 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs text-center transition-colors"
                >
                  Agendar en {sedeSeleccionada.ciudad}
                </a>
                <a
                  href={mapsExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-3 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0F172A] font-bold text-xs text-center transition-colors"
                >
                  Abrir en Google Maps
                </a>
              </div>
            </div>

            {/* Exterior + Mapa */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-5 rounded-3xl overflow-hidden border border-slate-200 bg-white shadow-xs relative min-h-[260px]">
                <img
                  src="/brand/clinica-exterior.jpg"
                  alt="Instalaciones clínicas de OdontoSalud con sillón odontológico equipado"
                  width={420}
                  height={560}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 to-transparent p-4 text-white">
                  <p className="text-xs font-bold">Instalaciones Certificadas</p>
                  <p className="text-[11px] text-slate-200">Bioseguridad y atención confortable</p>
                </div>
              </div>

              <div className="sm:col-span-7 rounded-3xl overflow-hidden border border-slate-200 bg-white shadow-xs min-h-[300px] flex flex-col">
                {mapaInteractivoActivo ? (
                  <iframe
                    title={`Mapa de ubicación ${sedeSeleccionada.nombre}`}
                    src={mapsEmbedUrl}
                    width="100%"
                    height="100%"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    className="w-full h-full min-h-[300px] border-0 flex-1"
                  />
                ) : (
                  <div className="flex-1 min-h-[300px] p-6 bg-gradient-to-br from-teal-50 via-white to-emerald-50 flex flex-col items-center justify-center text-center gap-3">
                    <div className="w-14 h-14 rounded-2xl bg-teal-700 text-white flex items-center justify-center shadow-sm">
                      <span className="material-symbols-outlined text-[28px]" aria-hidden="true">
                        location_on
                      </span>
                    </div>
                    <div className="max-w-sm space-y-1">
                      <p className="font-display font-extrabold text-sm text-[#0F172A]">
                        {sedeSeleccionada.nombre}
                      </p>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {sedeSeleccionada.direccion}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setMapaInteractivoActivo(true)}
                        className="px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs shadow-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          map
                        </span>
                        <span>Cargar Mapa Interactivo</span>
                      </button>
                      <a
                        href={mapsExternalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#0F172A] font-bold text-xs transition-colors"
                      >
                        Ver en Google Maps ↗
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================
            RESEÑAS DE PACIENTES Y PREGUNTAS FRECUENTES
           =================================================================== */}
        <section id="testimonios" className="bg-white border-t border-slate-200/80 py-12 sm:py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
            <div>
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-7">
                <div>
                  <span className="text-xs font-extrabold uppercase tracking-wider text-teal-800 block mb-1">
                    Confianza Comprobada
                  </span>
                  <h2
                    className="font-display font-extrabold text-[#0F172A] tracking-tight"
                    style={{ fontSize: 'clamp(1.5rem, 1.15rem + 1.4vw, 2.25rem)' }}
                  >
                    Lo que dicen nuestros pacientes
                  </h2>
                </div>

                <div className="flex flex-wrap gap-2 text-xs font-bold">
                  <a
                    href={victoriaMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-800 hover:bg-slate-50"
                  >
                    Ubicación La Victoria (Maps) ↗
                  </a>
                  <a
                    href={tovarMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-800 hover:bg-slate-50"
                  >
                    Ubicación Colonia Tovar (Maps) ↗
                  </a>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {RESENAS_VERIFICADAS.map((rev) => (
                  <blockquote
                    key={rev.id}
                    className="rounded-3xl bg-[#F8FAFC] border border-slate-200 p-6 flex flex-col justify-between gap-4"
                  >
                    <p className="text-sm text-slate-700 leading-relaxed">“{rev.cita}”</p>
                    <footer className="pt-3 border-t border-slate-200/80 flex items-center justify-between text-xs">
                      <span className="font-extrabold text-[#0F172A]">{rev.autor}</span>
                      <span className="text-teal-800 font-semibold">{rev.sede}</span>
                    </footer>
                  </blockquote>
                ))}
              </div>
            </div>

            {/* Acordeón Accesible FAQ */}
            <div id="preguntas" className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pt-4">
              <div className="lg:col-span-5 space-y-3">
                <span className="text-xs font-extrabold uppercase tracking-wider text-teal-800 block">
                  Información Importante
                </span>
                <h2
                  className="font-display font-extrabold text-[#0F172A] tracking-tight"
                  style={{ fontSize: 'clamp(1.4rem, 1.1rem + 1.2vw, 2rem)' }}
                >
                  Respuestas claras antes de tu consulta
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Todo nuestro proceso está diseñado para brindarte puntualidad, presupuesto claro y atención sin estrés desde la primera visita.
                </p>
                <a
                  href={bookingUrlPrincipal}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#0F172A] hover:bg-teal-800 text-white font-bold text-xs transition-colors"
                >
                  <span>Ir al Portal de Citas</span>
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    arrow_forward
                  </span>
                </a>
              </div>

              <div className="lg:col-span-7 space-y-2.5">
                {FAQ_ITEMS.map((item, idx) => {
                  const isOpen = faqAbierta === idx;
                  return (
                    <div
                      key={item.q}
                      className="rounded-2xl border border-slate-200 bg-[#F8FAFC] overflow-hidden"
                    >
                      <h3>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={`faq-panel-${idx}`}
                          onClick={() => setFaqAbierta(isOpen ? null : idx)}
                          className="w-full px-5 py-4 text-left flex items-center justify-between gap-3 font-display font-bold text-sm text-[#0F172A] hover:bg-slate-100/70 transition-colors cursor-pointer"
                        >
                          <span>{item.q}</span>
                          <span
                            className={`material-symbols-outlined text-[20px] text-teal-700 motion-safe:transition-transform ${
                              isOpen ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          >
                            expand_more
                          </span>
                        </button>
                      </h3>
                      {isOpen && (
                        <div id={`faq-panel-${idx}`} className="px-5 pb-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
                          {item.a}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================
            BANNER FINAL DE CONVERSIÓN
           =================================================================== */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="rounded-3xl bg-gradient-to-r from-[#0F172A] via-[#134E4A] to-teal-800 p-7 sm:p-10 text-white flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 shadow-xl">
            <div className="max-w-2xl space-y-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
                Agenda Abierta 24/7
              </span>
              <h2 className="font-display font-extrabold text-2xl sm:text-3xl leading-tight">
                ¿Listo para tu evaluación dental? Reserva en línea en 2 minutos.
              </h2>
              <p className="text-xs sm:text-sm text-slate-200">
                Elige sede, especialista, tratamiento y horario disponible en tiempo real desde{' '}
                <span className="font-mono text-emerald-200">citas.odontosaludlv.com</span>.
              </p>
            </div>

            <div className="flex flex-wrap gap-3 shrink-0">
              <a
                href={bookingUrlPrincipal}
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-white hover:bg-emerald-50 text-[#0F172A] font-extrabold text-sm shadow-lg motion-safe:transition-transform active:scale-95"
              >
                <span className="material-symbols-outlined text-[20px] text-teal-700" aria-hidden="true">
                  calendar_month
                </span>
                <span>Reservar Cita Ahora</span>
              </a>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-3.5 rounded-2xl bg-white/10 hover:bg-white/20 text-white border border-white/25 font-bold text-sm transition-colors"
              >
                <span>Escribir por WhatsApp</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* =====================================================================
          FOOTER INSTITUCIONAL (SOLO CANALES PÚBLICOS PARA LANZAMIENTO LANDING)
         ===================================================================== */}
      <footer className="bg-white border-t border-slate-200 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-600">
          <div>
            <p className="font-display font-bold text-[#0F172A]">
              OdontoSalud La Victoria &amp; Colonia Tovar • Dra. María Alejandra Domínguez
            </p>
            <p className="mt-1">
              Contacto oficial:{' '}
              <a href={`mailto:${sedeVictoria.email}`} className="text-teal-800 font-semibold hover:underline">
                {sedeVictoria.email}
              </a>{' '}
              •{' '}
              <a href="mailto:dra.mariadominguez@odontosaludlv.com" className="text-teal-800 font-semibold hover:underline">
                dra.mariadominguez@odontosaludlv.com
              </a>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 font-semibold">
            {(sedeSeleccionada.instagramUrl || sedeVictoria.instagramUrl) && (
              <a
                href={sedeSeleccionada.instagramUrl || sedeVictoria.instagramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-teal-800"
              >
                Instagram
              </a>
            )}
            {(sedeSeleccionada.facebookUrl || sedeVictoria.facebookUrl) && (
              <a
                href={sedeSeleccionada.facebookUrl || sedeVictoria.facebookUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-teal-800"
              >
                Facebook
              </a>
            )}
            {(sedeSeleccionada.tiktokUrl || sedeVictoria.tiktokUrl) && (
              <a
                href={sedeSeleccionada.tiktokUrl || sedeVictoria.tiktokUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-teal-800"
              >
                TikTok
              </a>
            )}
            <a href={bookingUrlPrincipal} className="text-teal-800 hover:underline">
              Portal de Citas
            </a>
            <a
              href={buildAppLoginHref()}
              rel="nofollow"
              className="text-slate-500 hover:text-teal-800 transition-colors"
              title="Acceso al Portal Clínico (app.odontosaludlv.com)"
            >
              Portal Clínico (App)
            </a>
          </div>
        </div>
      </footer>

      {/* Botón Flotante de VictorIA Chat en Landing */}
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent('open-victoria-assistant'))}
        aria-label="Abrir asistente virtual VictorIA"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2.5 pl-3 pr-4 h-12 rounded-full bg-[#0F172A]/90 backdrop-blur-md text-white border border-white/20 shadow-xl hover:scale-105 active:scale-95 transition-transform cursor-pointer"
      >
        <span className="relative flex items-center justify-center w-7 h-7 rounded-full bg-gradient-to-br from-fuchsia-500 to-teal-400 text-white shrink-0">
          <span className="material-symbols-outlined text-[18px]">smart_toy</span>
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#0F172A] animate-pulse" />
        </span>
        <span className="text-xs font-extrabold tracking-tight">Pregúntale a VictorIA</span>
      </button>
    </div>
  );
};
