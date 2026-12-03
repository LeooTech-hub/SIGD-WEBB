import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';

describe('GET /tramites/tupa', () => {
  it('oculta importes ambiguos hasta confirmación institucional', async () => {
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [
          { codigo: 'ACA-39', monto_soles: '10.50', derecho_pago_texto: 'S/. 10.50; S/. 10.00 por hoja' },
          { codigo: 'BIE-14', monto_soles: null, derecho_pago_texto: 'S/. 50.00 · S/. 55.00' },
          { codigo: 'ACA-01', monto_soles: '4.00', derecho_pago_texto: 'S/. 4.00' },
        ],
      }),
    };
    const app = express();
    app.use('/api/v1', crearRouterTramites(pool as unknown as Pool));

    const respuesta = await request(app).get('/api/v1/tramites/tupa').expect(200);

    expect(respuesta.body).toEqual([
      {
        codigo: 'ACA-39',
        monto_soles: null,
        derecho_pago_texto: 'Importe en revisión institucional. No efectuar pagos hasta su confirmación.',
      },
      {
        codigo: 'BIE-14',
        monto_soles: null,
        derecho_pago_texto: 'Importe en revisión institucional. No efectuar pagos hasta su confirmación.',
      },
      { codigo: 'ACA-01', monto_soles: '4.00', derecho_pago_texto: 'S/. 4.00' },
    ]);
  });
});
