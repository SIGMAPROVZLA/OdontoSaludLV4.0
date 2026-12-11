import React from 'react';

interface ToothLoadingOverlayProps {
  open: boolean;
  title?: string;
  subtitle?: string;
}

/**
 * Ventana emergente glassmorphic de carga con muelita infantil animada y anillo de progreso circular (2 s).
 */
export const ToothLoadingOverlay: React.FC<ToothLoadingOverlayProps> = ({
  open,
  title = 'Guardando tu reserva...',
  subtitle = 'Preparando tu experiencia clínica en OdontoSalud',
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-live="polite"
      aria-label={title}
      className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div className="relative w-full max-w-xs rounded-3xl border border-white/70 bg-white/75 backdrop-blur-xl shadow-[0_24px_60px_rgba(15,23,42,0.24)] ring-1 ring-white/80 p-7 flex flex-col items-center text-center gap-4 overflow-hidden">
        {/* Orbe de luz ambiental sutil */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-10 -right-10 w-36 h-36 rounded-full bg-teal-400/20 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-10 -left-10 w-36 h-36 rounded-full bg-emerald-400/20 blur-2xl"
        />

        {/* Círculo de carga + Muelita infantil animada */}
        <div className="relative w-28 h-28 flex items-center justify-center">
          <svg
            viewBox="0 0 100 100"
            className="w-28 h-28 -rotate-90 drop-shadow-sm"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="toothRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#0f766e" />
                <stop offset="55%" stopColor="#14b8a6" />
                <stop offset="100%" stopColor="#10b981" />
              </linearGradient>
            </defs>
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              stroke="rgba(15, 118, 110, 0.14)"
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
              strokeDashoffset="264"
              className="animate-tooth-ring-progress"
            />
          </svg>

          {/* Muelita infantil SVG */}
          <div className="absolute inset-0 flex items-center justify-center animate-tooth-float">
            <svg
              viewBox="0 0 80 80"
              className="w-16 h-16 drop-shadow-[0_6px_12px_rgba(15,118,110,0.18)]"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="babyToothFill" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="100%" stopColor="#e6f7f5" />
                </linearGradient>
              </defs>
              {/* Destello infantil */}
              <path
                d="M64 13 L66 18 L71 20 L66 22 L64 27 L62 22 L57 20 L62 18 Z"
                fill="#fbbf24"
              />
              {/* Cuerpo de la muelita */}
              <path
                d="M24 19 C17 19 13 26 14 35 C15 44 19 49 21 57 C23 64 26 68 30 68 C33 68 35 61 37 56 C38 53 42 53 43 56 C45 61 47 68 50 68 C54 68 57 64 59 57 C61 49 65 44 66 35 C67 26 63 19 56 19 C50 19 46 23 40 23 C34 23 30 19 24 19 Z"
                fill="url(#babyToothFill)"
                stroke="#0f766e"
                strokeWidth="2.8"
                strokeLinejoin="round"
              />
              {/* Brillo superior */}
              <path
                d="M23 26 C26 24 29 25 31 27"
                fill="none"
                stroke="#ffffff"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              {/* Ojitos felices */}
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
              {/* Mejillas rosadas */}
              <ellipse cx="26" cy="42" rx="3.5" ry="2.2" fill="#fda4af" opacity="0.85" />
              <ellipse cx="54" cy="42" rx="3.5" ry="2.2" fill="#fda4af" opacity="0.85" />
              {/* Sonrisa */}
              <path
                d="M35 43 Q40 48 45 43"
                fill="none"
                stroke="#0f172a"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </div>

        <div className="relative z-10 space-y-1">
          <h3 className="font-display font-extrabold text-base text-slate-900 tracking-tight">
            {title}
          </h3>
          <p className="text-xs text-slate-600 font-medium leading-relaxed">
            {subtitle}
          </p>
        </div>
      </div>
    </div>
  );
};
