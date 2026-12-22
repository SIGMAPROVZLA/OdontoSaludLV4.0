import React, { createContext, useContext, useState, useEffect } from 'react';

export type MotionEffectKey =
  | 'crossfade'
  | 'sharedElement'
  | 'magnification'
  | 'focusBlur'
  | 'cardTransitions';

export interface MotionEffectsConfig {
  crossfade: boolean;
  sharedElement: boolean;
  magnification: boolean;
  focusBlur: boolean;
  cardTransitions: boolean;
}

export interface MotionEffectMeta {
  key: MotionEffectKey;
  titulo: string;
  descripcion: string;
  icono: string;
  alcance: string;
}

export const MOTION_EFFECTS_CATALOG: MotionEffectMeta[] = [
  {
    key: 'crossfade',
    titulo: 'Crossfade en Pestañas y Vistas',
    descripcion: 'Disolvencia suave de opacidad al cambiar entre módulos y sub-pestañas sin cortes bruscos.',
    icono: 'compare',
    alcance: 'Navegación principal, sub-pestañas Admin, filtros de Cobros y Data',
  },
  {
    key: 'sharedElement',
    titulo: 'Shared Element (Tarjetas y Modales)',
    descripcion: 'Continuidad espacial mediante View Transitions API y morphing al abrir formularios o detalles.',
    icono: 'picture_in_picture_alt',
    alcance: 'Formularios, comprobantes de pago, ficha dental e historial clínico',
  },
  {
    key: 'magnification',
    titulo: 'Magnification en Barra de Navegación',
    descripcion: 'Escalado táctil tipo dock acelerado por GPU en botones de navegación y puntos clave.',
    icono: 'zoom_in',
    alcance: 'Barra inferior móvil, sidebar de escritorio y piezas del odontograma',
  },
  {
    key: 'focusBlur',
    titulo: 'Enfoque Blur (Resaltado de Selección)',
    descripcion: 'Desenfoque sutil del fondo y elementos secundarios para destacar modales, selecciones o campos.',
    icono: 'blur_on',
    alcance: 'Modales activos, visor de recibos, editor dental y foco en captura',
  },
  {
    key: 'cardTransitions',
    titulo: 'Transiciones de Tarjetas, Datos y Campos',
    descripcion: 'Entrada uniforme y micro-elevación GPU en tarjetas KPI, filas de tablas e inputs.',
    icono: 'view_agenda',
    alcance: 'Tarjetas KPI, Pagos Realizados 2-col, tablas de Data y campos',
  },
];

const STORAGE_KEY = 'odontosalud_motion_effects_v1';

export const DEFAULT_MOTION_EFFECTS: MotionEffectsConfig = {
  crossfade: true,
  sharedElement: true,
  magnification: true,
  focusBlur: true,
  cardTransitions: true,
};

export function applyMotionEffectsToRoot(effects: MotionEffectsConfig) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.motionCrossfade = effects.crossfade ? 'on' : 'off';
  root.dataset.motionSharedElement = effects.sharedElement ? 'on' : 'off';
  root.dataset.motionMagnification = effects.magnification ? 'on' : 'off';
  root.dataset.motionFocusBlur = effects.focusBlur ? 'on' : 'off';
  root.dataset.motionCardTransitions = effects.cardTransitions ? 'on' : 'off';
}

export function runWithViewTransition(updateDom: () => void, enabled: boolean) {
  if (
    enabled &&
    typeof document !== 'undefined' &&
    typeof (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition === 'function' &&
    !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  ) {
    (document as Document & { startViewTransition: (cb: () => void) => unknown }).startViewTransition(updateDom);
    return;
  }
  updateDom();
}

interface MotionEffectsContextValue {
  effects: MotionEffectsConfig;
  toggleEffect: (key: MotionEffectKey) => void;
  setAllEffects: (enabled: boolean) => void;
}

const MotionEffectsContext = createContext<MotionEffectsContextValue | undefined>(undefined);

function loadInitialEffects(): MotionEffectsConfig {
  if (typeof window === 'undefined') return DEFAULT_MOTION_EFFECTS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_MOTION_EFFECTS;
    const parsed = JSON.parse(raw) as Partial<MotionEffectsConfig>;
    return {
      crossfade: typeof parsed.crossfade === 'boolean' ? parsed.crossfade : true,
      sharedElement: typeof parsed.sharedElement === 'boolean' ? parsed.sharedElement : true,
      magnification: typeof parsed.magnification === 'boolean' ? parsed.magnification : true,
      focusBlur: typeof parsed.focusBlur === 'boolean' ? parsed.focusBlur : true,
      cardTransitions: typeof parsed.cardTransitions === 'boolean' ? parsed.cardTransitions : true,
    };
  } catch {
    return DEFAULT_MOTION_EFFECTS;
  }
}

export const MotionEffectsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [effects, setEffects] = useState<MotionEffectsConfig>(() => {
    const initial = loadInitialEffects();
    applyMotionEffectsToRoot(initial);
    return initial;
  });

  useEffect(() => {
    applyMotionEffectsToRoot(effects);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(effects));
      } catch {
        // Ignorar si storage está lleno o restringido
      }
    }
  }, [effects]);

  const toggleEffect = (key: MotionEffectKey) => {
    setEffects((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllEffects = (enabled: boolean) => {
    setEffects({
      crossfade: enabled,
      sharedElement: enabled,
      magnification: enabled,
      focusBlur: enabled,
      cardTransitions: enabled,
    });
  };

  return (
    <MotionEffectsContext.Provider value={{ effects, toggleEffect, setAllEffects }}>
      {children}
    </MotionEffectsContext.Provider>
  );
};

export function useMotionEffects(): MotionEffectsContextValue {
  const ctx = useContext(MotionEffectsContext);
  if (!ctx) {
    throw new Error('useMotionEffects debe usarse dentro de MotionEffectsProvider');
  }
  return ctx;
}
