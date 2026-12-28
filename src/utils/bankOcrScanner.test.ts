import { describe, expect, it } from 'vitest';
import { parseBankReceiptText } from './bankOcrScanner';

describe('parseBankReceiptText', () => {
  it('extrae monto en bolívares formato venezolano (1.250,50) y referencia', () => {
    const res = parseBankReceiptText(
      'Banco de Venezuela Pago Móvil\nReferencia: 00482917\nMonto: Bs. 1.250,50\nFecha: 28/12/2026',
      25,
      50
    );
    expect(res.referencia).toBe('00482917');
    expect(res.moneda).toBe('BS');
    expect(res.monto).toBe(1250.5);
    expect(res.banco).toBe('Banco de Venezuela');
  });

  it('extrae monto en bolívares con punto decimal (1250.50) sin multiplicarlo por 100', () => {
    const res = parseBankReceiptText(
      'Banesco Pago Móvil\nRef: 99123456\nMonto: Bs 1250.50',
      25,
      50
    );
    expect(res.referencia).toBe('99123456');
    expect(res.moneda).toBe('BS');
    expect(res.monto).toBe(1250.5);
  });

  it('extrae monto en USD con decimales', () => {
    const res = parseBankReceiptText(
      'Zelle Transfer Confirmation\nControl: 77441122\nMonto: $45.50',
      45.5,
      50
    );
    expect(res.moneda).toBe('USD');
    expect(res.monto).toBe(45.5);
    expect(res.referencia).toBe('77441122');
  });
});
