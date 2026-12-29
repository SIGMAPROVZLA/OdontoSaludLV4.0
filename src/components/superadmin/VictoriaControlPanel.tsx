import React, { useCallback, useEffect, useState } from 'react';
import { ApiClient } from '../../services/api';
import { ToothLoadingOverlay, type ToothOverlayStatus } from '../booking/ToothLoadingOverlay';
import type {
  VictoriaAdminStatusPayload,
  VictoriaChatAuditReport,
  VictoriaRuntimeConfig,
} from '../../types/clinical';

interface VictoriaControlPanelProps {
  onAuditEvent?: () => void;
}

export const VictoriaControlPanel: React.FC<VictoriaControlPanelProps> = ({ onAuditEvent }) => {
  const [status, setStatus] = useState<VictoriaAdminStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [chatCapInput, setChatCapInput] = useState<number>(250);
  const [reportCapInput, setReportCapInput] = useState<number>(40);
  const [guidelinesInput, setGuidelinesInput] = useState<string>('');
  const [auditReport, setAuditReport] = useState<VictoriaChatAuditReport | null>(null);
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [overlayOpen, setOverlayOpen] = useState(false);
  const [overlayStatus, setOverlayStatus] = useState<ToothOverlayStatus>('loading');
  const [overlayTitle, setOverlayTitle] = useState('Actualizando VictorIA...');
  const [overlaySubtitle, setOverlaySubtitle] = useState('Sincronizando configuración en Cloudflare KV');

  const [pingResult, setPingResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    level?: string;
    modelUsed?: string;
    replyPreview?: string;
    error?: string;
  } | null>(null);
  const [isPinging, setIsPinging] = useState(false);

  const cargarEstado = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await ApiClient.getVictoriaAdminStatus();
    if (res.data) {
      setStatus(res.data);
      setChatCapInput(res.data.config.maxDailyChatAi);
      setReportCapInput(res.data.config.maxDailyReportAi);
      setGuidelinesInput(res.data.config.customGuidelines || '');
    } else {
      setError(res.error || 'No se pudo cargar el tablero de control de VictorIA.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    cargarEstado();
  }, [cargarEstado]);

  const applyConfigPatch = async (patch: Partial<VictoriaRuntimeConfig>, label: string) => {
    setOverlayTitle(label);
    setOverlaySubtitle('Aplicando política en Cloudflare KV y sellando auditoría D1...');
    setOverlayStatus('loading');
    setOverlayOpen(true);

    const res = await ApiClient.saveVictoriaConfig(patch);
    if (res.ok && res.config) {
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              config: res.config!,
              cuotaDiariaKv: {
                ...prev.cuotaDiariaKv,
                chatTope: res.config!.maxDailyChatAi,
                informesTope: res.config!.maxDailyReportAi,
              },
            }
          : prev
      );
      setOverlayStatus('success');
      setOverlayTitle('Configuración guardada');
      setOverlaySubtitle('Cambio activo en el borde global de Cloudflare.');
      onAuditEvent?.();
      setTimeout(() => setOverlayOpen(false), 900);
    } else {
      setOverlayStatus('error');
      setOverlayTitle('Error al guardar');
      setOverlaySubtitle(res.error || 'Intenta nuevamente.');
      setTimeout(() => setOverlayOpen(false), 1600);
    }
  };

  const handlePing = async () => {
    setIsPinging(true);
    setPingResult(null);
    try {
      const res = await ApiClient.pingVictoriaEngine();
      setPingResult(res);
    } finally {
      setIsPinging(false);
    }
  };

  const handleAuditChats = async (forceRefresh = false) => {
    setIsAuditing(true);
    setAuditError(null);
    try {
      const res = await ApiClient.auditarChatsVictoria({ forceRefresh });
      if (res.ok && res.report) {
        setAuditReport(res.report);
      } else {
        setAuditError(res.error || 'No se pudo generar el reporte de auditoría.');
      }
    } finally {
      setIsAuditing(false);
    }
  };

  const handleApplySuggestedRule = (rule: string) => {
    const cleanRule = rule.trim();
    if (!cleanRule) return;
    const current = guidelinesInput.trim();
    if (current.toLowerCase().includes(cleanRule.toLowerCase())) return;
    const nextText = current ? `${current}\n- ${cleanRule}` : `- ${cleanRule}`;
    const bounded = nextText.slice(0, 500);
    setGuidelinesInput(bounded);
    applyConfigPatch({ customGuidelines: bounded }, 'Aplicando regla de auto-ajuste a VictorIA...');
  };

  const cfg = status?.config;
  const canales = status?.canales;
  const cuota = status?.cuotaDiariaKv;
  const ef = status?.efectividad;

  const neuronsPct = cuota
    ? Math.min(100, Math.round((cuota.neuronsEstimadosHoy / Math.max(1, cuota.neuronsLimiteGratis)) * 100))
    : 0;
  const chatPct = cuota ? Math.min(100, Math.round((cuota.chatUsado / Math.max(1, cuota.chatTope)) * 100)) : 0;
  const informesPct = cuota
    ? Math.min(100, Math.round((cuota.informesUsado / Math.max(1, cuota.informesTope)) * 100))
    : 0;

  return (
    <section className="flex flex-col gap-4 animate-in fade-in duration-200">
      {/* Cabecera Hero + Interruptor Maestro ON/OFF */}
      <div className="rounded-3xl bg-gradient-to-br from-dental-deep-navy via-[#24163b] to-primary text-white p-5 shadow-xl border border-white/15 relative overflow-hidden">
        <div className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full bg-fuchsia-400/20 blur-3xl" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-13 h-13 rounded-2xl flex items-center justify-center shrink-0 border shadow-md ${
                cfg?.enabled
                  ? 'bg-fuchsia-500/30 border-fuchsia-300/40 text-fuchsia-100'
                  : 'bg-rose-500/25 border-rose-300/40 text-rose-100'
              }`}
            >
              <span className="material-symbols-outlined text-[28px]">smart_toy</span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-vibrant-cyan">
                  Tablero de Control VictorIA
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 text-[10px] font-black px-2.5 py-0.5 rounded-full border ${
                    cfg?.enabled
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                      : 'bg-rose-500/25 text-rose-100 border-rose-300/40'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${cfg?.enabled ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`}
                  />
                  {loading ? 'Consultando...' : cfg?.enabled ? 'ACTIVA EN EDGE' : 'PAUSADA POR ADMIN'}
                </span>
              </div>
              <h2 className="font-display font-black text-lg sm:text-xl mt-1 leading-tight">
                Gobernanza, Estado Operativo y Efectividad de VictorIA
              </h2>
              <p className="text-xs text-white/80 mt-0.5">
                Encendido/apagado instantáneo por canal, monitoreo de cuota gratuita (10k Neurons/día) y diagnóstico en vivo
              </p>
            </div>
          </div>

          {/* Controles rápidos: Interruptor Maestro + Ping + Refrescar */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {cfg && (
              <button
                type="button"
                onClick={() =>
                  applyConfigPatch(
                    { enabled: !cfg.enabled },
                    cfg.enabled ? 'Pausando VictorIA globalmente...' : 'Activando VictorIA en Edge...'
                  )
                }
                className={`h-10 px-4 rounded-xl font-extrabold text-xs shadow-md active:scale-95 transition-all flex items-center gap-2 cursor-pointer ${
                  cfg.enabled
                    ? 'bg-rose-500 hover:bg-rose-600 text-white'
                    : 'bg-emerald-500 hover:bg-emerald-400 text-dental-deep-navy'
                }`}
              >
                <span className="material-symbols-outlined text-[18px]">
                  {cfg.enabled ? 'power_settings_new' : 'play_arrow'}
                </span>
                <span>{cfg.enabled ? 'Apagar VictorIA' : 'Encender VictorIA'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={isPinging}
              onClick={handlePing}
              className="h-10 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/25 font-bold text-xs active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <span className={`material-symbols-outlined text-[17px] ${isPinging ? 'animate-spin' : ''}`}>
                {isPinging ? 'progress_activity' : 'speed'}
              </span>
              <span>{isPinging ? 'Probando...' : 'Probar Motor (Ping)'}</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={cargarEstado}
              className="h-10 w-10 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 flex items-center justify-center cursor-pointer active:scale-95"
              title="Actualizar métricas"
            >
              <span className={`material-symbols-outlined text-[18px] ${loading ? 'animate-spin' : ''}`}>
                refresh
              </span>
            </button>
          </div>
        </div>

        {/* Resultado de Ping en vivo */}
        {pingResult && (
          <div
            className={`relative z-10 mt-3.5 p-3 rounded-2xl border text-xs flex flex-col gap-1 ${
              pingResult.ok
                ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
                : 'bg-rose-500/20 border-rose-300/40 text-rose-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap font-bold">
              <span>
                {pingResult.ok
                  ? `✅ Motor operativo en ${pingResult.latencyMs} ms • ${pingResult.level} (${pingResult.modelUsed})`
                  : `❌ Error en prueba: ${pingResult.error}`}
              </span>
              <button
                type="button"
                onClick={() => setPingResult(null)}
                className="text-white/80 hover:text-white text-[11px] underline cursor-pointer"
              >
                Ocultar
              </button>
            </div>
            {pingResult.replyPreview && (
              <p className="text-[11px] text-white/90 leading-snug">{pingResult.replyPreview}</p>
            )}
          </div>
        )}

        {/* 4 KPIs de Efectividad en la cabecera */}
        {ef && cuota && (
          <div className="relative z-10 grid grid-cols-2 lg:grid-cols-4 gap-2.5 mt-4 pt-4 border-t border-white/10">
            <div className="p-3 rounded-2xl bg-white/8 border border-white/12">
              <span className="text-[10px] uppercase font-bold text-white/75 block">Autoservicio Efectivo</span>
              <span className="font-display font-black text-2xl text-emerald-300 block mt-0.5 tabular-nums">
                {ef.tasaAutoservicioPct.toFixed(1)}%
              </span>
              <span className="text-[10px] text-white/75">
                Escalamiento humano: {ef.tasaEscalamientoPct.toFixed(1)}%
              </span>
            </div>

            <div className="p-3 rounded-2xl bg-white/8 border border-white/12">
              <span className="text-[10px] uppercase font-bold text-white/75 block">Ahorro Nivel 0 (0 Neurons)</span>
              <span className="font-display font-black text-2xl text-vibrant-cyan block mt-0.5 tabular-nums">
                {ef.resolucionNivel0Pct.toFixed(1)}%
              </span>
              <span className="text-[10px] text-white/75">Resueltas directo en D1 sin IA</span>
            </div>

            <div className="p-3 rounded-2xl bg-white/8 border border-white/12">
              <span className="text-[10px] uppercase font-bold text-white/75 block">Interacciones Totales</span>
              <span className="font-display font-black text-2xl text-white block mt-0.5 tabular-nums">
                {ef.totalConversaciones}
              </span>
              <span className="text-[10px] text-white/75">
                Hoy: {ef.conversacionesHoy} • Web {ef.porCanal.web} · TG {ef.porCanal.telegram} · WA {ef.porCanal.whatsapp}
              </span>
            </div>

            <div className="p-3 rounded-2xl bg-white/8 border border-white/12">
              <span className="text-[10px] uppercase font-bold text-white/75 block">Neurons Estimados Hoy</span>
              <span className="font-display font-black text-2xl text-amber-300 block mt-0.5 tabular-nums">
                {cuota.neuronsEstimadosHoy.toLocaleString('en-US')}
              </span>
              <span className="text-[10px] text-white/75">
                {neuronsPct}% de 10,000 gratis/día ($0)
              </span>
            </div>
          </div>
        )}

        {/* Métricas de Memoria y Calidad Conversacional */}
        {ef && (
          <div className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-2.5">
            <div className="p-2.5 rounded-2xl bg-teal-500/15 border border-teal-300/30 flex items-center justify-between gap-2">
              <div>
                <span className="text-[10px] uppercase font-bold text-teal-100 block">
                  Continuidad / Memoria
                </span>
                <span className="text-[10px] text-white/80">Turnos usando contexto previo</span>
              </div>
              <span className="font-display font-black text-xl text-teal-200 tabular-nums shrink-0">
                {(ef.continuidadMemoriaPct ?? 0).toFixed(1)}%
              </span>
            </div>

            <div className="p-2.5 rounded-2xl bg-amber-500/15 border border-amber-300/30 flex items-center justify-between gap-2">
              <div>
                <span className="text-[10px] uppercase font-bold text-amber-100 block">
                  Repetición / Fallback
                </span>
                <span className="text-[10px] text-white/80">Meta operativa: &lt; 10%</span>
              </div>
              <span
                className={`font-display font-black text-xl tabular-nums shrink-0 ${
                  (ef.tasaRepeticionFallbackPct ?? 0) <= 10 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {(ef.tasaRepeticionFallbackPct ?? 0).toFixed(1)}%
              </span>
            </div>

            <div className="p-2.5 rounded-2xl bg-indigo-500/20 border border-indigo-300/30 flex items-center justify-between gap-2">
              <div>
                <span className="text-[10px] uppercase font-bold text-indigo-100 block">
                  Profundidad &amp; Satisfacción
                </span>
                <span className="text-[10px] text-white/80">
                  {ef.totalFeedback && ef.totalFeedback > 0
                    ? `${(ef.satisfaccionPositivaPct ?? 0).toFixed(0)}% 👍 (${ef.totalFeedback} votos)`
                    : 'Sin votos 👍/👎 aún'}
                </span>
              </div>
              <span className="font-display font-black text-xl text-indigo-200 tabular-nums shrink-0">
                {(ef.turnosPromedioSesion ?? 0).toFixed(1)}t
              </span>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={cargarEstado} className="underline cursor-pointer">
            Reintentar
          </button>
        </div>
      )}

      {/* Control Granular por Módulo / Canal + Cuotas Hard-Cap */}
      {cfg && canales && cuota && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Columna 1: Interruptores de Canales y Secretos */}
          <div className="bg-surface-clean-white rounded-3xl p-5 border border-border-subtle shadow-soft-elevated flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-border-subtle pb-2.5">
              <div>
                <h3 className="font-display font-extrabold text-sm text-dental-deep-navy">
                  Interruptores por Canal &amp; Estado de Secretos
                </h3>
                <p className="text-[11px] text-secondary">
                  Control independiente en tiempo real persistido en Cloudflare KV
                </p>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-surface-subtle-ice text-dental-deep-navy border border-border-subtle">
                {cfg.updatedBy ? `Últ. cambio: ${cfg.updatedBy}` : 'Política por defecto'}
              </span>
            </div>

            {[
              {
                key: 'webChatEnabled' as const,
                title: 'Chat Web Público (Portal & App)',
                desc: 'POST /api/public/victoria/chat • Rate limit 25/5min',
                ready: canales.webChat,
                readyLabel: 'Operativo',
                icon: 'forum',
              },
              {
                key: 'analystEnabled' as const,
                title: 'Analista Financiero-Operativo (Data)',
                desc: 'POST /api/informes/analisis-victoria • Caché KV 6h',
                ready: canales.workersAi,
                readyLabel: canales.workersAi ? 'Workers AI listo' : 'Respaldo D1 local',
                icon: 'auto_awesome',
              },
              {
                key: 'telegramEnabled' as const,
                title: 'Bot Telegram (SuperAdmin & Alertas Cierre)',
                desc: 'POST /api/webhooks/telegram • $0 ilimitado',
                ready: canales.telegramBot,
                readyLabel: canales.telegramBot ? 'Secretos OK' : 'Faltan Secrets',
                icon: 'send',
              },
              {
                key: 'whatsappEnabled' as const,
                title: 'Meta WhatsApp Cloud API (Pacientes 24/7)',
                desc: 'GET/POST /api/webhooks/whatsapp • Lock 15s KV',
                ready: canales.whatsappCloudApi,
                readyLabel: canales.whatsappCloudApi ? 'Secretos OK' : 'Faltan Secrets',
                icon: 'chat',
              },
            ].map((item) => {
              const isOn = Boolean(cfg[item.key]);
              return (
                <div
                  key={item.key}
                  className="p-3 rounded-2xl bg-surface-subtle-ice border border-border-subtle flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-white border border-border-subtle text-primary flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-[19px]">{item.icon}</span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-xs text-dental-deep-navy truncate">{item.title}</span>
                        <span
                          className={`text-[9px] font-black px-1.5 py-0.5 rounded-full border ${
                            item.ready
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {item.readyLabel}
                        </span>
                      </div>
                      <span className="text-[10px] text-secondary block truncate">{item.desc}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!cfg.enabled}
                    onClick={() =>
                      applyConfigPatch(
                        { [item.key]: !isOn },
                        `${!isOn ? 'Activando' : 'Pausando'} ${item.title}...`
                      )
                    }
                    className={`shrink-0 px-3 py-1.5 rounded-xl text-[11px] font-extrabold transition-all active:scale-95 cursor-pointer disabled:opacity-40 ${
                      isOn
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                    }`}
                  >
                    {isOn ? 'ON' : 'OFF'}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Columna 2: Control de Cuota Gratuita y Topes Diarios */}
          <div className="bg-surface-clean-white rounded-3xl p-5 border border-border-subtle shadow-soft-elevated flex flex-col justify-between gap-4">
            <div className="flex flex-col gap-3">
              <div className="border-b border-border-subtle pb-2.5">
                <h3 className="font-display font-extrabold text-sm text-dental-deep-navy">
                  Blindaje de Presupuesto &amp; Cuotas Diarias (KV Hard-Cap)
                </h3>
                <p className="text-[11px] text-secondary">
                  Al alcanzar el tope diario, VictorIA rota automáticamente a respaldo gratuito o motor determinista D1 ($0).
                </p>
              </div>

              {/* Barra Chat IA */}
              <div className="flex flex-col gap-1 text-xs">
                <div className="flex justify-between font-bold">
                  <span className="text-dental-deep-navy">Llamadas IA Chat Hoy</span>
                  <span className="font-mono text-primary">
                    {cuota.chatUsado} / {cuota.chatTope} ({chatPct}%)
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-surface-subtle-ice overflow-hidden border border-border-subtle">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-primary to-fuchsia-500 transition-all duration-500"
                    style={{ width: `${Math.max(2, chatPct)}%` }}
                  />
                </div>
              </div>

              {/* Barra Informes IA */}
              <div className="flex flex-col gap-1 text-xs">
                <div className="flex justify-between font-bold">
                  <span className="text-dental-deep-navy">Análisis Gerenciales IA Hoy</span>
                  <span className="font-mono text-emerald-700">
                    {cuota.informesUsado} / {cuota.informesTope} ({informesPct}%)
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-surface-subtle-ice overflow-hidden border border-border-subtle">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
                    style={{ width: `${Math.max(2, informesPct)}%` }}
                  />
                </div>
              </div>

              {/* Respaldos externos detectados */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                <span
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                    canales.fallbackGemini
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-surface-subtle-ice text-secondary border-border-subtle'
                  }`}
                >
                  Fallback Gemini: {canales.fallbackGemini ? 'Activo' : 'Opcional'}
                </span>
                <span
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${
                    canales.fallbackGroq
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-surface-subtle-ice text-secondary border-border-subtle'
                  }`}
                >
                  Fallback Groq: {canales.fallbackGroq ? 'Activo' : 'Opcional'}
                </span>
              </div>

              {/* Edición de topes */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <label className="flex flex-col gap-1 text-[11px] font-bold text-dental-deep-navy">
                  <span>Tope Diario Chat IA</span>
                  <input
                    type="number"
                    min={10}
                    max={5000}
                    value={chatCapInput}
                    onChange={(e) => setChatCapInput(Number(e.target.value || 10))}
                    className="h-10 px-3 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-mono font-bold text-dental-deep-navy"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] font-bold text-dental-deep-navy">
                  <span>Tope Diario Informes IA</span>
                  <input
                    type="number"
                    min={5}
                    max={500}
                    value={reportCapInput}
                    onChange={(e) => setReportCapInput(Number(e.target.value || 5))}
                    className="h-10 px-3 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-mono font-bold text-dental-deep-navy"
                  />
                </label>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                applyConfigPatch(
                  { maxDailyChatAi: chatCapInput, maxDailyReportAi: reportCapInput },
                  'Guardando topes diarios de VictorIA...'
                )
              }
              className="w-full h-10 rounded-xl bg-dental-deep-navy hover:bg-primary text-white font-bold text-xs shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">save</span>
              <span>Guardar Topes de Cuota</span>
            </button>
          </div>
        </div>
      )}

      {/* Gráfico Ligero 7 Días + Auditoría IA & Auto-ajuste Asistido */}
      {ef && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Gráfico Ligero SVG 7 Días */}
          <div className="xl:col-span-5 bg-surface-clean-white rounded-3xl p-5 border border-border-subtle shadow-soft-elevated flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-2.5">
              <div>
                <h3 className="font-display font-extrabold text-sm text-dental-deep-navy">
                  Pulso de Conversaciones (7 Días)
                </h3>
                <p className="text-[11px] text-secondary">
                  Volumen diario, continuidad con memoria y alertas (👎 / bloqueos)
                </p>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
                SVG Vivo
              </span>
            </div>

            {(() => {
              const serie = ef.serieDiaria7d || [];
              const maxVal = Math.max(1, ...serie.map((d) => d.total));
              return (
                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-7 gap-1.5 items-end h-36 pt-3 px-1">
                    {serie.map((day) => {
                      const totalH = day.total > 0 ? Math.max(12, Math.round((day.total / maxVal) * 100)) : 4;
                      const memH = day.conMemoria > 0 ? Math.max(8, Math.round((day.conMemoria / maxVal) * 100)) : 0;
                      const alertH = day.alertas > 0 ? Math.max(8, Math.round((day.alertas / maxVal) * 100)) : 0;
                      return (
                        <div
                          key={day.fecha}
                          className="flex flex-col items-center gap-1 h-full justify-end group"
                          title={`${day.fecha}: ${day.total} chats • ${day.conMemoria} con memoria • ${day.alertas} alertas`}
                        >
                          <span className="text-[10px] font-mono font-bold text-dental-deep-navy tabular-nums">
                            {day.total}
                          </span>
                          <div className="w-full max-w-[28px] h-24 rounded-lg bg-surface-subtle-ice border border-border-subtle/80 relative overflow-hidden flex items-end justify-center">
                            <div
                              className="w-full bg-primary/80 rounded-t-md transition-all duration-500"
                              style={{ height: `${totalH}%` }}
                            />
                            {memH > 0 && (
                              <div
                                className="absolute bottom-0 left-0 w-1/2 bg-teal-400/90 rounded-tl-md transition-all duration-500"
                                style={{ height: `${memH}%` }}
                              />
                            )}
                            {alertH > 0 && (
                              <div
                                className="absolute bottom-0 right-0 w-1/2 bg-rose-500/90 rounded-tr-md transition-all duration-500"
                                style={{ height: `${alertH}%` }}
                              />
                            )}
                          </div>
                          <span className="text-[10px] font-bold text-secondary">{day.label}</span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Leyenda compacta */}
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1 border-t border-border-subtle text-[10px] font-bold text-secondary">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-primary/80" /> Total chats
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-teal-400" /> Con memoria
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> Alertas (👎/seg.)
                    </span>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Auditoría IA + Auto-ajuste Asistido (1 Clic) */}
          <div className="xl:col-span-7 bg-surface-clean-white rounded-3xl p-5 border border-border-subtle shadow-soft-elevated flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2.5">
              <div>
                <h3 className="font-display font-extrabold text-sm text-dental-deep-navy">
                  Auditoría IA &amp; Auto-ajuste Asistido (0 PII)
                </h3>
                <p className="text-[11px] text-secondary">
                  Resume preguntas frecuentes, anomalías y sugiere reglas que aplicas con 1 clic
                </p>
              </div>
              <button
                type="button"
                disabled={isAuditing}
                onClick={() => handleAuditChats(Boolean(auditReport))}
                className="h-9 px-3.5 rounded-xl bg-gradient-to-r from-primary to-fuchsia-600 text-white font-bold text-xs shadow-sm active:scale-95 transition-transform flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <span className={`material-symbols-outlined text-[16px] ${isAuditing ? 'animate-spin' : ''}`}>
                  {isAuditing ? 'progress_activity' : 'auto_awesome'}
                </span>
                <span>{isAuditing ? 'Analizando 7d...' : auditReport ? 'Re-auditar 7d' : 'Auditar Chats (7d)'}</span>
              </button>
            </div>

            {auditError && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 font-semibold">
                {auditError}
              </p>
            )}

            {auditReport && (
              <div className="flex flex-col gap-2.5 p-3.5 rounded-2xl bg-surface-subtle-ice border border-border-subtle text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-extrabold text-dental-deep-navy">
                    Muestra: {auditReport.muestraAnalizada} chats (7d)
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200">
                    {auditReport.modelo} {auditReport.cached ? '• Caché' : ''}
                  </span>
                </div>
                <p className="text-dental-deep-navy leading-relaxed">{auditReport.resumen}</p>

                {auditReport.preguntasFrecuentes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {auditReport.preguntasFrecuentes.map((pf, idx) => (
                      <span
                        key={idx}
                        className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-white border border-border-subtle text-dental-deep-navy"
                        title={pf.ejemplo}
                      >
                        {pf.tema} ({pf.frecuencia})
                      </span>
                    ))}
                  </div>
                )}

                {auditReport.anomaliasYVacios.length > 0 && (
                  <ul className="space-y-1 text-[11px] text-amber-900 bg-amber-50/80 border border-amber-200 rounded-xl p-2.5 list-disc list-inside">
                    {auditReport.anomaliasYVacios.map((a, idx) => (
                      <li key={idx}>{a}</li>
                    ))}
                  </ul>
                )}

                {auditReport.reglasSugeridas.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-black uppercase text-primary">
                      Reglas sugeridas (aprobación humana 1 clic):
                    </span>
                    {auditReport.reglasSugeridas.map((regla, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white border border-border-subtle"
                      >
                        <span className="text-[11px] text-dental-deep-navy leading-snug">{regla}</span>
                        <button
                          type="button"
                          onClick={() => handleApplySuggestedRule(regla)}
                          className="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold active:scale-95 transition-transform cursor-pointer"
                        >
                          + Aplicar
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Editor de Directrices Activas */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold text-dental-deep-navy">
                <span>Directrices activas aprobadas (se inyectan en vivo a VictorIA)</span>
                <span className="font-mono text-[10px] text-secondary">{guidelinesInput.length}/500</span>
              </div>
              <textarea
                rows={3}
                maxLength={500}
                value={guidelinesInput}
                onChange={(e) => setGuidelinesInput(e.target.value)}
                placeholder="Ej: - Recordar que la evaluación incluye radiografía periapical RVG.&#10;- Si preguntan por blanqueamiento, ofrecer evaluación previa."
                className="w-full p-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary resize-none"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    applyConfigPatch(
                      { customGuidelines: guidelinesInput },
                      'Guardando directrices activas de VictorIA...'
                    )
                  }
                  className="h-9 px-4 rounded-xl bg-dental-deep-navy hover:bg-primary text-white font-bold text-xs active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">tune</span>
                  <span>Guardar Directrices</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Trazabilidad Reciente no-PHI & Top Intenciones */}
      {ef && (
        <div className="bg-surface-clean-white rounded-3xl p-5 border border-border-subtle shadow-soft-elevated flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border-subtle pb-2.5">
            <div>
              <h3 className="font-display font-extrabold text-sm text-dental-deep-navy">
                Intenciones Frecuentes &amp; Últimas Interacciones (Cero PII)
              </h3>
              <p className="text-[11px] text-secondary">
                Trazas auditables en D1 (`victoria_conversaciones`) sin almacenar contenido médico sensible
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ef.topIntenciones.length === 0 ? (
                <span className="text-[11px] text-secondary italic">Sin interacciones aún</span>
              ) : (
                ef.topIntenciones.map((t) => (
                  <span
                    key={t.intencion}
                    className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200"
                  >
                    {t.intencion}: {t.total}
                  </span>
                ))
              )}
            </div>
          </div>

          {ef.ultimasInteracciones.length === 0 ? (
            <p className="text-xs text-secondary italic py-2">
              Aún no hay conversaciones registradas. Usa el botón «Probar Motor (Ping)» o abre VictorIA en la landing para generar trazas en vivo.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              {ef.ultimasInteracciones.map((row) => (
                <div
                  key={row.id}
                  className="p-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-dental-deep-navy text-white">
                        {row.canal}
                      </span>
                      <span className="font-bold text-dental-deep-navy truncate">{row.intencion}</span>
                      {row.requiereHumano && (
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900">
                          Handoff
                        </span>
                      )}
                      {row.blockedSecurity && (
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-800">
                          Bloqueado
                        </span>
                      )}
                    </div>
                    {row.preguntaRedactada && (
                      <p className="text-[11px] text-dental-deep-navy/90 truncate mt-0.5 italic">
                        “{row.preguntaRedactada}”
                      </p>
                    )}
                    <span className="text-[10px] text-secondary block truncate mt-0.5">
                      {row.nivel} • {row.modelo}
                      {row.turnIndex && row.turnIndex > 1 ? ` • T${row.turnIndex}` : ''}
                      {row.usedContext ? ' • Memoria' : ''}
                      {row.isRepeatFallback ? ' • Repetida' : ''}
                      {row.feedback === 1 ? ' • 👍' : row.feedback === -1 ? ' • 👎' : ''}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-secondary shrink-0">
                    {row.createdAt.slice(0, 16)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <ToothLoadingOverlay
        open={overlayOpen}
        status={overlayStatus}
        title={overlayTitle}
        subtitle={overlaySubtitle}
      />
    </section>
  );
};
