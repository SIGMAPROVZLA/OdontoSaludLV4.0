import React, { useEffect, useMemo, useState } from 'react';
import { ApiClient } from '../../services/api';
import { useSede } from '../../context/SedeContext';
import { useTasaCambio } from '../../context/TasaCambioContext';
import { INITIAL_ODONTOLOGOS, normalizarListaOdontologos } from '../../hooks/useOdontologos';
import { OdontologoItem, SedeId, TratamientoItem } from '../../types/clinical';
import { buildLandingBookingHref, DEFAULT_PUBLIC_PORTAL_URL } from '../../utils/publicPortalUrl';
import { TabId } from '../layout/BottomNavigation';

interface LandingViewProps {
  onNavigateTab?: (tab: TabId) => void;
}

const FALLBACK_TRATAMIENTOS: TratamientoItem[] = [
  {
    id: 'trat-eval',
    codigo: 'EVA-01',
    nombre: 'Evaluación & Diagnóstico Digital RVG',
    categoria: 'Diagnóstico & RX',
    descripcion: 'Inspección clínica completa, odontograma digital FDI de 5 caras y radiografía periapical RVG de baja radiación.',
    duracionMinutos: 45,
    costoUsd: 25,
    costoInsumosUsd: 4,
    requiereRx: true,
    activo: true,
  },
  {
    id: 'trat-limpieza',
    codigo: 'PRO-02',
    nombre: 'Profilaxis Ultrasónica & Pulido Coronario',
    categoria: 'Prevención & Profilaxis',
    descripcion: 'Eliminación de cálculo supragingival con ultrasonido de alta frecuencia, pulido con pasta profiláctica y aplicación de flúor.',
    duracionMinutos: 40,
    costoUsd: 35,
    costoInsumosUsd: 6,
    requiereRx: false,
    activo: true,
  },
  {
    id: 'trat-ortodoncia',
    codigo: 'ORT-03',
    nombre: 'Control / Inicio de Ortodoncia',
    categoria: 'Ortodoncia',
    descripcion: 'Estudio cefalométrico, brackets convencionales, estéticos o autoligado y seguimiento mensual por especialista.',
    duracionMinutos: 45,
    costoUsd: 60,
    costoInsumosUsd: 12,
    requiereRx: true,
    activo: true,
  },
  {
    id: 'trat-endodoncia',
    codigo: 'END-04',
    nombre: 'Endodoncia Microscópica',
    categoria: 'Endodoncia',
    descripcion: 'Terapia de conducto instrumentada con control radiográfico digital para aliviar dolor agudo y conservar la pieza natural.',
    duracionMinutos: 60,
    costoUsd: 110,
    costoInsumosUsd: 18,
    requiereRx: true,
    activo: true,
  },
  {
    id: 'trat-estetica',
    codigo: 'EST-05',
    nombre: 'Restauración Estética en Resina Nanohíbrida',
    categoria: 'Operatoria & Estética',
    descripcion: 'Reconstrucción anatómica de alta estética y mimetismo dental con aislamiento absoluto y fotocurado LED.',
    duracionMinutos: 45,
    costoUsd: 45,
    costoInsumosUsd: 8,
    requiereRx: false,
    activo: true,
  },
  {
    id: 'trat-protesis',
    codigo: 'PRÓ-06',
    nombre: 'Prótesis Dentales & Rehabilitación Oral',
    categoria: 'Prótesis & Implantes',
    descripcion: 'Coronas, puentes fijos y prótesis removibles parciales o totales diseñadas para restaurar función masticatoria y armonía.',
    duracionMinutos: 50,
    costoUsd: 180,
    costoInsumosUsd: 45,
    requiereRx: true,
    activo: true,
  },
];

const RESENAS_VERIFICADAS = [
  {
    id: 'rev-1',
    autor: 'Laura M.',
    sede: 'La Victoria',
    cita: 'Excelente atención, la doctora es muy profesional y explica todo con detalle. Me sentí muy segura.',
    tratamiento: 'Evaluación Integral & Resina',
  },
  {
    id: 'rev-2',
    autor: 'Carlos T.',
    sede: 'La Victoria',
    cita: 'El mejor diseño de sonrisa. Las instalaciones son impecables y el trato humano es incomparable.',
    tratamiento: 'Estética & Rehabilitación',
  },
  {
    id: 'rev-3',
    autor: 'Ana S.',
    sede: 'Colonia Tovar',
    cita: 'Llevé a mi hijo para su primera consulta y la paciencia de la Dra. María fue increíble. Totalmente recomendada.',
    tratamiento: 'Odontopediatría Preventiva',
  },
];

const FAQ_ITEMS = [
  {
    q: '¿Cómo funciona la atención bajo cita previa?',
    a: 'Trabajamos con agenda programada por sillón clínico para evitar largas esperas y garantizar puntualidad. Si necesitas reprogramar o cancelar, agradecemos avisar con al menos 24 horas de anticipación.',
  },
  {
    q: '¿Qué necesito para registrarme por primera vez en línea?',
    a: 'Solo tu número de cédula, nombre completo, teléfono WhatsApp y fecha de nacimiento. Al reservar por citas.odontosaludlv.com recibirás un pase digital con código QR para agilizar tu ingreso en recepción.',
  },
  {
    q: '¿Atienden niños (Odontopediatría) y urgencias dentales?',
    a: 'Sí. Atendemos a niños desde sus primeros años con enfoque preventivo amigable, además de contar con cupos prioritarios para urgencias de dolor agudo o inflamación.',
  },
  {
    q: '¿Qué métodos de pago aceptan en ambas sedes?',
    a: 'Aceptamos Divisas en efectivo (USD/EUR), Pago Móvil y Transferencias Bancarias calculadas a la tasa oficial BCV del día, Punto de Venta, Binance, Zinli, Wally y Kontigo.',
  },
];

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

export const LandingView: React.FC<LandingViewProps> = ({ onNavigateTab }) => {
  const { sedesDisponibles, sedeId, cambiarSede } = useSede();
  const { tasaBcv } = useTasaCambio();

  const [sedeActivaLanding, setSedeActivaLanding] = useState<SedeId>(sedeId || 'victoria');
  const [odontologos, setOdontologos] = useState<OdontologoItem[]>(() =>
    normalizarListaOdontologos(INITIAL_ODONTOLOGOS)
  );
  const [tratamientos, setTratamientos] = useState<TratamientoItem[]>(FALLBACK_TRATAMIENTOS);
  const [categoriaFiltro, setCategoriaFiltro] = useState<string>('Todas');
  const [faqAbierta, setFaqAbierta] = useState<number | null>(0);
  const [menuMovilAbierto, setMenuMovilAbierto] = useState<boolean>(false);
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let mounted = true;
    ApiClient.getPublicBookingCatalog().then((catalog) => {
      if (!mounted || !catalog) return;
      if (catalog.odontologos && catalog.odontologos.length > 0) {
        setOdontologos(normalizarListaOdontologos(catalog.odontologos));
      }
      if (catalog.tratamientos && catalog.tratamientos.length > 0) {
        setTratamientos(catalog.tratamientos.filter((t) => t.activo !== false));
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const sedeVictoria = sedesDisponibles.victoria;
  const sedeTovar = sedesDisponibles.tovar;
  const sedeSeleccionada = sedeActivaLanding === 'tovar' ? sedeTovar : sedeVictoria;

  const categorias = useMemo(() => {
    const uniq = Array.from(new Set(tratamientos.map((t) => t.categoria).filter(Boolean)));
    return ['Todas', ...uniq];
  }, [tratamientos]);

  const tratamientosVisibles = useMemo(() => {
    const base =
      categoriaFiltro === 'Todas'
        ? tratamientos
        : tratamientos.filter((t) => t.categoria === categoriaFiltro);
    return base.slice(0, 6);
  }, [tratamientos, categoriaFiltro]);

  const handleSelectSede = (id: SedeId) => {
    setSedeActivaLanding(id);
    cambiarSede(id);
  };

  const whatsappUrl = `https://wa.me/${formatPhoneDigits(
    sedeSeleccionada.whatsapp || sedeSeleccionada.telefono
  )}?text=${encodeURIComponent(
    `Hola OdontoSalud (${sedeSeleccionada.ciudad}), vengo desde la web y deseo información para agendar una consulta.`
  )}`;

  const bookingUrlPrincipal = buildLandingBookingHref({
    sede: sedeActivaLanding,
    src: 'landing',
  });

  const mapsEmbedUrl =
    sedeActivaLanding === 'tovar'
      ? 'https://maps.google.com/maps?q=Colonia+Tovar+C.C.+San+Martin+de+Tours&hl=es&z=16&output=embed'
      : 'https://maps.google.com/maps?q=10.2269551,-67.3388154(OdontoSalud+La+Victoria)&hl=es&z=17&output=embed';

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
          <a href="#top" className="flex items-center gap-2.5 min-w-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700 rounded-xl">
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
              Especialidades
            </a>
            <a href="#equipo" className="hover:text-teal-800 transition-colors py-1">
              Equipo Médico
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
              Especialidades y Servicios
            </a>
            <a href="#equipo" onClick={() => setMenuMovilAbierto(false)} className="py-1.5 hover:text-teal-800">
              Equipo Odontológico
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
            HERO EDITORIAL CON DATOS VIVOS Y FOTO DE DIRECTORA CLÍNICA
           =================================================================== */}
        <section className="relative overflow-hidden bg-gradient-to-br from-white via-[#F0FDFA] to-[#ECFEFF] border-b border-slate-200/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-7 flex flex-col gap-5">
              <div className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-full bg-teal-900/5 border border-teal-700/20 text-teal-900 text-xs font-extrabold">
                <span className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />
                <span>Radiología Digital RVG 2.0 • Historia Clínica &amp; Cita QR</span>
              </div>

              <h1
                id="landing-main"
                tabIndex={-1}
                className="font-display font-extrabold text-[#0F172A] tracking-tight leading-[1.08] focus:outline-none"
                style={{ fontSize: 'clamp(2rem, 1.35rem + 2.6vw, 3.5rem)' }}
              >
                Tu sonrisa en manos expertas, con precisión digital y calidez humana.
              </h1>

              <p className="text-sm sm:text-base text-slate-700 leading-relaxed max-w-2xl">
                Atención odontológica especializada en{' '}
                <strong className="text-[#0F172A]">La Victoria</strong> y{' '}
                <strong className="text-[#0F172A]">Colonia Tovar</strong> liderada por la{' '}
                <strong className="text-teal-900">Dra. María Alejandra Domínguez</strong> (UNERG 2012).
                Reserva tu sillón clínico en menos de 2 minutos sin llamadas ni esperas.
              </p>

              {/* Botones de Acción Principales */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={bookingUrlPrincipal}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-sm shadow-lg shadow-teal-900/15 transition-transform active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    event_available
                  </span>
                  <span>Agendar Cita Online ({sedeSeleccionada.ciudad})</span>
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
                  <span>WhatsApp {sedeSeleccionada.ciudad}</span>
                </a>
              </div>

              {/* Métricas Reales del Ecosistema */}
              <dl className="grid grid-cols-3 gap-3 sm:gap-5 pt-4 border-t border-slate-200/80 max-w-xl">
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Sedes Activas</dt>
                  <dd className="font-display font-extrabold text-lg sm:text-xl text-[#0F172A] mt-0.5">
                    2 Sedes
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Especialistas</dt>
                  <dd className="font-display font-extrabold text-lg sm:text-xl text-[#0F172A] mt-0.5">
                    {odontologos.length} Doctoras
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Tasa BCV Referencial</dt>
                  <dd className="font-display font-extrabold text-lg sm:text-xl text-teal-800 mt-0.5 tabular-nums">
                    {tasaBcv > 0 ? `${tasaBcv.toFixed(2)} Bs` : 'BCV Oficial'}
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
            PILARES TECNOLÓGICOS Y MÉTODOS DE PAGO
           =================================================================== */}
        <section className="bg-white border-b border-slate-200/80 py-8">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-teal-700 text-white flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[22px]" aria-hidden="true">radiology</span>
              </div>
              <div>
                <h2 className="font-display font-bold text-sm text-[#0F172A]">Diagnóstico RVG 2.0 &amp; FDI</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Radiología periapical digital de mínima radiación y odontograma anatómico de 5 caras con respaldo clínico inmutable.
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
                <h2 className="font-display font-bold text-sm text-[#0F172A]">Pagos Flexibles USD &amp; Bs BCV</h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Efectivo USD/EUR, Pago Móvil a tasa oficial BCV, Punto de Venta, Binance, Zinli, Wally y Kontigo.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================
            ESPECIALIDADES Y TRATAMIENTOS SINCRONIZADOS CON #DATA
           =================================================================== */}
        <section id="especialidades" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-wider text-teal-800 block mb-1">
                Catálogo Clínico Activo
              </span>
              <h2
                className="font-display font-extrabold text-[#0F172A] tracking-tight"
                style={{ fontSize: 'clamp(1.5rem, 1.15rem + 1.4vw, 2.25rem)' }}
              >
                Especialidades diseñadas para cuidar tu salud bucal
              </h2>
            </div>

            {/* Filtro por categoría */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar tratamientos por categoría">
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
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {tratamientosVisibles.map((t) => {
              const tratHref = buildLandingBookingHref({
                sede: sedeActivaLanding,
                trat: getTreatmentQuerySlug(t.nombre),
                src: 'landing',
              });
              return (
                <article
                  key={t.id}
                  className="bg-white rounded-3xl p-6 border border-slate-200/90 shadow-xs hover:shadow-md transition-shadow flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-teal-50 text-teal-900 font-extrabold text-[11px] border border-teal-200/80">
                        {t.categoria}
                      </span>
                      <span className="text-xs font-semibold text-slate-600 tabular-nums">
                        {t.duracionMinutos} min {t.requiereRx ? '• Incluye Rx RVG' : ''}
                      </span>
                    </div>

                    <h3 className="font-display font-bold text-lg text-[#0F172A] leading-snug">
                      {t.nombre}
                    </h3>

                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      {t.descripcion}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500 block">
                        Referencia desde
                      </span>
                      <span className="font-display font-extrabold text-base text-[#0F172A] tabular-nums">
                        ${Number(t.costoUsd || 0).toFixed(0)} USD
                      </span>
                    </div>

                    <a
                      href={tratHref}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-700 text-teal-900 hover:text-white font-bold text-xs border border-teal-200 hover:border-teal-700 transition-colors"
                    >
                      <span>Reservar</span>
                      <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                        arrow_forward
                      </span>
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* ===================================================================
            EQUIPO ODONTOLÓGICO EN VIVO DESDE #DATA
           =================================================================== */}
        <section id="equipo" className="bg-white border-y border-slate-200/80 py-12 sm:py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-8">
              <span className="text-xs font-extrabold uppercase tracking-wider text-teal-800 block mb-1">
                Staff Facultativo Certificado
              </span>
              <h2
                className="font-display font-extrabold text-[#0F172A] tracking-tight"
                style={{ fontSize: 'clamp(1.5rem, 1.15rem + 1.4vw, 2.25rem)' }}
              >
                Elige a tu especialista de confianza
              </h2>
              <p className="text-sm text-slate-600 mt-2">
                Horarios y sedes sincronizados directamente desde nuestro módulo clínico para garantizar tu disponibilidad real.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {odontologos.map((doc) => {
                const avatarFailed = brokenAvatars[doc.id] || !doc.avatar;
                const docSedeTarget: SedeId =
                  doc.sedeId === 'tovar'
                    ? 'tovar'
                    : doc.sedeId === 'victoria'
                    ? 'victoria'
                    : sedeActivaLanding;
                const docBookingHref = buildLandingBookingHref({
                  sede: docSedeTarget,
                  src: 'landing',
                });

                return (
                  <article
                    key={doc.id}
                    className="rounded-3xl border border-slate-200 bg-[#F8FAFC] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center gap-3">
                        {avatarFailed ? (
                          <div
                            aria-hidden="true"
                            className="w-14 h-14 rounded-2xl bg-teal-800 text-white font-display font-extrabold text-base flex items-center justify-center shrink-0"
                          >
                            {getInitials(doc.nombres)}
                          </div>
                        ) : (
                          <img
                            src={doc.avatar}
                            alt={`Fotografía de ${doc.nombres}`}
                            width={56}
                            height={56}
                            loading="lazy"
                            onError={() =>
                              setBrokenAvatars((prev) => ({ ...prev, [doc.id]: true }))
                            }
                            className="w-14 h-14 rounded-2xl object-cover object-top border border-slate-200 shrink-0 bg-white"
                          />
                        )}
                        <div className="min-w-0">
                          <h3 className="font-display font-bold text-sm text-[#0F172A] leading-tight">
                            {doc.nombres}
                          </h3>
                          <p className="text-[11px] font-bold text-teal-800 mt-0.5">{doc.cov}</p>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700 font-medium leading-snug">
                        {doc.especialidad}
                      </p>

                      <div className="space-y-1.5 text-[11px] text-slate-600 pt-1">
                        {doc.diasVictoria && doc.diasVictoria.length > 0 && (
                          <div className="bg-white rounded-xl px-2.5 py-1.5 border border-slate-200/80">
                            <span className="font-bold text-[#0F172A] block">La Victoria:</span>
                            <span>{doc.diasVictoria.join(' · ')}</span>
                          </div>
                        )}
                        {doc.diasTovar && doc.diasTovar.length > 0 && (
                          <div className="bg-white rounded-xl px-2.5 py-1.5 border border-slate-200/80">
                            <span className="font-bold text-[#0F172A] block">Colonia Tovar:</span>
                            <span>{doc.diasTovar.join(' · ')}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <a
                      href={docBookingHref}
                      className="w-full py-2.5 px-3 rounded-xl bg-white hover:bg-teal-700 text-[#0F172A] hover:text-white border border-slate-300 hover:border-teal-700 font-bold text-xs text-center transition-colors"
                    >
                      Agendar en {docSedeTarget === 'tovar' ? 'Colonia Tovar' : 'La Victoria'}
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
            {/* Ficha Detallada de la Sede */}
            <div className="lg:col-span-5 bg-white rounded-3xl p-6 border border-slate-200 shadow-xs flex flex-col justify-between gap-5">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-teal-800 block">
                      {sedeSeleccionada.estadoVzla}
                    </span>
                    <h3 className="font-display font-extrabold text-xl text-[#0F172A] mt-0.5">
                      {sedeSeleccionada.nombre}
                    </h3>
                    <p className="text-xs text-slate-600 mt-1">{sedeSeleccionada.subtitulo}</p>
                  </div>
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

                {/* Boxes reales de #Data */}
                <div className="space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                    Unidades Clínicas Habilitadas
                  </span>
                  {(sedeSeleccionada.boxes || []).map((box) => (
                    <div
                      key={box.numero}
                      className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs"
                    >
                      <p className="font-bold text-[#0F172A]">{box.nombre}</p>
                      <p className="text-slate-600 mt-0.5">{box.especialidad}</p>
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
                  href={
                    sedeActivaLanding === 'tovar'
                      ? 'https://maps.app.goo.gl/EbW9483yJdGhZN576'
                      : 'https://maps.app.goo.gl/qNtj5RLFytiu91it7'
                  }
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
                  <p className="text-[11px] text-slate-200">Bioseguridad y equipamiento digital</p>
                </div>
              </div>

              <div className="sm:col-span-7 rounded-3xl overflow-hidden border border-slate-200 bg-white shadow-xs min-h-[300px]">
                <iframe
                  title={`Mapa de ubicación ${sedeSeleccionada.nombre}`}
                  src={mapsEmbedUrl}
                  width="100%"
                  height="100%"
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  className="w-full h-full min-h-[300px] border-0"
                />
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
                    href="https://maps.app.goo.gl/qNtj5RLFytiu91it7"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-800 hover:bg-slate-50"
                  >
                    Reseñas La Victoria ↗
                  </a>
                  <a
                    href="https://maps.app.goo.gl/EbW9483yJdGhZN576"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-800 hover:bg-slate-50"
                  >
                    Reseñas Colonia Tovar ↗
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

            {/* Acordeón Accesible FAQ (button aria-expanded) */}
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
                            className={`material-symbols-outlined text-[20px] text-teal-700 transition-transform ${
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
                Elige sede, especialista, tratamiento y horario disponible en tiempo real desde nuestro portal{' '}
                <span className="font-mono text-emerald-200">citas.odontosaludlv.com</span>.
              </p>
            </div>

            <div className="flex flex-wrap gap-3 shrink-0">
              <a
                href={bookingUrlPrincipal}
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-white hover:bg-emerald-50 text-[#0F172A] font-extrabold text-sm shadow-lg transition-transform active:scale-95"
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
          FOOTER INSTITUCIONAL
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
            {sedeVictoria.instagramUrl && (
              <a href={sedeVictoria.instagramUrl} target="_blank" rel="noopener noreferrer" className="hover:text-teal-800">
                Instagram
              </a>
            )}
            <a href={bookingUrlPrincipal} className="text-teal-800 hover:underline">
              Portal de Citas
            </a>
            {onNavigateTab ? (
              <button
                type="button"
                onClick={() => onNavigateTab('login')}
                className="text-slate-500 hover:text-[#0F172A] cursor-pointer"
              >
                Acceso Clínico
              </button>
            ) : (
              <a href={`${DEFAULT_PUBLIC_PORTAL_URL}/#login`} className="text-slate-500 hover:text-[#0F172A]">
                Acceso Clínico
              </a>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
};
