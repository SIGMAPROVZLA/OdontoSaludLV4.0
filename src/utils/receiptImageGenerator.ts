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

export interface DebtorPaymentHistoryEntry {
  fechaHora: string;
  metodo: string;
  referencia?: string;
  montoUsd: number;
}

export interface DebtorBalanceSharePayload {
  codigo: string;
  sedeNombre: string;
  paciente: string;
  cedula: string;
  procedimiento: string;
  costoTotalUsd: number;
  abonadoUsd: number;
  saldoPendienteUsd: number;
  saldoPendienteBs: string;
  tasaBcv: number;
  pagos: DebtorPaymentHistoryEntry[];
}

export function buildDebtorWhatsappMessage(payload: DebtorBalanceSharePayload): string {
  const historialTexto =
    payload.pagos.length > 0
      ? payload.pagos
          .map(
            (p, idx) =>
              `   ${idx + 1}. ${p.fechaHora} — *$${p.montoUsd.toFixed(2)} USD* (${p.metodo}${p.referencia ? `, Ref: ${p.referencia}` : ''})`
          )
          .join('\n')
      : `   • Abono acumulado: *$${payload.abonadoUsd.toFixed(2)} USD*`;

  return (
    `Hola *${payload.paciente}* 😊, te saludamos cordialmente desde *OdontoSalud ${payload.sedeNombre}*.\n\n` +
    `Compartimos contigo el resumen actualizado de tu plan odontológico para tu control y tranquilidad:\n\n` +
    `🦷 *Tratamiento:* ${payload.procedimiento}\n` +
    `🪪 *Cédula:* ${payload.cedula}  •  *Ref:* ${payload.codigo}\n` +
    `💵 *Costo Total:* $${payload.costoTotalUsd.toFixed(2)} USD\n` +
    `✅ *Total Abonado:* $${payload.abonadoUsd.toFixed(2)} USD\n\n` +
    `🗓️ *Detalle de pagos registrados (Fecha y Hora):*\n${historialTexto}\n\n` +
    `📌 *Saldo Pendiente por Liquidar:*\n` +
    `👉 *$${payload.saldoPendienteUsd.toFixed(2)} USD* _(≈ Bs. ${payload.saldoPendienteBs} a tasa BCV ${payload.tasaBcv.toFixed(2)} Bs/$)_\n\n` +
    `Quedamos a tu entera disposición para agendar tu próxima sesión o coordinar tu abono. ¡Gracias por confiar tu sonrisa en nuestras manos! ✨`
  );
}

export async function generateDebtorBalancePngBlob(payload: DebtorBalanceSharePayload): Promise<Blob> {
  const width = 820;
  const height = 1160;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo 2D para generar el estado de cuenta.');
  }

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, width, height);

  const pad = 38;
  const cardX = pad;
  const cardY = 34;
  const cardW = width - pad * 2;
  const cardH = height - 68;

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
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

  // Banda superior elegante (Slate + Teal + Amber accent)
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, 134, 28);
  ctx.clip();
  const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + 134);
  grad.addColorStop(0, '#17121D');
  grad.addColorStop(0.55, '#51405F');
  grad.addColorStop(1, '#D97706');
  ctx.fillStyle = grad;
  ctx.fillRect(cardX, cardY, cardW, 134);
  ctx.restore();

  const logo = await loadLogoImage('/brand/logo-odontosalud-vertical.png');
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, cardX + 28, cardY + 26, 82, 82, 18);
  ctx.fill();
  if (logo) {
    ctx.drawImage(logo, cardX + 36, cardY + 32, 66, 70);
  } else {
    ctx.fillStyle = '#51405F';
    ctx.font = '800 28px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('OS', cardX + 69, cardY + 76);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#FDE68A';
  ctx.font = '700 13px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText('ESTADO DE CUENTA • SALDO PENDIENTE', cardX + 128, cardY + 48);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 26px system-ui, -apple-system, sans-serif';
  ctx.fillText('OdontoSalud La Victoria', cardX + 128, cardY + 80);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Sede ${payload.sedeNombre} • Ref. ${payload.codigo}`, cardX + 128, cardY + 106);

  const innerX = cardX + 32;
  const innerW = cardW - 64;
  let y = cardY + 172;

  // Datos del Paciente y Tratamiento
  ctx.fillStyle = '#64748B';
  ctx.font = '700 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('PACIENTE', innerX, y);
  ctx.textAlign = 'right';
  ctx.fillText('CÉDULA', innerX + innerW, y);

  y += 24;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 21px system-ui, -apple-system, sans-serif';
  ctx.fillText(payload.paciente, innerX, y);
  ctx.textAlign = 'right';
  ctx.font = '700 17px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(payload.cedula, innerX + innerW, y);

  y += 28;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = '700 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('TRATAMIENTO ODONTOLÓGICO', innerX, y);

  y += 22;
  ctx.fillStyle = '#1E293B';
  ctx.font = '700 16px system-ui, -apple-system, sans-serif';
  const tratLines = wrapCanvasText(ctx, payload.procedimiento, innerW).slice(0, 2);
  tratLines.forEach((ln) => {
    ctx.fillText(ln, innerX, y);
    y += 22;
  });

  // 3 Cajas KPI: Costo Total | Abonado | Saldo Pendiente
  y += 8;
  const gap = 14;
  const boxW = (innerW - gap * 2) / 3;
  const boxes = [
    { label: 'COSTO TOTAL', val: `$${payload.costoTotalUsd.toFixed(2)}`, sub: 'Presupuesto', bg: '#F8FAFC', border: '#CBD5E1', color: '#0F172A' },
    { label: 'ABONADO', val: `$${payload.abonadoUsd.toFixed(2)}`, sub: `${payload.pagos.length || 1} pago(s)`, bg: '#ECFDF5', border: '#6EE7B7', color: '#047857' },
    { label: 'SALDO PENDIENTE', val: `$${payload.saldoPendienteUsd.toFixed(2)}`, sub: `≈ ${payload.saldoPendienteBs} Bs.`, bg: '#FFFBEB', border: '#FCD34D', color: '#B45309' },
  ];

  boxes.forEach((b, idx) => {
    const bx = innerX + idx * (boxW + gap);
    ctx.fillStyle = b.bg;
    drawRoundedRect(ctx, bx, y, boxW, 102, 16);
    ctx.fill();
    ctx.strokeStyle = b.border;
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, bx, y, boxW, 102, 16);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#475569';
    ctx.font = '800 11px system-ui, -apple-system, sans-serif';
    ctx.fillText(b.label, bx + 14, y + 26);

    ctx.fillStyle = b.color;
    ctx.font = '900 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(b.val, bx + 14, y + 60);

    ctx.fillStyle = '#475569';
    ctx.font = '700 12px system-ui, -apple-system, sans-serif';
    ctx.fillText(b.sub, bx + 14, y + 84);
  });

  // Tabla de Historial Detallado (Fecha y Hora)
  y += 130;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 14px system-ui, -apple-system, sans-serif';
  ctx.fillText('HISTORIAL DETALLADO DE PAGOS (FECHA Y HORA)', innerX, y);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748B';
  ctx.font = '700 12px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(`Tasa BCV: ${payload.tasaBcv.toFixed(2)} Bs/$`, innerX + innerW, y);

  y += 16;
  const rowsToShow = payload.pagos.slice(0, 5);
  const tableH = Math.max(88, rowsToShow.length * 52 + 24);
  ctx.fillStyle = '#F8FAFC';
  drawRoundedRect(ctx, innerX, y, innerW, tableH, 16);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, innerX, y, innerW, tableH, 16);
  ctx.stroke();

  if (rowsToShow.length === 0) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#64748B';
    ctx.font = '600 14px system-ui, -apple-system, sans-serif';
    ctx.fillText(`Abono inicial registrado: $${payload.abonadoUsd.toFixed(2)} USD`, width / 2, y + 50);
  } else {
    let rowY = y + 32;
    rowsToShow.forEach((pg, idx) => {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 14px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(`${idx + 1}. ${pg.fechaHora}`, innerX + 18, rowY);

      ctx.fillStyle = '#64748B';
      ctx.font = '600 13px system-ui, -apple-system, sans-serif';
      ctx.fillText(`${pg.metodo}${pg.referencia ? ` • Ref: ${pg.referencia}` : ''}`, innerX + 18, rowY + 18);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#047857';
      ctx.font = '800 16px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(`+$${pg.montoUsd.toFixed(2)} USD`, innerX + innerW - 18, rowY + 8);

      if (idx < rowsToShow.length - 1) {
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(innerX + 16, rowY + 28);
        ctx.lineTo(innerX + innerW - 16, rowY + 28);
        ctx.stroke();
      }
      rowY += 50;
    });
  }

  // Nota cordial al pie
  const noteY = cardY + cardH - 134;
  ctx.fillStyle = '#EEF2FF';
  drawRoundedRect(ctx, innerX, noteY, innerW, 74, 14);
  ctx.fill();
  ctx.strokeStyle = '#C7D2FE';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, innerX, noteY, innerW, 74, 14);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#3730A3';
  ctx.font = '800 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('Agradecemos coordinar su próximo abono o liquidación en recepción.', width / 2, noteY + 30);
  ctx.fillStyle = '#4338CA';
  ctx.font = '600 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('Estado de cuenta informativo y de control clínico • OdontoSalud La Victoria & Colonia Tovar', width / 2, noteY + 52);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('Tecnología SIGMA LABS • ¡Gracias por confiar tu sonrisa en nuestras manos!', width / 2, cardY + cardH - 26);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('No se pudo codificar la imagen PNG del saldo pendiente.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

export async function shareOrDownloadDebtorBalance(
  payload: DebtorBalanceSharePayload
): Promise<{ status: 'shared' | 'downloaded' | 'cancelled'; message: string }> {
  const mensaje = buildDebtorWhatsappMessage(payload);
  const blob = await generateDebtorBalancePngBlob(payload);
  const safeId = (payload.codigo || 'saldo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `EstadoCuenta_OdontoSalud_${safeId}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { canShare?: (data: ShareData) => boolean }) : null;
  if (nav && typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({
        title: `Estado de Cuenta OdontoSalud • ${payload.paciente}`,
        text: mensaje,
        files: [file],
      });
      return { status: 'shared', message: mensaje };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return { status: 'cancelled', message: mensaje };
      }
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
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    await navigator.clipboard.writeText(mensaje).catch(() => {});
  }
  return { status: 'downloaded', message: mensaje };
}

export interface CierreResumenSharePayload {
  id: string;
  fecha: string;
  turnoEtiqueta: string;
  esParcial: boolean;
  sedeLabel: string;
  tasaBcv: number;
  cerradoPor: string;
  observaciones?: string;
  totalUsd: number;
  totalBs: number;
  egresosCajaUsd: number;
  netoEnCajaUsd: number;
  cantidadPagos: number;
  efectivoUsd: number;
  efectivoBs: number;
  pagoMovilBs: number;
  puntoVentaBs: number;
  transferenciaBs: number;
  totalVictoriaUsd?: number;
  totalTovarUsd?: number;
  esVistaPrevia?: boolean;
}

export async function generateCierreResumenPngBlob(
  payload: CierreResumenSharePayload
): Promise<Blob> {
  // Alta calidad (2x Retina DPR: 820x1100 lógicos -> 1640x2200 px reales)
  const scale = 2;
  const width = 820;
  const height = 1100;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo 2D para generar la imagen del cierre.');
  }
  ctx.scale(scale, scale);

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, width, height);

  const pad = 36;
  const cardX = pad;
  const cardY = 32;
  const cardW = width - pad * 2;
  const cardH = height - 64;

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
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

  // Banda superior diferenciada: Cierre Total (Esmeralda/Teal) vs Parcial (Ámbar/Obsidiana)
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, 140, 28);
  ctx.clip();
  const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + 140);
  if (payload.esParcial) {
    grad.addColorStop(0, '#17121D');
    grad.addColorStop(0.55, '#92400E');
    grad.addColorStop(1, '#F59E0B');
  } else {
    grad.addColorStop(0, '#17121D');
    grad.addColorStop(0.55, '#0D7478');
    grad.addColorStop(1, '#10B981');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(cardX, cardY, cardW, 140);
  ctx.restore();

  const logo = await loadLogoImage('/brand/logo-odontosalud-vertical.png');
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, cardX + 28, cardY + 28, 84, 84, 18);
  ctx.fill();
  if (logo) {
    ctx.drawImage(logo, cardX + 36, cardY + 34, 68, 72);
  } else {
    ctx.fillStyle = payload.esParcial ? '#B45309' : '#0D7478';
    ctx.font = '800 28px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('OS', cardX + 70, cardY + 80);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = payload.esParcial ? '#FEF3C7' : '#A7F3D0';
  ctx.font = '800 13px ui-monospace, SFMono-Regular, monospace';
  const tipoBanner = payload.esParcial ? 'RESUMEN DE CIERRE PARCIAL' : 'RESUMEN DE CIERRE TOTAL DIARIO';
  ctx.fillText(
    payload.esVistaPrevia ? `${tipoBanner} • VISTA PREVIA` : `${tipoBanner} • AUDITADO D1`,
    cardX + 128,
    cardY + 50
  );

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 26px system-ui, -apple-system, sans-serif';
  ctx.fillText('OdontoSalud La Victoria', cardX + 128, cardY + 84);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${payload.sedeLabel} • ${payload.turnoEtiqueta}`, cardX + 128, cardY + 112);

  const innerX = cardX + 32;
  const innerW = cardW - 64;
  let y = cardY + 178;

  // Metadatos del cierre
  ctx.fillStyle = '#64748B';
  ctx.font = '700 11px system-ui, -apple-system, sans-serif';
  ctx.fillText('CÓDIGO DE CIERRE', innerX, y);
  ctx.textAlign = 'center';
  ctx.fillText('FECHA CONTABLE', width / 2, y);
  ctx.textAlign = 'right';
  ctx.fillText('TASA OFICIAL BCV', innerX + innerW, y);

  y += 22;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 15px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(payload.id, innerX, y);
  ctx.textAlign = 'center';
  ctx.fillText(payload.fecha, width / 2, y);
  ctx.textAlign = 'right';
  ctx.fillText(`${payload.tasaBcv.toFixed(2)} Bs/$`, innerX + innerW, y);

  y += 26;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = '700 12px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Responsable: `, innerX, y);
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 13px system-ui, -apple-system, sans-serif';
  ctx.fillText(payload.cerradoPor || 'Caja Central', innerX + 86, y);

  // 3 Tarjetas KPI: Ingresos | Gastos Caja | Neto en Caja
  y += 26;
  const gap = 14;
  const boxW = (innerW - gap * 2) / 3;
  const netoBs = (payload.netoEnCajaUsd * payload.tasaBcv).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const totalBsFmt = payload.totalBs.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const gastosBsFmt = (payload.egresosCajaUsd * payload.tasaBcv).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const kpis = [
    {
      label: 'INGRESOS',
      val: `$${payload.totalUsd.toFixed(2)}`,
      sub: `≈ ${totalBsFmt} Bs.`,
      bg: '#ECFDF5',
      border: '#6EE7B7',
      color: '#047857',
    },
    {
      label: 'GASTOS CAJA',
      val: `-$${payload.egresosCajaUsd.toFixed(2)}`,
      sub: `≈ ${gastosBsFmt} Bs.`,
      bg: '#FFF1F2',
      border: '#FDA4AF',
      color: '#BE123C',
    },
    {
      label: 'NETO EN CAJA',
      val: `${payload.netoEnCajaUsd < 0 ? '-' : ''}$${Math.abs(payload.netoEnCajaUsd).toFixed(2)}`,
      sub: `≈ ${netoBs} Bs.`,
      bg: '#F8FAFC',
      border: '#94A3B8',
      color: payload.netoEnCajaUsd >= 0 ? '#0F172A' : '#BE123C',
    },
  ];

  kpis.forEach((k, idx) => {
    const bx = innerX + idx * (boxW + gap);
    ctx.fillStyle = k.bg;
    drawRoundedRect(ctx, bx, y, boxW, 108, 16);
    ctx.fill();
    ctx.strokeStyle = k.border;
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, bx, y, boxW, 108, 16);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#475569';
    ctx.font = '800 11px system-ui, -apple-system, sans-serif';
    ctx.fillText(k.label, bx + 14, y + 26);

    ctx.fillStyle = k.color;
    ctx.font = '900 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(k.val, bx + 14, y + 62);

    ctx.fillStyle = '#475569';
    ctx.font = '700 11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(k.sub, bx + 14, y + 88);
  });

  // Desglose por Método de Pago
  y += 140;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 14px system-ui, -apple-system, sans-serif';
  ctx.fillText(`DESGLOSE POR MÉTODO DE PAGO (${payload.cantidadPagos} PAGOS)`, innerX, y);

  y += 16;
  const rows = [
    { label: 'Efectivo USD (Divisas)', val: `$${payload.efectivoUsd.toFixed(2)} USD`, color: '#047857' },
    {
      label: 'Efectivo Bolívares',
      val: `Bs. ${payload.efectivoBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      color: '#B45309',
    },
    {
      label: 'Pago Móvil (Bs.)',
      val: `Bs. ${payload.pagoMovilBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      color: '#0369A1',
    },
    {
      label: 'Punto de Venta (Bs.)',
      val: `Bs. ${payload.puntoVentaBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      color: '#4338CA',
    },
    {
      label: 'Transferencia Bancaria (Bs.)',
      val: `Bs. ${payload.transferenciaBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      color: '#9D174D',
    },
  ];

  const tableH = rows.length * 46 + 20;
  ctx.fillStyle = '#F8FAFC';
  drawRoundedRect(ctx, innerX, y, innerW, tableH, 16);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, innerX, y, innerW, tableH, 16);
  ctx.stroke();

  let rowY = y + 34;
  rows.forEach((r, idx) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = '700 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(r.label, innerX + 20, rowY);

    ctx.textAlign = 'right';
    ctx.fillStyle = r.color;
    ctx.font = '800 15px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(r.val, innerX + innerW - 20, rowY);

    if (idx < rows.length - 1) {
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(innerX + 18, rowY + 16);
      ctx.lineTo(innerX + innerW - 18, rowY + 16);
      ctx.stroke();
    }
    rowY += 46;
  });

  y += tableH + 22;

  // Ponderación por sede (si consolidado)
  if (payload.totalVictoriaUsd !== undefined || payload.totalTovarUsd !== undefined) {
    ctx.fillStyle = '#EEF2FF';
    drawRoundedRect(ctx, innerX, y, innerW, 66, 14);
    ctx.fill();
    ctx.strokeStyle = '#C7D2FE';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, innerX, y, innerW, 66, 14);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#3730A3';
    ctx.font = '800 13px system-ui, -apple-system, sans-serif';
    ctx.fillText('CONSOLIDADO POR SEDE', innerX + 20, y + 26);

    ctx.fillStyle = '#1E293B';
    ctx.font = '700 15px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(
      `La Victoria: $${Number(payload.totalVictoriaUsd || 0).toFixed(2)} USD   •   Colonia Tovar: $${Number(payload.totalTovarUsd || 0).toFixed(2)} USD`,
      innerX + 20,
      y + 49
    );
    y += 86;
  }

  // Observaciones
  if (payload.observaciones) {
    ctx.fillStyle = '#FFFBEB';
    drawRoundedRect(ctx, innerX, y, innerW, 74, 14);
    ctx.fill();
    ctx.strokeStyle = '#FCD34D';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, innerX, y, innerW, 74, 14);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#92400E';
    ctx.font = '800 11px system-ui, -apple-system, sans-serif';
    ctx.fillText('OBSERVACIONES DE CAJA', innerX + 18, y + 24);
    ctx.fillStyle = '#78350F';
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    const obsLines = wrapCanvasText(ctx, payload.observaciones, innerW - 36).slice(0, 2);
    obsLines.forEach((ln, i) => ctx.fillText(ln, innerX + 18, y + 44 + i * 18));
  }

  // Pie de página
  const footerY = cardY + cardH - 54;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = '700 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('Documento informativo de arqueo y control interno • Sin valor fiscal', width / 2, footerY);
  ctx.font = '600 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('OdontoSalud La Victoria & Colonia Tovar • Tecnología SIGMA LABS', width / 2, footerY + 22);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('No se pudo codificar el resumen de cierre como imagen PNG.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadCierreResumenImage(
  payload: CierreResumenSharePayload
): Promise<string> {
  const blob = await generateCierreResumenPngBlob(payload);
  const safeId = (payload.id || 'cierre').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `Cierre_OdontoSalud_${payload.esParcial ? 'Parcial' : 'Total'}_${safeId}.png`;
  triggerBlobDownload(blob, fileName);
  return fileName;
}

export async function shareCierreResumenImage(
  payload: CierreResumenSharePayload
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = await generateCierreResumenPngBlob(payload);
  const safeId = (payload.id || 'cierre').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `Cierre_OdontoSalud_${payload.esParcial ? 'Parcial' : 'Total'}_${safeId}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  const texto =
    `📊 *Resumen de ${payload.esParcial ? 'Cierre Parcial' : 'Cierre Total Diario'} — OdontoSalud ${payload.sedeLabel}*\n` +
    `📅 Fecha: ${payload.fecha} • ${payload.turnoEtiqueta}\n` +
    `💵 Ingresos: *$${payload.totalUsd.toFixed(2)} USD* (Bs. ${payload.totalBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})\n` +
    `📉 Gastos Caja: -$${payload.egresosCajaUsd.toFixed(2)} USD\n` +
    `✅ Neto en Caja: *$${payload.netoEnCajaUsd.toFixed(2)} USD* (${payload.cantidadPagos} pagos)\n` +
    `💱 Tasa BCV: ${payload.tasaBcv.toFixed(2)} Bs/$`;

  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { canShare?: (data: ShareData) => boolean }) : null;
  if (nav && typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({
        title: `Cierre OdontoSalud ${payload.id}`,
        text: texto,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return 'cancelled';
    }
  }

  triggerBlobDownload(blob, fileName);
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    await navigator.clipboard.writeText(texto).catch(() => {});
  }
  return 'downloaded';
}
