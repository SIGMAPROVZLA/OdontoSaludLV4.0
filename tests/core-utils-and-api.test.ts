import { describe, expect, it } from 'vitest';
import {
  formatearFechaLegibleIso,
  getFechaHoyVenezuelaIso,
  normalizarFechaCitaIso,
  normalizarFechaInput,
} from '../src/utils/dateNormalization';
import { parseBankReceiptText } from '../src/utils/bankOcrScanner';
import { computeSha256Hex, generateForensicSeal } from '../src/utils/forensicHash';
import { validateNuevoPacienteForm } from '../src/utils/bookingValidation';
import { resolveGoogleMapsEmbedUrl } from '../src/utils/publicPortalUrl';
import { buildPdfFromJpeg } from '../src/utils/pdfFromJpeg';
import app, { type Bindings } from '../src/server/index';

describe('dateNormalization', () => {
  it('convierte DD/MM/YYYY y YYYY/M/D a formato ISO YYYY-MM-DD', () => {
    expect(normalizarFechaInput('5/3/2026')).toBe('2026-03-05');
    expect(normalizarFechaInput('19-11-2026')).toBe('2026-11-19');
    expect(normalizarFechaInput('2026/4/9')).toBe('2026-04-09');
  });

  it('preserva fechas ISO válidas y maneja vacío', () => {
    expect(normalizarFechaInput('2026-11-22')).toBe('2026-11-22');
    expect(normalizarFechaInput('')).toBe('');
    expect(normalizarFechaInput(undefined)).toBe('');
  });

  it('calcula fecha Venezuela UTC-04:00 sin salto prematuro tras 8:00 PM', () => {
    // 2026-12-10 01:00:00Z = 2026-12-09 21:00:00 hora Venezuela
    const utcLateNight = new Date('2026-12-10T01:00:00.000Z');
    expect(getFechaHoyVenezuelaIso(utcLateNight)).toBe('2026-12-09');
  });

  it('normaliza fechas de cita en texto ("LUN 14 Oct") y formatea ISO legible', () => {
    const refNow = new Date('2026-10-10T15:00:00.000Z');
    expect(normalizarFechaCitaIso('LUN 14 Oct', refNow)).toBe('2026-10-14');
    expect(normalizarFechaCitaIso('2026-12-09', refNow)).toBe('2026-12-09');
    expect(formatearFechaLegibleIso('2026-12-09')).toBe('MIÉ 9 Dic');
  });
});

describe('bankOcrScanner (Bloque B P0)', () => {
  it('no inventa referencia falsa 984210 cuando no hay texto reconocible', () => {
    const emptyRes = parseBankReceiptText('');
    expect(emptyRes.referencia).toBeNull();
    expect(emptyRes.monto).toBeNull();
    expect(emptyRes.banco).toBeNull();
    expect(emptyRes.confianza).toBe('baja');
  });

  it('extrae referencia, monto y banco desde texto bancario venezolano válido', () => {
    const res = parseBankReceiptText('Pago Móvil BDV Ref: 45120987 Monto: Bs. 1.250,50', 25, 50);
    expect(res.referencia).toBe('45120987');
    expect(res.monto).toBe(1250.5);
    expect(res.moneda).toBe('BS');
    expect(res.banco).toBe('Banco de Venezuela');
    expect(res.coherenciaMonto).toBe(true);
    expect(res.confianza).toBe('alta');
  });

  it('normaliza errores OCR en referencia (O/I/S), descarta teléfonos 0414/0424 y marca incoherencia de monto', () => {
    const ocrConfused = parseBankReceiptText('Banesco Telf 04141234567 Ref: 8O42I5 Monto: Bs. 500,00', 50, 50);
    expect(ocrConfused.referencia).toBe('804215');
    expect(ocrConfused.banco).toBe('Banesco');
    expect(ocrConfused.coherenciaMonto).toBe(false);
    expect(ocrConfused.confianza).toBe('media');
  });
});

describe('forensicHash', () => {
  it('calcula SHA-256 hexadecimal de 64 caracteres de forma determinista', async () => {
    const h1 = await computeSha256Hex('ODONTOSALUD-TEST');
    const h2 = await computeSha256Hex('ODONTOSALUD-TEST');
    expect(h1).toHaveLength(64);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
  });

  it('genera sello forense con metadata y shortHash formateado', async () => {
    const seal = await generateForensicSeal('evolucion-clinica-1', {
      pacienteId: 'PAC-001',
      doctorNombre: 'Dra. María Domínguez',
      tipoDocumento: 'evolucion_clinica',
      timestampUtc: '2026-11-22T12:00:00.000Z',
    });

    expect(seal.sha256Hash).toHaveLength(64);
    expect(seal.shortHash).toContain('…');
    expect(seal.selladoUtc).toBe('2026-11-22T12:00:00.000Z');
    expect(seal.doctorFirmante).toBe('Dra. María Domínguez');
    expect(seal.payloadSizeBytes).toBeGreaterThan(0);
  });
});

describe('API Hono Edge (src/server/index.ts)', () => {
  it('responde HTML informativo en GET /', async () => {
    const res = await app.request('/');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('OdontoSaludLV 4.0');
  });

  it('inyecta cabeceras de SLA Anycast y respeta rate limit KV en /api/*', async () => {
    const mockEnv = {
      ENVIRONMENT: 'test',
      CACHE: {
        get: async () => '181',
        put: async () => undefined,
      },
    } as unknown as Bindings;

    const res = await app.request(
      '/api/citas',
      { method: 'POST', headers: { 'cf-connecting-ip': '10.0.0.1' } },
      mockEnv
    );

    expect(res.status).toBe(429);
    const json = (await res.json()) as { success: boolean; error: string };
    expect(json.success).toBe(false);
    expect(json.error).toContain('Rate Limit KV');
  });
});

describe('validateNuevoPacienteForm (#reserva)', () => {
  const baseValid = {
    cedulaTipo: 'V' as const,
    cedulaNumero: '16.762.319',
    nombres: 'María Alejandra Domínguez',
    sexo: 'Femenino',
    fechaNacimiento: '1990-05-14',
    telefono: '+58 412-8365687',
    email: 'maria@odontosalud.ve',
  };

  it('acepta un registro completo válido (con o sin email opcional)', () => {
    expect(validateNuevoPacienteForm(baseValid, '2026-12-10').isValid).toBe(true);
    expect(validateNuevoPacienteForm({ ...baseValid, email: '' }, '2026-12-10').isValid).toBe(true);
  });

  it('rechaza nombres incompletos, cédula inválida, fecha faltante/futura, teléfono corto y email inválido', () => {
    const res1 = validateNuevoPacienteForm({ ...baseValid, nombres: 'María' }, '2026-12-10');
    expect(res1.isValid).toBe(false);
    expect(res1.errors.nombres).toBeTruthy();

    const res2 = validateNuevoPacienteForm({ ...baseValid, cedulaNumero: '123' }, '2026-12-10');
    expect(res2.isValid).toBe(false);
    expect(res2.errors.cedula).toBeTruthy();

    const res3 = validateNuevoPacienteForm({ ...baseValid, fechaNacimiento: '' }, '2026-12-10');
    expect(res3.isValid).toBe(false);
    expect(res3.errors.fechaNacimiento).toBeTruthy();

    const res4 = validateNuevoPacienteForm({ ...baseValid, fechaNacimiento: '2027-01-01' }, '2026-12-10');
    expect(res4.isValid).toBe(false);
    expect(res4.errors.fechaNacimiento).toBeTruthy();

    const res5 = validateNuevoPacienteForm({ ...baseValid, telefono: '412123' }, '2026-12-10');
    expect(res5.isValid).toBe(false);
    expect(res5.errors.telefono).toBeTruthy();

    const res6 = validateNuevoPacienteForm({ ...baseValid, email: 'correo-malo' }, '2026-12-10');
    expect(res6.isValid).toBe(false);
    expect(res6.errors.email).toBeTruthy();
  });
});

describe('resolveGoogleMapsEmbedUrl', () => {
  it('resuelve shortlinks oficiales de #Data a su CID exacto de Google Business', () => {
    const vic = resolveGoogleMapsEmbedUrl({
      nombre: 'OdontoSalud La Victoria',
      direccion: 'CC Marquez del Toro',
      ciudad: 'La Victoria',
      estadoVzla: 'Estado Aragua',
      googleMapsUrl: 'https://maps.app.goo.gl/8UWpxQeaDif2vGGu5',
    });
    expect(vic).toBe('https://maps.google.com/maps?cid=6186258510291259307&hl=es&output=embed');

    const tov = resolveGoogleMapsEmbedUrl({
      nombre: 'OdontoSalud Colonia Tovar',
      direccion: 'CC San Martín de Tours',
      ciudad: 'Colonia Tovar',
      estadoVzla: 'Estado Aragua',
      googleMapsUrl: 'https://maps.app.goo.gl/nD8Q8uNAg2dx946s5',
    });
    expect(tov).toBe('https://maps.google.com/maps?cid=15520429294063616540&hl=es&output=embed');
  });

  it('extrae CID desde URL completa de Google Maps Place con FTID', () => {
    const url = resolveGoogleMapsEmbedUrl({
      nombre: 'OdontoSalud La Victoria',
      direccion: '',
      ciudad: 'La Victoria',
      estadoVzla: 'Aragua',
      googleMapsUrl:
        'https://www.google.com/maps/place/OdontoSalud+La+Victoria/@10.2270855,-67.3413977,917m/data=!3m5!1s0x8c2a9f77f5e375a9:0x55da0156c2a5cfab!8m2!3d10.2270802!4d-67.3388228',
    });
    expect(url).toBe('https://maps.google.com/maps?cid=6186258510291259307&hl=es&output=embed');
  });
});

describe('buildPdfFromJpeg', () => {
  it('genera un PDF válido con xref apuntando a cada objeto y el JPEG incrustado', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
    const pdf = buildPdfFromJpeg(jpeg, 600, 900);
    const text = new TextDecoder('latin1').decode(pdf);

    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/MediaBox [0 0 450 675]');
    expect(text).toContain('/Filter /DCTDecode /Length 9');

    const startxref = Number(text.match(/startxref\n(\d+)/)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const entries = text.slice(startxref).split('\n').slice(3, 8);
    entries.forEach((line, i) => {
      const off = Number(line.slice(0, 10));
      expect(text.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
  });
});
