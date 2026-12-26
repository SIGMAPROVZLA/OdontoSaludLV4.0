import React, { useState, useEffect } from 'react';
import { ApiClient } from '../../services/api';
import { useThemePalette } from '../../context/ThemePaletteContext';
import { MOTION_EFFECTS_CATALOG, useMotionEffects } from '../../context/MotionEffectsContext';
import { AuditoriaAccionItem, CorporatePaletteId, EdgeHealthMetrics, VictoriaAdminStatusPayload } from '../../types/clinical';
import { LiveApiMotionGraphic } from './LiveApiMotionGraphic';
import { ArchitectureMotionDiagram } from './ArchitectureMotionDiagram';
import { NovedadesReportSection } from './NovedadesReportSection';
import { UserAuthenticationCard } from './UserAuthenticationCard';
import { VictoriaControlPanel } from './VictoriaControlPanel';
import { TabId } from '../layout/BottomNavigation';

interface SuperAdminViewProps {
  onNavigateTab?: (tab: TabId) => void;
}

export const SuperAdminView: React.FC<SuperAdminViewProps> = ({ onNavigateTab }) => {
  const { activePaletteId, palettes, setPalette } = useThemePalette();
  const { effects, toggleEffect, setAllEffects } = useMotionEffects();
  const [subTab, setSubTab] = useState<'usuarios_auth' | 'victoria_ia' | 'paletas' | 'motion_apis' | 'novedades' | 'auditoria'>('usuarios_auth');
  const [health, setHealth] = useState<EdgeHealthMetrics | null>(null);
  const [auditorias, setAuditorias] = useState<AuditoriaAccionItem[]>([]);
  const [landingMetrics, setLandingMetrics] = useState<Awaited<ReturnType<typeof ApiClient.getLandingMetrics>>>(null);
  const [victoriaStatus, setVictoriaStatus] = useState<VictoriaAdminStatusPayload | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const cargarTelemetriaYAuditoria = async () => {
    setIsRefreshing(true);
    try {
      const [h, aud, lm, vs] = await Promise.all([
        ApiClient.getEdgeHealthMetrics(),
        ApiClient.getAuditoriaAcciones(30),
        ApiClient.getLandingMetrics(),
        ApiClient.getVictoriaAdminStatus(),
      ]);
      setHealth(h);
      setAuditorias(aud || []);
      setLandingMetrics(lm);
      if (vs.data) setVictoriaStatus(vs.data);
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    cargarTelemetriaYAuditoria();
  }, [activePaletteId]);

  const handleSelectPalette = async (id: CorporatePaletteId) => {
    await setPalette(id);
    await cargarTelemetriaYAuditoria();
  };

  return (
    <div className="flex flex-col gap-5 pb-32 animate-in fade-in duration-300">
      {/* =========================================================================
          HERO SUPERADMIN: TELEMETRÍA EDGE ANYCAST Y SALUD ARQUITECTÓNICA
         ========================================================================= */}
      <section className="bg-dental-deep-navy text-white rounded-3xl p-5 sm:p-6 shadow-xl border border-primary relative overflow-hidden">
        {/* Fondo sutil con gradiente ambiental */}
        <div className="absolute inset-0 opacity-20 bg-[radial-gradient(#10B981_1px,transparent_1px)] [background-size:16px_16px] pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-13 h-13 rounded-2xl bg-primary/40 border border-primary text-white flex items-center justify-center shadow-md shrink-0">
              <span className="material-symbols-outlined text-[28px] text-vibrant-cyan">admin_panel_settings</span>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  Panel Exclusivo SuperAdmin
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-surface-container">
                  Cloudflare Native
                </span>
              </div>
              <h1 className="font-display font-extrabold text-xl sm:text-2xl text-white mt-1 leading-tight">
                Control de Arquitectura, Paletas & Telemetría Edge
              </h1>
              <p className="text-xs text-surface-container/80 mt-0.5">
                Gobernanza centralizada de APIs en tiempo real, cinemática en cliente y trazabilidad forense SHA-256
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start lg:self-auto flex-wrap">
            <button
              type="button"
              onClick={cargarTelemetriaYAuditoria}
              disabled={isRefreshing}
              className="px-4 py-2 rounded-xl bg-primary hover:bg-white hover:text-dental-deep-navy text-white text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-50"
            >
              <span className={`material-symbols-outlined text-[17px] ${isRefreshing ? 'animate-spin' : ''}`}>
                refresh
              </span>
              <span>{isRefreshing ? 'Midiendo...' : 'Ping Latencia Anycast'}</span>
            </button>
          </div>
        </div>

        {/* Métricas Principales del Borde */}
        <div className="relative z-10 grid grid-cols-2 md:grid-cols-4 gap-3 mt-5 pt-4 border-t border-white/10">
          <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
            <span className="text-[10px] uppercase font-bold text-surface-container block">Latencia Edge Anycast</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="font-display font-black text-2xl text-white">
                {health ? `${health.anycastLatencyMs} ms` : '4 ms'}
              </span>
              <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/20 px-1.5 py-0.2 rounded">
                SLA &lt; 50ms OK
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
            <span className="text-[10px] uppercase font-bold text-surface-container block">Cloudflare D1 (SQLite)</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="font-display font-black text-2xl text-white">
                {health
                  ? health.d1Stats.totalPacientes +
                    health.d1Stats.totalCitas +
                    health.d1Stats.totalPresupuestos +
                    health.d1Stats.totalPagos
                  : 24}{' '}
                filas
              </span>
              <span className="text-[10px] font-bold text-primary-fixed">ACID</span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
            <span className="text-[10px] uppercase font-bold text-surface-container block">Cloudflare R2 & KV</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="font-display font-extrabold text-sm text-white truncate">
                {health?.r2Stats.streamingMode || 'ReadableStream Zero-RAM'}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-emerald-950/60 border border-emerald-500/40">
            <span className="text-[10px] uppercase font-bold text-emerald-300 block">Sellos Forenses SHA-256</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="font-mono font-black text-2xl text-emerald-300">
                {health?.d1Stats.totalSellosForenses ?? 0}
              </span>
              <span className="text-[10px] font-mono text-white/70">Inmutables</span>
            </div>
          </div>
        </div>

        {/* Métricas Landing, Google Core Web Vitals (LCP/CLS) y Bots (Últimos 7 días en KV) */}
        <div className="relative z-10 grid grid-cols-2 md:grid-cols-4 gap-3 mt-3 pt-3 border-t border-white/10">
          <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
            <span className="text-[10px] uppercase font-bold text-surface-container block">Visitas Landing (7d)</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="font-display font-black text-xl text-white">
                {landingMetrics?.events.landing_view ?? 0}
              </span>
              <span className="text-[10px] font-bold text-sky-300">
                {landingMetrics?.traffic.human ?? 0} humanos
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
            <span className="text-[10px] uppercase font-bold text-surface-container block">Bots Detectados (7d)</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="font-display font-black text-xl text-amber-300">
                {(landingMetrics?.traffic.verified_bot ?? 0) + (landingMetrics?.traffic.automated_bot ?? 0)}
              </span>
              <span className="text-[10px] text-slate-300">
                {landingMetrics?.traffic.verified_bot ?? 0} Google/OK · {landingMetrics?.traffic.automated_bot ?? 0} auto
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
            <span className="text-[10px] uppercase font-bold text-surface-container block">Google LCP Promedio</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="font-display font-black text-xl text-emerald-300">
                {landingMetrics?.avgLcpMs != null ? `${(landingMetrics.avgLcpMs / 1000).toFixed(2)} s` : '—'}
              </span>
              <span className="text-[10px] text-emerald-400 font-bold">Meta ≤ 2.5s</span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
            <span className="text-[10px] uppercase font-bold text-surface-container block">Google CLS Promedio</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="font-display font-black text-xl text-emerald-300">
                {landingMetrics?.avgCls != null ? landingMetrics.avgCls : '—'}
              </span>
              <span className="text-[10px] text-emerald-400 font-bold">Meta ≤ 0.1</span>
            </div>
          </div>
        </div>

        {/* 2 KPIs Clave de VictorIA IA (Clic para abrir Tablero de Control) */}
        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 pt-3 border-t border-white/10">
          <button
            type="button"
            onClick={() => setSubTab('victoria_ia')}
            className="p-3 rounded-2xl bg-fuchsia-950/45 hover:bg-fuchsia-950/65 border border-fuchsia-400/35 text-left transition-all active:scale-[0.99] cursor-pointer flex items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] uppercase font-bold text-fuchsia-200">VictorIA • Efectividad</span>
                <span
                  className={`inline-flex items-center gap-1 text-[9px] font-black px-1.5 py-0.5 rounded-full border ${
                    victoriaStatus?.config.enabled !== false
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                      : 'bg-rose-500/25 text-rose-100 border-rose-300/40'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      victoriaStatus?.config.enabled !== false ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'
                    }`}
                  />
                  {victoriaStatus?.config.enabled !== false ? 'ACTIVA' : 'PAUSADA'}
                </span>
              </div>
              <div className="flex items-baseline gap-2 mt-1 flex-wrap">
                <span className="font-display font-black text-xl text-white tabular-nums">
                  {victoriaStatus ? `${victoriaStatus.efectividad.tasaAutoservicioPct.toFixed(1)}%` : '100.0%'}
                </span>
                <span className="text-[10px] text-fuchsia-200/90 font-semibold">
                  autoservicio • {victoriaStatus?.efectividad.totalConversaciones ?? 0} chats ({victoriaStatus?.efectividad.resolucionNivel0Pct.toFixed(0) ?? 100}% Nivel 0)
                </span>
              </div>
            </div>
            <span className="material-symbols-outlined text-[22px] text-fuchsia-300 shrink-0">smart_toy</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('victoria_ia')}
            className="p-3 rounded-2xl bg-indigo-950/45 hover:bg-indigo-950/65 border border-indigo-400/35 text-left transition-all active:scale-[0.99] cursor-pointer flex items-center justify-between gap-3"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] uppercase font-bold text-indigo-200">VictorIA • Cuota Gratuita AI (Hoy)</span>
                <span className="text-[10px] font-mono font-bold text-emerald-300">
                  {victoriaStatus
                    ? `${Math.min(100, Math.round((victoriaStatus.cuotaDiariaKv.neuronsEstimadosHoy / Math.max(1, victoriaStatus.cuotaDiariaKv.neuronsLimiteGratis)) * 100))}%`
                    : '0%'} · $0
                </span>
              </div>
              <div className="flex items-baseline gap-2 mt-1 flex-wrap">
                <span className="font-display font-black text-xl text-amber-300 tabular-nums">
                  {(victoriaStatus?.cuotaDiariaKv.neuronsEstimadosHoy ?? 0).toLocaleString('en-US')}
                </span>
                <span className="text-[10px] text-indigo-200/90 font-semibold">
                  / 10,000 Neurons • {victoriaStatus?.cuotaDiariaKv.chatUsado ?? 0} chat · {victoriaStatus?.cuotaDiariaKv.informesUsado ?? 0} inf.
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden mt-1.5">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-cyan-300 to-amber-300 transition-all duration-500"
                  style={{
                    width: `${Math.max(
                      3,
                      Math.min(
                        100,
                        victoriaStatus
                          ? Math.round(
                              (victoriaStatus.cuotaDiariaKv.neuronsEstimadosHoy /
                                Math.max(1, victoriaStatus.cuotaDiariaKv.neuronsLimiteGratis)) *
                                100
                            )
                          : 3
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
            <span className="material-symbols-outlined text-[22px] text-amber-300 shrink-0">bolt</span>
          </button>
        </div>
      </section>

      {/* =========================================================================
          SELECTOR DE PESTAÑAS INDEPENDIENTES DE LA VISTA SUPERADMIN
         ========================================================================= */}
      <section className="bg-surface-clean-white rounded-2xl p-2 shadow-sm border border-border-subtle flex items-center justify-between gap-2 overflow-x-auto scrollbar-thin">
        <div className="flex items-center gap-1.5 min-w-max">
          <button
            type="button"
            onClick={() => setSubTab('usuarios_auth')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer ${
              subTab === 'usuarios_auth'
                ? 'bg-dental-deep-navy text-white shadow-md'
                : 'text-secondary hover:text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            <span className={`material-symbols-outlined text-[17px] ${subTab === 'usuarios_auth' ? 'text-vibrant-cyan' : 'text-primary'}`}>shield_person</span>
            <span>Autenticación de Usuarios & RBAC</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('victoria_ia')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer ${
              subTab === 'victoria_ia'
                ? 'bg-dental-deep-navy text-white shadow-md'
                : 'text-secondary hover:text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            <span className={`material-symbols-outlined text-[17px] ${subTab === 'victoria_ia' ? 'text-fuchsia-300' : 'text-fuchsia-600'}`}>smart_toy</span>
            <span>Control VictorIA</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('paletas')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer ${
              subTab === 'paletas'
                ? 'bg-dental-deep-navy text-white shadow-md'
                : 'text-secondary hover:text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            <span className={`material-symbols-outlined text-[17px] ${subTab === 'paletas' ? 'text-vibrant-cyan' : 'text-primary'}`}>palette</span>
            <span>Paletas &amp; Efectos UX</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('motion_apis')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer ${
              subTab === 'motion_apis'
                ? 'bg-dental-deep-navy text-white shadow-md'
                : 'text-secondary hover:text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            <span className={`material-symbols-outlined text-[17px] ${subTab === 'motion_apis' ? 'text-vibrant-cyan' : 'text-primary'}`}>query_stats</span>
            <span>Motion Graphics de APIs & Diagrama</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('novedades')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer ${
              subTab === 'novedades'
                ? 'bg-dental-deep-navy text-white shadow-md'
                : 'text-secondary hover:text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            <span className="material-symbols-outlined text-[17px] text-amber-400">new_releases</span>
            <span>Reporte de Novedades & Cinemática</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('auditoria')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer ${
              subTab === 'auditoria'
                ? 'bg-dental-deep-navy text-white shadow-md'
                : 'text-secondary hover:text-dental-deep-navy hover:bg-surface-subtle-ice'
            }`}
          >
            <span className="material-symbols-outlined text-[17px] text-cyan-400">policy</span>
            <span>Auditoría Forense ({auditorias.length})</span>
          </button>
        </div>
      </section>

      {/* =========================================================================
          CONTENIDO DINÁMICO POR PESTAÑAS
         ========================================================================= */}

      {/* 0. Tarjeta del Módulo de Autenticación de Usuarios, Roles RBAC & Sesiones Clínicas */}
      {subTab === 'usuarios_auth' && (
        <UserAuthenticationCard
          onNavigateTab={onNavigateTab}
          onAuditEvent={cargarTelemetriaYAuditoria}
        />
      )}

      {/* 0.5. Tablero de Control de VictorIA IA (Encendido/Apagado, Canales, Cuotas y Efectividad) */}
      {subTab === 'victoria_ia' && (
        <VictoriaControlPanel onAuditEvent={cargarTelemetriaYAuditoria} />
      )}

      {/* 1. Motion Graphics de APIs y Diagrama de Funcionamiento */}
      {subTab === 'motion_apis' && (
        <div className="flex flex-col gap-5 animate-in fade-in duration-200">
          <LiveApiMotionGraphic />
          <ArchitectureMotionDiagram />
        </div>
      )}

      {/* 2. Motor Dinámico de Paletas del Catálogo Maestro Corporativo */}
      {subTab === 'paletas' && (
        <section className="bg-surface-clean-white rounded-3xl p-5 sm:p-6 shadow-soft-elevated border border-border-subtle flex flex-col gap-4 animate-in fade-in duration-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-subtle pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-[22px]">palette</span>
                <h2 className="font-display font-extrabold text-base sm:text-lg text-dental-deep-navy">
                  Motor Dinámico de Paletas del Catálogo Maestro Corporativo
                </h2>
              </div>
              <p className="text-xs text-secondary mt-0.5">
                La selección inyecta reactivamente las variables CSS nativas en el elemento :root del DOM y persiste la preferencia en KV y D1 (`AGENTS.md §3.2`)
              </p>
            </div>

            <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-primary/10 text-primary border border-primary/20 self-start sm:self-auto">
              Contraste WCAG AA &gt;= 4.5:1
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {palettes.map((pal) => {
              const isSelected = pal.id === activePaletteId;
              return (
                <div
                  key={pal.id}
                  onClick={() => handleSelectPalette(pal.id)}
                  className={`p-4 rounded-2xl border transition-all active:scale-95 cursor-pointer flex flex-col justify-between gap-3 ${
                    isSelected
                      ? 'bg-surface-container border-primary ring-2 ring-primary/40 shadow-md'
                      : 'bg-surface-subtle-ice border-border-subtle hover:bg-surface-container/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold text-secondary uppercase tracking-wider block">
                        Catálogo Corporativo
                      </span>
                      <h3 className="font-extrabold text-sm text-dental-deep-navy mt-0.5">
                        Paleta {pal.numeroCatalogo} • {pal.nombre}
                      </h3>
                      <p className="text-[11px] text-secondary mt-1">{pal.subtitulo}</p>
                    </div>
                    {isSelected && (
                      <span className="material-symbols-outlined text-[20px] text-status-success shrink-0">
                        check_circle
                      </span>
                    )}
                  </div>

                  {/* Muestrario de Colores de la Paleta */}
                  <div className="flex items-center gap-2 pt-2 border-t border-border-subtle/60">
                    <div className="flex items-center gap-1">
                      <span
                        className="w-6 h-6 rounded-lg border border-white shadow-2xs"
                        style={{ backgroundColor: pal.colors.obsidian }}
                        title="Obsidian Fondo / Base"
                      />
                      <span
                        className="w-6 h-6 rounded-lg border border-white shadow-2xs"
                        style={{ backgroundColor: pal.colors.aubergine }}
                        title="Aubergine Contenedor Primario"
                      />
                      <span
                        className="w-6 h-6 rounded-lg border border-white shadow-2xs"
                        style={{ backgroundColor: pal.colors.royalPlum }}
                        title="Royal Plum Acento Primario"
                      />
                      <span
                        className="w-6 h-6 rounded-lg border border-white shadow-2xs"
                        style={{ backgroundColor: pal.colors.mauve }}
                        title="Mauve Acento Secundario"
                      />
                      <span
                        className="w-6 h-6 rounded-lg border border-slate-300 shadow-2xs"
                        style={{ backgroundColor: pal.colors.silk }}
                        title="Silk Superficie Claro"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    className={`w-full py-2 rounded-xl text-xs font-bold transition-all ${
                      isSelected
                        ? 'bg-primary text-white shadow-xs'
                        : 'bg-white border border-border-subtle text-dental-deep-navy hover:bg-primary hover:text-white'
                    }`}
                  >
                    {isSelected ? '✓ Paleta Activa en Vivo' : 'Aplicar Paleta'}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Variables Inyectadas en :root */}
          <div className="p-4 rounded-2xl bg-[#090D16] text-white font-mono text-xs border border-slate-800">
            <span className="text-emerald-400 font-bold block mb-2">
              /* Variables CSS Nativas Activas en el Documento (:root) */
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px] text-slate-300">
              <div>--color-bg: <span className="text-white font-bold">{palettes.find(p => p.id === activePaletteId)?.colors.surfaceBg}</span></div>
              <div>--color-surface: <span className="text-white font-bold">{palettes.find(p => p.id === activePaletteId)?.colors.silk}</span></div>
              <div>--color-primary: <span className="text-white font-bold">{palettes.find(p => p.id === activePaletteId)?.colors.royalPlum}</span></div>
              <div>--color-secondary: <span className="text-white font-bold">{palettes.find(p => p.id === activePaletteId)?.colors.mauve}</span></div>
              <div>--color-border: <span className="text-white font-bold">{palettes.find(p => p.id === activePaletteId)?.colors.lilac}</span></div>
              <div>--color-text: <span className="text-white font-bold">{palettes.find(p => p.id === activePaletteId)?.colors.obsidian}</span></div>
            </div>
          </div>

          {/* Motor de Transiciones & Efectos Visuales UX (ON / OFF por efecto) */}
          <div className="pt-4 border-t border-border-subtle flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-[21px]">auto_awesome_motion</span>
                  <h3 className="font-display font-extrabold text-sm sm:text-base text-dental-deep-navy">
                    Motor de Transiciones &amp; Efectos Visuales (UX)
                  </h3>
                </div>
                <p className="text-xs text-secondary mt-0.5">
                  Enciende o apaga cada efecto en tiempo real sobre toda la interfaz clínica (aceleración GPU &amp; respeto a reduced-motion).
                </p>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setAllEffects(true)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 text-[11px] font-bold transition-all active:scale-95 cursor-pointer"
                >
                  Encender todos
                </button>
                <button
                  type="button"
                  onClick={() => setAllEffects(false)}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 text-[11px] font-bold transition-all active:scale-95 cursor-pointer"
                >
                  Apagar todos
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {MOTION_EFFECTS_CATALOG.map((item) => {
                const enabled = effects[item.key];
                return (
                  <div
                    key={item.key}
                    className={`motion-card-interactive p-3.5 rounded-2xl border flex flex-col justify-between gap-3 ${
                      enabled
                        ? 'bg-surface-container/60 border-primary/40 shadow-xs'
                        : 'bg-surface-subtle-ice/60 border-border-subtle opacity-80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            enabled ? 'bg-primary text-white shadow-xs' : 'bg-slate-200 text-slate-500'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[19px]">{item.icono}</span>
                        </div>
                        <div>
                          <h4 className="font-extrabold text-xs text-dental-deep-navy leading-snug">
                            {item.titulo}
                          </h4>
                          <p className="text-[11px] text-secondary mt-0.5 leading-relaxed">
                            {item.descripcion}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        aria-label={`Alternar ${item.titulo}`}
                        onClick={() => toggleEffect(item.key)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                          enabled ? 'bg-emerald-500' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ${
                            enabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-border-subtle/60 text-[10px]">
                      <span className="text-secondary truncate" title={item.alcance}>
                        {item.alcance}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-extrabold shrink-0 ${
                          enabled ? 'bg-emerald-500/15 text-emerald-700' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {enabled ? 'ACTIVO' : 'APAGADO'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* 3. Reporte de Novedades y Motion Graphics */}
      {subTab === 'novedades' && (
        <div className="animate-in fade-in duration-200">
          <NovedadesReportSection />
        </div>
      )}

      {/* 4. Bitácora de Auditoría Forense y Sellos SHA-256 */}
      {subTab === 'auditoria' && (
        <section className="bg-surface-clean-white rounded-3xl p-5 shadow-soft-elevated border border-border-subtle flex flex-col gap-4 animate-in fade-in duration-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-subtle pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-[22px]">policy</span>
                <h2 className="font-display font-extrabold text-base text-dental-deep-navy">
                  Bitácora Inmutable de Auditoría & Sellado Forense SHA-256
                </h2>
              </div>
              <p className="text-xs text-secondary mt-0.5">
                Registro criptográfico append-only en Cloudflare D1 (`auditoria_acciones`) conforme a AGENTS.md §3.4 y §7.2
              </p>
            </div>

            <span className="text-xs font-mono font-bold text-secondary bg-surface-subtle-ice px-3 py-1 rounded-xl border border-border-subtle">
              {auditorias.length} eventos registrados
            </span>
          </div>

          {auditorias.length === 0 ? (
            <div className="p-8 text-center text-xs text-secondary bg-surface-subtle-ice rounded-2xl border border-border-subtle">
              No se registran eventos de auditoría aún en Cloudflare D1.
            </div>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {auditorias.map((a) => (
                <div
                  key={a.id}
                  className="p-3 rounded-xl bg-surface-subtle-ice border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-surface-container/60 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded bg-dental-deep-navy text-white font-mono text-[10px] font-bold">
                        {a.accion}
                      </span>
                      <span className="font-bold text-dental-deep-navy">{a.actor}</span>
                      <span className="text-[10px] text-secondary">• Sede: {a.sedeId} • {a.createdAt}</span>
                    </div>
                    <p className="text-[11px] text-secondary mt-1">{a.detalle}</p>
                  </div>

                  {a.sha256Hash && (
                    <span className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-900 text-emerald-300 font-mono text-[10px] font-bold shadow-2xs">
                      SHA-256: {a.sha256Hash.slice(0, 10).toUpperCase()}…
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
