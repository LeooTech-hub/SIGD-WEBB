import { describe, expect, it } from 'vitest';
import {
  calcularPasoEstado,
  calcularPorcentajeAvanceEstado,
} from '../../../src/components/tramite/ConsultaExpedientePublico';

describe('progreso público de RutaDoc', () => {
  it.each([
    ['RECEPCIONADO', 0, 25],
    ['EN_CALIFICACION', 1, 40],
    ['DERIVADO', 1, 55],
    ['EN_REVISION', 1, 75],
    ['OBSERVADO', 1, 45],
    ['SUBSANADO', 1, 65],
    ['EN_FIRMA', 2, 90],
    ['RESUELTO', 3, 100],
    ['ARCHIVADO', 3, 100],
  ])('muestra %s en la etapa correcta y con avance %i%%', (estado, etapa, avance) => {
    expect(calcularPasoEstado(estado)).toBe(etapa);
    expect(calcularPorcentajeAvanceEstado(estado)).toBe(avance);
  });

  it('no marca al 100% un estado desconocido', () => {
    expect(calcularPorcentajeAvanceEstado('ESTADO_NUEVO')).toBe(0);
  });
});
