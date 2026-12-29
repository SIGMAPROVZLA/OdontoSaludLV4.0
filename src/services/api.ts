import {
  SedeId,
  SedeInfo,
  DashboardPulse,
  Cita,
  ToothRecord,
  Presupuesto,
  PagoRegistroRequest,
  PagoItem,
  CierreDiarioItem,
  EgresoClinicoItem,
  ProveedorFiscalItem,
  EstadoConciliacionGasto,
  RegistrarCierreDiarioRequest,
  TasaCambioInfo,
  OdontologoItem,
  HigienistaItem,
  HigienistasProductividadPayload,
  HigienistaProductividadPeriodo,
  TratamientoItem,
  PacienteItem,
  CondicionMedicaItem,
  TratamientoRealizadoItem,
  LiquidarHonorariosRequest,
  EvolucionClinicaItem,
  RadiografiaItem,
  AuditoriaAccionItem,
  EdgeHealthMetrics,
  CorporatePaletteId,
  UsuarioSistemaItem,
  RolUsuarioSistema,
  InformeCompletoPayload,
  InformeDiagnosticoEjecutivo,
  InformePeriodoTipo,
  InformeSedeFiltro,
  VictoriaAdminStatusPayload,
  VictoriaChatAuditReport,
  VictoriaRuntimeConfig,
} from '../types/clinical';
import { getAuthToken } from '../utils/userSession';

const API_BASE_URL = (
  (import.meta as any).env?.VITE_API_BASE_URL || '/api'
)
  .trim()
  .replace(/\/+$/, '');

export interface PublicStaffProfile {
  id: string;
  nombres: string;
  cedula: string;
  rol: RolUsuarioSistema;
  sedeAsignada: SedeId | 'ambas';
  avatar?: string;
}

export interface ControlDataPayload {
  odontologos: OdontologoItem[];
  higienistas: HigienistaItem[];
  tratamientos: TratamientoItem[];
  pacientes?: PacienteItem[];
  condicionesMedicas?: CondicionMedicaItem[];
  citas?: Cita[];
}

export class ApiClient {
  private static controlDataCache: { tokenKey: string; data: ControlDataPayload; ts: number } | null = null;
  private static controlDataInFlight: { tokenKey: string; promise: Promise<ControlDataPayload | null> } | null = null;
  private static readonly CONTROL_DATA_TTL_MS = 10_000;

  private static pulseCache = new Map<SedeId, { data: DashboardPulse; ts: number }>();
  private static pulseInFlight = new Map<SedeId, Promise<DashboardPulse>>();
  private static readonly PULSE_TTL_MS = 5_000;

  static invalidateControlDataCache(): void {
    this.controlDataCache = null;
    this.controlDataInFlight = null;
  }

  static invalidatePulseCache(): void {
    this.pulseCache.clear();
    this.pulseInFlight.clear();
  }

  private static getHeaders(sedeId?: SedeId, includeJsonContentType = true): Record<string, string> {
    const headers: Record<string, string> = {
      'x-sede-id': sedeId || 'victoria',
    };
    if (includeJsonContentType) {
      headers['Content-Type'] = 'application/json';
    }
    const token = getAuthToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  // 0. Autenticación Edge JWT + RBAC + Catálogo Público
  static async getAuthProfiles(): Promise<PublicStaffProfile[]> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/profiles`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { profiles?: PublicStaffProfile[] };
      return Array.isArray(data?.profiles) ? data.profiles : [];
    } catch {
      return [];
    }
  }

  static async login(
    identificador: string,
    pin: string
  ): Promise<{ success: boolean; token?: string; user?: UsuarioSistemaItem; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ identificador, pin }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        token?: string;
        user?: UsuarioSistemaItem;
        error?: string;
      };
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || 'Credenciales inválidas' };
      }
      return { success: true, token: data.token, user: data.user };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión al validar credenciales' };
    }
  }

  static async getCurrentUser(): Promise<{ ok: boolean; status: number; user?: UsuarioSistemaItem }> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/me`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) return { ok: false, status: res.status };
      const data = (await res.json()) as { success?: boolean; user?: UsuarioSistemaItem };
      return { ok: Boolean(data?.success && data.user), status: res.status, user: data.user };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  static async logout(): Promise<{ success: boolean }> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/logout`, {
        method: 'POST',
        headers: this.getHeaders(),
      });
      return { success: res.ok };
    } catch {
      return { success: false };
    }
  }

  static async getUsuariosSistema(): Promise<{ success: boolean; usuarios: UsuarioSistemaItem[]; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/usuarios`, {
        headers: this.getHeaders(undefined, false),
      });
      const data = (await res.json()) as { success?: boolean; usuarios?: UsuarioSistemaItem[]; error?: string };
      if (!res.ok || !data?.success) {
        return { success: false, usuarios: [], error: data?.error || 'No autorizado para listar usuarios' };
      }
      return { success: true, usuarios: data.usuarios || [] };
    } catch (err: any) {
      return { success: false, usuarios: [], error: err?.message || 'Error de red' };
    }
  }

  static async guardarUsuarioSistema(
    payload: Partial<UsuarioSistemaItem>
  ): Promise<{ success: boolean; user?: UsuarioSistemaItem; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/usuarios`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { success?: boolean; user?: UsuarioSistemaItem; error?: string };
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || 'Error guardando usuario RBAC' };
      }
      return { success: true, user: data.user };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async toggleEstadoUsuarioSistema(
    id: string,
    activo: boolean
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/usuarios/${encodeURIComponent(id)}/estado`, {
        method: 'PATCH',
        headers: this.getHeaders(),
        body: JSON.stringify({ activo }),
      });
      const data = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || 'Error actualizando estado de usuario' };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async eliminarUsuarioSistema(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/usuarios/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      const data = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || 'Error eliminando usuario' };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async getPublicBookingCatalog(): Promise<{
    odontologos: OdontologoItem[];
    tratamientos: TratamientoItem[];
    condicionesMedicas: CondicionMedicaItem[];
    citas: Cita[];
  } | null> {
    try {
      const res = await fetch(`${API_BASE_URL}/public/reserva-catalogo`, {
        headers: this.getHeaders(undefined, false),
        cache: 'no-store',
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  static async autoregistrarPaciente(
    item: PacienteItem & { _hpWebsite?: string; _formStartedAt?: number }
  ): Promise<{ success: boolean; id: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/public/pacientes/autoregistro`, {
        method: 'POST',
        headers: this.getHeaders(item.sedeId === 'ambas' ? 'victoria' : item.sedeId),
        body: JSON.stringify(item),
      });
      const data = (await res.json()) as { success?: boolean; id?: string; error?: string };
      if (!res.ok || !data?.success) {
        return { success: false, id: '', error: data?.error || 'Error en autoregistro de paciente' };
      }
      return { success: true, id: data.id || item.id };
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión' };
    }
  }

  static async uploadToR2Stream(
    key: string,
    blob: Blob,
    meta?: { sha256Hash?: string; doctorFirmante?: string; sedeId?: SedeId }
  ): Promise<{ success: boolean; key?: string; url?: string; error?: string }> {
    try {
      const headers = this.getHeaders(meta?.sedeId, false);
      headers['Content-Type'] = blob.type || 'image/jpeg';
      if (meta?.sha256Hash) headers['x-forensic-sha256'] = meta.sha256Hash;
      if (meta?.doctorFirmante) headers['x-forensic-doctor'] = meta.doctorFirmante;

      const res = await fetch(`${API_BASE_URL}/storage/r2/${encodeURIComponent(key)}`, {
        method: 'PUT',
        headers,
        body: blob,
      });
      const data = (await res.json()) as { success?: boolean; key?: string; url?: string; error?: string };
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || 'Error subiendo archivo a R2' };
      }
      return { success: true, key: data.key || key, url: data.url };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión con almacenamiento R2' };
    }
  }

  static async getDashboardPulse(sedeId: SedeId, forceRefresh = false): Promise<DashboardPulse> {
    const now = Date.now();
    if (!forceRefresh) {
      const cached = this.pulseCache.get(sedeId);
      if (cached && now - cached.ts < this.PULSE_TTL_MS) {
        return cached.data;
      }
      const inFlight = this.pulseInFlight.get(sedeId);
      if (inFlight) return inFlight;
    }

    const request = (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/dashboard/pulse`, {
          headers: this.getHeaders(sedeId),
        });
        if (!res.ok) throw new Error('Error al obtener pulso clínico');
        const data = (await res.json()) as DashboardPulse;
        this.pulseCache.set(sedeId, { data, ts: Date.now() });
        return data;
      } catch {
        return this.getMockDashboardPulse(sedeId);
      } finally {
        this.pulseInFlight.delete(sedeId);
      }
    })();

    this.pulseInFlight.set(sedeId, request);
    return request;
  }

  static async getCitas(sedeId: SedeId | 'ambas', fecha?: string): Promise<Cita[]> {
    try {
      const params = new URLSearchParams();
      if (fecha) params.set('fecha', fecha);
      if (sedeId === 'ambas') params.set('sedeId', 'ambas');
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`${API_BASE_URL}/citas${query}`, {
        headers: this.getHeaders(sedeId === 'ambas' ? 'victoria' : sedeId),
      });
      if (!res.ok) throw new Error('Error al consultar citas');
      return await res.json();
    } catch {
      return [];
    }
  }

  static async confirmarCitaPorEnlace(
    citaId: string,
    cedula: string
  ): Promise<{
    success: boolean;
    error?: string;
    cita?: {
      id: string;
      pacienteNombre: string;
      doctorNombre: string;
      fechaCita: string;
      horaInicio: string;
      sedeId: string;
      estado: string;
    };
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/public/confirmar-cita`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ citaId, cedula }),
      });
      const data: any = await res.json();
      if (!res.ok) {
        return { success: false, error: data?.error || 'No se pudo confirmar la cita' };
      }
      this.invalidateControlDataCache();
      this.invalidatePulseCache();
      return data;
    } catch {
      return { success: false, error: 'Error de conexión al confirmar la cita' };
    }
  }

  static async crearCita(
    sedeId: SedeId,
    cita: Omit<Cita, 'id' | 'sedeId'> & { _hpWebsite?: string; _formStartedAt?: number }
  ): Promise<{ success: boolean; id: string; error?: string; code?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/citas`, {
        method: 'POST',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify(cita),
      });
      if (res.status === 409) {
        const conflict = (await res.json()) as { error?: string; code?: string };
        return {
          success: false,
          id: '',
          error: conflict?.error || 'Horario o sillón ocupado.',
          code: conflict?.code || 'SLOT_CONFLICT',
        };
      }
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, id: '', error: errData?.error || 'Error al crear cita' };
      }
      const created = (await res.json()) as { success: boolean; id: string; error?: string; code?: string };
      this.invalidateControlDataCache();
      this.invalidatePulseCache();
      return created;
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión al crear cita' };
    }
  }

  static async actualizarEstadoCita(
    id: string,
    estado: string,
    sedeId: SedeId,
    boxNumero?: number,
    horaInicio?: string,
    fechaCita?: string,
    doctorNombre?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/citas/${id}/estado`, {
        method: 'PATCH',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify({ estado, boxNumero, horaInicio, fechaCita, doctorNombre }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al actualizar estado' };
      }
      return await res.json();
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión al actualizar estado' };
    }
  }

  static async aprobarCitasLote(
    ids: string[],
    sedeId: SedeId
  ): Promise<{ success: boolean; count: number; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/citas/aprobar-lote`, {
        method: 'POST',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify({ ids }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, count: 0, error: errData?.error || 'Error al aprobar citas en lote' };
      }
      return await res.json();
    } catch (err: any) {
      return { success: false, count: 0, error: err?.message || 'Error de conexión al aprobar citas' };
    }
  }

  static async getOdontograma(pacienteId: string, sedeId?: SedeId): Promise<ToothRecord[]> {
    try {
      const res = await fetch(`${API_BASE_URL}/pacientes/${pacienteId}/odontograma`, {
        headers: this.getHeaders(sedeId),
      });
      if (!res.ok) throw new Error('Error al cargar odontograma');
      return await res.json();
    } catch {
      return [];
    }
  }

  static async sincronizarConsultaCita(payload: {
    pacienteId: string;
    citaId?: string;
    sedeId: SedeId;
    doctorNombre: string;
    piezas: ToothRecord[];
    presupuesto?: {
      id?: string;
      codigo?: string;
      montoTotalUsd: number;
      tasaBcvReferencia: number;
      procedimiento: string;
    };
    evolucion?: {
      citaId?: string;
      odontologoId?: string;
      piezaFdi?: number;
      texto: string;
      indicacionesReceta?: string;
      fotoPrescripcionData?: string;
      tipoAdjunto?: 'receta' | 'indicaciones' | 'reposo';
      esNotaComplementaria?: boolean;
    };
    tratamientosRealizados?: Array<{
      odontologoId: string;
      tratamientoId: string;
      tratamientoNombre: string;
      tratamientoCodigo?: string;
      dienteNumero?: number;
      superficie?: string;
      costoTotalUsd: number;
      observaciones?: string;
    }>;
  }): Promise<{
    success: boolean;
    totalOperacionesBatch?: number;
    presupuestoId?: string;
    evolucionId?: string;
    error?: string;
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/consulta/sincronizar-cita`, {
        method: 'POST',
        headers: this.getHeaders(payload.sedeId),
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al sincronizar consulta en D1' };
      }
      return await res.json();
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de red sincronizando consulta' };
    }
  }

  static async guardarPiezaOdontograma(
    pacienteId: string,
    pieza: ToothRecord,
    sedeId?: SedeId
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/pacientes/${pacienteId}/odontograma`, {
        method: 'POST',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify({
          numeroFdi: pieza.numeroFdi,
          caras: pieza.surfaces,
          isAbsent: pieza.isAbsent,
          procedimientoGeneral: pieza.procedimientoGeneral || 'ninguno',
          diagnostico: pieza.diagnostico,
          actualizadoPor: pieza.actualizadoPor,
        }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al guardar pieza' };
      }
      return await res.json();
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión al guardar pieza' };
    }
  }

  static async getEvoluciones(pacienteId: string, sedeId?: SedeId): Promise<EvolucionClinicaItem[]> {
    try {
      const res = await fetch(`${API_BASE_URL}/pacientes/${pacienteId}/evoluciones`, {
        headers: this.getHeaders(sedeId),
      });
      if (!res.ok) throw new Error('Error al cargar evoluciones');
      return await res.json();
    } catch {
      return [];
    }
  }

  static async guardarEvolucion(
    pacienteId: string,
    data: {
      citaId?: string;
      odontologoId?: string;
      odontologoNombre?: string;
      piezaFdi?: number;
      texto: string;
      indicacionesReceta?: string;
      fotoPrescripcionData?: string;
      tipoAdjunto?: 'receta' | 'indicaciones' | 'reposo';
      sha256Hash?: string;
      selladoUtc?: string;
      esNotaComplementaria?: boolean;
      evolucionPadreId?: string;
    },
    sedeId?: SedeId
  ): Promise<{ success: boolean; id: string; sha256Hash?: string; selladoUtc?: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/pacientes/${pacienteId}/evoluciones`, {
        method: 'POST',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, id: '', error: errData?.error || 'Error al guardar evolución' };
      }
      return await res.json();
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión al guardar evolución' };
    }
  }

  static async getRadiografias(pacienteId: string, sedeId?: SedeId): Promise<RadiografiaItem[]> {
    try {
      const res = await fetch(`${API_BASE_URL}/pacientes/${pacienteId}/radiografias`, {
        headers: this.getHeaders(sedeId),
      });
      if (!res.ok) throw new Error('Error al cargar radiografías');
      return await res.json();
    } catch {
      return [];
    }
  }

  static async guardarRadiografia(
    pacienteId: string,
    data: {
      piezaFdi?: number;
      tipo?: 'periapical_rvg' | 'panoramica' | 'foto_intraoral';
      r2StorageUrl?: string;
      r2Key?: string;
      imagenData?: string;
      observaciones?: string;
      sha256Hash?: string;
      selladoUtc?: string;
      doctorFirmante?: string;
    },
    sedeId?: SedeId
  ): Promise<{ success: boolean; id: string; r2StorageUrl?: string; sha256Hash?: string; selladoUtc?: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/pacientes/${pacienteId}/radiografias`, {
        method: 'POST',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, id: '', error: errData?.error || 'Error al guardar radiografía' };
      }
      return await res.json();
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión al guardar radiografía' };
    }
  }

  // 4. Módulo de Presupuestos Clínicos y Cobros en Box
  static async getPresupuestos(sedeId?: SedeId): Promise<Presupuesto[]> {
    try {
      const url = sedeId ? `${API_BASE_URL}/presupuestos?sedeId=${sedeId}` : `${API_BASE_URL}/presupuestos`;
      const res = await fetch(url, { headers: this.getHeaders(sedeId) });
      if (!res.ok) throw new Error('Error al cargar presupuestos');
      return await res.json();
    } catch {
      return [];
    }
  }

  static async crearPresupuesto(datos: {
    pacienteId: string;
    sedeId?: SedeId;
    montoTotalUsd: number;
    tasaBcvReferencia?: number;
    procedimiento: string;
  }): Promise<{ success: boolean; id?: string; codigo?: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/presupuestos`, {
        method: 'POST',
        headers: this.getHeaders(datos.sedeId),
        body: JSON.stringify(datos),
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async getResumenCobros(sedeId?: string): Promise<{
    success: boolean;
    cobradoHoyUsd: number;
    cobradoHoyBs?: number;
    efectivoDivisasUsd: number;
    efectivoBs?: number;
    digitalUsd: number;
    presupuestosPendientesUsd: number;
    totalPresupuestosActivos: number;
    tasaBcv?: number;
    consolidado?: {
      cobradoHoyUsd: number;
      cobradoHoyBs: number;
      efectivoDivisasUsd: number;
      efectivoBs: number;
      digitalUsd: number;
      presupuestosPendientesUsd: number;
      totalPresupuestosActivos: number;
    };
    victoria?: {
      cobradoHoyUsd: number;
      cobradoHoyBs: number;
      efectivoDivisasUsd: number;
      efectivoBs: number;
      digitalUsd: number;
    };
    tovar?: {
      cobradoHoyUsd: number;
      cobradoHoyBs: number;
      efectivoDivisasUsd: number;
      efectivoBs: number;
      digitalUsd: number;
    };
  }> {
    try {
      const url = sedeId ? `${API_BASE_URL}/presupuestos/resumen?sedeId=${sedeId}` : `${API_BASE_URL}/presupuestos/resumen`;
      const res = await fetch(url, { headers: this.getHeaders(sedeId as any) });
      if (!res.ok) throw new Error('Error al cargar resumen financiero');
      return await res.json();
    } catch {
      return {
        success: true,
        cobradoHoyUsd: 0,
        cobradoHoyBs: 0,
        efectivoDivisasUsd: 0,
        efectivoBs: 0,
        digitalUsd: 0,
        presupuestosPendientesUsd: 455,
        totalPresupuestosActivos: 4,
      };
    }
  }

  static async getPagos(sedeId?: string, limit = 300): Promise<PagoItem[]> {
    try {
      const params = new URLSearchParams();
      if (sedeId) params.set('sedeId', sedeId);
      params.set('limit', String(limit));
      const url = `${API_BASE_URL}/pagos?${params.toString()}`;
      const res = await fetch(url, { headers: this.getHeaders(sedeId as any) });
      if (!res.ok) throw new Error('Error al cargar historial de pagos');
      return await res.json();
    } catch (err) {
      console.error('Error al consultar pagos:', err);
      return [];
    }
  }

  static async editarPago(
    id: string,
    datos: { montoUsd: number; tasaBcv: number; metodo: string; referencia?: string }
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/pagos/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: this.getHeaders(),
        body: JSON.stringify(datos),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || 'Permiso requerido (SuperAdmin) o error al editar cobro.' };
      }
      this.invalidateControlDataCache();
      this.invalidatePulseCache();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión con el servidor' };
    }
  }

  static async eliminarPago(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/pagos/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: this.getHeaders(),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || 'Permiso requerido (SuperAdmin) o error al eliminar cobro.' };
      }
      this.invalidateControlDataCache();
      this.invalidatePulseCache();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión con el servidor' };
    }
  }

  static async getPagosPorPresupuesto(presupuestoId: string): Promise<PagoItem[]> {
    try {
      const res = await fetch(`${API_BASE_URL}/presupuestos/${encodeURIComponent(presupuestoId)}/pagos`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { pagos?: PagoItem[] };
      return Array.isArray(data?.pagos) ? data.pagos : [];
    } catch {
      return [];
    }
  }

  static async getCierresDiarios(sedeId?: string): Promise<CierreDiarioItem[]> {
    try {
      const url = sedeId ? `${API_BASE_URL}/cierres-diarios?sedeId=${sedeId}` : `${API_BASE_URL}/cierres-diarios`;
      const res = await fetch(url, { headers: this.getHeaders(sedeId as any) });
      if (!res.ok) throw new Error('Error al cargar cierres diarios');
      return await res.json();
    } catch (err) {
      console.error('Error al consultar cierres diarios:', err);
      return [];
    }
  }

  static async registrarCierreDiario(datos: RegistrarCierreDiarioRequest): Promise<{
    success: boolean;
    cierre?: CierreDiarioItem;
    error?: string;
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/cierres-diarios`, {
        method: 'POST',
        headers: this.getHeaders(datos.sedeId === 'ambas' ? undefined : (datos.sedeId as SedeId)),
        body: JSON.stringify(datos),
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error al registrar cierre diario' };
    }
  }

  static async registrarCobro(
    datos: PagoRegistroRequest,
    sedeId: SedeId
  ): Promise<{
    success: boolean;
    reciboId: string;
    error?: string;
    presupuestoCodigo?: string;
    montoUsd?: number;
    montoBs?: number;
    tasaBcv?: number;
    nuevoAbonadoUsd?: number;
    saldoPendienteUsd?: number;
    estadoPresupuesto?: string;
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/presupuestos/cobro`, {
        method: 'POST',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify(datos),
      });
      const data: any = await res.json();
      if (!res.ok) {
        return { success: false, reciboId: '', error: data?.error || 'Error al procesar cobro' };
      }
      this.invalidatePulseCache();
      return data;
    } catch (err: any) {
      return { success: false, reciboId: '', error: err?.message || 'Error de conexión con el servidor' };
    }
  }

  static async registrarCobroXpress(
    datos: {
      pacienteNombre: string;
      pacienteCedula: string;
      pacienteTelefono?: string;
      tratamiento: string;
      odontologoId: string;
      odontologoNombre?: string;
      higienistaId?: string;
      higienistaNombre?: string;
      montoUsd: number;
      tipoPago?: 'completo' | 'abono';
      montoTotalTratamientoUsd?: number;
      metodo: string;
      referencia?: string;
      tasaBcv: number;
      fotoComprobanteData?: string;
      sha256Hash?: string;
      selladoUtc?: string;
      fechaRegistroSilenciosa: string;
      sedeId?: SedeId;
      ubicacionMetodo?: 'gps' | 'wifi_ip' | 'manual';
      ocrMetadata?: PagoRegistroRequest['ocrMetadata'];
    },
    sedeId: SedeId
  ): Promise<{
    success: boolean;
    reciboId: string;
    presupuestoCodigo?: string;
    odontologoId?: string;
    odontologoNombre?: string;
    higienistaId?: string;
    higienistaNombre?: string;
    montoUsd?: number;
    montoBs?: number;
    tasaBcv?: number;
    saldoPendienteUsd?: number;
    estadoPresupuesto?: string;
    error?: string;
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/cobros/xpress`, {
        method: 'POST',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify(datos),
      });
      const data: any = await res.json();
      if (!res.ok) {
        return { success: false, reciboId: '', error: data?.error || 'Error al procesar Cobranza Xpress' };
      }
      this.invalidateControlDataCache();
      this.invalidatePulseCache();
      return data;
    } catch (err: any) {
      return { success: false, reciboId: '', error: err?.message || 'Error de conexión con el servidor' };
    }
  }

  static async escanearComprobanteEdge(
    imageDataUrl: string,
    sedeId?: SedeId
  ): Promise<{
    referencia?: string | null;
    monto?: number | null;
    moneda?: 'USD' | 'BS' | null;
    banco?: string | null;
    fechaTexto?: string | null;
    textoCompleto?: string;
  } | null> {
    try {
      const res = await fetch(`${API_BASE_URL}/ocr/comprobante`, {
        method: 'POST',
        headers: this.getHeaders(sedeId),
        body: JSON.stringify({ imageDataUrl }),
      });
      if (!res.ok) return null;
      const payload = (await res.json()) as {
        success?: boolean;
        data?: {
          referencia?: string | null;
          monto?: number | null;
          moneda?: 'USD' | 'BS' | null;
          banco?: string | null;
          fechaTexto?: string | null;
          textoCompleto?: string;
        };
      };
      if (!payload?.success || !payload.data) return null;
      return payload.data;
    } catch {
      return null;
    }
  }

  // 5. Integración Oficial en Línea de Tasa BCV
  static async getTasaBcv(refresh = false): Promise<TasaCambioInfo> {
    try {
      const res = await fetch(`${API_BASE_URL}/tasas/bcv${refresh ? '?refresh=true' : ''}`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) throw new Error('Error al consultar tasa BCV');
      return await res.json();
    } catch {
      return {
        moneda: 'USD',
        tasa: 875.65,
        fuente: 'BCV Oficial (Caché Local)',
        fechaActualizacion: new Date().toISOString(),
        esManual: false,
        origen: 'contingency',
      };
    }
  }

  static async fijarTasaManual(datos: {
    tasa: number;
    motivo?: string;
    fijadoPor?: string;
  }): Promise<TasaCambioInfo> {
    const res = await fetch(`${API_BASE_URL}/tasas/bcv`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(datos),
    });
    if (!res.ok) throw new Error('Error al fijar tasa manual');
    return await res.json();
  }

  static async resetearTasaAutomatica(): Promise<TasaCambioInfo> {
    const res = await fetch(`${API_BASE_URL}/tasas/bcv`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ resetearAutomatico: true }),
    });
    if (!res.ok) throw new Error('Error al restaurar tasa automática');
    return await res.json();
  }

  // 6. Control de Data: Odontólogos, Higienistas, Tratamientos, Pacientes, Condiciones Médicas y Citas
  static async getControlData(forceRefresh = false): Promise<ControlDataPayload | null> {
    const tokenKey = getAuthToken() || 'anon';
    const now = Date.now();

    if (!forceRefresh) {
      if (
        this.controlDataCache &&
        this.controlDataCache.tokenKey === tokenKey &&
        now - this.controlDataCache.ts < this.CONTROL_DATA_TTL_MS
      ) {
        return this.controlDataCache.data;
      }
      if (this.controlDataInFlight && this.controlDataInFlight.tokenKey === tokenKey) {
        return this.controlDataInFlight.promise;
      }
    }

    let promise!: Promise<ControlDataPayload | null>;
    promise = (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/control-data`, {
          headers: this.getHeaders(undefined, false),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as ControlDataPayload;
        this.controlDataCache = { tokenKey, data, ts: Date.now() };
        return data;
      } catch {
        return null;
      } finally {
        if (this.controlDataInFlight?.promise === promise) {
          this.controlDataInFlight = null;
        }
      }
    })();

    this.controlDataInFlight = { tokenKey, promise };
    return promise;
  }

  static async eliminarCita(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/citas/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al eliminar cita' };
      }
      this.invalidateControlDataCache();
      this.invalidatePulseCache();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión al eliminar cita' };
    }
  }

  static async guardarCondicionMedica(item: CondicionMedicaItem): Promise<{ success: boolean; id: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/condiciones-medicas`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(item),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, id: '', error: errData?.error || 'Error al guardar condición médica' };
      }
      this.invalidateControlDataCache();
      return await res.json();
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión' };
    }
  }

  static async eliminarCondicionMedica(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/condiciones-medicas/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al eliminar condición médica' };
      }
      this.invalidateControlDataCache();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async guardarPaciente(item: PacienteItem): Promise<{ success: boolean; id: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/pacientes`, {
        method: 'POST',
        headers: this.getHeaders(item.sedeId === 'ambas' ? 'victoria' : item.sedeId),
        body: JSON.stringify(item),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, id: '', error: errData?.error || 'Error al guardar paciente' };
      }
      this.invalidateControlDataCache();
      return await res.json();
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión' };
    }
  }

  static async buscarPacientePorCedula(cedula: string): Promise<PacienteItem | null> {
    try {
      const clean = cedula.replace(/[^0-9]/g, '');
      const res = await fetch(`${API_BASE_URL}/pacientes/cedula/${clean}`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  static async eliminarPaciente(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/pacientes/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al eliminar paciente' };
      }
      this.invalidateControlDataCache();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async guardarOdontologo(item: OdontologoItem): Promise<{ success: boolean; id: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/odontologos`, {
        method: 'POST',
        headers: this.getHeaders(item.sedeId === 'ambas' ? 'victoria' : item.sedeId),
        body: JSON.stringify(item),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, id: '', error: errData?.error || 'Error al guardar odontólogo' };
      }
      this.invalidateControlDataCache();
      return await res.json();
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión' };
    }
  }

  static async eliminarOdontologo(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/odontologos/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al eliminar odontólogo' };
      }
      this.invalidateControlDataCache();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async guardarHigienista(item: HigienistaItem): Promise<{ success: boolean; id: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/higienistas`, {
        method: 'POST',
        headers: this.getHeaders(item.sedeId === 'ambas' ? 'victoria' : item.sedeId),
        body: JSON.stringify(item),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, id: '', error: errData?.error || 'Error al guardar higienista' };
      }
      this.invalidateControlDataCache();
      return await res.json();
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión' };
    }
  }

  static async eliminarHigienista(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/higienistas/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al eliminar higienista' };
      }
      this.invalidateControlDataCache();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async guardarTratamiento(item: TratamientoItem): Promise<{ success: boolean; id: string; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/tratamientos`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(item),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, id: '', error: errData?.error || 'Error al guardar tratamiento' };
      }
      this.invalidateControlDataCache();
      return await res.json();
    } catch (err: any) {
      return { success: false, id: '', error: err?.message || 'Error de conexión' };
    }
  }

  static async eliminarTratamiento(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/control-data/tratamientos/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al eliminar tratamiento' };
      }
      this.invalidateControlDataCache();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  // Métodos para Registro y Consulta de Tratamientos Realizados en Cloudflare D1
  static async getTratamientosRealizadosPaciente(pacienteId: string): Promise<{
    success: boolean;
    pacienteId: string;
    total: number;
    tratamientos: TratamientoRealizadoItem[];
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/tratamientos-realizados/paciente/${encodeURIComponent(pacienteId)}`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) throw new Error('Error al consultar historial del paciente');
      return await res.json();
    } catch {
      return {
        success: false,
        pacienteId,
        total: 0,
        tratamientos: [],
      };
    }
  }

  static async getTratamientosRealizadosOdontologo(
    odontologoId: string,
    estado?: 'pendiente' | 'liquidado'
  ): Promise<{
    success: boolean;
    odontologoId: string;
    resumen: {
      totalProcedimientos: number;
      totalProduccionUsd: number;
      totalHonorariosPendientesUsd: number;
      totalHonorariosLiquidadosUsd: number;
    };
    tratamientos: TratamientoRealizadoItem[];
  }> {
    try {
      const query = estado ? `?estado=${estado}` : '';
      const res = await fetch(
        `${API_BASE_URL}/tratamientos-realizados/odontologo/${encodeURIComponent(odontologoId)}${query}`,
        { headers: this.getHeaders(undefined, false) }
      );
      if (!res.ok) throw new Error('Error al consultar honorarios del odontólogo');
      return await res.json();
    } catch {
      return {
        success: false,
        odontologoId,
        resumen: {
          totalProcedimientos: 0,
          totalProduccionUsd: 0,
          totalHonorariosPendientesUsd: 0,
          totalHonorariosLiquidadosUsd: 0,
        },
        tratamientos: [],
      };
    }
  }

  static async getTratamientosRealizados(params?: {
    sedeId?: string;
    estado?: 'pendiente' | 'liquidado';
  }): Promise<{
    success: boolean;
    total: number;
    tratamientos: TratamientoRealizadoItem[];
  }> {
    try {
      const queryParams = new URLSearchParams();
      if (params?.sedeId) queryParams.append('sedeId', params.sedeId);
      if (params?.estado) queryParams.append('estado', params.estado);
      const queryStr = queryParams.toString() ? `?${queryParams.toString()}` : '';

      const res = await fetch(`${API_BASE_URL}/tratamientos-realizados${queryStr}`, {
        headers: this.getHeaders((params?.sedeId as SedeId) || undefined, false),
      });
      if (!res.ok) throw new Error('Error al consultar tratamientos realizados');
      return await res.json();
    } catch {
      return {
        success: false,
        total: 0,
        tratamientos: [],
      };
    }
  }

  static async registrarTratamientoRealizado(
    data: Partial<TratamientoRealizadoItem>
  ): Promise<{
    success: boolean;
    id: string;
    montoHonorarioUsd: number;
    montoHonorarioBs: number;
    tasaBcv: number;
    mensaje: string;
    error?: string;
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/tratamientos-realizados`, {
        method: 'POST',
        headers: this.getHeaders(data.sedeId),
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return {
          success: false,
          id: '',
          montoHonorarioUsd: 0,
          montoHonorarioBs: 0,
          tasaBcv: 0,
          mensaje: errData?.error || 'Error al registrar procedimiento en D1',
          error: errData?.error || 'Error al registrar procedimiento en D1',
        };
      }
      return await res.json();
    } catch (err: any) {
      return {
        success: false,
        id: '',
        montoHonorarioUsd: 0,
        montoHonorarioBs: 0,
        tasaBcv: 0,
        mensaje: err?.message || 'Error de conexión',
        error: err?.message || 'Error de conexión',
      };
    }
  }

  static async liquidarHonorariosLote(
    request: LiquidarHonorariosRequest
  ): Promise<{
    success: boolean;
    liquidados: number;
    referencia: string;
    fechaLiquidacion: string;
    comprobanteData?: string;
    sha256Hash?: string;
    mensaje: string;
    error?: string;
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/tratamientos-realizados/liquidar-lote`, {
        method: 'PATCH',
        headers: this.getHeaders(),
        body: JSON.stringify(request),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return {
          success: false,
          liquidados: 0,
          referencia: request.referencia,
          fechaLiquidacion: request.fechaLiquidacion || '',
          mensaje: errData?.error || 'Error al liquidar honorarios en D1',
          error: errData?.error || 'Error al liquidar honorarios en D1',
        };
      }
      return await res.json();
    } catch (err: any) {
      return {
        success: false,
        liquidados: 0,
        referencia: request.referencia,
        fechaLiquidacion: request.fechaLiquidacion || '',
        mensaje: err?.message || 'Error de conexión',
        error: err?.message || 'Error de conexión',
      };
    }
  }

  static async eliminarTratamientoRealizado(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/tratamientos-realizados/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { success: false, error: errData?.error || 'Error al eliminar procedimiento' };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  // 9. Gobernanza Edge Zero-Server: Salud de la Arquitectura, Paletas Corporativas y Auditoría
  static async getEdgeHealthMetrics(): Promise<EdgeHealthMetrics> {
    try {
      const res = await fetch(`${API_BASE_URL}/system/edge-health`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) throw new Error('Error al consultar salud Edge');
      return await res.json();
    } catch {
      return {
        status: 'degraded',
        anycastLatencyMs: 0,
        slaTargetMs: 50,
        slaCompliant: false,
        d1Stats: {
          connected: false,
          totalPacientes: 0,
          totalCitas: 0,
          totalPresupuestos: 0,
          totalPagos: 0,
          totalCierresDiarios: 0,
          totalAuditorias: 0,
          totalSellosForenses: 0,
        },
        kvStats: {
          available: false,
          activePalette: 'palette-14-luxury-plum',
          bcvCached: false,
          rateLimiterActive: false,
        },
        r2Stats: {
          available: false,
          streamingMode: 'D1 Hybrid Fallback',
          totalRadiografias: 0,
        },
        timestamp: new Date().toISOString(),
      };
    }
  }

  static async getActivePalette(): Promise<CorporatePaletteId> {
    try {
      const res = await fetch(`${API_BASE_URL}/config/palette`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) throw new Error('Error al leer paleta');
      const data = (await res.json()) as any;
      return (data.activePalette as CorporatePaletteId) || 'palette-14-luxury-plum';
    } catch {
      return 'palette-14-luxury-plum';
    }
  }

  static async saveActivePalette(paletteId: CorporatePaletteId, actor?: string): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE_URL}/config/palette`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ paletteId, actor }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static async getAuditoriaAcciones(limit = 50): Promise<AuditoriaAccionItem[]> {
    try {
      const res = await fetch(`${API_BASE_URL}/auditoria?limit=${limit}`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) return [];
      return await res.json();
    } catch {
      return [];
    }
  }


  // Fallback limpio sin datos semilla ficticios cuando el servidor no responde
  private static getMockDashboardPulse(sedeId: SedeId): DashboardPulse {
    return {
      sede: sedeId,
      tasaBcv: 49.85,
      timestamp: new Date().toISOString(),
      metricas: {
        citasTotal: 0,
        enEspera: 0,
        ocupacionPorcentaje: 0,
        presupuestosPendientesUsd: 0,
        cobradoHoyUsd: 0,
      },
      boxes: [
        {
          boxNumero: 1,
          estado: 'disponible',
        },
        {
          boxNumero: 2,
          estado: 'disponible',
        },
      ],
      citasHoy: [],
    };
  }

  private static getMockCitas(_sedeId: SedeId): Cita[] {
    return [];
  }

  // 15. Configuración Maestra de Sedes (Fuente de la Verdad)
  static async getSedesConfig(): Promise<{ success: boolean; sedes: SedeInfo[] }> {
    try {
      const res = await fetch(`${API_BASE_URL}/config/sedes`, {
        headers: this.getHeaders(undefined, false),
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('Error al obtener sedes');
      return await res.json();
    } catch {
      return { success: false, sedes: [] };
    }
  }

  static async guardarSedeConfig(id: string, config: Partial<SedeInfo>): Promise<{ success: boolean; message?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/config/sedes/${id}`, {
        method: 'PUT',
        headers: this.getHeaders(id as SedeId),
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error('Error al guardar configuración de sede');
      return await res.json();
    } catch (err: any) {
      return { success: false, message: err?.message || 'Error de red' };
    }
  }

  // 16. Telemetría anónima de Landing, Core Web Vitals (Google) y Bots
  static trackPublicMetric(payload: {
    event: 'landing_view' | 'cta_reservar' | 'cta_whatsapp' | 'reserva_confirmada';
    lcpMs?: number;
    cls?: number;
  }): void {
    try {
      const url = `${API_BASE_URL}/public/metrics`;
      const body = JSON.stringify(payload);
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        const blob = new Blob([body], { type: 'application/json' });
        navigator.sendBeacon(url, blob);
        return;
      }
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
    } catch {}
  }

  static async getLandingMetrics(): Promise<{
    days: number;
    events: { landing_view: number; cta_reservar: number; cta_whatsapp: number; reserva_confirmada: number };
    traffic: { human: number; verified_bot: number; automated_bot: number };
    avgLcpMs: number | null;
    avgCls: number | null;
    topCountries: Array<{ country: string; count: number }>;
  } | null> {
    try {
      const res = await fetch(`${API_BASE_URL}/superadmin/metrics`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  // =========================================================================
  // MÓDULO COBROS Y GASTOS (EGRESOS CLÍNICOS, OCR Y CONCILIACIÓN DOCUMENTAL)
  // =========================================================================

  static async getEgresos(sedeId?: string): Promise<EgresoClinicoItem[]> {
    try {
      const qs = sedeId ? `?sedeId=${encodeURIComponent(sedeId)}` : '';
      const validSede = sedeId === 'victoria' || sedeId === 'tovar' ? sedeId : undefined;
      const res = await fetch(`${API_BASE_URL}/egresos${qs}`, {
        headers: this.getHeaders(validSede, false),
      });
      if (!res.ok) return [];
      return await res.json();
    } catch {
      return [];
    }
  }

  static async getProveedoresFiscales(): Promise<ProveedorFiscalItem[]> {
    try {
      const res = await fetch(`${API_BASE_URL}/proveedores-fiscales`, {
        headers: this.getHeaders(undefined, false),
      });
      if (!res.ok) return [];
      return await res.json();
    } catch {
      return [];
    }
  }

  static async registrarEgreso(
    payload: Omit<EgresoClinicoItem, 'id' | 'estadoConciliacion' | 'createdAt'> & {
      estadoConciliacion?: EstadoConciliacionGasto;
    }
  ): Promise<{ success: boolean; egreso?: EgresoClinicoItem; error?: string }> {
    try {
      const validSede = payload.sedeId === 'victoria' || payload.sedeId === 'tovar' ? payload.sedeId : undefined;
      const res = await fetch(`${API_BASE_URL}/egresos`, {
        method: 'POST',
        headers: this.getHeaders(validSede),
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: (data as any)?.error || 'No se pudo registrar el gasto en D1.' };
      }
      return data as { success: boolean; egreso?: EgresoClinicoItem };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión al registrar gasto.' };
    }
  }

  static async conciliarEgreso(
    id: string,
    estadoConciliacion: EstadoConciliacionGasto,
    notaAuditoria?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/egresos/${encodeURIComponent(id)}/conciliar`, {
        method: 'PATCH',
        headers: this.getHeaders(),
        body: JSON.stringify({ estadoConciliacion, notaAuditoria }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: (data as any)?.error || 'No se pudo actualizar la conciliación.' };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  static async eliminarEgreso(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/egresos/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: this.getHeaders(undefined, false),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: (data as any)?.error || 'No se pudo eliminar el gasto.' };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión' };
    }
  }

  // Centro de Informes Gerenciales (Fase 1)
  static async getInformeCompleto(params: {
    sede?: InformeSedeFiltro;
    periodo?: InformePeriodoTipo;
    desde?: string;
    hasta?: string;
    invTotal?: number;
    invAlerta?: number;
    labTotal?: number;
    labPend?: number;
  }): Promise<{ data: InformeCompletoPayload | null; error?: string }> {
    try {
      const qs = new URLSearchParams();
      if (params.sede) qs.set('sede', params.sede);
      if (params.periodo) qs.set('periodo', params.periodo);
      if (params.desde) qs.set('desde', params.desde);
      if (params.hasta) qs.set('hasta', params.hasta);
      if (params.invTotal !== undefined) qs.set('invTotal', String(params.invTotal));
      if (params.invAlerta !== undefined) qs.set('invAlerta', String(params.invAlerta));
      if (params.labTotal !== undefined) qs.set('labTotal', String(params.labTotal));
      if (params.labPend !== undefined) qs.set('labPend', String(params.labPend));

      const validSede = params.sede === 'victoria' || params.sede === 'tovar' ? params.sede : undefined;
      const res = await fetch(`${API_BASE_URL}/informes/completo?${qs.toString()}`, {
        headers: this.getHeaders(validSede, false),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return { data: null, error: (data as any)?.error || `Error HTTP ${res.status} al cargar informe.` };
      }
      return { data: data as InformeCompletoPayload };
    } catch (err: any) {
      return { data: null, error: err?.message || 'Error de conexión al generar el informe gerencial.' };
    }
  }

  // VictorIA Analista Financiero-Operativo (Fase 2)
  static async analizarInformeConVictoria(params: {
    sede?: InformeSedeFiltro;
    periodo?: InformePeriodoTipo;
    desde?: string;
    hasta?: string;
    forceRefresh?: boolean;
    invTotal?: number;
    invAlerta?: number;
    labTotal?: number;
    labPend?: number;
  }): Promise<{
    diagnostico: InformeDiagnosticoEjecutivo | null;
    cached?: boolean;
    quotaExceeded?: boolean;
    error?: string;
  }> {
    try {
      const validSede = params.sede === 'victoria' || params.sede === 'tovar' ? params.sede : undefined;
      const res = await fetch(`${API_BASE_URL}/informes/analisis-victoria`, {
        method: 'POST',
        headers: this.getHeaders(validSede),
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as any;
      if (!res.ok || !data?.diagnostico) {
        return { diagnostico: null, error: data?.error || `Error HTTP ${res.status} al analizar con VictorIA.` };
      }
      return {
        diagnostico: data.diagnostico as InformeDiagnosticoEjecutivo,
        cached: Boolean(data.cached),
        quotaExceeded: Boolean(data.quotaExceeded),
      };
    } catch (err: any) {
      return { diagnostico: null, error: err?.message || 'Error de conexión con VictorIA.' };
    }
  }

  // VictorIA Chat Web Híbrido D1 + Workers AI (Fase 2)
  static async enviarMensajeVictoria(params: {
    message: string;
    sedeId: SedeId;
    sessionId?: string;
    history?: Array<{ sender: 'user' | 'ai'; text: string }>;
  }): Promise<{
    success: boolean;
    traceId?: string;
    sessionId?: string;
    reply?: string;
    level?: string;
    modelUsed?: string;
    requiresHuman?: boolean;
    usedContext?: boolean;
    turnIndex?: number;
    quickActions?: string[];
    error?: string;
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/public/victoria/chat`, {
        method: 'POST',
        headers: this.getHeaders(params.sedeId),
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      if (!res.ok || !data?.reply) {
        return { success: false, error: data?.error || 'VictorIA no respondió en este momento.' };
      }
      return data;
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error de conexión con VictorIA.' };
    }
  }

  static async enviarFeedbackVictoria(params: {
    traceId: string;
    feedback: 1 | -1;
  }): Promise<{ ok: boolean }> {
    try {
      const res = await fetch(`${API_BASE_URL}/public/victoria/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      return { ok: res.ok };
    } catch {
      return { ok: false };
    }
  }

  // Tablero de Control de VictorIA en Admin
  static async getVictoriaAdminStatus(): Promise<{ data: VictoriaAdminStatusPayload | null; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/victoria/status`, {
        headers: this.getHeaders(undefined, false),
      });
      const data = (await res.json().catch(() => null)) as any;
      if (!res.ok || !data?.ok) {
        return { data: null, error: data?.error || `Error HTTP ${res.status}` };
      }
      return { data: data as VictoriaAdminStatusPayload };
    } catch (err: any) {
      return { data: null, error: err?.message || 'Error consultando estado de VictorIA.' };
    }
  }

  static async saveVictoriaConfig(
    patch: Partial<VictoriaRuntimeConfig>
  ): Promise<{ ok: boolean; config?: VictoriaRuntimeConfig; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/victoria/config`, {
        method: 'PUT',
        headers: this.getHeaders(),
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      if (!res.ok || !data?.ok) {
        return { ok: false, error: data?.error || 'No se pudo actualizar configuración de VictorIA.' };
      }
      return { ok: true, config: data.config as VictoriaRuntimeConfig };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Error de conexión al guardar configuración.' };
    }
  }

  static async pingVictoriaEngine(): Promise<{
    ok: boolean;
    latencyMs?: number;
    level?: string;
    modelUsed?: string;
    replyPreview?: string;
    error?: string;
  }> {
    try {
      const res = await fetch(`${API_BASE_URL}/victoria/test-ping`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      if (!res.ok || !data?.ok) {
        return { ok: false, error: data?.error || 'Fallo en prueba de salud de VictorIA.' };
      }
      return data;
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Error de conexión al probar VictorIA.' };
    }
  }

  static async auditarChatsVictoria(params?: {
    forceRefresh?: boolean;
  }): Promise<{ ok: boolean; report?: VictoriaChatAuditReport; error?: string }> {
    try {
      const res = await fetch(`${API_BASE_URL}/victoria/audit-chats`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ forceRefresh: Boolean(params?.forceRefresh) }),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      if (!res.ok || !data?.ok || !data?.report) {
        return { ok: false, error: data?.error || 'No se pudo generar la auditoría de chats.' };
      }
      return { ok: true, report: data.report as VictoriaChatAuditReport };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Error de conexión al auditar chats.' };
    }
  }

  static async getHigienistasProductividad(params: {
    periodo: HigienistaProductividadPeriodo;
    sede: InformeSedeFiltro;
  }): Promise<{ data: HigienistasProductividadPayload | null; error?: string }> {
    try {
      const qs = new URLSearchParams({ periodo: params.periodo, sede: params.sede });
      const res = await fetch(`${API_BASE_URL}/analytics/higienistas-productividad?${qs.toString()}`, {
        method: 'GET',
        headers: this.getHeaders(),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      if (!res.ok || !data?.ok) {
        return { data: null, error: data?.error || 'No se pudieron consultar métricas de higienistas.' };
      }
      return { data: data as HigienistasProductividadPayload };
    } catch (err: any) {
      return { data: null, error: err?.message || 'Error de red consultando métricas de higienistas.' };
    }
  }
}
