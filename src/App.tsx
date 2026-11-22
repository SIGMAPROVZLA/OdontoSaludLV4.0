import React, { useState, useEffect, Suspense, lazy } from 'react';
import { SedeProvider } from './context/SedeContext';
import { TasaCambioProvider } from './context/TasaCambioContext';
import { ThemePaletteProvider } from './context/ThemePaletteContext';
import { ClinicalHeader } from './components/layout/ClinicalHeader';
import { BottomNavigation, TabId } from './components/layout/BottomNavigation';
import { useDeviceLayout } from './hooks/useDeviceLayout';
import { DesktopSidebar } from './components/layout/DesktopSidebar';
import { DesktopTopBar } from './components/layout/DesktopTopBar';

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
const LoginView = lazy(() => import('./components/auth/LoginView').then((m) => ({ default: m.LoginView })));

const ViewFallback: React.FC = () => (
  <div className="flex items-center justify-center py-16 text-sm text-slate-400">
    Cargando módulo clínico...
  </div>
);

const parseTabFromLocation = (): TabId => {
  if (typeof window === 'undefined') return 'dashboard';
  const cleanHash = window.location.hash.replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '').toLowerCase();
  const cleanPath = window.location.pathname.replace(/^\/+/, '').split('?')[0].replace(/\/+$/, '').toLowerCase();
  const target = cleanHash || cleanPath;

  if (target === 'reserva' || target === 'autoregistro' || target === 'citas' || target === 'cita') return 'reserva';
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
  if (tabParam === 'login' || tabParam === 'auth' || tabParam === 'acceso') return 'login';
  if (tabParam === 'coordinacion' || tabParam === 'triaje') return 'coordinacion';
  if (tabParam === 'agenda') return 'agenda';
  if (tabParam === 'odontograma') return 'odontograma';
  if (tabParam === 'cobros') return 'cobros';
  if (tabParam === 'data' || tabParam === 'control-data') return 'data';
  if (tabParam === 'superadmin' || tabParam === 'admin' || tabParam === 'usuarios' || tabParam === 'gobernanza') return 'superadmin';

  return 'dashboard';
};

export const AppContent: React.FC = () => {
  const [activeTab, setActiveTabState] = useState<TabId>(parseTabFromLocation);
  const { isDesktop } = useDeviceLayout();

  const setActiveTab = (tab: TabId) => {
    setActiveTabState(tab);
    if (typeof window !== 'undefined') {
      window.location.hash = tab === 'dashboard' ? '' : tab;
    }
  };

  useEffect(() => {
    const handleHashChange = () => {
      setActiveTabState(parseTabFromLocation());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const renderActiveView = () => (
    <Suspense fallback={<ViewFallback />}>
      {activeTab === 'dashboard' && <DashboardView onNavigateTab={setActiveTab} />}
      {activeTab === 'coordinacion' && <AppointmentCoordinationView onNavigateTab={setActiveTab} />}
      {activeTab === 'reserva' && <BookingFlow onBack={() => setActiveTab('dashboard')} onNavigateTab={setActiveTab} />}
      {activeTab === 'odontograma' && <OdontogramView onNavigateTab={setActiveTab} />}
      {activeTab === 'agenda' && <AgendaView onNavigateTab={setActiveTab} />}
      {activeTab === 'cobros' && <BillingView />}
      {activeTab === 'data' && <ControlDataView />}
      {activeTab === 'superadmin' && <SuperAdminView onNavigateTab={setActiveTab} />}
    </Suspense>
  );

  if (activeTab === 'login') {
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
      <div className="min-h-screen bg-surface flex font-sans text-on-surface antialiased overflow-hidden relative">
        {/* Barra Lateral Clínica de Google Stitch */}
        <DesktopSidebar activeTab={activeTab} onTabChange={setActiveTab} />

        {/* Contenedor Principal de Escritorio */}
        <div id="desktop-main-scroll" className="flex-1 flex flex-col min-h-screen overflow-y-auto relative z-10 bg-surface">
          {activeTab !== 'reserva' && <DesktopTopBar onNavigateTab={setActiveTab} />}
          
          <main className="flex-1 w-full max-w-7xl mx-auto p-6">
            {renderActiveView()}
          </main>
        </div>

        {/* Asistente Flotante Inteligente VictorIA */}
        <Suspense fallback={null}>
          <VictoriaAssistantModal />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface flex flex-col font-sans text-on-surface antialiased relative overflow-x-hidden">
      {/* Cabecera Móvil (la vista #reserva no lleva cabecera) */}
      {activeTab !== 'reserva' && <ClinicalHeader onNavigateTab={setActiveTab} />}

      {/* Contenido Principal con Safe-Areas móviles */}
      <main
        className={`flex-1 w-full max-w-5xl mx-auto px-gutter-mobile pb-safe relative z-10 ${
          activeTab === 'reserva' ? 'pt-4' : 'pt-20'
        }`}
      >
        {renderActiveView()}
      </main>

      {/* Asistente Flotante Inteligente VictorIA */}
      <Suspense fallback={null}>
        <VictoriaAssistantModal />
      </Suspense>

      {/* Barra de Navegación Inferior Móvil (la vista #reserva no lleva pie de aplicaciones) */}
      {activeTab !== 'reserva' && (
        <BottomNavigation activeTab={activeTab} onTabChange={setActiveTab} />
      )}
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <ThemePaletteProvider>
      <SedeProvider>
        <TasaCambioProvider>
          <AppContent />
        </TasaCambioProvider>
      </SedeProvider>
    </ThemePaletteProvider>
  );
};

export default App;
