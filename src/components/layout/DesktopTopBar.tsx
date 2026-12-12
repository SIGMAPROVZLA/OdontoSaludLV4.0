import React, { useState, useEffect, useRef } from 'react';
import { useSede } from '../../context/SedeContext';
import { useTasaCambio } from '../../context/TasaCambioContext';
import { TabId } from './BottomNavigation';
import { NotificationCenterModal } from './NotificationCenterModal';
import { DeterministicIdenticon } from '../../utils/identicon';
import {
  EVENT_SESION_ACTUALIZADA,
  getActiveSessionUser,
  getInitials,
} from '../../utils/userSession';
import { buildPublicBookingUrl } from '../../utils/publicPortalUrl';

interface DesktopTopBarProps {
  onNavigateTab: (tab: TabId) => void;
}

export const DesktopTopBar: React.FC<DesktopTopBarProps> = ({ onNavigateTab }) => {
  const { doctorActivo, sedeActiva, sedeId } = useSede();
  const { tasaBcv, notificaciones } = useTasaCambio();
  const unreadCount = notificaciones.filter((n) => !n.leido).length;
  const [notificationModalOpen, setNotificationModalOpen] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const [activeUser, setActiveUser] = useState<ReturnType<typeof getActiveSessionUser>>(() =>
    getActiveSessionUser()
  );
  const [avatarError, setAvatarError] = useState(false);
  const lastScrollY = useRef(0);

  useEffect(() => {
    const syncSession = () => {
      setActiveUser(getActiveSessionUser());
      setAvatarError(false);
    };
    window.addEventListener(EVENT_SESION_ACTUALIZADA, syncSession);
    window.addEventListener('storage', syncSession);
    return () => {
      window.removeEventListener(EVENT_SESION_ACTUALIZADA, syncSession);
      window.removeEventListener('storage', syncSession);
    };
  }, []);

  useEffect(() => {
    let ticking = false;
    const container = document.getElementById('desktop-main-scroll') || window;

    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const currentY =
            container instanceof HTMLElement
              ? container.scrollTop
              : window.pageYOffset || document.documentElement.scrollTop;

          if (currentY <= 20) {
            setIsVisible(true);
          } else if (currentY > lastScrollY.current + 8) {
            setIsVisible(false);
          } else if (currentY < lastScrollY.current - 6) {
            setIsVisible(true);
          }
          lastScrollY.current = Math.max(0, currentY);
          ticking = false;
        });
        ticking = true;
      }
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => container.removeEventListener('scroll', handleScroll);
  }, []);

  // Fecha legible
  const hoyTexto = new Date().toLocaleDateString('es-VE', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).toUpperCase();

  return (
    <header
      className={`sticky top-0 h-16 bg-surface-clean-white/85 backdrop-blur-xl border-b border-border-subtle/80 px-4 xl:px-6 flex items-center justify-between gap-3 shrink-0 shadow-[0_4px_24px_rgba(var(--palette-obsidian-rgb),0.06)] z-30 transition-all duration-300 ease-in-out ${
        isVisible ? 'translate-y-0 opacity-100 pointer-events-auto' : '-translate-y-full opacity-0 pointer-events-none'
      }`}
    >
      {/* 1. Cabecera Unificada: OdontoSalud La Victoria • Tecnologia SIGMA LABS */}
      <div className="flex items-center gap-3 min-w-0 shrink">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/brand/logo-odontosalud-vertical.png"
            alt="Logo OdontoSalud La Victoria"
            className="h-10 w-10 xl:h-11 xl:w-11 object-contain shrink-0"
          />
          <div className="min-w-0">
            <h1 className="font-display font-extrabold text-xs xl:text-sm text-dental-deep-navy leading-tight truncate">
              OdontoSalud La Victoria
            </h1>
            <p className="text-[10px] xl:text-[11px] font-bold text-primary tracking-wide leading-tight truncate">
              Tecnologia SIGMA LABS
            </p>
          </div>
        </div>

        <div className="hidden 2xl:flex items-center gap-2 pl-3 border-l border-border-subtle shrink-0">
          <span className="text-[11px] font-bold tracking-wider text-secondary whitespace-nowrap">
            {hoyTexto}
          </span>
        </div>
      </div>

      {/* 2. Botones de Acción Rápida (Compactos en tablet 1024px, completos en 1280px+) */}
      <div className="flex items-center gap-1.5 xl:gap-2.5 shrink-0">
        <button
          type="button"
          onClick={() => onNavigateTab('superadmin')}
          className="inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-2 rounded-xl bg-primary/10 hover:bg-primary/20 border border-primary/30 text-dental-deep-navy text-xs font-bold transition-all active:scale-95 shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
          title="Abrir Vista Independiente de SuperAdmin, Telemetría Edge & Motion Graphics"
        >
          <span className="w-2 h-2 rounded-full bg-primary animate-pulse shrink-0" />
          <span className="material-symbols-outlined text-[16px] text-emerald-700">shield_lock</span>
          <span className="hidden xl:inline">SuperAdmin Edge</span>
          <span className="xl:hidden">Edge</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('data')}
          className="inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-2 rounded-xl bg-surface-subtle-ice hover:bg-surface-container border border-border-subtle text-dental-deep-navy text-xs font-bold transition-all active:scale-95 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          title="Control de Data"
        >
          <span className="material-symbols-outlined text-[16px] text-primary">
            database
          </span>
          <span>Data</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (typeof window !== 'undefined') {
              localStorage.setItem('odontosalud_data_tab', 'pacientes');
              localStorage.setItem('odontosalud_data_open_pac_form', '1');
              window.dispatchEvent(new CustomEvent('odontosalud_quick_action', { detail: { tab: 'pacientes', action: 'new_patient' } }));
            }
            onNavigateTab('data');
          }}
          className="inline-flex items-center gap-1.5 px-2.5 xl:px-3.5 py-2 rounded-xl bg-surface-subtle-ice hover:bg-surface-container border border-border-subtle text-dental-deep-navy text-xs font-bold transition-all active:scale-95 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          title="Registrar Nuevo Paciente en Control de Data"
        >
          <span className="material-symbols-outlined text-[16px] text-primary">
            person_add
          </span>
          <span className="hidden xl:inline">+ Nuevo Paciente</span>
          <span className="xl:hidden">Paciente</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (typeof window !== 'undefined') {
              localStorage.setItem('odontosalud_ficha_focus', 'presupuesto');
            }
            onNavigateTab('odontograma');
          }}
          className="inline-flex items-center gap-1.5 px-2.5 xl:px-3.5 py-2 rounded-xl bg-surface-subtle-ice hover:bg-surface-container border border-border-subtle text-dental-deep-navy text-xs font-bold transition-all active:scale-95 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          title="Crear Presupuesto Clínico en Ficha"
        >
          <span className="material-symbols-outlined text-[16px] text-tertiary">
            post_add
          </span>
          <span className="hidden xl:inline">+ Crear Presupuesto</span>
          <span className="xl:hidden">Presupuesto</span>
        </button>

        <a
          href={buildPublicBookingUrl({ sede: sedeId, src: 'app' })}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3 xl:px-4 py-2 rounded-xl bg-primary hover:bg-dental-deep-navy text-white text-xs font-bold transition-all active:scale-95 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          title="Agendar Nueva Cita"
        >
          <span className="material-symbols-outlined text-[16px]">
            add_circle
          </span>
          <span className="hidden sm:inline">+ Cita</span>
          <span className="hidden 2xl:inline">Nueva</span>
        </a>

        <div className="h-6 w-px bg-border-subtle mx-0.5 xl:mx-1 shrink-0" />

        {/* Perfil Activo con Bordes Verdes Animados e Indicador Numérico de Notificaciones */}
        <div className="flex items-center gap-2.5 pl-1">
          <div className="relative shrink-0">
            {activeUser && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-1 rounded-2xl border-2 border-emerald-400 animate-active-profile-ring"
              />
            )}
            <button
              type="button"
              onClick={() => onNavigateTab('login')}
              className={`relative z-10 w-10 h-10 rounded-xl flex items-center justify-center overflow-hidden transition-all active:scale-95 cursor-pointer ${
                activeUser
                  ? 'border-2 border-emerald-500 bg-surface-subtle-ice shadow-[0_0_0_2px_rgba(16,185,129,0.18)]'
                  : 'border border-primary/30 bg-surface-subtle-ice shadow-2xs'
              }`}
              title={
                activeUser
                  ? `${activeUser.nombres} • Perfil Activo (#login)`
                  : 'Sesión Clínica / Validar Credenciales (#login)'
              }
            >
              {activeUser?.avatar && !avatarError ? (
                <img
                  src={activeUser.avatar}
                  alt={activeUser.nombres}
                  onError={() => setAvatarError(true)}
                  className="w-full h-full object-cover"
                />
              ) : activeUser ? (
                <div className="w-full h-full bg-dental-deep-navy text-white font-display font-black text-xs flex items-center justify-center">
                  {getInitials(activeUser.nombres)}
                </div>
              ) : (
                <DeterministicIdenticon seed={doctorActivo} name={doctorActivo} size={40} />
              )}
            </button>

            <button
              type="button"
              aria-label={`Avisos y Tasa BCV (${unreadCount} sin leer)`}
              onClick={() => setNotificationModalOpen(true)}
              className={`absolute -bottom-1.5 -right-1.5 z-20 min-w-[20px] h-5 px-1 rounded-full text-[10px] font-black leading-none flex items-center justify-center text-white ring-2 ring-white shadow-sm cursor-pointer active:scale-90 transition-transform ${
                unreadCount > 0 ? 'bg-status-danger' : 'bg-amber-500'
              }`}
              title={`Avisos OdontoSalud (${unreadCount} sin leer) • Tasa BCV: ${Number(tasaBcv).toFixed(2)} Bs/$`}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </button>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab('login')}
            className="hidden xl:flex flex-col text-left min-w-0 cursor-pointer hover:opacity-80 transition-opacity"
            title={
              activeUser
                ? `${activeUser.nombres} • Sesión Activa (#login)`
                : 'Sesión Clínica / Validar Credenciales (#login)'
            }
          >
            <span className="text-xs font-bold text-dental-deep-navy leading-tight truncate max-w-[160px]">
              {activeUser ? activeUser.nombres : doctorActivo}
            </span>
            <span className="text-[10px] text-primary font-semibold flex items-center gap-1">
              <span>{sedeActiva.nombre}</span>
              <span>•</span>
              <span className="underline">Sesión</span>
            </span>
          </button>
        </div>
      </div>

      <NotificationCenterModal
        isOpen={notificationModalOpen}
        onClose={() => setNotificationModalOpen(false)}
        onNavigateTab={onNavigateTab}
      />
    </header>
  );
};
