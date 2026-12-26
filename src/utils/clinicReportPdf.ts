import type { InformeCompletoPayload, InformeKpiEstado } from '../types/clinical';

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtUsd(v: number): string {
  const n = Number.isFinite(v) ? v : 0;
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtBs(v: number): string {
  const n = Number.isFinite(v) ? v : 0;
  return `${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs.`;
}

function estadoBadge(estado: InformeKpiEstado): { label: string; bg: string; color: string } {
  if (estado === 'optimo') return { label: 'ÓPTIMO', bg: '#dcfce7', color: '#166534' };
  if (estado === 'observacion') return { label: 'OBSERVACIÓN', bg: '#fef3c7', color: '#92400e' };
  if (estado === 'alerta') return { label: 'AJUSTAR', bg: '#fee2e2', color: '#991b1b' };
  return { label: 'SIN DATOS', bg: '#f1f5f9', color: '#475569' };
}

export function buildClinicReportPrintHtml(report: InformeCompletoPayload, logoOrigin?: string): string {
  const origin = logoOrigin || (typeof window !== 'undefined' ? window.location.origin : '');
  const logoSrc = origin ? `${origin}/brand/logo-odontosalud-vertical.png` : '/brand/logo-odontosalud-vertical.png';
  const fin = report.resumenFinanciero;
  const fechaGenerado = new Date(report.meta.generadoUtc).toLocaleString('es-VE', {
    timeZone: 'America/Caracas',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const scoreColor =
    report.scoreGlobal.estado === 'optimo'
      ? '#059669'
      : report.scoreGlobal.estado === 'observacion'
      ? '#d97706'
      : '#dc2626';

  const kpiCardsHtml = report.kpis
    .map((k) => {
      const b = estadoBadge(k.estado);
      const deltaStr =
        k.deltaPct === null ? '' : ` • ${k.deltaPct >= 0 ? '+' : ''}${k.deltaPct.toFixed(1)}% vs ant.`;
      return `
        <div class="kpi-box">
          <div class="kpi-top">
            <span class="kpi-title">${escHtml(k.titulo)}</span>
            <span class="badge" style="background:${b.bg};color:${b.color};">${b.label}</span>
          </div>
          <div class="kpi-val">${escHtml(k.valorFormateado)}</div>
          <div class="kpi-sub">${escHtml(k.subvalor || '')}${escHtml(deltaStr)}</div>
          <div class="kpi-meta"><strong>${escHtml(k.metaTexto)}:</strong> ${escHtml(k.palancaAjuste)}</div>
        </div>
      `;
    })
    .join('');

  const metodosRowsHtml =
    fin.metodosPago.length > 0
      ? fin.metodosPago
          .map(
            (m) => `
          <tr>
            <td><strong>${escHtml(m.etiqueta)}</strong></td>
            <td class="num">${m.cantidad}</td>
            <td class="num">${escHtml(fmtUsd(m.totalUsd))}</td>
            <td class="num">${escHtml(fmtBs(m.totalBs))}</td>
            <td class="num"><strong>${m.porcentaje.toFixed(1)}%</strong></td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="5" class="empty">Sin cobros registrados en este período.</td></tr>`;

  const docsRowsHtml =
    report.rankingOdontologos.length > 0
      ? report.rankingOdontologos
          .map(
            (d, idx) => `
          <tr>
            <td><strong>#${idx + 1}</strong> ${escHtml(d.nombre)}</td>
            <td class="num">${d.pacientesUnicos}</td>
            <td class="num">${d.citasCompletadas}</td>
            <td class="num"><strong>${escHtml(fmtUsd(d.produccionUsd))}</strong></td>
            <td class="num">${escHtml(fmtUsd(d.honorariosUsd))}</td>
            <td class="num">${escHtml(fmtUsd(d.utilidadClinicaUsd))}</td>
            <td class="num">${d.participacionPct.toFixed(1)}%</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="7" class="empty">Sin producción registrada por odontólogo en este período.</td></tr>`;

  const deudoresRowsHtml =
    report.carteraDeudores.topDeudores.length > 0
      ? report.carteraDeudores.topDeudores
          .map(
            (d) => `
          <tr>
            <td><strong>${escHtml(d.pacienteNombre)}</strong><br><span class="muted">${escHtml(d.pacienteCedula || 'S/C')} • ${escHtml(d.codigo)}</span></td>
            <td>${escHtml(d.procedimiento)}</td>
            <td>${d.sedeId === 'tovar' ? 'Colonia Tovar' : 'La Victoria'}</td>
            <td class="num">${escHtml(fmtUsd(d.montoTotalUsd))}</td>
            <td class="num">${escHtml(fmtUsd(d.montoAbonadoUsd))}</td>
            <td class="num danger"><strong>${escHtml(fmtUsd(d.saldoPendienteUsd))}</strong></td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="6" class="empty">Cartera solvente: sin pacientes con saldo pendiente.</td></tr>`;

  const alertasHtml =
    report.alertasOperativas.alertas.length > 0
      ? report.alertasOperativas.alertas
          .map(
            (a) => `
          <div class="alert-item alert-${escHtml(a.severidad)}">
            <strong>${escHtml(a.titulo)}</strong>
            <div>${escHtml(a.detalle)}</div>
          </div>`
          )
          .join('')
      : `<div class="alert-item alert-info"><strong>Operación sin alertas críticas</strong><div>No se detectaron brechas operativas o fiscales abiertas en el período.</div></div>`;

  const diag = report.diagnosticoBase;
  const ajustesHtml = diag.ajustes7Dias
    .map(
      (aj, i) => `
      <tr>
        <td><strong>0${i + 1}</strong></td>
        <td>${escHtml(aj.accion)}</td>
        <td><strong>${escHtml(aj.responsable)}</strong></td>
        <td>${escHtml(aj.impacto)}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Informe Gerencial OdontoSalud • ${escHtml(report.meta.desde)} a ${escHtml(report.meta.hasta)}</title>
  <style>
    @page { size: letter; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 0;
      font-size: 11px;
      line-height: 1.42;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 20;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 12px;
    }
    .toolbar button {
      background: #10b981;
      color: #ffffff;
      border: 0;
      padding: 8px 16px;
      border-radius: 8px;
      font-weight: 700;
      cursor: pointer;
    }
    @media print { .toolbar { display: none !important; } }
    .page { max-width: 820px; margin: 0 auto; padding: 14px 18px 24px; }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 3px solid #17121d;
      padding-bottom: 12px;
      margin-bottom: 14px;
      gap: 14px;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand img { height: 52px; width: auto; object-fit: contain; }
    .brand h1 { margin: 0; font-size: 17px; color: #17121d; letter-spacing: -0.2px; }
    .brand p { margin: 2px 0 0; font-size: 10.5px; color: #475569; }
    .meta-box {
      text-align: right;
      font-size: 10px;
      color: #334155;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 7px 10px;
    }
    .score-banner {
      display: grid;
      grid-template-columns: 150px 1fr;
      gap: 14px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-left: 5px solid ${scoreColor};
      border-radius: 10px;
      padding: 12px;
      margin-bottom: 14px;
      break-inside: avoid;
    }
    .score-num { font-size: 32px; font-weight: 900; color: ${scoreColor}; line-height: 1; }
    .score-tag { font-size: 10px; font-weight: 800; text-transform: uppercase; color: ${scoreColor}; margin-top: 3px; }
    .subscores { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 8px; }
    .subscores div { background: #fff; border: 1px solid #e2e8f0; border-radius: 6px; padding: 5px 7px; font-size: 10px; }
    .subscores strong { display: block; font-size: 13px; color: #0f172a; }
    h2 {
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: #17121d;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 4px;
      margin: 16px 0 10px;
      break-after: avoid;
    }
    .summary-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; break-inside: avoid; }
    .sum-card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 9px 10px; background: #ffffff; }
    .sum-card span { display: block; font-size: 9.5px; text-transform: uppercase; font-weight: 700; color: #64748b; }
    .sum-card strong { display: block; font-size: 15px; font-weight: 900; color: #0f172a; margin-top: 2px; }
    .sum-card small { display: block; font-size: 9.5px; color: #475569; margin-top: 2px; }
    .diag-card {
      background: #f5f3ff;
      border: 1px solid #ddd6fe;
      border-radius: 10px;
      padding: 11px 13px;
      margin-bottom: 12px;
      break-inside: avoid;
    }
    .diag-card h3 { margin: 0 0 6px; font-size: 12px; color: #4c1d95; }
    .diag-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 8px; }
    .diag-cols ul { margin: 4px 0 0; padding-left: 16px; }
    .diag-cols li { margin-bottom: 3px; font-size: 10.5px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .kpi-box {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 8px;
      background: #fff;
      break-inside: avoid;
    }
    .kpi-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 4px; }
    .kpi-title { font-size: 9.5px; font-weight: 800; text-transform: uppercase; color: #334155; }
    .badge { font-size: 8px; font-weight: 800; padding: 2px 5px; border-radius: 99px; white-space: nowrap; }
    .kpi-val { font-size: 16px; font-weight: 900; color: #0f172a; margin-top: 3px; }
    .kpi-sub { font-size: 9.5px; color: #475569; }
    .kpi-meta { font-size: 9px; color: #334155; margin-top: 5px; padding-top: 4px; border-top: 1px dashed #e2e8f0; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10.5px; }
    th, td { border: 1px solid #e2e8f0; padding: 6px 7px; text-align: left; vertical-align: top; }
    th { background: #17121d; color: #ffffff; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.3px; }
    tr:nth-child(even) td { background: #f8fafc; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .danger { color: #b91c1c; }
    .muted { color: #64748b; font-size: 9.5px; }
    .empty { text-align: center; color: #64748b; font-style: italic; padding: 10px; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; break-inside: avoid; }
    .alert-item { padding: 7px 10px; border-radius: 7px; margin-bottom: 6px; font-size: 10.5px; break-inside: avoid; }
    .alert-alta { background: #fef2f2; border: 1px solid #fecaca; color: #7f1d1d; }
    .alert-media { background: #fffbeb; border: 1px solid #fde68a; color: #78350f; }
    .alert-info { background: #f0fdf4; border: 1px solid #bbf7d0; color: #14532d; }
    .signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
      margin-top: 24px;
      padding-top: 14px;
      break-inside: avoid;
    }
    .sig-line { border-top: 1px solid #334155; padding-top: 5px; text-align: center; font-size: 10px; color: #334155; }
    .footer-legal {
      margin-top: 16px;
      padding: 8px 10px;
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 8px;
      font-size: 9.5px;
      color: #78350f;
      display: flex;
      justify-content: space-between;
      gap: 10px;
      break-inside: avoid;
    }
    .page-break { page-break-before: always; }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><strong>OdontoSaludLV 4.0</strong> • Informe Ejecutivo Imprimible (${escHtml(report.meta.desde)} al ${escHtml(report.meta.hasta)})</div>
    <button onclick="window.print()">Imprimir / Guardar PDF</button>
  </div>

  <div class="page">
    <div class="header">
      <div class="brand">
        <img src="${escHtml(logoSrc)}" alt="OdontoSalud" />
        <div>
          <h1>Informe Integral Financiero y Operativo</h1>
          <p>${escHtml(report.meta.sedeLabel)} • OdontoSalud La Victoria &amp; Colonia Tovar</p>
        </div>
      </div>
      <div class="meta-box">
        <div><strong>Período:</strong> ${escHtml(report.meta.desde)} al ${escHtml(report.meta.hasta)} (${report.meta.diasPeriodo}d)</div>
        <div><strong>Tasa Oficial BCV:</strong> ${report.meta.tasaBcv.toFixed(2)} Bs/$</div>
        <div><strong>Generado:</strong> ${escHtml(fechaGenerado)}</div>
        <div><strong>Hash SHA-256:</strong> ${escHtml(report.meta.hashIntegridad.slice(0, 16))}…</div>
      </div>
    </div>

    <div class="score-banner">
      <div>
        <div class="muted" style="font-weight:700;text-transform:uppercase;">Score Salud Clínica</div>
        <div class="score-num">${report.scoreGlobal.puntaje}<span style="font-size:14px;color:#64748b;">/100</span></div>
        <div class="score-tag">${escHtml(report.scoreGlobal.etiqueta)}</div>
      </div>
      <div>
        <div style="font-size:11px;color:#1e293b;">${escHtml(diag.resumenEjecutivo)}</div>
        <div class="subscores">
          <div>Finanzas (35%)<strong>${report.scoreGlobal.subscores.finanzas}/100</strong></div>
          <div>Cobranza (25%)<strong>${report.scoreGlobal.subscores.cobranza}/100</strong></div>
          <div>Clínica (25%)<strong>${report.scoreGlobal.subscores.agenda}/100</strong></div>
          <div>Operación (15%)<strong>${report.scoreGlobal.subscores.operacion}/100</strong></div>
        </div>
      </div>
    </div>

    <div class="summary-4">
      <div class="sum-card">
        <span>Ingresos Brutos</span>
        <strong style="color:#047857;">${escHtml(fmtUsd(fin.ingresosUsd))}</strong>
        <small>${escHtml(fmtBs(fin.ingresosBs))} (${fin.cantidadPagos} cobros)</small>
      </div>
      <div class="sum-card">
        <span>Egresos Totales</span>
        <strong style="color:#be123c;">-${escHtml(fmtUsd(fin.egresosUsd))}</strong>
        <small>Fijos ${escHtml(fmtUsd(fin.egresosFijosUsd))} • Var ${escHtml(fmtUsd(fin.egresosVariablesUsd))}</small>
      </div>
      <div class="sum-card">
        <span>Balance Neto Operativo</span>
        <strong>${escHtml(fmtUsd(fin.balanceNetoUsd))}</strong>
        <small>Margen ${fin.margenNetoPct.toFixed(1)}% (desc. honorarios)</small>
      </div>
      <div class="sum-card">
        <span>Cartera por Cobrar</span>
        <strong style="color:#b45309;">${escHtml(fmtUsd(report.carteraDeudores.totalPorCobrarUsd))}</strong>
        <small>${report.carteraDeudores.cantidadDeudores} paciente(s) con saldo</small>
      </div>
    </div>

    <div class="diag-card">
      <h3>Dictamen Gerencial (${diag.fuente === 'victoria_ai' ? 'Redactado por VictorIA' : 'Motor Analítico Base • D1'})</h3>
      <div class="diag-cols">
        <div>
          <strong style="font-size:10.5px;color:#7f1d1d;">Hallazgos &amp; Alertas Clave</strong>
          <ul>${diag.alertasClave.map((a) => `<li>${escHtml(a)}</li>`).join('')}</ul>
        </div>
        <div>
          <strong style="font-size:10.5px;color:#065f46;">Oportunidades de Ingreso Inmediato</strong>
          <ul>${diag.oportunidadesIngreso.map((o) => `<li>${escHtml(o)}</li>`).join('')}</ul>
        </div>
      </div>
    </div>

    <h2>1. Plan de Ajustes Prioritarios (Próximos 7 Días)</h2>
    <table>
      <thead><tr><th style="width:40px;">#</th><th>Acción Recomendada</th><th style="width:150px;">Responsable</th><th style="width:140px;">Impacto Esperado</th></tr></thead>
      <tbody>${ajustesHtml}</tbody>
    </table>

    <div class="page-break"></div>

    <h2>2. Matriz de 12 Indicadores de Efectividad (Qué Medir y Qué Ajustar)</h2>
    <div class="kpi-grid">${kpiCardsHtml}</div>

    <h2>3. Estado Financiero, Métodos de Pago &amp; Comparativa por Sede</h2>
    <div class="two-col">
      <div>
        <table>
          <thead><tr><th>Método de Pago</th><th class="num">Ops</th><th class="num">USD</th><th class="num">Bs.</th><th class="num">%</th></tr></thead>
          <tbody>${metodosRowsHtml}</tbody>
        </table>
      </div>
      <div>
        <table>
          <thead><tr><th>Sede</th><th class="num">Ingresos</th><th class="num">Egresos</th><th class="num">Neto</th><th class="num">Citas Ok</th></tr></thead>
          <tbody>
            <tr>
              <td><strong>La Victoria</strong></td>
              <td class="num">${escHtml(fmtUsd(fin.porSede.victoria.ingresosUsd))}</td>
              <td class="num">${escHtml(fmtUsd(fin.porSede.victoria.egresosUsd))}</td>
              <td class="num"><strong>${escHtml(fmtUsd(fin.porSede.victoria.netoUsd))}</strong></td>
              <td class="num">${fin.porSede.victoria.citasCompletadas}</td>
            </tr>
            <tr>
              <td><strong>Colonia Tovar</strong></td>
              <td class="num">${escHtml(fmtUsd(fin.porSede.tovar.ingresosUsd))}</td>
              <td class="num">${escHtml(fmtUsd(fin.porSede.tovar.egresosUsd))}</td>
              <td class="num"><strong>${escHtml(fmtUsd(fin.porSede.tovar.netoUsd))}</strong></td>
              <td class="num">${fin.porSede.tovar.citasCompletadas}</td>
            </tr>
            <tr>
              <td colspan="5" class="muted">
                Fiscal: IVA Acum. ${escHtml(fmtBs(fin.ivaTotalBs))} • Ret. ISLR ${escHtml(fmtBs(fin.retencionIslrBs))} • Cierres D1: ${fin.cierresCount} • Honorarios Pend.: ${escHtml(fmtUsd(fin.honorariosPendientesUsd))}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="page-break"></div>

    <h2>4. Productividad Clínica por Odontólogo &amp; Embudo de Agenda</h2>
    <table>
      <thead><tr><th>Odontólogo</th><th class="num">Pac.</th><th class="num">Citas Ok</th><th class="num">Producción</th><th class="num">Honorarios</th><th class="num">Utilidad Clínica</th><th class="num">Part.</th></tr></thead>
      <tbody>${docsRowsHtml}</tbody>
    </table>

    <table>
      <thead><tr><th>Total Citas</th><th>Pendientes</th><th>Confirmadas</th><th>En Sillón</th><th>Completadas</th><th>Canceladas</th><th>Urgencias</th><th>Asistencia</th><th>No-Show</th></tr></thead>
      <tbody>
        <tr>
          <td class="num"><strong>${report.embudoAgenda.total}</strong></td>
          <td class="num">${report.embudoAgenda.pendientes}</td>
          <td class="num">${report.embudoAgenda.confirmadas}</td>
          <td class="num">${report.embudoAgenda.enSillon}</td>
          <td class="num" style="color:#047857;"><strong>${report.embudoAgenda.completadas}</strong></td>
          <td class="num danger">${report.embudoAgenda.canceladas}</td>
          <td class="num">${report.embudoAgenda.urgencias}</td>
          <td class="num"><strong>${report.embudoAgenda.tasaAsistenciaPct.toFixed(1)}%</strong></td>
          <td class="num">${report.embudoAgenda.tasaNoShowPct.toFixed(1)}%</td>
        </tr>
      </tbody>
    </table>

    <h2>5. Cartera de Pacientes Deudores (Saldos Pendientes Activos)</h2>
    <table>
      <thead><tr><th>Paciente / Código</th><th>Tratamiento</th><th>Sede</th><th class="num">Total</th><th class="num">Abonado</th><th class="num">Pendiente</th></tr></thead>
      <tbody>${deudoresRowsHtml}</tbody>
    </table>

    <h2>6. Alertas Operativas &amp; Auditoría</h2>
    ${alertasHtml}

    <div class="signatures">
      <div class="sig-line"><strong>Dirección Clínica</strong><br>OdontoSalud La Victoria &amp; Colonia Tovar</div>
      <div class="sig-line"><strong>Administración / SuperAdmin</strong><br>Validación de Control Interno D1</div>
    </div>

    <div class="footer-legal">
      <span><strong>Nota:</strong> Documento de gestión gerencial y control interno sin valor fiscal. Cifras consolidadas en tiempo real desde Cloudflare D1.</span>
      <span>SHA-256: ${escHtml(report.meta.hashIntegridad.slice(0, 20))}</span>
    </div>
  </div>
</body>
</html>`;
}

export function openClinicReportPrintPdf(report: InformeCompletoPayload): boolean {
  const w = window.open('', '_blank', 'width=980,height=780');
  if (!w) return false;
  w.document.open();
  w.document.write(buildClinicReportPrintHtml(report));
  w.document.close();
  w.focus();
  setTimeout(() => {
    try {
      w.print();
    } catch {}
  }, 350);
  return true;
}

export function buildClinicReportTextSummary(report: InformeCompletoPayload): string {
  const fin = report.resumenFinanciero;
  const lines = [
    `📊 *INFORME GERENCIAL ODONTOSALUD*`,
    `🏥 ${report.meta.sedeLabel}`,
    `📅 Período: ${report.meta.desde} al ${report.meta.hasta} (BCV: ${report.meta.tasaBcv.toFixed(2)} Bs/$)`,
    `🎯 Score Salud Clínica: *${report.scoreGlobal.puntaje}/100* (${report.scoreGlobal.etiqueta})`,
    ``,
    `💰 Ingresos: *${fmtUsd(fin.ingresosUsd)}* (${fmtBs(fin.ingresosBs)})`,
    `🧾 Egresos: *-${fmtUsd(fin.egresosUsd)}*`,
    `📈 Balance Neto: *${fmtUsd(fin.balanceNetoUsd)}* (Margen ${fin.margenNetoPct.toFixed(1)}%)`,
    `💳 Por Cobrar: *${fmtUsd(report.carteraDeudores.totalPorCobrarUsd)}* (${report.carteraDeudores.cantidadDeudores} pac.)`,
    `🦷 Citas: ${report.embudoAgenda.completadas} completadas / ${report.embudoAgenda.total} totales (No-Show ${report.embudoAgenda.tasaNoShowPct.toFixed(1)}%)`,
    ``,
    `🧠 *Diagnóstico:* ${report.diagnosticoBase.resumenEjecutivo}`,
  ];
  return lines.join('\n');
}
