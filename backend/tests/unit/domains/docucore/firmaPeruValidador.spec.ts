import { describe, expect, it } from 'vitest';
import { validarRespuestaFirmador, type RespuestaValidador } from '../../../../src/domains/docucore/firmaPeruWeb.router.js';

const DNI_DIRECTOR = '44627780';

function respuestaFirma(overrides: Partial<RespuestaValidador> = {}): RespuestaValidador {
  return {
    result: 'RESULTADO VÁLIDO',
    signatures: 1,
    validSignatures: 1,
    trustedSignatures: true,
    listSignatures: [{
      number: 1,
      signer: 'PORTUGAL VARGAS PAULO CESAR FIR 44627780 hard',
      status: 'VÁLIDO',
      format: 'PAdES_BASELINE_T',
      tsaDate: '21/08/2026 11:56:25-0500',
      subjectDN: 'CN=PORTUGAL VARGAS PAULO CESAR FIR 44627780 hard, SERIALNUMBER=PNOPE-44627780, C=PE',
    }],
    ...overrides,
  };
}

describe('respuesta oficial del Validador Firma Perú', () => {
  it('acepta una única firma PAdES confiable con DNI del director y sello TSA', () => {
    expect(validarRespuestaFirmador(respuestaFirma(), DNI_DIRECTOR)).toEqual({
      firmante: 'PORTUGAL VARGAS PAULO CESAR FIR 44627780 hard',
      fechaTsa: new Date('2026-08-21T16:56:25.000Z'),
    });
  });

  it('rechaza una firma válida emitida a otro DNI', () => {
    expect(() => validarRespuestaFirmador(respuestaFirma(), '12345678'))
      .toThrow(/no corresponde al DNI/);
  });

  it('rechaza el PDF si hay más de una firma, aunque el informe sea válido', () => {
    expect(() => validarRespuestaFirmador(respuestaFirma({ signatures: 2, validSignatures: 2 }), DNI_DIRECTOR))
      .toThrow(/exactamente una firma válida y confiable/);
  });

  it('rechaza documentos con confianza indeterminada', () => {
    expect(() => validarRespuestaFirmador(respuestaFirma({ trustedSignatures: false }), DNI_DIRECTOR))
      .toThrow(/exactamente una firma válida y confiable/);
  });
});
