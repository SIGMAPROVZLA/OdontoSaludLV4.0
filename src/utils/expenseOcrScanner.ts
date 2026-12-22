/**
 * OdontoSalud La Victoria 4.0 — Escáner OCR en Cliente para Facturas y Recibos de Gastos (Venezuela)
 * Extrae RIF, N° de Factura, N° de Control, Fecha, Total e IVA 100% en el navegador (Tesseract.js),
 * reutilizando la canalización de compresión y preprocesado sin costos de servidor.
 */

import { prepareBankReceiptBuffers } from './imageCompression';

export interface ExpenseOcrResult {
  rif: string | null;
  nroFactura: string | null;
  nroControl: string | null;
  fechaIso: string | null;
  montoTotal: number | null;
  moneda: 'USD' | 'BS' | null;
  ivaMonto: number | null;
  textoCompleto: string;
  confianza: 'alta' | 'media' | 'baja';
  tiempoMs?: number;
}

function normalizeNumberToken(raw: string): number | null {
  if (!raw) return null;
  let cleaned = raw.trim().replace(/\s+/g, '');
  // Formato venezolano 1.234,56 -> 1234.56
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    if (parts[parts.length - 1].length <= 2) {
      cleaned = cleaned.replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  }
  const num = parseFloat(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function parseExpenseReceiptText(rawText: string): ExpenseOcrResult {
  const clean = (rawText || '').replace(/\r/g, '\n').trim();

  // 1. RIF Venezolano (J-12345678-9, V-12345678-0, G-..., E-...)
  let rif: string | null = null;
  const rifMatch = clean.match(/\b([JVEGP])\s*[-:\.]?\s*(\d{7,9})\s*[-]?\s*(\d)?\b/i);
  if (rifMatch) {
    const letra = rifMatch[1].toUpperCase();
    const cuerpo = rifMatch[2];
    const digito = rifMatch[3] ? `-${rifMatch[3]}` : '';
    rif = `${letra}-${cuerpo}${digito}`;
  }

  // 2. N° de Control (típico SENIAT: 00-12345678)
  let nroControl: string | null = null;
  const controlMatch =
    clean.match(/(?:n[°ºo\.]?\s*(?:de\s*)?control|ctrl)\s*[:#\.-]?\s*([0-9]{2}-[0-9]{5,10}|[0-9]{6,12})/i) ||
    clean.match(/\b(00-\d{6,10})\b/);
  if (controlMatch && controlMatch[1]) {
    nroControl = controlMatch[1].trim();
  }

  // 3. N° de Factura
  let nroFactura: string | null = null;
  const factMatch = clean.match(/(?:factura\s*(?:n[°ºo\.]?)?|fact\.?\s*n[°ºo\.]?)\s*[:#\.-]?\s*([A-Z0-9-]{4,14})/i);
  if (factMatch && factMatch[1] && factMatch[1] !== nroControl) {
    nroFactura = factMatch[1].trim();
  }

  // 4. Fecha (DD/MM/YYYY o DD-MM-YYYY)
  let fechaIso: string | null = null;
  const dateMatch = clean.match(/\b(0?[1-9]|[12]\d|3[01])[\/\-](0?[1-9]|1[0-2])[\/\-](20\d{2})\b/);
  if (dateMatch) {
    const d = dateMatch[1].padStart(2, '0');
    const m = dateMatch[2].padStart(2, '0');
    const y = dateMatch[3];
    fechaIso = `${y}-${m}-${d}`;
  }

  // 5. Monto Total y Moneda
  let montoTotal: number | null = null;
  let moneda: 'USD' | 'BS' | null = null;

  const totalPatterns = [
    /(?:total\s*(?:a\s*pagar|general|factura)?)\s*[:=]?\s*(bs\.?|ves|\$|usd)?\s*([\d\.,]+)/i,
    /(?:monto\s*total)\s*[:=]?\s*(bs\.?|ves|\$|usd)?\s*([\d\.,]+)/i,
  ];
  for (const rx of totalPatterns) {
    const m = clean.match(rx);
    if (m && m[2]) {
      const val = normalizeNumberToken(m[2]);
      if (val) {
        montoTotal = val;
        const currToken = (m[1] || '').toLowerCase();
        if (currToken.includes('$') || currToken.includes('usd')) moneda = 'USD';
        else if (currToken.includes('bs') || currToken.includes('ves')) moneda = 'BS';
        break;
      }
    }
  }

  if (!moneda) {
    if (/\b(?:bs\.?|ves|bol[ií]vares)\b/i.test(clean)) moneda = 'BS';
    else if (/\$|\busd\b/i.test(clean)) moneda = 'USD';
  }

  // 6. IVA (16%)
  let ivaMonto: number | null = null;
  const ivaMatch = clean.match(/(?:i\.?v\.?a\.?(?:\s*\(?\s*16%?\s*\)?)?)\s*[:=]?\s*(?:bs\.?|\$)?\s*([\d\.,]+)/i);
  if (ivaMatch && ivaMatch[1]) {
    ivaMonto = normalizeNumberToken(ivaMatch[1]);
  }

  const hits = [rif, nroFactura, nroControl, montoTotal].filter(Boolean).length;
  const confianza: 'alta' | 'media' | 'baja' = hits >= 3 ? 'alta' : hits >= 1 ? 'media' : 'baja';

  return {
    rif,
    nroFactura,
    nroControl,
    fechaIso,
    montoTotal,
    moneda,
    ivaMonto,
    textoCompleto: clean,
    confianza,
  };
}

export async function scanExpenseReceipt(
  file: File,
  onProgress?: (percent: number) => void
): Promise<{ ocr: ExpenseOcrResult; compressedDataUrl: string }> {
  const t0 = performance.now();
  if (onProgress) onProgress(15);
  const { compressedDataUrl, ocrCanvas } = await prepareBankReceiptBuffers(file);
  if (onProgress) onProgress(35);

  try {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('spa', 1, {
      logger: (m: { status?: string; progress?: number }) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number' && onProgress) {
          onProgress(Math.min(95, Math.round(35 + m.progress * 60)));
        }
      },
    });
    const { data } = await worker.recognize(ocrCanvas || compressedDataUrl);
    await worker.terminate();
    if (onProgress) onProgress(100);
    const parsed = parseExpenseReceiptText(data?.text || '');
    return {
      ocr: { ...parsed, tiempoMs: Math.round(performance.now() - t0) },
      compressedDataUrl,
    };
  } catch {
    if (onProgress) onProgress(100);
    return {
      ocr: {
        rif: null,
        nroFactura: null,
        nroControl: null,
        fechaIso: null,
        montoTotal: null,
        moneda: null,
        ivaMonto: null,
        textoCompleto: '',
        confianza: 'baja',
        tiempoMs: Math.round(performance.now() - t0),
      },
      compressedDataUrl,
    };
  }
}
