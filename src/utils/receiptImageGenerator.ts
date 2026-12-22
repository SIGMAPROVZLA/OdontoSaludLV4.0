export interface ReceiptSharePayload {
  reciboId: string;
  fecha: string;
  sedeNombre: string;
  paciente: string;
  cedula?: string;
  procedimiento: string;
  odontologoNombre?: string;
  tipoPago: 'abono' | 'completo' | string;
  metodo: string;
  referencia?: string;
  montoUsd: number;
  montoBs: string;
  tasaBcv: number;
  nuevoSaldoUsd?: number;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['—'];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function loadLogoImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function generateReceiptPngBlob(payload: ReceiptSharePayload): Promise<Blob> {
  const width = 820;
  const height = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo 2D para generar la imagen del comprobante.');
  }

  // Fondo ambiental suave
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, width, height);

  // Tarjeta principal del comprobante
  const pad = 40;
  const cardX = pad;
  const cardY = 36;
  const cardW = width - pad * 2;
  const cardH = height - 72;

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.12)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.stroke();

  // Banda superior corporativa
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, 130, 28);
  ctx.clip();
  const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + 130);
  grad.addColorStop(0, '#17121D');
  grad.addColorStop(0.55, '#0D7478');
  grad.addColorStop(1, '#10B981');
  ctx.fillStyle = grad;
  ctx.fillRect(cardX, cardY, cardW, 130);
  ctx.restore();

  // Logo o monograma
  const logo = await loadLogoImage('/brand/logo-odontosalud-vertical.png');
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, cardX + 28, cardY + 24, 82, 82, 18);
  ctx.fill();
  if (logo) {
    ctx.drawImage(logo, cardX + 36, cardY + 30, 66, 70);
  } else {
    ctx.fillStyle = '#0D7478';
    ctx.font = '800 28px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('OS', cardX + 69, cardY + 75);
  }

  // Encabezado del recibo
  ctx.textAlign = 'left';
  ctx.fillStyle = '#A7F3D0';
  ctx.font = '700 13px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText('COMPROBANTE DE INGRESO • PAGO CONCILIADO', cardX + 128, cardY + 48);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 26px system-ui, -apple-system, sans-serif';
  ctx.fillText('OdontoSalud La Victoria', cardX + 128, cardY + 80);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '600 16px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Sede ${payload.sedeNombre}`, cardX + 128, cardY + 106);

  // Caja de datos
  let y = cardY + 170;
  const innerX = cardX + 32;
  const innerW = cardW - 64;

  // Monto destacado
  ctx.fillStyle = '#ECFDF5';
  drawRoundedRect(ctx, innerX, y - 16, innerW, 114, 20);
  ctx.fill();
  ctx.strokeStyle = '#A7F3D0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#065F46';
  ctx.font = '700 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('MONTO CONCILIADO', innerX + 22, y + 10);

  ctx.fillStyle = '#047857';
  ctx.font = '900 40px system-ui, -apple-system, sans-serif';
  ctx.fillText(`$${payload.montoUsd.toFixed(2)} USD`, innerX + 22, y + 54);

  ctx.fillStyle = '#0F172A';
  ctx.font = '600 16px system-ui, -apple-system, sans-serif';
  ctx.fillText(`≈ ${payload.montoBs} Bs.  (Tasa BCV: ${payload.tasaBcv.toFixed(2)} Bs./$)`, innerX + 22, y + 82);

  y += 132;

  const rows: Array<{ label: string; value: string; highlight?: boolean }> = [
    { label: 'N° Comprobante', value: payload.reciboId },
    { label: 'Fecha y Hora', value: payload.fecha },
    { label: 'Paciente', value: payload.paciente || 'Paciente' },
    { label: 'Nro. de Cédula', value: payload.cedula || 'No registrada' },
    { label: 'Tratamiento', value: payload.procedimiento || 'Tratamiento Odontológico' },
    { label: 'Odontólogo', value: payload.odontologoNombre || 'Odontólogo Staff', highlight: true },
    { label: 'Tipo de Cobro', value: payload.tipoPago === 'abono' ? 'Abono Parcial' : 'Pago Completo' },
    { label: 'Método de Pago', value: payload.metodo.replace(/_/g, ' ').toUpperCase() },
  ];

  if (payload.referencia) {
    rows.push({ label: 'Referencia Bancaria', value: payload.referencia });
  }
  if (payload.nuevoSaldoUsd !== undefined) {
    rows.push({
      label: 'Saldo Restante',
      value: `$${payload.nuevoSaldoUsd.toFixed(2)} USD${payload.nuevoSaldoUsd === 0 ? ' (SOLVENTE)' : ''}`,
    });
  }

  rows.forEach((row, index) => {
    ctx.font = '700 16px system-ui, -apple-system, sans-serif';
    const valLines = wrapCanvasText(ctx, row.value, innerW * 0.58);
    const rowH = Math.max(40, valLines.length * 22 + 16);

    if (index % 2 === 0) {
      ctx.fillStyle = '#F8FAFC';
      drawRoundedRect(ctx, innerX, y, innerW, rowH, 10);
      ctx.fill();
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#475569';
    ctx.font = '600 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(row.label, innerX + 14, y + 25);

    ctx.textAlign = 'right';
    ctx.fillStyle = row.highlight ? '#065F46' : '#0F172A';
    ctx.font = '700 16px system-ui, -apple-system, sans-serif';
    valLines.forEach((line, lineIdx) => {
      ctx.fillText(line, innerX + innerW - 14, y + 25 + lineIdx * 22);
    });

    y += rowH + 4;
  });

  // Nota informativa sin valor fiscal
  const noteY = Math.max(y + 12, cardY + cardH - 134);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFBEB';
  drawRoundedRect(ctx, innerX, noteY, innerW, 64, 14);
  ctx.fill();
  ctx.strokeStyle = '#FDE68A';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#92400E';
  ctx.font = '700 14px system-ui, -apple-system, sans-serif';
  ctx.fillText('DOCUMENTO SIN VALOR FISCAL', width / 2, noteY + 26);
  ctx.font = '600 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('Comprobante exclusivamente informativo y de control clínico interno.', width / 2, noteY + 48);

  // Pie de página
  ctx.fillStyle = '#64748B';
  ctx.font = '600 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('OdontoSalud La Victoria & Colonia Tovar • Tecnología SIGMA LABS', width / 2, cardY + cardH - 28);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('No se pudo codificar el comprobante como imagen PNG.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

export async function shareOrDownloadReceiptImage(
  payload: ReceiptSharePayload
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = await generateReceiptPngBlob(payload);
  const safeId = (payload.reciboId || 'comprobante').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `Comprobante_OdontoSalud_${safeId}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { canShare?: (data: ShareData) => boolean }) : null;
  if (nav && typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({
        title: `Comprobante OdontoSalud ${payload.reciboId}`,
        text: `Pago conciliado: $${payload.montoUsd.toFixed(2)} USD • ${payload.paciente} (${payload.procedimiento})`,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return 'cancelled';
      }
      // Si el dispositivo no permite compartir archivo directamente, cae a descarga PNG
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}
