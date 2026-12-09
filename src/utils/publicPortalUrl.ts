import { SedeId } from '../types/clinical';

export const DEFAULT_PUBLIC_PORTAL_URL = 'https://citas.odontosaludlv.com';
export const DEFAULT_LANDING_URL = 'https://odontosaludlv.com';

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i;
const PRIVATE_IPV4_RE =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/;
const LANDING_HOSTS_RE =
  /^(www\.)?odontosaludlv\.com$|^(www\.)?odontosaludlavictoria\.com(\.ve)?$|^[a-z0-9-]+\.odontosalud-landing\.pages\.dev$/i;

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

export function getPublicPortalBaseUrl(useCurrentOrigin = false): string {
  const configured = (import.meta.env?.VITE_PUBLIC_PORTAL_URL || '').trim().replace(/\/+$/, '');
  if (typeof window === 'undefined') {
    return configured || DEFAULT_PUBLIC_PORTAL_URL;
  }

  const origin = (window.location.origin || '').replace(/\/+$/, '');
  if (useCurrentOrigin && origin) {
    return origin;
  }

  if (!isLocalOrLanHost(window.location.hostname) && !isLandingHost(window.location.hostname) && origin.startsWith('https://')) {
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
    return buildPublicBookingUrl({ ...options, useCurrentOrigin: true });
  }
  return buildPublicBookingUrl({ ...options, src: options.src || 'landing' });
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
