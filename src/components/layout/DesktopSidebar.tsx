import React, { useState } from 'react';
import { useSede, SEDES_DISPONIBLES } from '../../context/SedeContext';
import { SedeId } from '../../types/clinical';
import { TabId } from './BottomNavigation';

interface DesktopSidebarProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  permisosModulos?: string[];
}

export const DesktopSidebar: React.FC<DesktopSidebarProps> = ({ activeTab, onTabChange, permisosModulos }) => {
  useSede();
  const [expandedInTablet, setExpandedInTablet] = useState(false);

  const navItems: { id: TabId; label: string; icon: string }[] = ([
    { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
    { id: 'agenda', label: 'Agenda de Citas', icon: 'calendar_today' },
    { id: 'coordinacion', label: 'Triaje & Citas Previas', icon: 'fact_check' },
    { id: 'reserva', label: 'Autoregistro Web', icon: 'add_alarm' },
    { id: 'odontograma', label: 'Pacientes y Odontograma', icon: 'dentistry' },
    { id: 'cobros', label: 'Presupuestos y Cobros', icon: 'payments' },
  ] as { id: TabId; label: string; icon: string }[]).filter(
    (item) => !permisosModulos || item.id === 'reserva' || permisosModulos.includes(item.id)
  );
  const canSeeData = !permisosModulos || permisosModulos.includes('data');
  const canSeeAdmin = !permisosModulos || permisosModulos.includes('superadmin');

  const labelVisibility = expandedInTablet ? 'inline' : 'hidden xl:inline';
  const blockVisibility = expandedInTablet ? 'block' : 'hidden xl:block';

  return (
    <aside
      className={`${
        expandedInTablet ? 'w-64' : 'w-[76px] xl:w-64'
      } bg-dental-deep-navy text-white flex flex-col shrink-0 h-full border-r border-dental-ambient-bg select-none relative z-20 transition-[width] duration-200`}
    >
      {/* 1. Cabecera Corporativa OdontoSalud La Victoria */}
      <div className="p-3 xl:p-4 border-b border-secondary/30 relative flex flex-col gap-2">
        <div
          className={`w-full flex items-center ${
            expandedInTablet ? 'justify-start gap-2.5 p-2.5' : 'justify-center xl:justify-start xl:gap-2.5 p-1.5 xl:p-2.5'
          } rounded-xl bg-dental-ambient-bg border border-secondary/40 text-left`}
        >
          <div className="w-10 h-10 xl:w-11 xl:h-11 rounded-xl bg-white flex items-center justify-center shrink-0 shadow-sm p-0.5">
            <img
              src="/brand/logo-odontosalud-vertical.png"
              alt="Logo OdontoSalud La Victoria"
              className="w-full h-full object-contain"
            />
          </div>
          <div className={`min-w-0 ${blockVisibility}`}>
            <h1 className="text-xs font-display font-extrabold text-white truncate leading-tight">
              OdontoSalud La Victoria
            </h1>
            <span className="text-[10px] font-bold tracking-wider text-secondary-fixed block truncate mt-0.5">
              Tecnologia SIGMA LABS
            </span>
          </div>
        </div>

        {/* Botón para expandir/contraer en tablet horizontal (1024px–1279px) */}
        <button
          type="button"
          onClick={() => setExpandedInTablet((prev) => !prev)}
          className="xl:hidden w-full py-1 rounded-lg bg-white/10 hover:bg-white/15 text-secondary-fixed text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
          title={expandedInTablet ? 'Contraer barra lateral' : 'Expandir barra lateral'}
        >
          <span className="material-symbols-outlined text-[16px]">
            {expandedInTablet ? 'chevron_left' : 'chevron_right'}
          </span>
          {expandedInTablet && <span>Contraer</span>}
        </button>
      </div>

      {/* 2. Lista de Navegación Principal */}
      <nav className="flex-1 p-2 xl:p-3 space-y-1.5 mt-1 overflow-y-auto scrollbar-thin">
        <div className={`px-3 pb-2 text-[10px] font-bold uppercase tracking-wider text-outline-variant ${blockVisibility}`}>
          Clínica & Operaciones
        </div>

        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={item.label}
              data-active={isActive ? 'true' : 'false'}
              onClick={() => onTabChange(item.id)}
              className={`motion-dock-item w-full flex items-center ${
                expandedInTablet ? 'justify-start gap-3 px-3.5' : 'justify-center xl:justify-start xl:gap-3 px-2 xl:px-3.5'
              } py-2.5 rounded-xl text-xs font-semibold transition-all active:scale-95 cursor-pointer ${
                isActive
                  ? 'bg-primary text-white shadow-[0_4px_16px_rgba(23,18,29,0.4)] border border-outline-variant/40'
                  : 'text-secondary-fixed hover:bg-dental-ambient-bg hover:text-white'
              }`}
            >
              <span className={`material-symbols-outlined text-[20px] shrink-0 ${isActive ? 'text-white' : 'text-outline-variant'}`}>
                {item.icon}
              </span>
              <span className={`truncate ${labelVisibility}`}>{item.label}</span>
            </button>
          );
        })}

        {(canSeeData || canSeeAdmin) && (
          <div className={`pt-4 px-3 pb-2 text-[10px] font-bold uppercase tracking-wider text-outline-variant ${blockVisibility}`}>
            Administración & Gobernanza
          </div>
        )}

        {canSeeData && (
          <button
            type="button"
            title="Control de Data"
            onClick={() => onTabChange('data')}
            className={`w-full flex items-center ${
              expandedInTablet ? 'justify-start gap-3 px-3.5' : 'justify-center xl:justify-start xl:gap-3 px-2 xl:px-3.5'
            } py-2.5 rounded-xl text-xs font-semibold transition-all active:scale-95 cursor-pointer ${
              activeTab === 'data'
                ? 'bg-primary text-white shadow-[0_4px_16px_rgba(23,18,29,0.4)] border border-outline-variant/40'
                : 'text-secondary-fixed hover:bg-dental-ambient-bg hover:text-white'
            }`}
          >
            <span
              className={`material-symbols-outlined text-[20px] shrink-0 ${
                activeTab === 'data' ? 'text-white' : 'text-outline-variant'
              }`}
            >
              database
            </span>
            <span className={`truncate ${labelVisibility}`}>Control de Data</span>
          </button>
        )}

        {canSeeAdmin && (
          <button
            type="button"
            title="SuperAdmin & Edge"
            onClick={() => onTabChange('superadmin')}
            className={`w-full flex items-center ${
              expandedInTablet ? 'justify-between px-3.5' : 'justify-center xl:justify-between px-2 xl:px-3.5'
            } py-2.5 rounded-xl text-xs font-semibold transition-all active:scale-95 cursor-pointer ${
              activeTab === 'superadmin'
                ? 'bg-primary text-white shadow-[0_4px_16px_rgba(var(--color-primary-rgb),0.4)] border border-vibrant-cyan/40'
              : 'text-secondary-fixed hover:bg-dental-ambient-bg hover:text-white'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`material-symbols-outlined text-[20px] shrink-0 ${
                activeTab === 'superadmin' ? 'text-white' : 'text-vibrant-cyan'
              }`}
            >
              shield_lock
            </span>
            <span className={`truncate ${labelVisibility}`}>SuperAdmin & Edge</span>
          </div>
          <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-primary/25 text-vibrant-cyan border border-vibrant-cyan/30 ${labelVisibility}`}>
            Live
          </span>
        </button>
        )}
      </nav>

      {/* 3. Footer de Sede y Conectividad */}
      <div className="p-3 xl:p-4 border-t border-secondary/30 flex items-center justify-center xl:justify-between text-xs text-outline-variant">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-status-success animate-pulse shrink-0" />
          <span className={`text-[11px] font-medium text-secondary-fixed ${labelVisibility}`}>
            Cloudflare D1 Sincronizado
          </span>
        </div>
        <span className={`text-[10px] font-mono text-outline-variant ${labelVisibility}`}>v4.0 Pro</span>
      </div>
    </aside>
  );
};
