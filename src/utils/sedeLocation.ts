import { SedeId } from '../types/clinical';

export type UbicacionMetodo = 'gps' | 'wifi_ip' | 'manual';

export interface SedeDetectionResult {
  sedeId: SedeId;
  metodo: UbicacionMetodo;
  etiqueta: string;
}

const SEDES_COORDS: Record<SedeId, { lat: number; lng: number; nombre: string }> = {
  victoria: { lat: 10.2272, lng: -67.3333, nombre: 'La Victoria' },
  tovar: { lat: 10.4063, lng: -67.2869, nombre: 'Colonia Tovar' },
};

function squaredDist(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = lat1 - lat2;
  const dLng = lng1 - lng2;
  return dLat * dLat + dLng * dLng;
}

/**
 * Detección silenciosa de sede (La Victoria vs Colonia Tovar) mediante GPS
 * de baja latencia o triangulación WiFi/IP sin bloquear la interfaz.
 */
export async function detectSedeSilenciosa(fallbackSede: SedeId = 'victoria'): Promise<SedeDetectionResult> {
  if (typeof window !== 'undefined' && 'geolocation' in navigator) {
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          timeout: 2200,
          maximumAge: 300_000,
        });
      });

      const { latitude, longitude } = pos.coords;
      const distVictoria = squaredDist(latitude, longitude, SEDES_COORDS.victoria.lat, SEDES_COORDS.victoria.lng);
      const distTovar = squaredDist(latitude, longitude, SEDES_COORDS.tovar.lat, SEDES_COORDS.tovar.lng);
      const nearest: SedeId = distTovar < distVictoria ? 'tovar' : 'victoria';

      return {
        sedeId: nearest,
        metodo: 'gps',
        etiqueta: `GPS (${SEDES_COORDS[nearest].nombre})`,
      };
    } catch {
      // Fallback silencioso a triangulación WiFi/IP / Edge
    }
  }

  // Triangulación ligera por endpoint Edge (cf.city / IP) si está disponible
  try {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 1800);
    const res = await fetch('/api/public/sede-ubicacion', { signal: controller.signal });
    globalThis.clearTimeout(timer);
    if (res.ok) {
      const data: any = await res.json();
      if (data?.sedeId === 'victoria' || data?.sedeId === 'tovar') {
        return {
          sedeId: data.sedeId,
          metodo: 'wifi_ip',
          etiqueta: `WiFi/IP (${SEDES_COORDS[data.sedeId as SedeId].nombre})`,
        };
      }
    }
  } catch {
    // Fallback silencioso
  }

  return {
    sedeId: fallbackSede,
    metodo: 'wifi_ip',
    etiqueta: `Red Local (${SEDES_COORDS[fallbackSede].nombre})`,
  };
}
