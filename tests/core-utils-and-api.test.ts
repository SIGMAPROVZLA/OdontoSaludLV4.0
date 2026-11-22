import { describe, expect, it } from 'vitest';
import { normalizarFechaInput } from '../src/utils/dateNormalization';
import { computeSha256Hex, generateForensicSeal } from '../src/utils/forensicHash';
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
