export type SedeId = 'victoria' | 'tovar';

export interface BoxInfo {
  numero: number;
  nombre: string;
  especialidad: string;
  doctorDefault?: string;
}

export interface SedeInfo {
  id: SedeId;
  nombre: string;
  subtitulo: string;
  direccion: string;
  ciudad?: string;
  estadoVzla?: string;
  googleMapsUrl?: string;
  telefono: string;
  whatsapp: string;
  email: string;
  totalBoxes: number;
  boxes?: BoxInfo[];
  horarioApertura?: string;
  horarioCierre?: string;
  turnoManana?: string;
  turnoTarde?: string;
  diasAtencion?: string;
  instagramUrl?: string;
  facebookUrl?: string;
  tiktokUrl?: string;
  webUrl?: string;
}

export type ToothFace = 'V' | 'M' | 'O' | 'D' | 'L';

export type ToothFaceStatus = 'sano' | 'caries' | 'resina' | 'corona' | 'ausente';

export interface ToothSurfaces {
  V: ToothFaceStatus;
  M: ToothFaceStatus;
  O: ToothFaceStatus;
  D: ToothFaceStatus;
  L: ToothFaceStatus;
}

export type ProcedimientoGeneralOdontograma =
  | 'ninguno'
  | 'endodoncia'
  | 'exodoncia'
  | 'protesis'
  | 'implante'
  | 'corona';

export interface ToothRecord {
  numeroFdi: number;
  nombre: string;
  surfaces: ToothSurfaces;
  isAbsent?: boolean;
  procedimientoGeneral?: ProcedimientoGeneralOdontograma;
  diagnostico?: string;
  actualizadoPor?: string;
  updatedAt?: string;
}

export interface Paciente {
  id: string;
  cedula: string;
  nombres: string;
  apellidos: string;
  telefono: string;
  email?: string;
  sexo?: 'Femenino' | 'Masculino' | 'Otro' | string;
  condicionMedicaId?: string;
  alergias?: string;
  seguroNombre?: string;
  fechaNacimiento?: string;
  avatarUrl?: string;
}

export interface Cita {
  id: string;
  sedeId: SedeId;
  pacienteId: string;
  pacienteNombre: string;
  pacienteCedula: string;
  pacienteTelefono: string;
  pacienteAvatar?: string;
  pacienteEmail?: string;
  pacienteSexo?: string;
  pacienteFechaNacimiento?: string;
  condicionMedicaId?: string;
  doctorNombre: string;
  boxNumero: number;
  fechaCita: string;
  horaInicio: string;
  motivo: string;
  estado: 'pendiente' | 'confirmada' | 'en_sillon' | 'completada' | 'cancelada';
  esUrgencia: boolean;
  minutosTranscurridos?: number;
  montoEstimado?: number;
}

export interface BoxStatus {
  boxNumero: number;
  estado: 'ocupado' | 'disponible' | 'limpieza';
  doctorNombre?: string;
  pacienteNombre?: string;
  procedimiento?: string;
}

export interface DashboardPulse {
  sede: SedeId;
  citasHoy: Cita[];
  boxes: BoxStatus[];
  metricas: {
    citasTotal: number;
    enEspera: number;
    ocupacionPorcentaje: number;
    presupuestosPendientesUsd: number;
    cobradoHoyUsd: number;
  };
  tasaBcv: number;
  timestamp: string;
}

export interface Presupuesto {
  id: string;
  codigo: string;
  pacienteId: string;
  pacienteNombre: string;
  pacienteCedula?: string;
  pacienteTelefono?: string;
  pacienteEmail?: string;
  sedeId: SedeId;
  montoTotalUsd: number;
  montoAbonadoUsd: number;
  saldoPendienteUsd?: number;
  tasaBcvReferencia: number;
  procedimiento?: string;
  estado: 'borrador' | 'en_espera' | 'aprobado_parcial' | 'pagado' | 'anulado';
  createdAt: string;
  abonoReservaCitaUsd?: number;
  referenciaReservaCita?: string;
  esCitaHoy?: boolean;
  doctorTratante?: string;
  odontologoId?: string;
  odontologoNombre?: string;
  higienistaId?: string;
  higienistaNombre?: string;
}

export type MetodoPago =
  | 'pago_movil'
  | 'efectivo_usd'
  | 'efectivo_bs'
  | 'punto_venta'
  | 'transferencia'
  | 'binance'
  | 'divisas_efectivo'
  | 'zelle';

export interface OcrAuditoriaMetadata {
  ocrSugeridoRef?: string | null;
  ocrSugeridoMonto?: number | null;
  ocrSugeridoMoneda?: 'USD' | 'BS' | null;
  ocrSugeridoBanco?: string | null;
  capaUsada?: 'capa1_nativo' | 'capa1_tesseract' | 'capa2_workers_ai' | 'manual';
  confianzaOcr?: 'alta' | 'media' | 'baja';
  tiempoMs?: number;
}

export interface PagoRegistroRequest {
  presupuestoId: string;
  montoUsd: number;
  metodo: MetodoPago;
  referencia?: string;
  tasaBcv?: number;
  tipoPago?: 'completo' | 'abono';
  fotoComprobanteData?: string;
  sha256Hash?: string;
  selladoUtc?: string;
  sedeId?: SedeId;
  ocrMetadata?: OcrAuditoriaMetadata;
  higienistaId?: string;
  higienistaNombre?: string;
}

export interface PagoItem {
  id: string;
  presupuestoId: string;
  presupuestoCodigo?: string;
  pacienteNombre?: string;
  pacienteCedula?: string;
  procedimiento?: string;
  odontologoId?: string;
  odontologoNombre?: string;
  higienistaId?: string;
  higienistaNombre?: string;
  sedeId?: SedeId;
  ubicacionMetodo?: 'gps' | 'wifi_ip' | 'manual' | string;
  montoUsd: number;
  montoBs?: number;
  tasaBcv: number;
  metodo: MetodoPago | string;
  referencia?: string;
  tipoPago?: 'completo' | 'abono';
  fotoComprobanteData?: string;
  sha256Hash?: string;
  selladoUtc?: string;
  estado?: 'confirmado' | 'pendiente_ocr' | 'conciliado';
  fechaPago: string;
}

export interface CierreDiarioItem {
  id: string;
  sedeId: SedeId | 'ambas';
  fecha: string;
  totalUsd: number;
  totalBs: number;
  tasaBcv: number;
  totalVictoriaUsd?: number;
  totalVictoriaBs?: number;
  totalTovarUsd?: number;
  totalTovarBs?: number;
  totalEfectivoUsd: number;
  totalEfectivoBs: number;
  totalPagoMovilBs: number;
  totalPuntoVentaBs: number;
  totalTransferenciaBs: number;
  cantidadPagos: number;
  cerradoPor?: string;
  observaciones?: string;
  createdAt: string;
}

export type ClasificacionGasto = 'fijo' | 'variable' | 'miscelaneo';
export type EstadoConciliacionGasto =
  | 'sin_soporte'
  | 'pendiente_revision'
  | 'conciliado_ok'
  | 'discrepancia';

export interface ProveedorFiscalItem {
  id: string;
  rif: string;
  razonSocial: string;
  tipoPersona?: 'PN' | 'PJ';
  retencionIslrDefault?: number;
  categoriaDefault?: string;
  telefono?: string;
}

export interface EgresoClinicoItem {
  id: string;
  sedeId: SedeId | 'ambas';
  clasificacion: ClasificacionGasto;
  categoriaCodigo: string;
  categoriaNombre: string;
  descripcion: string;
  proveedorRif?: string;
  proveedorNombre?: string;
  nroFactura?: string;
  nroControl?: string;
  fechaEmision: string;
  monedaOrigen: 'USD' | 'BS';
  montoUsd: number;
  montoBs: number;
  tasaBcv: number;
  baseImponibleBs?: number;
  montoExentoBs?: number;
  ivaAlicuota?: number;
  ivaMontoBs?: number;
  esDeducibleIslr: boolean;
  esDepreciable: boolean;
  retencionIslrPct?: number;
  retencionIslrBs?: number;
  metodoPago: MetodoPago | string;
  pagadoDesdeCaja: boolean;
  referencia?: string;
  fotoComprobanteData?: string;
  sha256Hash?: string;
  ocrMontoDetectado?: number | null;
  ocrConfianza?: 'alta' | 'media' | 'baja' | string;
  estadoConciliacion: EstadoConciliacionGasto;
  notaAuditoria?: string;
  registradoPor?: string;
  rolRegistrador?: string;
  selladoUtc?: string;
  createdAt?: string;
}

export interface RegistrarCierreDiarioRequest {
  sedeId: SedeId | 'ambas';
  fecha?: string;
  turno?: 'manana' | 'tarde' | 'dia_completo';
  tasaBcv: number;
  cerradoPor?: string;
  observaciones?: string;
}

export interface TasaCambioInfo {
  moneda: string;
  tasa: number;
  fuente: string;
  fechaActualizacion: string;
  esManual: boolean;
  origen?: 'live_network' | 'manual_override' | 'fallback_d1' | 'contingency';
}

export interface NotificacionItem {
  id: string;
  tipo: 'tasa_bcv' | 'cita_triaje' | 'alerta_clinica';
  titulo: string;
  mensaje: string;
  timestamp: string;
  leido: boolean;
  accionTab?: 'coordinacion' | 'cobros' | 'agenda' | 'odontograma' | 'data';
  meta?: any;
}

export type DiaSemanaClinico = 'LUN' | 'MAR' | 'MIÉ' | 'JUE' | 'VIE' | 'SÁB';

export interface OdontologoItem {
  id: string;
  nombres: string;
  cedula: string;
  cov: string;
  especialidad: string;
  telefono: string;
  email: string;
  sedeId: SedeId | 'ambas';
  boxAsignado: number;
  turno: 'Mañana' | 'Tarde' | 'Completo';
  porcentajeHonorarios: number;
  estado: 'activo' | 'en_guardia' | 'descanso';
  avatar?: string;
  diasVictoria?: DiaSemanaClinico[];
  diasTovar?: DiaSemanaClinico[];
}

export interface HigienistaItem {
  id: string;
  nombres: string;
  cedula: string;
  registroMpps: string;
  areaEspecialidad: string;
  telefono: string;
  email?: string;
  sedeId: SedeId | 'ambas';
  boxApoyo: number;
  doctorAsignado: string;
  turno: 'Mañana' | 'Tarde' | 'Completo';
  estado: 'activo' | 'esterilizacion' | 'descanso';
  avatar?: string;
}

export interface TratamientoItem {
  id: string;
  codigo: string;
  nombre: string;
  categoria:
    | 'Prevención & Profilaxis'
    | 'Operatoria & Estética'
    | 'Endodoncia'
    | 'Ortodoncia'
    | 'Cirugía & Exodoncia'
    | 'Prótesis & Implantes'
    | 'Diagnóstico & RX';
  descripcion: string;
  duracionMinutos: number;
  costoUsd: number;
  costoInsumosUsd: number;
  requiereRx: boolean;
  activo: boolean;
}

export interface PacienteItem {
  id: string;
  nombres: string;
  cedula: string;
  telefono: string;
  email?: string;
  sexo?: 'Femenino' | 'Masculino' | 'Otro';
  fechaNacimiento?: string;
  condicionMedicaId?: string;
  motivo?: string;
  fechaCita?: string;
  horaInicio?: string;
  doctorNombre?: string;
  sedeId: SedeId | 'ambas';
  estado?: 'pendiente' | 'confirmada' | 'en_sillon' | 'completada' | 'cancelada';
  esUrgencia?: boolean;
  avatarUrl?: string;
  saldoDeudorTotalUsd?: number;
  presupuestosPendientes?: Presupuesto[];
}

export interface CondicionMedicaItem {
  id: string;
  codigoCie: string;
  nombre: string;
  categoria: 'Cardiovascular' | 'Endocrina & Metabólica' | 'Alergias & Farmacología' | 'Hematológica & Coagulación' | 'Infecciosa & Respiratoria' | 'Neurológica' | 'Especial & Gestación';
  nivelRiesgo: 'Bajo' | 'Moderado' | 'Alto' | 'Crítico';
  manifestacionBucal: string;
  protocoloDental: string;
  anestesicoContraindicado?: string;
  requiereProfilaxisAntibiotica: boolean;
  activo: boolean;
}

export interface TratamientoRealizadoItem {
  id: string;
  pacienteId: string;
  pacienteNombre?: string;
  pacienteCedula?: string;
  odontologoId: string;
  odontologoNombre?: string;
  tratamientoId: string;
  tratamientoCodigo?: string;
  tratamientoNombre?: string;
  presupuestoId?: string;
  citaId?: string;
  dienteNumero?: number;
  superficie?: string;
  diagnosticoCie?: string;
  observaciones?: string;
  costoTotalUsd: number;
  porcentajeHonorario: number;
  montoHonorarioUsd: number;
  tasaBcvAplicada?: number;
  montoHonorarioBs?: number;
  estadoPagoHonorario: 'pendiente' | 'liquidado';
  fechaLiquidacion?: string;
  referenciaLiquidacion?: string;
  comprobanteLiquidacion?: string;
  sha256HashLiquidacion?: string;
  boxNumero?: number;
  sedeId: SedeId;
  fechaRealizacion: string;
  createdAt?: string;
}

export interface LiquidarHonorariosRequest {
  ids: string[];
  referencia: string;
  fechaLiquidacion?: string;
  comprobanteData?: string;
  sha256Hash?: string;
}

export interface EvolucionClinicaItem {
  id: string;
  pacienteId: string;
  citaId?: string;
  odontologoId?: string;
  odontologoNombre: string;
  piezaFdi?: number;
  texto: string;
  indicacionesReceta?: string;
  fotoPrescripcionData?: string;
  tipoAdjunto?: 'receta' | 'indicaciones' | 'reposo';
  sha256Hash?: string;
  selladoUtc?: string;
  esNotaComplementaria?: boolean;
  evolucionPadreId?: string;
  fecha?: string;
  createdAt?: string;
}

export interface RadiografiaItem {
  id: string;
  pacienteId: string;
  piezaFdi?: number;
  tipo: 'periapical_rvg' | 'panoramica' | 'foto_intraoral';
  r2StorageUrl?: string;
  imagenData?: string;
  observaciones?: string;
  sha256Hash?: string;
  selladoUtc?: string;
  doctorFirmante?: string;
  fechaToma: string;
}

export type CorporatePaletteId =
  | 'palette-14-luxury-plum'
  | 'palette-13-deep-teal'
  | 'palette-12-trust-navy'
  | 'palette-15-enterprise-navy'
  | 'palette-60-dental-practice'
  | 'palette-58-medical-clinic'
  | 'palette-182-patient-portal'
  | 'palette-22-wellness-lavender'
  | 'palette-38-luxury-navy-gold'
  | 'palette-06-executive-slate';

export interface CorporatePaletteConfig {
  id: CorporatePaletteId;
  numeroCatalogo: string;
  nombre: string;
  subtitulo: string;
  colors: {
    obsidian: string;
    aubergine: string;
    royalPlum: string;
    mauve: string;
    lilac: string;
    silk: string;
    surfaceBg: string;
  };
}

export interface AuditoriaAccionItem {
  id: string;
  modulo: 'odontograma' | 'presupuesto' | 'cobros' | 'cierre_caja' | 'paleta_corporativa' | 'seguridad_forense';
  accion: string;
  actor: string;
  sedeId: SedeId | 'ambas';
  entidadId?: string;
  detalle: string;
  sha256Hash?: string;
  ipCliente?: string;
  createdAt: string;
}

export interface EdgeHealthMetrics {
  status: 'healthy' | 'degraded';
  anycastLatencyMs: number;
  slaTargetMs: number;
  slaCompliant: boolean;
  d1Stats: {
    connected: boolean;
    totalPacientes: number;
    totalCitas: number;
    totalPresupuestos: number;
    totalPagos: number;
    totalCierresDiarios: number;
    totalAuditorias: number;
    totalSellosForenses: number;
  };
  kvStats: {
    available: boolean;
    activePalette: CorporatePaletteId;
    bcvCached: boolean;
    rateLimiterActive: boolean;
  };
  r2Stats: {
    available: boolean;
    streamingMode: 'ReadableStream Zero-RAM' | 'D1 Hybrid Fallback';
    totalRadiografias: number;
  };
  timestamp: string;
}

export interface InventarioItem {
  id: string;
  codigo: string;
  nombre: string;
  categoria:
    | 'Restauración / Operatoria'
    | 'Endodoncia'
    | 'Bioseguridad & Desinfección'
    | 'Cirugía & Periodoncia'
    | 'Ortodoncia'
    | 'Prótesis & Impresión'
    | 'Anestesia & Farmacia';
  stockActual: number;
  stockMinimo: number;
  unidadMedida: 'Caja' | 'Tubo / Jeringa' | 'Frasco' | 'Paquete' | 'Unidad' | 'Cartucho (Carpule)' | 'Galón';
  precioCompraUsd: number;
  fechaIngreso: string;
  fechaSalida?: string;
  lote: string;
  sedeId: SedeId | 'ambas';
  estado: 'disponible' | 'bajo_stock' | 'agotado';
  observaciones?: string;
}

export interface LaboratorioItem {
  id: string;
  ordenCodigo: string;
  laboratorioNombre: string;
  tecnicoResponsable: string;
  telefonoContacto: string;
  pacienteNombre: string;
  pacienteCedula: string;
  doctorTratante: string;
  tipoTrabajo:
    | 'Corona Zirconio Monolítico'
    | 'Corona Metal-Porcelana'
    | 'Prótesis Parcial Removible'
    | 'Prótesis Total Acrílica'
    | 'Carilla Cerámica E-Max'
    | 'Incrustación Onlay / Inlay'
    | 'Retenedor Essix / Hawley'
    | 'Guía Quirúrgica Implantología';
  piezaDiente?: string;
  colorGuiaVita: string;
  costoLaboratorioUsd: number;
  fechaEnvio: string;
  fechaPrometidaEntrega: string;
  fechaPruebaBoca?: string;
  estado: 'en_laboratorio' | 'en_prueba_bizcocho' | 'listo_en_clinica' | 'instalado_al_paciente';
  sedeId: SedeId;
  observaciones?: string;
}

export type RolUsuarioSistema =
  | 'superadmin'
  | 'directora_clinica'
  | 'odontologo'
  | 'higienista'
  | 'recepcion';

export interface UsuarioSistemaItem {
  id: string;
  nombres: string;
  cedula: string;
  email: string;
  telefono: string;
  rol: RolUsuarioSistema;
  sedeAsignada: SedeId | 'ambas';
  pinAcceso?: string;
  passwordHash?: string;
  avatar?: string;
  activo: boolean;
  permisosModulos: string[];
  ultimoAcceso?: string;
}

export type InformePeriodoTipo = 'hoy' | 'semana' | 'mes' | 'rango';
export type InformeSedeFiltro = 'ambas' | 'victoria' | 'tovar';
export type InformeKpiEstado = 'optimo' | 'observacion' | 'alerta' | 'sin_datos';
export type InformePilar = 'finanzas' | 'cobranza' | 'clinica' | 'operacion';

export interface InformeKpiItem {
  id: string;
  pilar: InformePilar;
  titulo: string;
  valorFormateado: string;
  subvalor?: string;
  valorNumerico: number;
  deltaPct: number | null;
  estado: InformeKpiEstado;
  metaTexto: string;
  palancaAjuste: string;
}

export interface InformeMetodoPagoItem {
  metodo: string;
  etiqueta: string;
  totalUsd: number;
  totalBs: number;
  cantidad: number;
  porcentaje: number;
}

export interface InformeOdontologoRankingItem {
  nombre: string;
  pacientesUnicos: number;
  citasCompletadas: number;
  produccionUsd: number;
  honorariosUsd: number;
  utilidadClinicaUsd: number;
  ticketPromedioUsd: number;
  participacionPct: number;
}

export interface InformeDeudorItem {
  presupuestoId: string;
  codigo: string;
  pacienteNombre: string;
  pacienteCedula: string;
  pacienteTelefono: string;
  procedimiento: string;
  sedeId: SedeId;
  montoTotalUsd: number;
  montoAbonadoUsd: number;
  saldoPendienteUsd: number;
  createdAt: string;
}

export interface InformeAlertaOperativaItem {
  tipo: 'fiscal' | 'morosidad' | 'agenda' | 'caja' | 'inventario' | 'laboratorio';
  severidad: 'alta' | 'media' | 'info';
  titulo: string;
  detalle: string;
}

export interface InformeDiagnosticoEjecutivo {
  fuente: 'determinista' | 'victoria_ai';
  modelo?: string;
  generadoEn?: string;
  resumenEjecutivo: string;
  alertasClave: string[];
  oportunidadesIngreso: string[];
  ajustes7Dias: Array<{
    accion: string;
    responsable: string;
    impacto: string;
  }>;
}

export interface InformeCompletoPayload {
  meta: {
    sede: InformeSedeFiltro;
    sedeLabel: string;
    periodo: InformePeriodoTipo;
    desde: string;
    hasta: string;
    prevDesde: string;
    prevHasta: string;
    diasPeriodo: number;
    tasaBcv: number;
    generadoUtc: string;
    hashIntegridad: string;
  };
  scoreGlobal: {
    puntaje: number;
    estado: 'optimo' | 'observacion' | 'requiere_ajuste';
    etiqueta: string;
    subscores: {
      finanzas: number;
      cobranza: number;
      agenda: number;
      operacion: number;
    };
  };
  resumenFinanciero: {
    ingresosUsd: number;
    ingresosBs: number;
    ingresosPrevUsd: number;
    cantidadPagos: number;
    pacientesCobrados: number;
    egresosUsd: number;
    egresosBs: number;
    egresosPrevUsd: number;
    egresosFijosUsd: number;
    egresosVariablesUsd: number;
    egresosMiscelaneosUsd: number;
    honorariosGeneradosUsd: number;
    honorariosPendientesUsd: number;
    honorariosLiquidadosUsd: number;
    balanceNetoUsd: number;
    margenNetoPct: number;
    ivaTotalBs: number;
    retencionIslrBs: number;
    metodosPago: InformeMetodoPagoItem[];
    cierresCount: number;
    porSede: {
      victoria: { ingresosUsd: number; egresosUsd: number; netoUsd: number; citasCompletadas: number };
      tovar: { ingresosUsd: number; egresosUsd: number; netoUsd: number; citasCompletadas: number };
    };
  };
  kpis: InformeKpiItem[];
  rankingOdontologos: InformeOdontologoRankingItem[];
  embudoAgenda: {
    total: number;
    pendientes: number;
    confirmadas: number;
    enSillon: number;
    completadas: number;
    canceladas: number;
    urgencias: number;
    tasaAsistenciaPct: number;
    tasaNoShowPct: number;
  };
  carteraDeudores: {
    totalPorCobrarUsd: number;
    cantidadDeudores: number;
    presupuestosEnEsperaUsd: number;
    topDeudores: InformeDeudorItem[];
  };
  alertasOperativas: {
    egresosDiscrepanciaCount: number;
    egresosSinSoporteCount: number;
    cierresRegistradosPeriodo: number;
    inventarioAlertaCount: number;
    laboratoriosPendientesCount: number;
    alertas: InformeAlertaOperativaItem[];
  };
  diagnosticoBase: InformeDiagnosticoEjecutivo;
}

export type VictoriaPersonaTone = 'calido_venezolano' | 'ejecutivo_directo' | 'clinico_formal';

export interface VictoriaRuntimeConfig {
  enabled: boolean;
  webChatEnabled: boolean;
  analystEnabled: boolean;
  telegramEnabled: boolean;
  whatsappEnabled: boolean;
  maxDailyChatAi: number;
  maxDailyReportAi: number;
  botName?: string;
  personaTone?: VictoriaPersonaTone;
  welcomeMessage?: string;
  customGuidelines?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface VictoriaAdminStatusPayload {
  ok: boolean;
  fechaVe: string;
  config: VictoriaRuntimeConfig;
  canales: {
    webChat: boolean;
    workersAi: boolean;
    telegramBot: boolean;
    whatsappCloudApi: boolean;
    fallbackGemini: boolean;
    fallbackGroq: boolean;
  };
  cuotaDiariaKv: {
    chatUsado: number;
    chatTope: number;
    informesUsado: number;
    informesTope: number;
    neuronsEstimadosHoy: number;
    neuronsLimiteGratis: number;
  };
  efectividad: {
    totalConversaciones: number;
    conversacionesHoy: number;
    tasaAutoservicioPct: number;
    tasaEscalamientoPct: number;
    resolucionNivel0Pct: number;
    continuidadMemoriaPct?: number;
    tasaRepeticionFallbackPct?: number;
    turnosPromedioSesion?: number;
    satisfaccionPositivaPct?: number;
    totalFeedback?: number;
    porCanal: { web: number; telegram: number; whatsapp: number };
    topIntenciones: Array<{ intencion: string; total: number }>;
    ultimasInteracciones: Array<{
      id: string;
      canal: string;
      sedeId: string;
      intencion: string;
      nivel: string;
      modelo: string;
      requiereHumano: boolean;
      usedContext?: boolean;
      isRepeatFallback?: boolean;
      turnIndex?: number;
      feedback?: number;
      preguntaRedactada?: string;
      blockedSecurity?: boolean;
      createdAt: string;
    }>;
    serieDiaria7d?: Array<{
      fecha: string;
      label: string;
      total: number;
      conMemoria: number;
      alertas: number;
    }>;
  };
}

export interface VictoriaChatAuditReport {
  fuente: 'victoria_ai' | 'determinista';
  modelo: string;
  generadoEn: string;
  cached?: boolean;
  muestraAnalizada: number;
  resumen: string;
  preguntasFrecuentes: Array<{ tema: string; frecuencia: number; ejemplo: string }>;
  anomaliasYVacios: string[];
  reglasSugeridas: string[];
}

export type HigienistaProductividadPeriodo = 'hoy' | 'semana' | 'mes' | 'todo';

export interface HigienistaProductividadItem {
  id: string;
  nombres: string;
  cargo: string;
  sedeId: string;
  estado: string;
  cobrosCount: number;
  presupuestosCount: number;
  cobradoUsd: number;
  cobradoBs: number;
  presupuestadoUsd: number;
  participacionPct: number;
  ultimaActividad: string | null;
}

export interface HigienistasProductividadPayload {
  periodo: HigienistaProductividadPeriodo;
  sede: InformeSedeFiltro;
  desde: string | null;
  hasta: string;
  resumen: {
    totalHigienistas: number;
    totalCobrosAsignados: number;
    totalCobradoUsd: number;
    totalCobradoBs: number;
    sinAsignarCobros: number;
    sinAsignarUsd: number;
    coberturaEtiquetadoPct: number;
  };
  items: HigienistaProductividadItem[];
}





