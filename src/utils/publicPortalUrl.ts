import { SedeId, SedeInfo } from '../types/clinical';

export const DEFAULT_PUBLIC_PORTAL_URL = 'https://citas.odontosaludlv.com';
export const DEFAULT_APP_PORTAL_URL = 'https://app.odontosaludlv.com';
export const DEFAULT_LANDING_URL = 'https://odontosaludlv.com';

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i;
const PRIVATE_IPV4_RE =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/;
const LANDING_HOSTS_RE =
  /^(www\.)?odontosaludlv\.com$|^(www\.)?odontosaludlavictoria\.com(\.ve)?$|^[a-z0-9-]+\.odontosalud-landing\.pages\.dev$/i;
const CITAS_HOSTS_RE =
  /^citas\.odontosaludlv\.com$|^[a-z0-9-]+\.odontosalud-citas\.pages\.dev$/i;
const APP_HOSTS_RE =
  /^app\.odontosaludlv\.com$|^[a-z0-9-]+\.odontosalud-app\.pages\.dev$/i;

export function isLocalOrLanHost(hostname?: string): boolean {
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).trim();
  if (!host) return true;
  return LOCAL_HOST_RE.test(host) || PRIVATE_IPV4_RE.test(host);
}

export function isLandingHost(hostname?: string): boolean {
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).trim();
  if (!host) return false;
  return LANDING_HOSTS_RE.test(host);
}

export function isCitasHost(hostname?: string): boolean {
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).trim();
  if (!host) return false;
  return CITAS_HOSTS_RE.test(host);
}

export function isAppHost(hostname?: string): boolean {
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).trim();
  if (!host) return false;
  return APP_HOSTS_RE.test(host);
}

export function getPublicPortalBaseUrl(useCurrentOrigin = false): string {
  const configured = (import.meta.env?.VITE_PUBLIC_PORTAL_URL || '').trim().replace(/\/+$/, '');
  if (typeof window === 'undefined') {
    return configured || DEFAULT_PUBLIC_PORTAL_URL;
  }

  const origin = (window.location.origin || '').replace(/\/+$/, '');
  if ((useCurrentOrigin || isLocalOrLanHost(window.location.hostname)) && origin) {
    return origin;
  }

  if (isCitasHost(window.location.hostname) && origin.startsWith('https://')) {
    return origin;
  }

  return configured || DEFAULT_PUBLIC_PORTAL_URL;
}

export interface BuildPublicBookingUrlOptions {
  sede?: SedeId | 'todas';
  trat?: string;
  doc?: string;
  src?: 'wa' | 'qr' | 'landing' | string;
  useCurrentOrigin?: boolean;
}

export function buildPublicBookingUrl(options: BuildPublicBookingUrlOptions = {}): string {
  const base = getPublicPortalBaseUrl(options.useCurrentOrigin);
  const params = new URLSearchParams();
  if (options.sede && options.sede !== 'todas') {
    params.set('sede', options.sede);
  }
  if (options.trat && options.trat.trim()) {
    params.set('trat', options.trat.trim());
  }
  if (options.doc && options.doc.trim()) {
    params.set('doc', options.doc.trim());
  }
  if (options.src && options.src.trim()) {
    params.set('src', options.src.trim());
  }
  const query = params.toString();
  return `${base}/#reserva${query ? `?${query}` : ''}`;
}

export function buildLandingBookingHref(options: BuildPublicBookingUrlOptions = {}): string {
  if (typeof window !== 'undefined' && isLocalOrLanHost(window.location.hostname)) {
    return buildPublicBookingUrl({ ...options, src: options.src || 'landing', useCurrentOrigin: true });
  }
  return buildPublicBookingUrl({ ...options, src: options.src || 'landing' });
}

export function buildAppLoginHref(): string {
  const configured = (import.meta.env?.VITE_APP_PORTAL_URL || '').trim().replace(/\/+$/, '');
  const baseApp = configured || DEFAULT_APP_PORTAL_URL;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (isLocalOrLanHost(host) || isAppHost(host)) {
      return `${window.location.origin}/#login`;
    }
  }
  return `${baseApp}/#login`;
}

export function buildLandingReturnHref(): string {
  const configured = (import.meta.env?.VITE_LANDING_URL || '').trim().replace(/\/+$/, '');
  const baseLanding = configured || DEFAULT_LANDING_URL;
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (isLocalOrLanHost(host) || isAppHost(host) || isLandingHost(host)) {
      return `${window.location.origin}/#landing`;
    }
  }
  return baseLanding;
}

export function resolveGoogleMapsExternalUrl(
  sede: Pick<SedeInfo, 'nombre' | 'direccion' | 'ciudad' | 'estadoVzla' | 'googleMapsUrl'>
): string {
  const custom = (sede.googleMapsUrl || '').trim();
  if (/^https?:\/\//i.test(custom)) {
    return custom;
  }
  const query = [sede.nombre, sede.direccion, sede.ciudad, sede.estadoVzla]
    .filter(Boolean)
    .join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

const KNOWN_MAPS_SHORTLINK_CIDS: Record<string, string> = {
  '8UWpxQeaDif2vGGu5': '6186258510291259307', // OdontoSalud La Victoria
  'nD8Q8uNAg2dx946s5': '15520429294063616540', // OdontoSalud La Victoria (Sede Colonia Tovar)
};

export function resolveGoogleMapsEmbedUrl(
  sede: Pick<SedeInfo, 'nombre' | 'direccion' | 'ciudad' | 'estadoVzla' | 'googleMapsUrl'>
): string {
  const rawUrl = (sede.googleMapsUrl || '').trim();
  if (rawUrl && (/output=embed/i.test(rawUrl) || /\/maps\/embed/i.test(rawUrl))) {
    return rawUrl;
  }

  // 1. Si es un enlace completo de Google Maps Place con FTID (0x...:0x...), extraer CID exacto de Google Business
  const ftidMatch = rawUrl.match(/0x[0-9a-fA-F]+:0x([0-9a-fA-F]+)/);
  if (ftidMatch?.[1]) {
    try {
      const cid = BigInt(`0x${ftidMatch[1]}`).toString();
      return `https://maps.google.com/maps?cid=${cid}&hl=es&output=embed`;
    } catch (_) {
      // continuar con otros métodos
    }
  }

  // 2. Si es un shortlink conocido de #Data (maps.app.goo.gl/...), resolver directamente a su ficha Google Business (CID)
  for (const [shortCode, cid] of Object.entries(KNOWN_MAPS_SHORTLINK_CIDS)) {
    if (rawUrl.includes(shortCode)) {
      return `https://maps.google.com/maps?cid=${cid}&hl=es&output=embed`;
    }
  }

  // 3. Extraer coordenadas exactas del PIN (!3dLAT!4dLNG) o cámara (@lat,lng / q=lat,lng)
  const pinMatch = rawUrl.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/);
  if (pinMatch?.[1] && pinMatch?.[2]) {
    const coords = `${pinMatch[1]},${pinMatch[2]}`;
    const label = (sede.nombre || '').trim();
    return label
      ? `https://maps.google.com/maps?q=${encodeURIComponent(label)}&ll=${encodeURIComponent(coords)}&z=17&hl=es&output=embed`
      : `https://maps.google.com/maps?q=${encodeURIComponent(coords)}&hl=es&z=17&output=embed`;
  }

  const coordsMatch = rawUrl.match(/(?:@|[?&]q=)(-?\d{1,3}\.\d+,\s*-?\d{1,3}\.\d+)/);
  if (coordsMatch?.[1]) {
    const coords = coordsMatch[1].replace(/\s+/g, '');
    return `https://maps.google.com/maps?q=${encodeURIComponent(coords)}&hl=es&z=17&output=embed`;
  }

  // 4. Fallback por dirección explícita en Data (si es un shortlink desconocido sin coordenadas ni CID)
  const direccionQuery = [sede.direccion, sede.ciudad, sede.estadoVzla]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(', ');

  if (direccionQuery) {
    return `https://maps.google.com/maps?q=${encodeURIComponent(direccionQuery)}&hl=es&z=16&output=embed`;
  }

  return `https://maps.google.com/maps?q=${encodeURIComponent('OdontoSalud La Victoria')}&hl=es&z=16&output=embed`;
}

export interface BookingDeepLinkParams {
  sede?: SedeId;
  trat?: string;
  doc?: string;
  src?: string;
}

export function parseBookingDeepLink(): BookingDeepLinkParams {
  if (typeof window === 'undefined') return {};
  const hashQuery = window.location.hash.includes('?') ? window.location.hash.split('?')[1] : '';
  const hashParams = new URLSearchParams(hashQuery);
  const searchParams = new URLSearchParams(window.location.search);

  const rawSede = (hashParams.get('sede') || searchParams.get('sede') || '').toLowerCase().trim();
  const rawTrat = (hashParams.get('trat') || searchParams.get('trat') || '').trim();
  const rawDoc = (hashParams.get('doc') || searchParams.get('doc') || '').trim();
  const rawSrc = (hashParams.get('src') || searchParams.get('src') || '').trim();

  return {
    sede: rawSede === 'victoria' || rawSede === 'tovar' ? rawSede : undefined,
    trat: rawTrat || undefined,
    doc: rawDoc || undefined,
    src: rawSrc || undefined,
  };
}
