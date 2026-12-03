import express from 'express';
import type { ErrorRequestHandler } from 'express';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import { ConsultaPublicaService } from '../../../../src/domains/tramicore/consultaPublica.service.js';

const codigo = 'CARGO-ABCDEF12';
const huella = '0123456789abcdef';
const cut = 'EXP-2026-000003';
afterEach(() => vi.restoreAllMocks());

function preparar() {
  const query = vi.fn();
  const pool = { query } as unknown as Pool;
  const app = express();
  app.use('/api/v1', crearRouterTramites(pool));
  const errores: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error.status ?? 422).json({ message: error.message });
  };
  app.use(errores);
  return { app, query };
}

describe('Resolución pública del QR del cargo digital', () => {
  it('valida el cargo y huella sin sesión y devuelve únicamente el CUT', async () => {
    const { app, query } = preparar();
    query.mockResolvedValue({ rows: [{ cut }] });
    const respuesta = await request(app).get(`/api/v1/tramites/consulta-publica/${codigo}?h=${huella}`);
    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({ cut });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('left(c.hash_sha256, 16) = $2'), [codigo, huella]);
    expect(query.mock.calls[0][0]).toContain("e.estado <> 'ANULADO'");
    expect(query.mock.calls[0][0]).toContain("COALESCE(r.estado_nuevo, '') <> 'ANULADO'");
  });

  it.each([
    `${codigo}`, `${codigo}?h=invalida`, `CARGO-123?h=${huella}`,
    `${codigo}?h=${huella}&h=${huella}`, `CARGO-ABCDEF12%27?h=${huella}`,
  ])('rechaza referencias malformadas antes de consultar PostgreSQL: %s', async (ruta) => {
    const { app, query } = preparar();
    expect((await request(app).get('/api/v1/tramites/consulta-publica/' + ruta)).status).toBe(422);
    expect(query).not.toHaveBeenCalled();
  });

  it('responde 404 para cargo ausente, huella incorrecta o expediente anulado', async () => {
    const { app, query } = preparar();
    query.mockResolvedValue({ rows: [] });
    expect((await request(app).get(`/api/v1/tramites/consulta-publica/${codigo}?h=${huella}`)).status).toBe(404);
  });

  it('conserva la consulta por CUT en el mismo endpoint y su DTO público', async () => {
    const { app, query } = preparar();
    const consulta = vi.spyOn(ConsultaPublicaService.prototype, 'consultarPorCut').mockResolvedValue({
      cut, administrado: { nombreEnmascarado: 'A***', documentoEnmascarado: '12***678' },
    } as Awaited<ReturnType<ConsultaPublicaService['consultarPorCut']>>);
    const respuesta = await request(app).get('/api/v1/tramites/consulta-publica/' + cut);
    expect(respuesta.status).toBe(200);
    expect(respuesta.body).toEqual({ cut, administrado: { nombreEnmascarado: 'A***', documentoEnmascarado: '12***678' } });
    expect(consulta).toHaveBeenCalledWith({ cut });
    expect(query).not.toHaveBeenCalled();
  });

  it('propaga un fallo de base de datos, sin convertirlo en un cargo válido', async () => {
    const { app, query } = preparar();
    query.mockRejectedValue(new Error('base temporalmente no disponible'));
    const respuesta = await request(app).get(`/api/v1/tramites/consulta-publica/${codigo}?h=${huella}`);
    expect(respuesta.status).not.toBe(200);
    expect(respuesta.body.cut).toBeUndefined();
  });
});
