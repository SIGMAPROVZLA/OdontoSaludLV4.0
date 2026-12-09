/**
 * Normaliza cualquier formato de fecha (DD/MM/YYYY, YYYY/MM/DD, etc.)
 * al estándar ISO requerido por el navegador para <input type="date">: YYYY-MM-DD
 */
export function normalizarFechaInput(val?: string): string {
  if (!val) return '';
  const trimmed = val.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dmyMatch = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const ymdMatch = trimmed.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymdMatch) {
    const [, y, m, d] = ymdMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return trimmed;
}

const MESES_CORTOS_MAP: Record<string, string> = {
  ene: '01',
  feb: '02',
  mar: '03',
  abr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  ago: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dic: '12',
};

const MESES_ABR_LIST = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const DIAS_ABR_LIST = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];

/**
 * Devuelve la fecha actual oficial en Venezuela (UTC-04:00, sin horario de verano)
 * en formato ISO YYYY-MM-DD. Evita el salto de fecha después de las 8:00 PM VE.
 */
export function getFechaHoyVenezuelaIso(now: Date = new Date()): string {
  const veMs = now.getTime() - 4 * 60 * 60 * 1000;
  return new Date(veMs).toISOString().slice(0, 10);
}

/**
 * Convierte fechas ISO o textos de visualización (ej. "LUN 14 Oct", "14/10/2026")
 * al estándar ISO YYYY-MM-DD.
 */
export function normalizarFechaCitaIso(val?: string, now: Date = new Date()): string {
  const fallback = getFechaHoyVenezuelaIso(now);
  if (!val || !val.trim()) return fallback;

  const trimmed = val.trim();
  const normalized = normalizarFechaInput(trimmed);
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return normalized;
  }

  // Soporte para textos heredados tipo "LUN 14 Oct" o "14 Oct 2026"
  const textMatch = trimmed.match(/(?:^|\s)(\d{1,2})\s+([a-záéíóúñ]{3,})(?:\s+(\d{4}))?/i);
  if (textMatch) {
    const day = parseInt(textMatch[1], 10);
    const monKey = textMatch[2].slice(0, 3).toLowerCase();
    const monthStr = MESES_CORTOS_MAP[monKey];
    if (monthStr && day >= 1 && day <= 31) {
      const refYear = textMatch[3] ? parseInt(textMatch[3], 10) : parseInt(fallback.slice(0, 4), 10);
      const refMonth = parseInt(fallback.slice(5, 7), 10);
      const parsedMonth = parseInt(monthStr, 10);
      // Si estamos en diciembre y reservan enero sin año explícito, avanzar al año siguiente
      const year =
        !textMatch[3] && refMonth >= 11 && parsedMonth <= 2 ? refYear + 1 : refYear;
      return `${year}-${monthStr}-${String(day).padStart(2, '0')}`;
    }
  }

  return fallback;
}

/**
 * Formatea una fecha ISO YYYY-MM-DD a etiqueta clínica legible (ej. "MIÉ 9 Dic").
 */
export function formatearFechaLegibleIso(val?: string): string {
  if (!val) return '';
  const trimmed = val.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!isoMatch) return trimmed;
  const [, y, m, d] = isoMatch;
  const dateObj = new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0);
  if (isNaN(dateObj.getTime())) return trimmed;
  return `${DIAS_ABR_LIST[dateObj.getDay()]} ${Number(d)} ${MESES_ABR_LIST[dateObj.getMonth()]}`;
}
