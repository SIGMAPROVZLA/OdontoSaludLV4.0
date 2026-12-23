import React from 'react';

export type ToothOverlayStatus = 'loading' | 'success' | 'error';

export interface ToothOverlayState {
  open: boolean;
  status?: ToothOverlayStatus;
  title: string;
  subtitle: string;
}

interface ToothLoadingOverlayProps {
  open: boolean;
  status?: ToothOverlayStatus;
  title?: string;
  subtitle?: string;
  onClose?: () => void;
}

/**
 * Ventana emergente glassmorphic con muelita animada para carga, guardado completado y alertas de validación.
 */
export const ToothLoadingOverlay: React.FC<ToothLoadingOverlayProps> = ({
  open,
  status = 'loading',
  title = 'Guardando cambios...',
  subtitle = 'Sincronizando en Cloudflare D1',
  onClose,
}) => {
  if (!open) return null;

  const isSuccess = status === 'success';
  const isError = status === 'error';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="polite"
      aria-label={title}
      onClick={() => {
        if (isError && onClose) onClose();
      }}
      className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-xs rounded-3xl border bg-white/85 backdrop-blur-xl shadow-[0_24px_60px_rgba(15,23,42,0.26)] ring-1 p-7 flex flex-col items-center text-center gap-4 overflow-hidden transition-all duration-300 ${
          isSuccess
            ? 'border-emerald-300/90 ring-emerald-200/80'
            : isError
            ? 'border-rose-300/90 ring-rose-200/80'
            : 'border-white/70 ring-white/80'
        }`}
      >
        {/* Orbes de luz ambiental */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -top-10 -right-10 w-36 h-36 rounded-full blur-2xl ${
            isError ? 'bg-rose-400/25' : 'bg-teal-400/20'
          }`}
        />
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -bottom-10 -left-10 w-36 h-36 rounded-full blur-2xl ${
            isError ? 'bg-amber-400/20' : 'bg-emerald-400/25'
          }`}
        />

        {/* Círculo de estado + Muelita infantil animada */}
        <div className="relative w-28 h-28 flex items-center justify-center">
          <svg
            viewBox="0 0 100 100"
            className="w-28 h-28 -rotate-90 drop-shadow-sm"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="toothRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={isError ? '#e11d48' : '#0f766e'} />
                <stop offset="55%" stopColor={isError ? '#f43f5e' : '#14b8a6'} />
                <stop offset="100%" stopColor={isError ? '#fb7185' : '#10b981'} />
              </linearGradient>
            </defs>
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              stroke={isError ? 'rgba(225, 29, 72, 0.14)' : 'rgba(15, 118, 110, 0.14)'}
              strokeWidth="7"
            />
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              stroke="url(#toothRingGrad)"
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray="264"
              strokeDashoffset={status === 'loading' ? 264 : 0}
              className={status === 'loading' ? 'animate-tooth-ring-progress' : 'transition-all duration-300'}
            />
          </svg>

          {/* Muelita infantil SVG */}
          <div className={`absolute inset-0 flex items-center justify-center ${isError ? '' : 'animate-tooth-float'}`}>
            <svg
              viewBox="0 0 80 80"
              className="w-16 h-16 drop-shadow-[0_6px_12px_rgba(15,118,110,0.18)]"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="babyToothFill" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="100%" stopColor={isError ? '#fff1f2' : '#e6f7f5'} />
                </linearGradient>
              </defs>
              <path
                d="M64 13 L66 18 L71 20 L66 22 L64 27 L62 22 L57 20 L62 18 Z"
                fill={isSuccess ? '#10b981' : '#fbbf24'}
              />
              <path
                d="M24 19 C17 19 13 26 14 35 C15 44 19 49 21 57 C23 64 26 68 30 68 C33 68 35 61 37 56 C38 53 42 53 43 56 C45 61 47 68 50 68 C54 68 57 64 59 57 C61 49 65 44 66 35 C67 26 63 19 56 19 C50 19 46 23 40 23 C34 23 30 19 24 19 Z"
                fill="url(#babyToothFill)"
                stroke={isError ? '#be123c' : '#0f766e'}
                strokeWidth="2.8"
                strokeLinejoin="round"
              />
              <path
                d="M23 26 C26 24 29 25 31 27"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <path
                d="M28 37 Q31 33 34 37"
                fill="none"
                stroke="#0f172a"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <path
                d="M46 37 Q49 33 52 37"
                fill="none"
                stroke="#0f172a"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <ellipse cx="26" cy="42" rx="3.5" ry="2.2" fill="#fda4af" opacity="0.85" />
              <ellipse cx="54" cy="42" rx="3.5" ry="2.2" fill="#fda4af" opacity="0.85" />
              <path
                d={isError ? 'M35 46 Q40 42 45 46' : 'M35 43 Q40 48 45 43'}
                fill="none"
                stroke="#0f172a"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            </svg>
          </div>

          {/* Insignia de estado (Completado / Error) */}
          {isSuccess && (
            <span className="absolute -bottom-0.5 -right-0.5 w-9 h-9 rounded-full bg-emerald-500 text-white shadow-lg ring-4 ring-white flex items-center justify-center animate-in zoom-in duration-200">
              <span className="material-symbols-outlined text-[20px]">check</span>
            </span>
          )}
          {isError && (
            <span className="absolute -bottom-0.5 -right-0.5 w-9 h-9 rounded-full bg-rose-500 text-white shadow-lg ring-4 ring-white flex items-center justify-center animate-in zoom-in duration-200">
              <span className="material-symbols-outlined text-[20px]">priority_high</span>
            </span>
          )}
        </div>

        <div className="relative z-10 space-y-1">
          {isSuccess && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase tracking-wider mb-1">
              <span className="material-symbols-outlined text-[12px]">verified</span>
              Guardado Completado
            </span>
          )}
          <h3
            className={`font-display font-extrabold text-base tracking-tight ${
              isSuccess ? 'text-emerald-900' : isError ? 'text-rose-900' : 'text-slate-900'
            }`}
          >
            {title}
          </h3>
          <p className="text-xs text-slate-600 font-medium leading-relaxed">
            {subtitle}
          </p>
        </div>

        {isError && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="relative z-10 mt-1 px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold shadow-sm active:scale-95 transition-all cursor-pointer"
          >
            Entendido
          </button>
        )}
      </div>
    </div>
  );
};
