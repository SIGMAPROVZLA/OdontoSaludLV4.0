import React, { useState, useEffect, useRef } from 'react';
import { useTasaCambio } from '../../context/TasaCambioContext';
import { TabId } from './BottomNavigation';
import { NotificationCenterModal } from './NotificationCenterModal';
import {
  EVENT_SESION_ACTUALIZADA,
  getActiveSessionUser,
  getInitials,
} from '../../utils/userSession';

interface ClinicalHeaderProps {
  onNavigateTab?: (tab: TabId) => void;
}

export const ClinicalHeader: React.FC<ClinicalHeaderProps> = ({ onNavigateTab }) => {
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

  // Ocultar cabecera suavemente al deslizar hacia arriba y mostrarla al deslizar hacia abajo (AGENTS.md Capa 4)
  useEffect(() => {
    let ticking = false;

    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const currentY = window.pageYOffset || document.documentElement.scrollTop;
          
          if (currentY <= 20) {
            // Siempre visible en la parte superior
            setIsVisible(true);
          } else if (currentY > lastScrollY.current + 8) {
            // Scroll hacia abajo para avanzar contenido -> Ocultar suavemente
            setIsVisible(false);
          } else if (currentY < lastScrollY.current - 6) {
            // Deslizar hacia abajo (scroll hacia arriba para ver navegación) -> Revelar suavemente
            setIsVisible(true);
          }
          lastScrollY.current = Math.max(0, currentY);
          ticking = false;
        });
        ticking = true;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  return (
    <header
      className={`fixed top-0 w-full z-50 pt-[env(safe-area-inset-top,0px)] bg-surface-clean-white/85 backdrop-blur-xl shadow-[0_4px_24px_rgba(var(--palette-obsidian-rgb),0.08)] border-b border-border-subtle/80 transition-all duration-300 ease-in-out ${
        isVisible ? 'translate-y-0 opacity-100 pointer-events-auto' : '-translate-y-full opacity-0 pointer-events-none'
      }`}
    >
      <div className="h-16 px-gutter-mobile flex items-center justify-between gap-2 max-w-5xl mx-auto">
        {/* Izquierda: Logo OdontoSalud + Título OdontoSalud La Victoria + Subtítulo SIGMA LABS */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <img
            src="/brand/logo-odontosalud-vertical.png"
            alt="Logo OdontoSalud La Victoria"
            className="h-11 w-11 object-contain shrink-0"
          />

          <div className="flex flex-col min-w-0">
            <h1 className="font-display font-extrabold text-sm sm:text-base text-dental-deep-navy truncate leading-tight tracking-tight">
              OdontoSalud La Victoria
            </h1>

            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-[11px] font-bold text-primary tracking-wide truncate">
                Tecnologia SIGMA LABS
              </span>
            </div>
          </div>
        </div>

        {/* Derecha: Foto de Perfil con Bordes Verdes Animados e Indicador Numérico de Notificaciones */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="relative shrink-0">
            {activeUser && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-1 rounded-2xl border-2 border-emerald-400 animate-active-profile-ring"
              />
            )}
            <button
              type="button"
              onClick={() => (onNavigateTab ? onNavigateTab('login') : (window.location.hash = 'login'))}
              className={`relative z-10 w-10 h-10 flex items-center justify-center rounded-xl transition-all active:scale-90 cursor-pointer overflow-hidden ${
                activeUser
                  ? 'border-2 border-emerald-500 bg-surface-subtle-ice shadow-[0_0_0_2px_rgba(16,185,129,0.18)]'
                  : 'border border-border-subtle bg-surface-subtle-ice hover:bg-surface-container text-dental-deep-navy shadow-2xs'
              }`}
              title={
                activeUser
                  ? `${activeUser.nombres} • Perfil Activo (#login)`
                  : 'Iniciar Sesión / Validar Credenciales (#login)'
              }
            >
              {activeUser ? (
                activeUser.avatar && !avatarError ? (
                  <img
                    src={activeUser.avatar}
                    alt={activeUser.nombres}
                    onError={() => setAvatarError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="w-full h-full bg-dental-deep-navy text-white font-display font-black text-xs flex items-center justify-center">
                    {getInitials(activeUser.nombres)}
                  </span>
                )
              ) : (
                <span className="material-symbols-outlined text-[21px] text-primary">account_circle</span>
              )}
            </button>

            {/* Indicador numérico de notificaciones en la esquina inferior derecha del avatar */}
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
        </div>
      </div>

      {/* Modal / Panel Flotante del Centro de Notificaciones */}
      <NotificationCenterModal
        isOpen={notificationModalOpen}
        onClose={() => setNotificationModalOpen(false)}
        onNavigateTab={onNavigateTab}
      />
    </header>
  );
};
