import React, { useState, useMemo, useRef } from 'react';
import {
  ClasificacionGasto,
  EgresoClinicoItem,
  ProveedorFiscalItem,
  SedeId,
} from '../../types/clinical';
import { ApiClient } from '../../services/api';
import { scanExpenseReceipt, ExpenseOcrResult } from '../../utils/expenseOcrScanner';
import { generateForensicSeal } from '../../utils/forensicHash';
import { getFechaHoyVenezuelaIso } from '../../utils/dateNormalization';
import { ToothLoadingOverlay, type ToothOverlayState } from '../booking/ToothLoadingOverlay';

interface CategoriaGastoDef {
  codigo: string;
  nombre: string;
  clasificacion: ClasificacionGasto;
  retencionSugerida?: number;
  depreciable?: boolean;
  ayuda: string;
}

export const CATALOGO_GASTOS_ODONTOSALUD: CategoriaGastoDef[] = [
  // Gastos Fijos
  { codigo: 'LOC-ARQ', nombre: 'Alquiler y Condominio', clasificacion: 'fijo', ayuda: 'Canon mensual, condominio o depósito de sede' },
  { codigo: 'SER-BAS', nombre: 'Servicios Públicos y Conectividad', clasificacion: 'fijo', ayuda: 'Electricidad, agua, aseo, fibra e internet' },
  { codigo: 'TEC-SOF', nombre: 'Software, Imprenta Digital y Tecnología', clasificacion: 'fijo', ayuda: 'Suscripciones, dominios, comisiones de PV/banco' },
  { codigo: 'ADM-LEG', nombre: 'Gestión Administrativa, Legal y Contable', clasificacion: 'fijo', ayuda: 'Contador, permisos SACS, alcaldía, solvencias' },
  // Gastos Variables
  { codigo: 'HON-COL', nombre: 'Honorarios Profesionales (Colaboradores)', clasificacion: 'variable', retencionSugerida: 3, ayuda: 'Odontólogos colaboradores / higienistas (ISLR 3%)' },
  { codigo: 'INS-CLI', nombre: 'Insumos y Materiales Odontológicos', clasificacion: 'variable', ayuda: 'Resinas, anestesias, adhesivos, fresas (IVA incluido al costo)' },
  { codigo: 'INS-BIO', nombre: 'Bioseguridad y Esterilización', clasificacion: 'variable', ayuda: 'Guantes, tapabocas, batas, alcohol, bolsas de esterilización' },
  { codigo: 'INS-ORT', nombre: 'Materiales de Ortodoncia y Especialidades', clasificacion: 'variable', ayuda: 'Brackets, arcos, implantes, injertos, membranas' },
  { codigo: 'LAB-EXT', nombre: 'Laboratorios y Estudios Externos', clasificacion: 'variable', ayuda: 'Prótesis, coronas, férulas, radiografías referidas' },
  { codigo: 'ENE-RES', nombre: 'Respaldo Eléctrico y Contingencia', clasificacion: 'variable', ayuda: 'Combustible planta eléctrica, UPS, baterías, protectores' },
  { codigo: 'MAN-EQP', nombre: 'Mantenimiento de Equipos e Infraestructura', clasificacion: 'variable', ayuda: 'Sillón dental, compresor, autoclave, aires, plomería' },
  // Misceláneos / Depreciables
  { codigo: 'CAJ-CHI', nombre: 'Caja Chica / Misceláneos Operativos', clasificacion: 'miscelaneo', ayuda: 'Hidratación, mensajería, traslados y compras menores' },
  { codigo: 'PUB-MKT', nombre: 'Publicidad, Mercadeo y Papelería', clasificacion: 'miscelaneo', ayuda: 'Meta/Google Ads, récipes, sobres, limpieza de oficina' },
  { codigo: 'ACT-DEP', nombre: 'Equipos y Mobiliario (Depreciación)', clasificacion: 'miscelaneo', depreciable: true, ayuda: 'Sillón, Rayos X, PC, mobiliario (flag depreciable)' },
];

interface ExpensesPanelProps {
  sedeActivaId: SedeId;
  tasaBcv: number;
  vistaCajero: boolean;
  canAuditar: boolean;
  egresos: EgresoClinicoItem[];
  proveedores: ProveedorFiscalItem[];
  onEgresoCreated: (egreso: EgresoClinicoItem) => void;
  onRefreshEgresos: () => Promise<void>;
  onPreviewFoto: (dataUrl: string) => void;
}

export const ExpensesPanel: React.FC<ExpensesPanelProps> = ({
  sedeActivaId,
  tasaBcv,
  vistaCajero,
  canAuditar,
  egresos,
  proveedores,
  onEgresoCreated,
  onRefreshEgresos,
  onPreviewFoto,
}) => {
  const [formOpen, setFormOpen] = useState(true);
  const [clasificacion, setClasificacion] = useState<ClasificacionGasto>('variable');
  const [categoriaCodigo, setCategoriaCodigo] = useState<string>('INS-CLI');
  const [descripcion, setDescripcion] = useState('');
  const [monedaOrigen, setMonedaOrigen] = useState<'USD' | 'BS'>('USD');
  const [montoInput, setMontoInput] = useState('');
  const [metodoPago, setMetodoPago] = useState('');
  const [pagadoDesdeCaja, setPagadoDesdeCaja] = useState(true);
  const [referencia, setReferencia] = useState('');

  // Acordeón Soporte Fiscal (IVA / ISLR)
  const [soporteFiscalOpen, setSoporteFiscalOpen] = useState(false);
  const [proveedorRif, setProveedorRif] = useState('');
  const [proveedorNombre, setProveedorNombre] = useState('');
  const [nroFactura, setNroFactura] = useState('');
  const [nroControl, setNroControl] = useState('');
  const [fechaEmision, setFechaEmision] = useState(getFechaHoyVenezuelaIso());
  const [ivaAlicuota, setIvaAlicuota] = useState<number>(16);
  const [esDeducibleIslr, setEsDeducibleIslr] = useState(true);
  const [retencionIslrPct, setRetencionIslrPct] = useState<number>(0);

  // Foto + OCR + Calidad
  const [fotoData, setFotoData] = useState<string | null>(null);
  const [fotoSha256, setFotoSha256] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrResult, setOcrResult] = useState<ExpenseOcrResult | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [savingOverlay, setSavingOverlay] = useState<ToothOverlayState>({
    open: false,
    status: 'loading',
    title: '',
    subtitle: '',
  });
  const [filtroAuditoria, setFiltroAuditoria] = useState<'todos' | 'pendiente_revision' | 'discrepancia' | 'sin_soporte' | 'conciliado_ok'>('todos');

  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);

  const categoriasDelPilar = useMemo(
    () => CATALOGO_GASTOS_ODONTOSALUD.filter((c) => c.clasificacion === clasificacion),
    [clasificacion]
  );

  const categoriaActiva = useMemo(
    () => CATALOGO_GASTOS_ODONTOSALUD.find((c) => c.codigo === categoriaCodigo) || categoriasDelPilar[0],
    [categoriaCodigo, categoriasDelPilar]
  );

  const handleSelectPilar = (pilar: ClasificacionGasto) => {
    setClasificacion(pilar);
    const first = CATALOGO_GASTOS_ODONTOSALUD.find((c) => c.clasificacion === pilar);
    if (first) {
      setCategoriaCodigo(first.codigo);
      setRetencionIslrPct(first.retencionSugerida || 0);
      if (pilar === 'miscelaneo' && first.codigo === 'CAJ-CHI') {
        setSoporteFiscalOpen(false);
      }
    }
  };

  const handleSelectCategoria = (codigo: string) => {
    setCategoriaCodigo(codigo);
    const def = CATALOGO_GASTOS_ODONTOSALUD.find((c) => c.codigo === codigo);
    if (def) {
      setRetencionIslrPct(def.retencionSugerida || 0);
      if (codigo === 'HON-COL' || codigo === 'LAB-EXT' || codigo === 'LOC-ARQ') {
        setSoporteFiscalOpen(true);
      }
    }
  };

  const handleRifChange = (raw: string) => {
    const clean = raw.toUpperCase();
    setProveedorRif(clean);
    const match = proveedores.find((p) => p.rif.toUpperCase() === clean.trim());
    if (match) {
      setProveedorNombre(match.razonSocial);
      if (match.retencionIslrDefault) setRetencionIslrPct(match.retencionIslrDefault);
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setIsScanning(true);
    setOcrProgress(10);
    setFeedback(null);
    try {
      const { ocr, compressedDataUrl } = await scanExpenseReceipt(file, (p) => setOcrProgress(p));
      setFotoData(compressedDataUrl);
      setOcrResult(ocr);
      const seal = await generateForensicSeal(compressedDataUrl, {
        doctorNombre: 'Caja / Gastos',
        tipoDocumento: 'comprobante_pago',
      });
      setFotoSha256(seal.sha256Hash);

      // Autocompletar campos detectados por OCR
      if (ocr.rif && !proveedorRif) handleRifChange(ocr.rif);
      if (ocr.nroFactura && !nroFactura) setNroFactura(ocr.nroFactura);
      if (ocr.nroControl && !nroControl) setNroControl(ocr.nroControl);
      if (ocr.fechaIso) setFechaEmision(ocr.fechaIso);
      if (ocr.rif || ocr.nroFactura || ocr.nroControl) setSoporteFiscalOpen(true);
      if (ocr.montoTotal && !montoInput) {
        if (ocr.moneda === 'BS') setMonedaOrigen('BS');
        else if (ocr.moneda === 'USD') setMonedaOrigen('USD');
        setMontoInput(String(ocr.montoTotal));
      }
    } catch {
      setFeedback({ type: 'err', text: 'No se pudo procesar la foto de la factura. Intenta con mejor iluminación.' });
    } finally {
      setIsScanning(false);
    }
  };

  const montoNumerico = parseFloat(montoInput.replace(',', '.')) || 0;
  const montoUsdCalc = monedaOrigen === 'USD' ? montoNumerico : tasaBcv > 0 ? montoNumerico / tasaBcv : 0;
  const montoBsCalc = monedaOrigen === 'BS' ? montoNumerico : montoNumerico * tasaBcv;

  const ocrDiscrepancia = useMemo(() => {
    if (!ocrResult?.montoTotal || montoNumerico <= 0) return false;
    const diff = Math.abs(ocrResult.montoTotal - montoNumerico) / Math.max(montoNumerico, 0.01);
    return diff > 0.015;
  }, [ocrResult, montoNumerico]);

  const handleGuardarGasto = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!descripcion.trim()) {
      setFeedback({ type: 'err', text: 'Ingresa una descripción breve del gasto.' });
      document.getElementById('gasto-descripcion')?.focus();
      return;
    }
    if (montoNumerico <= 0) {
      setFeedback({ type: 'err', text: 'Ingresa un monto válido mayor a 0.' });
      document.getElementById('gasto-monto')?.focus();
      return;
    }
    if (!metodoPago) {
      setFeedback({ type: 'err', text: 'Selecciona el método de pago utilizado.' });
      document.getElementById('gasto-metodo')?.focus();
      return;
    }

    setIsSaving(true);
    setSavingOverlay({
      open: true,
      status: 'loading',
      title: 'Guardando gasto fiscal en D1...',
      subtitle: 'Calculando IVA/ISLR y sellando comprobante SHA-256',
    });
    try {
      const baseBs = ivaAlicuota > 0 ? montoBsCalc / (1 + ivaAlicuota / 100) : 0;
      const ivaBs = ivaAlicuota > 0 ? montoBsCalc - baseBs : 0;
      const exentoBs = ivaAlicuota === 0 ? montoBsCalc : 0;

      const res = await ApiClient.registrarEgreso({
        sedeId: sedeActivaId,
        clasificacion,
        categoriaCodigo: categoriaActiva.codigo,
        categoriaNombre: categoriaActiva.nombre,
        descripcion: descripcion.trim(),
        proveedorRif: proveedorRif.trim() || undefined,
        proveedorNombre: proveedorNombre.trim() || undefined,
        nroFactura: nroFactura.trim() || undefined,
        nroControl: nroControl.trim() || undefined,
        fechaEmision,
        monedaOrigen,
        montoUsd: Number(montoUsdCalc.toFixed(2)),
        montoBs: Number(montoBsCalc.toFixed(2)),
        tasaBcv,
        baseImponibleBs: Number(baseBs.toFixed(2)),
        montoExentoBs: Number(exentoBs.toFixed(2)),
        ivaAlicuota,
        ivaMontoBs: Number(ivaBs.toFixed(2)),
        esDeducibleIslr,
        esDepreciable: Boolean(categoriaActiva.depreciable),
        retencionIslrPct,
        retencionIslrBs: Number(((montoBsCalc * retencionIslrPct) / 100).toFixed(2)),
        metodoPago,
        pagadoDesdeCaja,
        referencia: referencia.trim() || undefined,
        fotoComprobanteData: fotoData || undefined,
        sha256Hash: fotoSha256 || undefined,
        ocrMontoDetectado: ocrResult?.montoTotal ?? null,
        ocrConfianza: ocrResult?.confianza,
      });

      if (!res.success || !res.egreso) {
        const msg = res.error || 'No se pudo registrar el gasto.';
        setFeedback({ type: 'err', text: msg });
        setSavingOverlay({ open: true, status: 'error', title: 'No se pudo guardar', subtitle: msg });
        return;
      }

      onEgresoCreated(res.egreso);
      setSavingOverlay({
        open: true,
        status: 'success',
        title: '¡Guardado completado!',
        subtitle: `Gasto "${res.egreso.descripcion}" ($${res.egreso.montoUsd.toFixed(2)} USD) registrado en D1.`,
      });
      setTimeout(() => {
        setSavingOverlay((prev) => (prev.status === 'success' ? { ...prev, open: false } : prev));
      }, 1150);
      setDescripcion('');
      setMontoInput('');
      setMetodoPago('');
      setReferencia('');
      setProveedorRif('');
      setProveedorNombre('');
      setNroFactura('');
      setNroControl('');
      setFotoData(null);
      setFotoSha256(null);
      setOcrResult(null);
      setFeedback({
        type: 'ok',
        text: `✅ Gasto ${res.egreso.id} registrado ($${res.egreso.montoUsd.toFixed(2)} USD) • Conciliación: ${res.egreso.estadoConciliacion.replace('_', ' ')}`,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const hoyYmd = getFechaHoyVenezuelaIso();
  const egresosVisibles = useMemo(() => {
    const base = vistaCajero ? egresos.filter((e) => e.fechaEmision === hoyYmd) : egresos;
    if (filtroAuditoria === 'todos') return base;
    return base.filter((e) => e.estadoConciliacion === filtroAuditoria);
  }, [egresos, vistaCajero, hoyYmd, filtroAuditoria]);

  const totalGastosVisiblesUsd = egresosVisibles.reduce((acc, e) => acc + Number(e.montoUsd || 0), 0);

  const resumenFiscal = useMemo(() => {
    const base = vistaCajero ? egresos.filter((e) => e.fechaEmision === hoyYmd) : egresos;
    const deduciblesUsd = base
      .filter((e) => e.esDeducibleIslr && !e.esDepreciable)
      .reduce((acc, e) => acc + Number(e.montoUsd || 0), 0);
    const depreciablesUsd = base
      .filter((e) => e.esDepreciable)
      .reduce((acc, e) => acc + Number(e.montoUsd || 0), 0);
    const ivaSoportadoBs = base.reduce((acc, e) => acc + Number(e.ivaMontoBs || 0), 0);
    const retencionIslrBs = base.reduce((acc, e) => acc + Number(e.retencionIslrBs || 0), 0);
    const conFactura = base.filter((e) => e.nroFactura && e.nroControl).length;
    const discrepancias = base.filter((e) => e.estadoConciliacion === 'discrepancia').length;
    const sinSoporte = base.filter((e) => e.estadoConciliacion === 'sin_soporte').length;
    const conciliados = base.filter((e) => e.estadoConciliacion === 'conciliado_ok').length;
    return {
      totalCount: base.length,
      deduciblesUsd,
      depreciablesUsd,
      ivaSoportadoBs,
      retencionIslrBs,
      conFactura,
      discrepancias,
      sinSoporte,
      conciliados,
    };
  }, [egresos, vistaCajero, hoyYmd]);

  const exportarLibroComprasCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'ID',
      'Fecha',
      'Sede',
      'Pilar',
      'Codigo',
      'Categoria',
      'Descripcion',
      'RIF Proveedor',
      'Proveedor',
      'Nro Factura',
      'Nro Control',
      'Monto USD',
      'Monto Bs',
      'Tasa BCV',
      'Base Imponible Bs',
      'Exento Bs',
      'IVA %',
      'IVA Bs',
      'Deducible ISLR',
      'Depreciable',
      'Ret ISLR %',
      'Ret ISLR Bs',
      'Conciliacion',
      'SHA-256',
    ];
    const lines = [
      headers.map(esc).join(','),
      ...egresosVisibles.map((eg) =>
        [
          eg.id,
          eg.fechaEmision,
          eg.sedeId,
          eg.clasificacion,
          eg.categoriaCodigo,
          eg.categoriaNombre,
          eg.descripcion,
          eg.proveedorRif || '',
          eg.proveedorNombre || '',
          eg.nroFactura || '',
          eg.nroControl || '',
          eg.montoUsd.toFixed(2),
          eg.montoBs.toFixed(2),
          eg.tasaBcv.toFixed(2),
          Number(eg.baseImponibleBs || 0).toFixed(2),
          Number(eg.montoExentoBs || 0).toFixed(2),
          Number(eg.ivaAlicuota ?? 0),
          Number(eg.ivaMontoBs || 0).toFixed(2),
          eg.esDeducibleIslr ? 'SI' : 'NO',
          eg.esDepreciable ? 'SI' : 'NO',
          Number(eg.retencionIslrPct || 0),
          Number(eg.retencionIslrBs || 0).toFixed(2),
          eg.estadoConciliacion,
          eg.sha256Hash || '',
        ]
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PreLibro_Compras_Gastos_${hoyYmd}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const exportarReporteFiscalPdf = () => {
    const win = window.open('', '_blank', 'width=980,height=720');
    if (!win) return;
    const rowsHtml = egresosVisibles
      .map(
        (eg) => `<tr>
          <td>${eg.fechaEmision}</td>
          <td>${eg.categoriaCodigo}</td>
          <td>${eg.descripcion}</td>
          <td>${eg.proveedorRif || '—'}</td>
          <td>${eg.nroFactura || '—'} / ${eg.nroControl || '—'}</td>
          <td style="text-align:right">$${eg.montoUsd.toFixed(2)}</td>
          <td style="text-align:right">${Number(eg.ivaMontoBs || 0).toFixed(2)}</td>
          <td style="text-align:right">${Number(eg.retencionIslrBs || 0).toFixed(2)}</td>
          <td>${eg.estadoConciliacion}</td>
        </tr>`
      )
      .join('');
    win.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Reporte Fiscal Gastos ${hoyYmd}</title>
      <style>body{font-family:system-ui,sans-serif;padding:24px;color:#0f172a}h1{margin:0 0 4px;font-size:18px}
      p{margin:0 0 12px;font-size:12px;color:#475569}table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{border:1px solid #cbd5e1;padding:6px;text-align:left}th{background:#f1f5f9}</style></head>
      <body><h1>OdontoSalud • Relación de Gastos, IVA e ISLR</h1>
      <p>Generado: ${hoyYmd} • Deducibles ISLR: $${resumenFiscal.deduciblesUsd.toFixed(2)} USD • Depreciables: $${resumenFiscal.depreciablesUsd.toFixed(2)} USD • IVA Soportado: ${resumenFiscal.ivaSoportadoBs.toFixed(2)} Bs. • Ret. ISLR: ${resumenFiscal.retencionIslrBs.toFixed(2)} Bs.</p>
      <table><thead><tr><th>Fecha</th><th>Código</th><th>Descripción</th><th>RIF</th><th>Factura / Control</th><th>USD</th><th>IVA Bs</th><th>Ret ISLR Bs</th><th>Estado</th></tr></thead>
      <tbody>${rowsHtml}</tbody></table><script>window.print()</script></body></html>`);
    win.document.close();
  };

  return (
    <div className="motion-tab-crossfade flex flex-col gap-4">
      {/* Tarjeta Inteligente Desplegable de Registro de Gastos */}
      <section className="bg-surface-clean-white rounded-3xl border border-border-subtle shadow-soft-elevated overflow-hidden">
        <button
          type="button"
          onClick={() => setFormOpen((p) => !p)}
          className="w-full p-4 flex items-center justify-between gap-3 bg-surface-subtle-ice/70 border-b border-border-subtle text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <span className="material-symbols-outlined text-[20px]">payments</span>
            </div>
            <div>
              <h3 className="font-display font-black text-sm sm:text-base text-dental-deep-navy">
                Registrar Gasto / Egreso {vistaCajero ? '(Caja en Turno)' : '(Fijos, Variables y Misceláneos)'}
              </h3>
              <p className="text-[11px] text-secondary">
                Captura con OCR fiscal (RIF, Factura, Control), sello SHA-256 y deducción ISLR / IVA
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-dental-deep-navy">
            {formOpen ? 'expand_less' : 'expand_more'}
          </span>
        </button>

        {formOpen && (
          <form onSubmit={handleGuardarGasto} noValidate className="motion-card-enter p-4 sm:p-5 flex flex-col gap-4">
            {/* Selector de 3 Pilares en 3 Columnas */}
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'fijo', label: 'Gastos Fijos', sub: 'Alquiler, servicios', icon: 'home_work' },
                { id: 'variable', label: 'Gastos Variables', sub: 'Insumos, lab, hon.', icon: 'medical_services' },
                { id: 'miscelaneo', label: 'Misceláneos', sub: 'Caja chica, equipos', icon: 'category' },
              ] as const).map((p) => {
                const active = clasificacion === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-active={active ? 'true' : 'false'}
                    onClick={() => handleSelectPilar(p.id)}
                    className={`motion-dock-item p-2.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col gap-1 ${
                      active
                        ? 'bg-dental-deep-navy text-white border-dental-deep-navy shadow-md ring-2 ring-primary/35'
                        : 'bg-surface-subtle-ice text-dental-deep-navy border-border-subtle hover:border-primary/40'
                    }`}
                  >
                    <span className={`material-symbols-outlined text-[18px] ${active ? 'text-vibrant-cyan' : 'text-primary'}`}>
                      {p.icon}
                    </span>
                    <span className="text-[11px] sm:text-xs font-extrabold leading-tight">{p.label}</span>
                    <span className={`text-[9.5px] truncate ${active ? 'text-surface-container' : 'text-secondary'}`}>
                      {p.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Foto + OCR de Factura (2 Botones: Cámara y Galería) */}
            <div className="p-3 rounded-2xl bg-surface-subtle-ice/70 border border-dashed border-primary/40 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-extrabold text-dental-deep-navy flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[17px] text-primary">document_scanner</span>
                  <span>Factura / Recibo con OCR Inteligente</span>
                </span>
                {ocrResult && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">
                    OCR {ocrResult.confianza.toUpperCase()} {ocrResult.rif ? `• ${ocrResult.rif}` : ''}
                  </span>
                )}
              </div>

              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => handleFileSelected(e.target.files?.[0])}
              />
              <input
                ref={galleryRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleFileSelected(e.target.files?.[0])}
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => cameraRef.current?.click()}
                  className="py-2.5 px-3 rounded-xl bg-dental-deep-navy text-white text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-primary transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[16px]">photo_camera</span>
                  <span>Abrir Cámara</span>
                </button>
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => galleryRef.current?.click()}
                  className="py-2.5 px-3 rounded-xl bg-white border border-border-subtle text-dental-deep-navy text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-surface-container transition-all active:scale-95 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[16px]">photo_library</span>
                  <span>Adjuntar Galería</span>
                </button>
              </div>

              {isScanning && (
                <div className="text-[11px] font-bold text-primary flex items-center gap-2">
                  <span className="material-symbols-outlined text-[15px] animate-spin">sync</span>
                  <span>Escaneando factura con OCR ({ocrProgress}%)...</span>
                </div>
              )}

              {fotoData && (
                <div className="flex items-center gap-3 p-2 rounded-xl bg-white border border-border-subtle">
                  <img
                    src={fotoData}
                    alt="Soporte de gasto"
                    onClick={() => onPreviewFoto(fotoData)}
                    className="w-14 h-14 rounded-lg object-cover border border-border-subtle cursor-pointer shrink-0"
                  />
                  <div className="min-w-0 flex-1 text-[11px]">
                    <p className="font-extrabold text-emerald-700">✓ Imagen comprimida y sellada (SHA-256)</p>
                    <p className="text-secondary truncate">
                      {ocrResult?.montoTotal
                        ? `OCR detectó: ${ocrResult.moneda || ''} ${ocrResult.montoTotal}`
                        : 'Sin monto OCR automático (verificación visual)'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFotoData(null);
                      setFotoSha256(null);
                      setOcrResult(null);
                    }}
                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Quitar imagen"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                  </button>
                </div>
              )}

              {ocrDiscrepancia && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-900">
                  ⚠️ Alerta OCR: el monto detectado en la factura ({ocrResult?.montoTotal}) difiere del digitado ({montoNumerico}). Se marcará como "Discrepancia" para auditoría si continúas así.
                </div>
              )}
            </div>

            {/* Campos principales del gasto */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-extrabold text-dental-deep-navy">
                  Categoría Contable (Catálogo OdontoSalud)
                </label>
                <select
                  value={categoriaCodigo}
                  onChange={(e) => handleSelectCategoria(e.target.value)}
                  className="h-10 px-3 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-bold text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  {categoriasDelPilar.map((cat) => (
                    <option key={cat.codigo} value={cat.codigo}>
                      [{cat.codigo}] {cat.nombre}
                    </option>
                  ))}
                </select>
                <span className="text-[10px] text-secondary">{categoriaActiva.ayuda}</span>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="gasto-descripcion" className="text-[11px] font-extrabold text-dental-deep-navy">
                  Concepto / Descripción *
                </label>
                <input
                  id="gasto-descripcion"
                  type="text"
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                  placeholder="Ej. Compra de resinas 3M, gasolina planta, corona zirconio..."
                  className="h-10 px-3 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-semibold text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="flex flex-col gap-1">
                <label htmlFor="gasto-monto" className="text-[11px] font-extrabold text-dental-deep-navy">
                  Monto ({monedaOrigen}) *
                </label>
                <div className="flex gap-1">
                  <input
                    id="gasto-monto"
                    type="number"
                    step="0.01"
                    min="0"
                    value={montoInput}
                    onChange={(e) => setMontoInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full h-10 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-extrabold text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setMonedaOrigen((m) => (m === 'USD' ? 'BS' : 'USD'))}
                    className="px-2.5 rounded-xl bg-dental-deep-navy text-white text-[10px] font-black cursor-pointer shrink-0"
                  >
                    {monedaOrigen}
                  </button>
                </div>
                <span className="text-[10px] text-secondary font-semibold">
                  {monedaOrigen === 'USD'
                    ? `≈ ${montoBsCalc.toLocaleString('es-VE', { maximumFractionDigits: 2 })} Bs.`
                    : `≈ $${montoUsdCalc.toFixed(2)} USD`}
                </span>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="gasto-metodo" className="text-[11px] font-extrabold text-dental-deep-navy">
                  Método de Pago *
                </label>
                <select
                  id="gasto-metodo"
                  value={metodoPago}
                  onChange={(e) => setMetodoPago(e.target.value)}
                  className="h-10 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-bold text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">Seleccionar...</option>
                  <option value="efectivo_usd">Efectivo USD (Caja)</option>
                  <option value="efectivo_bs">Efectivo Bs. (Caja)</option>
                  <option value="pago_movil">Pago Móvil</option>
                  <option value="transferencia">Transferencia</option>
                  <option value="punto_venta">Tarjeta / PV</option>
                  <option value="binance">Binance / USDT</option>
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-extrabold text-dental-deep-navy">Referencia</label>
                <input
                  type="text"
                  value={referencia}
                  onChange={(e) => setReferencia(e.target.value)}
                  placeholder="Opcional"
                  className="h-10 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-mono text-dental-deep-navy focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              <div className="flex flex-col justify-center gap-1">
                <label className="flex items-center gap-2 text-[11px] font-bold text-dental-deep-navy cursor-pointer mt-4">
                  <input
                    type="checkbox"
                    checked={pagadoDesdeCaja}
                    onChange={(e) => setPagadoDesdeCaja(e.target.checked)}
                    className="rounded accent-primary"
                  />
                  <span>Sale de Caja del Turno</span>
                </label>
              </div>
            </div>

            {/* Acordeón Desplegable: Soporte Fiscal (IVA / ISLR) */}
            <div className="rounded-2xl border border-border-subtle overflow-hidden">
              <button
                type="button"
                onClick={() => setSoporteFiscalOpen((p) => !p)}
                className="w-full px-3.5 py-2.5 bg-surface-subtle-ice/60 flex items-center justify-between text-xs font-extrabold text-dental-deep-navy cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[16px] text-primary">receipt_long</span>
                  <span>Soporte Fiscal (RIF, Factura, Control, IVA &amp; ISLR)</span>
                </span>
                <span className="material-symbols-outlined text-[18px]">
                  {soporteFiscalOpen ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              {soporteFiscalOpen && (
                <div className="motion-card-enter p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 bg-white">
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-secondary">RIF Proveedor</label>
                    <input
                      type="text"
                      value={proveedorRif}
                      onChange={(e) => handleRifChange(e.target.value)}
                      placeholder="J-12345678-9"
                      list="proveedores-rif-list"
                      className="h-9 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-mono font-bold"
                    />
                    <datalist id="proveedores-rif-list">
                      {proveedores.map((p) => (
                        <option key={p.id} value={p.rif}>
                          {p.razonSocial}
                        </option>
                      ))}
                    </datalist>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-secondary">Razón Social / Proveedor</label>
                    <input
                      type="text"
                      value={proveedorNombre}
                      onChange={(e) => setProveedorNombre(e.target.value)}
                      placeholder="Nombre fiscal o colega"
                      className="h-9 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-semibold"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-secondary">N° Factura</label>
                    <input
                      type="text"
                      value={nroFactura}
                      onChange={(e) => setNroFactura(e.target.value)}
                      placeholder="00012345"
                      className="h-9 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-mono"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-secondary">N° Control (SENIAT)</label>
                    <input
                      type="text"
                      value={nroControl}
                      onChange={(e) => setNroControl(e.target.value)}
                      placeholder="00-00123456"
                      className="h-9 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-mono"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-secondary">Fecha Emisión</label>
                    <input
                      type="date"
                      value={fechaEmision}
                      onChange={(e) => setFechaEmision(e.target.value)}
                      className="h-9 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-secondary">Alícuota IVA</label>
                    <select
                      value={ivaAlicuota}
                      onChange={(e) => setIvaAlicuota(Number(e.target.value))}
                      className="h-9 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-bold"
                    >
                      <option value={16}>16% General</option>
                      <option value={8}>8% Reducida</option>
                      <option value={0}>0% Exento</option>
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-secondary">Retención ISLR (%)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="34"
                      value={retencionIslrPct}
                      onChange={(e) => setRetencionIslrPct(Number(e.target.value) || 0)}
                      className="h-9 px-2.5 rounded-xl bg-surface-subtle-ice border border-border-subtle text-xs font-bold"
                    />
                  </div>
                  <div className="flex items-center gap-2 pt-3">
                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-dental-deep-navy cursor-pointer">
                      <input
                        type="checkbox"
                        checked={esDeducibleIslr}
                        onChange={(e) => setEsDeducibleIslr(e.target.checked)}
                        className="rounded accent-primary"
                      />
                      <span>Deducible ISLR</span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            {feedback && (
              <div
                className={`px-3 py-2 rounded-xl text-xs font-bold border ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className="w-full py-3 rounded-2xl bg-rose-600 hover:bg-dental-deep-navy text-white font-display font-extrabold text-xs sm:text-sm shadow-md transition-all active:scale-95 cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <span className="material-symbols-outlined text-[18px]">save</span>
              <span>{isSaving ? 'Registrando gasto en D1...' : 'Registrar Gasto y Sellar Comprobante'}</span>
            </button>
          </form>
        )}
      </section>

      {/* Resumen Fiscal IVA / ISLR y Auditoría (Oculto en Vista Cajero simplificada) */}
      {!vistaCajero && (
        <section className="motion-card-enter bg-surface-clean-white rounded-3xl p-4 sm:p-5 border border-border-subtle shadow-sm flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-extrabold text-sm sm:text-base text-dental-deep-navy flex items-center gap-1.5">
                <span className="material-symbols-outlined text-primary text-[19px]">account_balance</span>
                <span>Resumen Fiscal (IVA / ISLR) &amp; Exportación Contable</span>
              </h3>
              <p className="text-[11px] text-secondary">
                Pre-Libro de Compras y Gastos deducibles listos para tu contador (sin API fiscal especulativa)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportarLibroComprasCsv}
                className="px-3 py-1.5 rounded-xl bg-surface-subtle-ice hover:bg-surface-container border border-border-subtle text-dental-deep-navy text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">download</span>
                <span>CSV Contador</span>
              </button>
              <button
                type="button"
                onClick={exportarReporteFiscalPdf}
                className="px-3 py-1.5 rounded-xl bg-dental-deep-navy hover:bg-primary text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">picture_as_pdf</span>
                <span>PDF / Imprimir</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200">
              <span className="text-[10px] font-bold text-emerald-800 block">Deducibles ISLR</span>
              <span className="text-sm font-black text-emerald-900">${resumenFiscal.deduciblesUsd.toFixed(2)} USD</span>
              <span className="text-[9.5px] text-emerald-700 block">{resumenFiscal.conFactura} con factura/control</span>
            </div>
            <div className="p-2.5 rounded-2xl bg-purple-50 border border-purple-200">
              <span className="text-[10px] font-bold text-purple-800 block">Depreciables (ACT-DEP)</span>
              <span className="text-sm font-black text-purple-900">${resumenFiscal.depreciablesUsd.toFixed(2)} USD</span>
              <span className="text-[9.5px] text-purple-700 block">Excluidos gasto mes</span>
            </div>
            <div className="p-2.5 rounded-2xl bg-sky-50 border border-sky-200">
              <span className="text-[10px] font-bold text-sky-800 block">IVA Soportado</span>
              <span className="text-sm font-black text-sky-900">
                {resumenFiscal.ivaSoportadoBs.toLocaleString('es-VE', { maximumFractionDigits: 2 })} Bs.
              </span>
              <span className="text-[9.5px] text-sky-700 block">Al costo / crédito fiscal</span>
            </div>
            <div className="p-2.5 rounded-2xl bg-amber-50 border border-amber-200">
              <span className="text-[10px] font-bold text-amber-800 block">Retenciones ISLR</span>
              <span className="text-sm font-black text-amber-900">
                {resumenFiscal.retencionIslrBs.toLocaleString('es-VE', { maximumFractionDigits: 2 })} Bs.
              </span>
              <span className="text-[9.5px] text-amber-700 block">
                ⚠️ {resumenFiscal.discrepancias} disc. • {resumenFiscal.sinSoporte} sin foto
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Listado de Gastos & Conciliación Documental */}
      <section className="bg-surface-clean-white rounded-3xl p-4 sm:p-5 border border-border-subtle shadow-sm flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-extrabold text-sm sm:text-base text-dental-deep-navy">
              Gastos Registrados &amp; Conciliación Documental ({egresosVisibles.length})
            </h3>
            <p className="text-[11px] text-secondary">
              Total filtrado: <strong className="text-rose-700">${totalGastosVisiblesUsd.toFixed(2)} USD</strong>
              {vistaCajero ? ' • Jornada en curso' : ' • Control auditable Imágenes ↔ Registros'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {([
              { id: 'todos', label: 'Todos' },
              { id: 'discrepancia', label: '⚠️ Discrepancia' },
              { id: 'pendiente_revision', label: 'Pendiente' },
              { id: 'sin_soporte', label: 'Sin foto' },
              { id: 'conciliado_ok', label: '✓ Conciliados' },
            ] as const).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFiltroAuditoria(f.id)}
                className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                  filtroAuditoria === f.id
                    ? 'bg-dental-deep-navy text-white'
                    : 'bg-surface-subtle-ice text-secondary hover:text-dental-deep-navy'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {egresosVisibles.length === 0 ? (
          <div className="p-6 text-center text-xs text-secondary bg-surface-subtle-ice rounded-2xl border border-border-subtle">
            No hay gastos registrados con el filtro seleccionado.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {egresosVisibles.map((eg) => {
              const badgeStyle =
                eg.estadoConciliacion === 'conciliado_ok'
                  ? 'bg-emerald-100 text-emerald-800'
                  : eg.estadoConciliacion === 'discrepancia'
                  ? 'bg-amber-100 text-amber-900'
                  : eg.estadoConciliacion === 'sin_soporte'
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-slate-100 text-slate-700';

              return (
                <div
                  key={eg.id}
                  className="motion-card-enter motion-card-interactive p-3 rounded-2xl border border-border-subtle bg-surface-subtle-ice/60 flex flex-col justify-between gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-display font-black text-sm text-rose-700 block">
                        -${eg.montoUsd.toFixed(2)} USD
                      </span>
                      <span className="text-[10px] text-secondary font-semibold block">
                        ≈ {eg.montoBs.toLocaleString('es-VE', { maximumFractionDigits: 2 })} Bs. • {eg.categoriaCodigo}
                      </span>
                    </div>
                    {eg.fotoComprobanteData ? (
                      <button
                        type="button"
                        onClick={() => onPreviewFoto(eg.fotoComprobanteData!)}
                        className="w-9 h-9 rounded-lg overflow-hidden border border-primary/30 shrink-0 cursor-pointer"
                        title="Ver factura/recibo adjunto"
                      >
                        <img src={eg.fotoComprobanteData} alt="Factura" className="w-full h-full object-cover" />
                      </button>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 text-[9px] font-bold">
                        Sin foto
                      </span>
                    )}
                  </div>

                  <div className="text-[11px]">
                    <p className="font-bold text-dental-deep-navy line-clamp-2">{eg.descripcion}</p>
                    <p className="text-[10px] text-secondary truncate">
                      {eg.categoriaNombre}
                      {eg.proveedorNombre ? ` • ${eg.proveedorNombre}` : ''}
                      {eg.nroControl ? ` • Ctrl: ${eg.nroControl}` : ''}
                    </p>
                  </div>

                  <div className="pt-1.5 border-t border-border-subtle/70 flex items-center justify-between gap-1.5 text-[10px]">
                    <span className={`px-2 py-0.5 rounded-full font-extrabold ${badgeStyle}`}>
                      {eg.estadoConciliacion === 'conciliado_ok'
                        ? '✓ Conciliado'
                        : eg.estadoConciliacion === 'discrepancia'
                        ? '⚠️ Discrepancia OCR'
                        : eg.estadoConciliacion === 'sin_soporte'
                        ? 'Sin soporte'
                        : 'Pendiente'}
                    </span>

                    <div className="flex items-center gap-1">
                      {canAuditar && eg.estadoConciliacion !== 'conciliado_ok' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await ApiClient.conciliarEgreso(eg.id, 'conciliado_ok');
                            await onRefreshEgresos();
                          }}
                          className="px-2 py-0.5 rounded-md bg-emerald-600 text-white font-bold cursor-pointer hover:bg-emerald-700"
                        >
                          Conciliar
                        </button>
                      )}
                      <span className="font-bold text-primary">
                        {eg.sedeId === 'tovar' ? 'Tovar' : 'Victoria'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ToothLoadingOverlay
        open={savingOverlay.open}
        status={savingOverlay.status}
        title={savingOverlay.title}
        subtitle={savingOverlay.subtitle}
        onClose={() => setSavingOverlay((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
};
