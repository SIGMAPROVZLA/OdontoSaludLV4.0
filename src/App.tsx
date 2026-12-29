import React, { useState, useEffect, Suspense, lazy, startTransition } from 'react';
import { SedeProvider } from './context/SedeContext';
import { TasaCambioProvider } from './context/TasaCambioContext';
import { ThemePaletteProvider } from './context/ThemePaletteContext';
import { MotionEffectsProvider, runWithViewTransition, useMotionEffects } from './context/MotionEffectsContext';
import { ClinicalHeader } from './components/layout/ClinicalHeader';
import { BottomNavigation, TabId } from './components/layout/BottomNavigation';
import { useDeviceLayout } from './hooks/useDeviceLayout';
import { DesktopSidebar } from './components/layout/DesktopSidebar';
import { DesktopTopBar } from './components/layout/DesktopTopBar';
import { ApiClient } from './services/api';
import { UsuarioSistemaItem } from './types/clinical';
import {
  EVENT_SESION_ACTUALIZADA,
  clearAuthSession,
  getActiveSessionUser,
  getAuthToken,
  setAuthSession,
} from './utils/userSession';
import { buildPublicBookingUrl, isAppHost, isCitasHost, isLandingHost } from './utils/publicPortalUrl';

const DashboardView = lazy(() => import('./components/dashboard/DashboardView').then((m) => ({ default: m.DashboardView })));
const BookingFlow = lazy(() => import('./components/booking/BookingFlow').then((m) => ({ default: m.BookingFlow })));
const OdontogramView = lazy(() => import('./components/odontogram/OdontogramView').then((m) => ({ default: m.OdontogramView })));
const AgendaView = lazy(() => import('./components/agenda/AgendaView').then((m) => ({ default: m.AgendaView })));
const BillingView = lazy(() => import('./components/billing/BillingView').then((m) => ({ default: m.BillingView })));
const AppointmentCoordinationView = lazy(() =>
  import('./components/booking/AppointmentCoordinationView').then((m) => ({ default: m.AppointmentCoordinationView }))
);
const VictoriaAssistantModal = lazy(() =>
  import('./components/booking/VictoriaAssistantModal').then((m) => ({ default: m.VictoriaAssistantModal }))
);
const ControlDataView = lazy(() => import('./components/data/ControlDataView').then((m) => ({ default: m.ControlDataView })));
const SuperAdminView = lazy(() => import('./components/superadmin/SuperAdminView').then((m) => ({ default: m.SuperAdminView })));
import { LandingView } from './components/landing/LandingView';
import { ConfirmarCitaPublicView } from './components/booking/ConfirmarCitaPublicView';
const LoginView = lazy(() => import('./components/auth/LoginView').then((m) => ({ default: m.LoginView })));

let clinicalChunksPrefetched = false;
const prefetchClinicalModules = () => {
  if (clinicalChunksPrefetched || typeof window === 'undefined') return;
  clinicalChunksPrefetched = true;
  const run = () => {
    void import('./components/dashboard/DashboardView');
    void import('./components/billing/BillingView');
    void import('./components/data/ControlDataView');
    void import('./components/agenda/AgendaView');
    void import('./components/odontogram/OdontogramView');
    void import('./components/booking/AppointmentCoordinationView');
    void import('./components/superadmin/SuperAdminView');
    void import('./components/booking/VictoriaAssistantModal');
    void ApiClient.getControlData();
  };
  if (typeof (window as any).requestIdleCallback === 'function') {
    (window as any).requestIdleCallback(run, { timeout: 1200 });
  } else {
    globalThis.setTimeout(run, 250);
  }
};

const ViewFallback: React.FC = () => {
  const [progreso, setProgreso] = useState(14);

  useEffect(() => {
    const id = window.setInterval(() => {
      setProgreso((prev) => {
        if (prev >= 92) return 92;
        const paso = prev < 50 ? 11 : prev < 78 ? 6 : 2;
        return Math.min(92, prev + paso);
      });
    }, 110);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center min-h-[55vh] py-16 px-4"
    >
      <div className="w-full max-w-xs rounded-3xl border border-slate-200/80 bg-white/85 backdrop-blur-md p-6 shadow-sm flex flex-col items-center gap-4 text-center">
        <img
          src="/brand/logo-odontosalud-vertical.png"
          alt="OdontoSalud La Victoria"
          width={96}
          height={96}
          className="h-20 w-auto object-contain motion-safe:animate-pulse"
        />

        <div className="w-full space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-slate-700">
            <span>Cargando módulo clínico...</span>
            <span className="tabular-nums text-teal-700 font-extrabold">{progreso}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-teal-600 to-emerald-500 motion-safe:transition-all motion-safe:duration-150"
              style={{ width: `${progreso}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

const LANDING_SECTION_ANCHORS = new Set([
  'top',
  'especialidades',
  'equipo',
  'sedes',
  'testimonios',
  'preguntas',
  'contacto',
]);

const parseTabFromLocation = (): TabId => {
  if (typeof window === 'undefined') return 'dashboard';
  const cleanHash = window.location.hash.replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '').toLowerCase();
  const cleanPath = window.location.pathname.replace(/^\/+/, '').split('?')[0].replace(/\/+$/, '').toLowerCase();
  const target = cleanHash || cleanPath;

  if (target === 'reserva' || target === 'autoregistro' || target === 'citas' || target === 'cita') return 'reserva';
  if (target === 'landing' || target === 'inicio-web' || target === 'web' || LANDING_SECTION_ANCHORS.has(target)) return 'landing';
  if (target === 'login' || target === 'auth' || target === 'acceso' || target === 'logueo' || target === 'identificacion') return 'login';
  if (target === 'coordinacion' || target === 'triaje') return 'coordinacion';
  if (target === 'agenda') return 'agenda';
  if (target === 'odontograma' || target === 'ficha') return 'odontograma';
  if (target === 'cobros') return 'cobros';
  if (target === 'data' || target === 'control-data' || target === 'controldata') return 'data';
  if (target === 'superadmin' || target === 'admin' || target === 'usuarios' || target === 'gobernanza' || target === 'citadel' || target === 'telemetria') return 'superadmin';
  if (target === 'dashboard' || target === 'inicio') return 'dashboard';

  const params = new URLSearchParams(window.location.search);
  const tabParam = (params.get('tab') || params.get('page') || '').toLowerCase();
  if (tabParam === 'reserva' || tabParam === 'autoregistro') return 'reserva';
  if (tabParam === 'landing' || tabParam === 'web') return 'landing';
  if (tabParam === 'login' || tabParam === 'auth' || tabParam === 'acceso') return 'login';
  if (tabParam === 'coordinacion' || tabParam === 'triaje') return 'coordinacion';
  if (tabParam === 'agenda') return 'agenda';
  if (tabParam === 'odontograma') return 'odontograma';
  if (tabParam === 'cobros') return 'cobros';
  if (tabParam === 'data' || tabParam === 'control-data') return 'data';
  if (tabParam === 'superadmin' || tabParam === 'admin' || tabParam === 'usuarios' || tabParam === 'gobernanza') return 'superadmin';

  if (isLandingHost()) return 'landing';
  if (isCitasHost()) return 'reserva';
  return 'dashboard';
};

export const AppContent: React.FC = () => {
  const [activeTab, setActiveTabState] = useState<TabId>(parseTabFromLocation);
  const { isDesktop } = useDeviceLayout();
  const { effects } = useMotionEffects();
  const [authUser, setAuthUser] = useState<UsuarioSistemaItem | null>(() => getActiveSessionUser());
  const [authChecked, setAuthChecked] = useState<boolean>(() => !getAuthToken());

  const setActiveTab = (tab: TabId) => {
    runWithViewTransition(() => {
      startTransition(() => {
        setActiveTabState(tab);
      });
    }, effects.crossfade || effects.sharedElement);
    if (typeof window !== 'undefined') {
      const currentHashQuery = window.location.hash.includes('?') ? `?${window.location.hash.split('?')[1]}` : '';
      window.location.hash = tab === 'dashboard' ? '' : `${tab}${tab === 'reserva' ? currentHashQuery : ''}`;
    }
  };

  useEffect(() => {
    const handleHashChange = () => {
      startTransition(() => {
        setActiveTabState(parseTabFromLocation());
      });
    };
    const handleSessionSync = () => {
      setAuthUser(getActiveSessionUser());
    };
    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener(EVENT_SESION_ACTUALIZADA, handleSessionSync);

    const token = getAuthToken();
    if (token) {
      ApiClient.getCurrentUser()
        .then((res) => {
          if (res.ok && res.user) {
            setAuthSession(token, res.user);
            setAuthUser(res.user);
          } else if (res.status === 401 || res.status === 403) {
            clearAuthSession();
            setAuthUser(null);
          }
        })
        .finally(() => setAuthChecked(true));
    }

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener(EVENT_SESION_ACTUALIZADA, handleSessionSync);
    };
  }, []);

  // Auto-logout por inactividad (25 min) para proteger PCs compartidas de recepción y box
  useEffect(() => {
    if (!authUser) return;
    const IDLE_LIMIT_MS = 25 * 60 * 1000;
    let timerId = window.setTimeout(() => {
      void ApiClient.logout().catch(() => {});
      clearAuthSession();
      setAuthUser(null);
      window.location.hash = 'login';
    }, IDLE_LIMIT_MS);

    const resetIdleTimer = () => {
      window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        void ApiClient.logout().catch(() => {});
        clearAuthSession();
        setAuthUser(null);
        window.location.hash = 'login';
      }, IDLE_LIMIT_MS);
    };

    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, resetIdleTimer, { passive: true }));
    return () => {
      window.clearTimeout(timerId);
      events.forEach((ev) => window.removeEventListener(ev, resetIdleTimer));
    };
  }, [authUser]);

  useEffect(() => {
    if (authUser && isAppHost()) {
      prefetchClinicalModules();
    } else if (authUser && activeTab !== 'landing' && activeTab !== 'reserva' && activeTab !== 'login') {
      prefetchClinicalModules();
    }
  }, [authUser, activeTab]);

  useEffect(() => {
    if (activeTab === 'reserva' && isAppHost()) {
      window.location.replace(buildPublicBookingUrl({ src: 'app' }));
    }
  }, [activeTab]);

  useEffect(() => {
    const robotsMeta = document.querySelector('meta[name="robots"]');
    if (!robotsMeta) return;
    const isPrivate = isAppHost() || (activeTab !== 'landing' && activeTab !== 'reserva');
    robotsMeta.setAttribute('content', isPrivate ? 'noindex, nofollow' : 'index, follow');
  }, [activeTab]);

  const hasTabPermission = (tab: TabId, user: UsuarioSistemaItem | null): boolean => {
    if (tab === 'login' || tab === 'reserva' || tab === 'landing') return true;
    if (!user) return false;
    if (user.rol === 'superadmin' || user.rol === 'directora_clinica') return true;
    return Array.isArray(user.permisosModulos) && user.permisosModulos.includes(tab);
  };

  const renderActiveView = () => {
    if (!hasTabPermission(activeTab, authUser)) {
      return (
        <div className="max-w-lg mx-auto my-12 p-6 rounded-3xl bg-white border border-rose-200 shadow-lg text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <span className="material-symbols-outlined text-[26px]">gpp_bad</span>
          </div>
          <h2 className="font-display font-black text-lg text-dental-deep-navy">
            Acceso Restringido por RBAC
          </h2>
          <p className="text-xs text-secondary">
            Tu rol actual (<strong>{authUser?.rol}</strong>) no tiene permisos habilitados para el módulo{' '}
            <code>{activeTab}</code>.
          </p>
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="px-4 py-2 rounded-xl bg-dental-deep-navy text-white text-xs font-bold hover:bg-primary transition-colors cursor-pointer"
          >
            Volver al Inicio
          </button>
        </div>
      );
    }

    return (
      <Suspense fallback={<ViewFallback />}>
        <div key={activeTab} className="motion-tab-crossfade">
          {activeTab === 'dashboard' && <DashboardView onNavigateTab={setActiveTab} />}
          {activeTab === 'coordinacion' && <AppointmentCoordinationView onNavigateTab={setActiveTab} />}
          {activeTab === 'reserva' && <BookingFlow onBack={() => setActiveTab('dashboard')} onNavigateTab={setActiveTab} />}
          {activeTab === 'landing' && <LandingView />}
          {activeTab === 'odontograma' && <OdontogramView onNavigateTab={setActiveTab} />}
          {activeTab === 'agenda' && <AgendaView onNavigateTab={setActiveTab} />}
          {activeTab === 'cobros' && <BillingView />}
          {activeTab === 'data' && <ControlDataView />}
          {activeTab === 'superadmin' && <SuperAdminView onNavigateTab={setActiveTab} />}
        </div>
      </Suspense>
    );
  };

  const isConfirmarRoute =
    typeof window !== 'undefined' &&
    (window.location.hash.replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '').toLowerCase() === 'confirmar' ||
      window.location.pathname.replace(/^\/+/, '').split('?')[0].replace(/\/+$/, '').toLowerCase() === 'confirmar');

  if (isConfirmarRoute) {
    return <ConfirmarCitaPublicView />;
  }

  const isPublicTab = activeTab === 'login' || activeTab === 'reserva' || activeTab === 'landing';

  if (activeTab === 'landing') {
    return (
      <Suspense fallback={<ViewFallback />}>
        <LandingView />
        <VictoriaAssistantModal />
      </Suspense>
    );
  }

  if (activeTab === 'login' || (!isPublicTab && authChecked && !authUser) || (!isPublicTab && !authUser)) {
    return (
      <div className="min-h-screen bg-slate-900 font-sans antialiased">
        <Suspense fallback={<ViewFallback />}>
          <LoginView onNavigateTab={setActiveTab} />
        </Suspense>
      </div>
    );
  }

  if (isDesktop) {
    return (
      <div className="h-screen bg-surface flex font-sans text-on-surface antialiased overflow-hidden relative">
        {/* Barra Lateral Clínica (oculta en portal público #reserva) */}
        {activeTab !== 'reserva' && (
          <DesktopSidebar
            activeTab={activeTab}
            onTabChange={setActiveTab}
            permisosModulos={authUser?.rol === 'superadmin' || authUser?.rol === 'directora_clinica' ? undefined : authUser?.permisosModulos}
          />
        )}

        {/* Contenedor Principal de Escritorio */}
        <div id="desktop-main-scroll" className="flex-1 min-w-0 flex flex-col h-full overflow-y-auto overflow-x-hidden relative z-10 bg-surface scrollbar-thin">
          {activeTab !== 'reserva' && <DesktopTopBar onNavigateTab={setActiveTab} />}
          
          <main className="flex-1 w-full max-w-7xl mx-auto p-4 xl:p-6">
            {renderActiveView()}
          </main>
        </div>

        {/* Asistente Flotante Inteligente VictorIA (solo vista clínica autenticada) */}
        {activeTab !== 'reserva' && (
          <Suspense fallback={null}>
            <VictoriaAssistantModal />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface flex flex-col font-sans text-on-surface antialiased relative overflow-x-hidden">
      {/* Cabecera Móvil (la vista #reserva no lleva cabecera) */}
      {activeTab !== 'reserva' && <ClinicalHeader onNavigateTab={setActiveTab} />}

      {/* Contenido Principal con Safe-Areas móviles y padding tablet */}
      <main
        className={`flex-1 w-full max-w-5xl mx-auto px-gutter-mobile md:px-6 pb-24 relative z-10 ${
          activeTab === 'reserva' ? 'pt-4' : 'pt-20'
        }`}
      >
        {renderActiveView()}
      </main>

      {/* Asistente Flotante Inteligente VictorIA (solo vista clínica autenticada) */}
      {activeTab !== 'reserva' && (
        <Suspense fallback={null}>
          <VictoriaAssistantModal />
        </Suspense>
      )}

      {/* Barra de Navegación Inferior Móvil (la vista #reserva no lleva pie de aplicaciones) */}
      {activeTab !== 'reserva' && (
        <BottomNavigation
          activeTab={activeTab}
          onTabChange={setActiveTab}
          permisosModulos={authUser?.rol === 'superadmin' || authUser?.rol === 'directora_clinica' ? undefined : authUser?.permisosModulos}
        />
      )}
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <ThemePaletteProvider>
      <MotionEffectsProvider>
        <SedeProvider>
          <TasaCambioProvider>
            <AppContent />
          </TasaCambioProvider>
        </SedeProvider>
      </MotionEffectsProvider>
    </ThemePaletteProvider>
  );
};

export default App;
