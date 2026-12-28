/**
 * OdontoSalud La Victoria 4.0 - Conciliación Bancaria por OCR en Cliente (Cero Servidor)
 * Reconocimiento óptico de caracteres y extracción de referencias, montos y entidades bancarias
 * de Venezuela (Pago Móvil, Transferencias Banesco, Banco de Venezuela, Mercantil, Provincial, etc.)
 * Procesamiento 100% en el navegador mediante HTML5 Canvas y analizador de patrones sin costos de API.
 */

import { prepareBankReceiptBuffers } from './imageCompression';

export interface BankOcrResult {
  referencia: string | null;
  monto: number | null;
  moneda: 'USD' | 'BS' | null;
  banco: string | null;
  fechaTexto: string | null;
  textoCompleto: string;
  confianza: 'alta' | 'media' | 'baja';
  capaUsada?: 'capa1_nativo' | 'capa1_tesseract' | 'capa2_workers_ai' | 'manual';
  coherenciaMonto?: boolean;
  tiempoMs?: number;
}

export interface ScanBankReceiptOptions {
  ocrCanvas?: HTMLCanvasElement | null;
  compressedDataUrl?: string;
  expectedMontoUsd?: number;
  tasaBcv?: number;
  onEdgeFallback?: (compressedDataUrl: string) => Promise<Partial<BankOcrResult> | null>;
}

// Catálogo de bancos comunes en Venezuela
const BANCOS_PATRONES: { nombre: string; regex: RegExp }[] = [
  { nombre: 'Banco de Venezuela', regex: /banco\s+de\s+venezuela|bdv|pago\s*m[oó]vil\s*bdv/i },
  { nombre: 'Banesco', regex: /banesco|pago\s*m[oó]vil\s*banesco/i },
  { nombre: 'Mercantil', regex: /mercantil|tpago|pago\s*m[oó]vil\s*mercantil/i },
  { nombre: 'Banco Provincial', regex: /provincial|bbva|dinero\s*r[aá]pido/i },
  { nombre: 'Bancamiga', regex: /bancamiga|pago\s*m[oó]vil\s*bancamiga/i },
  { nombre: 'BNC (Banco Nacional de Crédito)', regex: /bnc|banco\s+nacional\s+de\s+cr[eé]dito/i },
  { nombre: 'Bancaribe', regex: /bancaribe|mi\s*pago\s*bancaribe/i },
  { nombre: 'Zelle / Divisas', regex: /zelle|transfer\s+confirmation|dollars|usd/i },
];

/**
 * Corrige confusiones comunes de OCR dentro de tokens numéricos (ej. 'O'->'0', 'I/l'->'1')
 */
function normalizeOcrNumericToken(token: string): string {
  return token
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[^0-9]/g, '');
}

function isTelefonoVenezolano(digits: string): boolean {
  return /^(0?(414|424|412|416|426))/.test(digits);
}

/**
 * Analizador sintáctico de texto bancario venezolano para extraer datos de pago
 */
export function parseBankReceiptText(
  rawText: string,
  expectedMontoUsd?: number,
  tasaBcv?: number
): BankOcrResult {
  const clean = rawText.replace(/\r/g, '\n').trim();

  // 1. Detectar Banco
  let bancoDetectado: string | null = null;
  for (const b of BANCOS_PATRONES) {
    if (b.regex.test(clean)) {
      bancoDetectado = b.nombre;
      break;
    }
  }

  // 2. Extraer Referencia Bancaria evitando teléfonos (0414/0424/0412/0416/0426)
  let referencia: string | null = null;
  const anchoredPatterns = [
    /(?:ref(?:erencia)?|n[uú]m(?:ero)?\s*operaci[oó]n|aprobaci[oó]n|transacci[oó]n|control|comprobante)\s*[:#\.-]?\s*([0-9OoIl|Ss]{4,14})/i,
    /(?:n[oº]\s*operaci[oó]n|lote)\s*[:#\.-]?\s*([0-9OoIl|Ss]{4,14})/i,
  ];

  for (const regex of anchoredPatterns) {
    const m = clean.match(regex);
    if (m && m[1]) {
      const normalized = normalizeOcrNumericToken(m[1]);
      if (normalized.length >= 4 && !isTelefonoVenezolano(normalized)) {
        referencia = normalized;
        break;
      }
    }
  }

  if (!referencia) {
    const numericMatches = Array.from(clean.matchAll(/\b(\d{6,12})\b/g));
    for (const m of numericMatches) {
      const numStr = m[1];
      if (!isTelefonoVenezolano(numStr)) {
        referencia = numStr;
        break;
      }
    }
  }

  // 3. Extraer Monto
  let monto: number | null = null;
  let moneda: 'USD' | 'BS' | null = null;

  const montoBsMatch = clean.match(/(?:bs\.?|ves|bol[ií]vares)\s*[:]?\s*([\d\.,]+)/i) ||
    clean.match(/monto\s*[:]?\s*bs\.?\s*([\d\.,]+)/i) ||
    clean.match(/([\d\.,]+)\s*bs\.?/i);

  const montoUsdMatch = clean.match(/(?:usd|\$|d[oó]lares)\s*[:]?\s*([\d\.,]+)/i) ||
    clean.match(/monto\s*[:]?\s*\$\s*([\d\.,]+)/i);

function parseLocalizedAmount(raw: string): number {
  const s = (raw || '').trim();
  if (!s) return NaN;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    // Determinar cuál es el separador decimal según el último símbolo
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      return parseFloat(s.replace(/\./g, '').replace(',', '.'));
    }
    return parseFloat(s.replace(/,/g, ''));
  }
  if (hasComma) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      return parseFloat(`${parts[0]}.${parts[1]}`);
    }
    return parseFloat(s.replace(/,/g, ''));
  }
  if (hasDot) {
    const parts = s.split('.');
    // Ej: 1.250.000 -> separador de miles; 1250.50 -> decimal
    if (parts.length === 2 && parts[1].length <= 2) {
      return parseFloat(s);
    }
    return parseFloat(s.replace(/\./g, ''));
  }
  return parseFloat(s);
}

  if (montoBsMatch && montoBsMatch[1]) {
    moneda = 'BS';
    const val = parseLocalizedAmount(montoBsMatch[1]);
    if (!isNaN(val) && val > 0) monto = val;
  } else if (montoUsdMatch && montoUsdMatch[1]) {
    moneda = 'USD';
    const val = parseLocalizedAmount(montoUsdMatch[1]);
    if (!isNaN(val) && val > 0) monto = val;
  } else {
    const genMatch = clean.match(/monto\s*[:]?\s*([\d\.,]+)/i);
    if (genMatch && genMatch[1]) {
      const parsed = parseLocalizedAmount(genMatch[1]);
      if (!isNaN(parsed) && parsed > 0) {
        monto = parsed;
        moneda = 'BS';
      }
    }
  }

  // 4. Extraer Fecha si existe
  const fechaMatch = clean.match(/(\d{1,2}[\/\.-]\d{1,2}[\/\.-]\d{2,4})/);
  const fechaTexto = fechaMatch ? fechaMatch[1] : null;

  // 5. Coherencia de monto contra factura y nivel de Confianza
  let coherenciaMonto = true;
  if (monto && expectedMontoUsd && expectedMontoUsd > 0) {
    const montoUsdEquiv =
      moneda === 'BS' && tasaBcv && tasaBcv > 0 ? monto / tasaBcv : monto;
    const diffRatio = Math.abs(montoUsdEquiv - expectedMontoUsd) / expectedMontoUsd;
    coherenciaMonto = diffRatio <= 0.15;
  }

  let confianza: 'alta' | 'media' | 'baja' = 'baja';
  if (referencia && referencia.length >= 6 && monto && coherenciaMonto) {
    confianza = bancoDetectado ? 'alta' : 'media';
  } else if (referencia || monto) {
    confianza = 'media';
  }

  return {
    referencia,
    monto,
    moneda,
    banco: bancoDetectado || (clean ? 'Pago Móvil / Transferencia' : null),
    fechaTexto,
    textoCompleto: clean,
    confianza,
    coherenciaMonto,
  };
}

/**
 * Capa 1A: Intenta Shape Detection TextDetector nativo de Chromium (~5ms, 0 WASM)
 */
async function tryNativeTextDetector(canvas: HTMLCanvasElement | null): Promise<string> {
  if (!canvas || typeof window === 'undefined' || !('TextDetector' in window)) {
    return '';
  }
  try {
    const TextDetectorCtor = (window as any).TextDetector;
    const detector = new TextDetectorCtor();
    const blocks: Array<{ rawValue?: string }> = await detector.detect(canvas);
    return (blocks || []).map((b) => b.rawValue || '').join('\n').trim();
  } catch {
    return '';
  }
}

/**
 * Capa 1B: Tesseract.js WASM en Web Worker (import dinámico bajo demanda, cero peso inicial)
 */
async function tryTesseractWorkerOcr(
  canvas: HTMLCanvasElement,
  onProgress?: (progressPercent: number) => void
): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('spa', 1, {
    logger: (m: { status?: string; progress?: number }) => {
      if (onProgress && m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress(Math.min(82, Math.round(30 + m.progress * 52)));
      }
    },
  });
  try {
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÁÉÍÓÚáéíóúÑñ.:,/-$ ',
    });
    const result = await worker.recognize(canvas);
    return (result?.data?.text || '').trim();
  } finally {
    await worker.terminate();
  }
}

/**
 * Orquestador OCR de 2 Capas Escalonadas (Early Exit):
 * - Canvas Único compartido (sin decodificar 2 veces)
 * - Capa 1 (Nativo + Tesseract WASM en cliente): si alcanza confianza ALTA, retorna inmediato ($0 Neurons)
 * - Capa 2 (Cloudflare Workers AI env.AI via callback): solo si Capa 1 es MEDIA o BAJA.
 */
export async function scanBankReceipt(
  imageSource: File | string,
  onProgress?: (progressPercent: number) => void,
  options: ScanBankReceiptOptions = {}
): Promise<BankOcrResult> {
  const startTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (onProgress) onProgress(12);

  let ocrCanvas = options.ocrCanvas || null;
  let compressedDataUrl = options.compressedDataUrl || '';

  if (!ocrCanvas && typeof document !== 'undefined') {
    const prepared = await prepareBankReceiptBuffers(imageSource, {
      maxWidth: 1024,
      maxHeight: 1024,
      quality: 0.78,
    });
    ocrCanvas = prepared.ocrCanvas;
    if (!compressedDataUrl) compressedDataUrl = prepared.compressedDataUrl;
  }

  if (onProgress) onProgress(22);

  // Pistas explícitas del nombre de archivo si aportan contexto bancario
  let filenameCue = '';
  if (typeof imageSource !== 'string' && imageSource.name) {
    const baseName = imageSource.name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ');
    if (/ref|pago|movil|móvil|bdv|banesco|mercantil|provincial|bancamiga|bnc|bancaribe|zelle|bs|usd/i.test(baseName)) {
      filenameCue = baseName;
    }
  }

  // CAPA 1A: TextDetector nativo
  const nativeText = await tryNativeTextDetector(ocrCanvas);
  const combinedNative = `${filenameCue}\n${nativeText}`.trim();
  if (combinedNative) {
    const nativeParsed = parseBankReceiptText(combinedNative, options.expectedMontoUsd, options.tasaBcv);
    if (nativeParsed.confianza === 'alta') {
      if (onProgress) onProgress(100);
      return {
        ...nativeParsed,
        capaUsada: 'capa1_nativo',
        tiempoMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTs),
      };
    }
  }

  // CAPA 1B: Tesseract.js WASM en Web Worker (si hay Canvas disponible en navegador)
  let bestLocalResult = parseBankReceiptText(combinedNative, options.expectedMontoUsd, options.tasaBcv);
  let localLayer: 'capa1_nativo' | 'capa1_tesseract' = 'capa1_nativo';

  if (ocrCanvas) {
    try {
      const tessText = await tryTesseractWorkerOcr(ocrCanvas, onProgress);
      const mergedText = `${filenameCue}\n${tessText}`.trim();
      if (mergedText) {
        const tessParsed = parseBankReceiptText(mergedText, options.expectedMontoUsd, options.tasaBcv);
        if (
          tessParsed.confianza === 'alta' ||
          (tessParsed.referencia && !bestLocalResult.referencia) ||
          (tessParsed.monto && !bestLocalResult.monto)
        ) {
          bestLocalResult = tessParsed;
          localLayer = 'capa1_tesseract';
        }
      }
    } catch {
      // Fallback limpio si el navegador restringe WebAssembly / Workers
    }
  }

  // Early Exit si Capa 1 obtuvo confianza ALTA (0 Neurons gastados)
  if (bestLocalResult.confianza === 'alta') {
    if (onProgress) onProgress(100);
    return {
      ...bestLocalResult,
      capaUsada: localLayer,
      tiempoMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTs),
    };
  }

  // CAPA 2: Escalado Selectivo a Cloudflare Workers AI solo cuando Capa 1 no alcanzó confianza ALTA
  if (options.onEdgeFallback && compressedDataUrl) {
    if (onProgress) onProgress(88);
    try {
      const edgeRes = await options.onEdgeFallback(compressedDataUrl);
      if (edgeRes && (edgeRes.referencia || edgeRes.monto)) {
        const mergedRef = edgeRes.referencia || bestLocalResult.referencia;
        const mergedMonto = edgeRes.monto ?? bestLocalResult.monto;
        const mergedMoneda = edgeRes.moneda || bestLocalResult.moneda;
        const mergedBanco = edgeRes.banco || bestLocalResult.banco;
        if (onProgress) onProgress(100);
        return {
          referencia: mergedRef,
          monto: mergedMonto,
          moneda: mergedMoneda,
          banco: mergedBanco,
          fechaTexto: edgeRes.fechaTexto || bestLocalResult.fechaTexto,
          textoCompleto: edgeRes.textoCompleto || bestLocalResult.textoCompleto,
          confianza: mergedRef && mergedMonto ? 'alta' : 'media',
          capaUsada: 'capa2_workers_ai',
          coherenciaMonto: bestLocalResult.coherenciaMonto,
          tiempoMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTs),
        };
      }
    } catch {
      // Mantener resultado de Capa 1 si Capa 2 no está disponible
    }
  }

  if (onProgress) onProgress(100);
  return {
    ...bestLocalResult,
    capaUsada: localLayer,
    tiempoMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTs),
  };
}
