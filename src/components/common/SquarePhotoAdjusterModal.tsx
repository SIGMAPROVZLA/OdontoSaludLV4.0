import React, { useEffect, useRef, useState, useCallback } from 'react';

interface SquarePhotoAdjusterModalProps {
  isOpen: boolean;
  imageSource: string | null;
  title?: string;
  onCancel: () => void;
  onConfirm: (croppedDataUrl: string) => void;
}

const OUTPUT_SIZE = 420;

export const SquarePhotoAdjusterModal: React.FC<SquarePhotoAdjusterModalProps> = ({
  isOpen,
  imageSource,
  title = 'Ajustar Encuadre Cuadrado (1:1)',
  onCancel,
  onConfirm,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragStateRef = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
  }>({ dragging: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0 });

  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0); // -1 a 1
  const [panY, setPanY] = useState(0); // -1 a 1
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);

  useEffect(() => {
    if (!isOpen || !imageSource) {
      setImgLoaded(false);
      setImgError(null);
      return;
    }

    setImgLoaded(false);
    setImgError(null);
    setZoom(1);
    setPanX(0);
    setPanY(0);
    setRotation(0);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imgRef.current = img;
      setImgLoaded(true);
    };
    img.onerror = () => {
      setImgError('No se pudo cargar la imagen para ajustar. Intenta subir otro archivo.');
    };
    img.src = imageSource;
  }, [isOpen, imageSource]);

  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !imgLoaded) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const natW = img.naturalWidth || img.width || OUTPUT_SIZE;
    const natH = img.naturalHeight || img.height || OUTPUT_SIZE;
    const effW = rotation % 180 === 0 ? natW : natH;
    const effH = rotation % 180 === 0 ? natH : natW;

    const baseScale = OUTPUT_SIZE / Math.min(effW, effH);
    const scale = baseScale * zoom;
    const drawW = effW * scale;
    const drawH = effH * scale;
    const maxOffsetX = Math.max(0, (drawW - OUTPUT_SIZE) / 2);
    const maxOffsetY = Math.max(0, (drawH - OUTPUT_SIZE) / 2);

    const offsetX = panX * maxOffsetX;
    const offsetY = panY * maxOffsetY;

    ctx.clearRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(OUTPUT_SIZE / 2 + offsetX, OUTPUT_SIZE / 2 + offsetY);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(img, -(natW * scale) / 2, -(natH * scale) / 2, natW * scale, natH * scale);
    ctx.restore();
  }, [imgLoaded, zoom, panX, panY, rotation]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  if (!isOpen || !imageSource) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: panX,
      startPanY: panY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStateRef.current.dragging || !imgRef.current) return;
    const img = imgRef.current;
    const natW = img.naturalWidth || img.width || OUTPUT_SIZE;
    const natH = img.naturalHeight || img.height || OUTPUT_SIZE;
    const effW = rotation % 180 === 0 ? natW : natH;
    const effH = rotation % 180 === 0 ? natH : natW;

    const previewBoxSize = e.currentTarget.getBoundingClientRect().width || 256;
    const baseScale = previewBoxSize / Math.min(effW, effH);
    const scale = baseScale * zoom;
    const maxOffX = Math.max(0, (effW * scale - previewBoxSize) / 2);
    const maxOffY = Math.max(0, (effH * scale - previewBoxSize) / 2);

    const dx = e.clientX - dragStateRef.current.startX;
    const dy = e.clientY - dragStateRef.current.startY;

    if (maxOffX > 1) {
      const nextX = Math.max(-1, Math.min(1, dragStateRef.current.startPanX + dx / maxOffX));
      setPanX(Number(nextX.toFixed(3)));
    }
    if (maxOffY > 1) {
      const nextY = Math.max(-1, Math.min(1, dragStateRef.current.startPanY + dy / maxOffY));
      setPanY(Number(nextY.toFixed(3)));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragStateRef.current.dragging) {
      dragStateRef.current.dragging = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleConfirm = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      onConfirm(dataUrl);
    } catch {
      setImgError('No se pudo exportar el recorte por políticas de origen de imagen.');
    }
  };

  const handleRotate = () => {
    setRotation((prev) => ((prev + 90) % 360) as 0 | 90 | 180 | 270);
    setPanX(0);
    setPanY(0);
  };

  const handleReset = () => {
    setZoom(1);
    setPanX(0);
    setPanY(0);
    setRotation(0);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md bg-surface-clean-white rounded-3xl border border-border-subtle shadow-2xl overflow-hidden flex flex-col">
        {/* Cabecera */}
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between bg-surface-subtle-ice/60">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-primary text-[20px]">crop</span>
            <div>
              <h3 className="font-display font-extrabold text-sm text-dental-deep-navy leading-tight">
                {title}
              </h3>
              <p className="text-[11px] text-secondary">
                Arrastra la foto o usa los controles para encuadrarla en formato cuadrado 1:1
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="w-8 h-8 rounded-full flex items-center justify-center text-secondary hover:text-dental-deep-navy hover:bg-surface-container transition-colors cursor-pointer"
            aria-label="Cerrar ajuste de foto"
          >
            <span className="material-symbols-outlined text-[19px]">close</span>
          </button>
        </div>

        {/* Área de Preview Cuadrada */}
        <div className="p-5 flex flex-col items-center gap-4">
          {imgError ? (
            <div className="w-full p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold text-center">
              {imgError}
            </div>
          ) : (
            <div className="relative w-64 h-64 aspect-square rounded-2xl overflow-hidden border-2 border-primary shadow-md bg-slate-900 select-none">
              <canvas
                ref={canvasRef}
                width={OUTPUT_SIZE}
                height={OUTPUT_SIZE}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="w-full h-full touch-none cursor-grab active:cursor-grabbing block"
              />
              {/* Guías sutiles de tercios */}
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-25">
                <div className="border-r border-b border-white/60" />
                <div className="border-r border-b border-white/60" />
                <div className="border-b border-white/60" />
                <div className="border-r border-b border-white/60" />
                <div className="border-r border-b border-white/60" />
                <div className="border-b border-white/60" />
                <div className="border-r border-white/60" />
                <div className="border-r border-white/60" />
                <div />
              </div>
              {!imgLoaded && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-900/70 text-white text-xs font-semibold">
                  Cargando imagen...
                </div>
              )}
            </div>
          )}

          {/* Controles de Zoom, Posición X/Y y Rotación */}
          <div className="w-full space-y-2.5 bg-surface-subtle-ice p-3.5 rounded-2xl border border-border-subtle">
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-bold text-dental-deep-navy w-20 shrink-0 flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px] text-primary">zoom_in</span>
                <span>Zoom</span>
              </span>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => setZoom(parseFloat(e.target.value))}
                className="flex-1 accent-primary cursor-pointer"
              />
              <span className="text-[11px] font-mono font-bold text-primary w-11 text-right">
                {zoom.toFixed(1)}x
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-[11px] font-bold text-dental-deep-navy w-20 shrink-0 flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px] text-primary">swap_horiz</span>
                <span>Horizontal</span>
              </span>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.02}
                value={panX}
                onChange={(e) => setPanX(parseFloat(e.target.value))}
                className="flex-1 accent-primary cursor-pointer"
              />
              <span className="text-[11px] font-mono text-secondary w-11 text-right">
                {Math.round(panX * 100)}%
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-[11px] font-bold text-dental-deep-navy w-20 shrink-0 flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px] text-primary">swap_vert</span>
                <span>Vertical</span>
              </span>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.02}
                value={panY}
                onChange={(e) => setPanY(parseFloat(e.target.value))}
                className="flex-1 accent-primary cursor-pointer"
              />
              <span className="text-[11px] font-mono text-secondary w-11 text-right">
                {Math.round(panY * 100)}%
              </span>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-border-subtle/70">
              <button
                type="button"
                onClick={handleRotate}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-surface-container border border-border-subtle text-[11px] font-bold text-dental-deep-navy flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
              >
                <span className="material-symbols-outlined text-[15px]">rotate_right</span>
                <span>Rotar 90°</span>
              </button>

              <button
                type="button"
                onClick={handleReset}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-surface-container border border-border-subtle text-[11px] font-bold text-secondary hover:text-dental-deep-navy flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
              >
                <span className="material-symbols-outlined text-[15px]">center_focus_strong</span>
                <span>Centrar</span>
              </button>
            </div>
          </div>
        </div>

        {/* Pie de Acciones */}
        <div className="px-5 py-3.5 border-t border-border-subtle bg-surface-subtle-ice/40 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-xl bg-white border border-border-subtle text-xs font-bold text-secondary hover:text-dental-deep-navy cursor-pointer transition-all"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!imgLoaded || Boolean(imgError)}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-sm flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
          >
            <span className="material-symbols-outlined text-[17px]">check_circle</span>
            <span>Aplicar Foto Cuadrada</span>
          </button>
        </div>
      </div>
    </div>
  );
};
