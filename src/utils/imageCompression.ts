/**
 * OdontoSalud La Victoria 4.0 - Compresión de Imágenes en Cliente
 * Optimización de radiografías digitales RVG 2.0, recetas médicas y comprobantes bancarios
 * para almacenamiento eficiente y ultraligero en Cloudflare D1 / R2.
 */

export interface CompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number; // 0.0 a 1.0
}

function loadFileOrBase64AsImage(fileOrBase64: File | Blob | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);

    if (typeof fileOrBase64 === 'string') {
      img.src = fileOrBase64;
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        img.src = reader.result as string;
      };
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(fileOrBase64);
    }
  });
}

function drawScaledCanvas(
  img: HTMLImageElement,
  maxWidth: number,
  maxHeight: number
): HTMLCanvasElement | null {
  let { width, height } = img;
  if (width > maxWidth || height > maxHeight) {
    if (width / height > maxWidth / maxHeight) {
      height = Math.round((height * maxWidth) / width);
      width = maxWidth;
    } else {
      width = Math.round((width * maxHeight) / height);
      height = maxHeight;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Comprime un archivo File, Blob o string Base64 redimensionándolo proporcionalmente
 * y exportándolo como JPEG optimizado mediante HTML5 Canvas.
 * Reduce fotos tomadas desde smartphones (5-12 MB) a solo ~100-250 KB.
 */
export async function compressImage(
  fileOrBase64: File | Blob | string,
  options: CompressionOptions = {}
): Promise<string> {
  const { maxWidth = 1280, maxHeight = 1280, quality = 0.75 } = options;

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    if (typeof fileOrBase64 === 'string') return fileOrBase64;
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(fileOrBase64);
    });
  }

  const img = await loadFileOrBase64AsImage(fileOrBase64);
  const canvas = drawScaledCanvas(img, maxWidth, maxHeight);
  if (!canvas) {
    if (typeof fileOrBase64 === 'string') return fileOrBase64;
    throw new Error('No se pudo inicializar contexto Canvas para compresión');
  }
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Canvas Único Compartido para OCR de Comprobantes:
 * Decodifica una sola vez la imagen y genera simultáneamente:
 * 1) compressedDataUrl (~80-150 KB JPEG) listo para R2 y Capa 2 (Workers AI)
 * 2) ocrCanvas (escala de grises + detección/inversión automática Dark Mode + alto contraste) para Capa 1.
 */
export async function prepareBankReceiptBuffers(
  fileOrBase64: File | Blob | string,
  options: CompressionOptions = {}
): Promise<{
  compressedDataUrl: string;
  ocrCanvas: HTMLCanvasElement | null;
  darkModeInverted: boolean;
}> {
  const { maxWidth = 1024, maxHeight = 1024, quality = 0.78 } = options;

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    const compressedDataUrl = await compressImage(fileOrBase64, { maxWidth, maxHeight, quality });
    return { compressedDataUrl, ocrCanvas: null, darkModeInverted: false };
  }

  const img = await loadFileOrBase64AsImage(fileOrBase64);
  const baseCanvas = drawScaledCanvas(img, maxWidth, maxHeight);
  if (!baseCanvas) {
    const compressedDataUrl = await compressImage(fileOrBase64, { maxWidth, maxHeight, quality });
    return { compressedDataUrl, ocrCanvas: null, darkModeInverted: false };
  }

  // Exportar JPEG comprimido a color antes de binarizar para R2 y Visión Edge AI
  const compressedDataUrl = baseCanvas.toDataURL('image/jpeg', quality);

  // Preparar copia para Capa 1 OCR con auto-inversión para capturas Dark Mode bancarias
  let darkModeInverted = false;
  try {
    const ocrCanvas = document.createElement('canvas');
    ocrCanvas.width = baseCanvas.width;
    ocrCanvas.height = baseCanvas.height;
    const octx = ocrCanvas.getContext('2d');
    if (octx) {
      octx.drawImage(baseCanvas, 0, 0);
      const imgData = octx.getImageData(0, 0, ocrCanvas.width, ocrCanvas.height);
      const data = imgData.data;

      // Muestrear luminancia promedio para detectar capturas Dark Mode (fondo oscuro + texto blanco)
      let lumSum = 0;
      let sampleCount = 0;
      const step = 4 * 8;
      for (let i = 0; i < data.length; i += step) {
        lumSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        sampleCount++;
      }
      const avgLum = sampleCount > 0 ? lumSum / sampleCount : 180;
      darkModeInverted = avgLum < 115;

      for (let i = 0; i < data.length; i += 4) {
        let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (darkModeInverted) {
          gray = 255 - gray;
        }
        // Realce de contraste suave preservando antialiasing para Tesseract WASM
        const enhanced = gray > 165 ? 255 : gray < 75 ? 0 : Math.min(255, Math.max(0, (gray - 75) * 2.8));
        data[i] = enhanced;
        data[i + 1] = enhanced;
        data[i + 2] = enhanced;
      }
      octx.putImageData(imgData, 0, 0);
      return { compressedDataUrl, ocrCanvas, darkModeInverted };
    }
  } catch {
    // Continuar sin binarización si Canvas está bloqueado
  }

  return { compressedDataUrl, ocrCanvas: baseCanvas, darkModeInverted: false };
}
