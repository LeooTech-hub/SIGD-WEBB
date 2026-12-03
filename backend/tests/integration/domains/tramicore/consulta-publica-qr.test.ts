import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { crearRouterTramites } from '../../../../src/domains/tramicore/tramites.controller.js';
import { abrirPostgresCasilla, crearExpedienteCasilla } from '../../../helpers/casilla-fixtures.js';
import { crearPersonaPrueba } from '../../../helpers/fixtures.helper.js';

describe('QR del cargo con migraciones canónicas y PostgreSQL temporal', () => {
  let lab: Awaited<ReturnType<typeof abrirPostgresCasilla>>;
  let cut: string;
  let expedienteId: string;
  const codigo = 'CARGO-ABCDEF12';
  const huella = '0123456789abcdef';
  const app = express();

  beforeAll(async () => {
    lab = await abrirPostgresCasilla();
    const persona = await crearPersonaPrueba(lab.pool);
    const expediente = await crearExpedienteCasilla(lab.pool, persona.personaId);
    cut = expediente.cut;
    expedienteId = expediente.id;
    await lab.pool.query('INSERT INTO sigd_tra.tramite (expediente_id, asunto) VALUES ($1, $2)',
      [expedienteId, 'Expediente ficticio para QR público']);
    await lab.pool.query(
      `INSERT INTO sigd_tra.cargo_digital (expediente_id, codigo_cargo, hash_sha256, qr_contenido, emitido_en)
       VALUES ($1, $2, $3, $4, now())`,
      [expedienteId, codigo, huella.repeat(4), `SIGD://cargo/${codigo}?h=${huella}`],
    );
    app.use('/api/v1', crearRouterTramites(lab.pool));
  });
  afterAll(async () => { if (lab) await Promise.all([lab.pool.end(), lab.workerPool.end()]); });

  it('resuelve el cargo sin sesión y consulta solo el DTO público enmascarado', async () => {
    const resolver = await request(app).get(`/api/v1/tramites/consulta-publica/${codigo}?h=${huella}`);
    expect(resolver.status).toBe(200);
    expect(resolver.body).toEqual({ cut });
    const respuesta = await request(app).get(`/api/v1/tramites/consulta-publica/${cut}`);
    expect(respuesta.status).toBe(200);
    expect(respuesta.body.cut).toBe(cut);
    expect(respuesta.body.administrado.nombreEnmascarado).toContain('*');
    expect(respuesta.body.administrado.documentoEnmascarado).toContain('*');
    expect(respuesta.body).not.toHaveProperty('correo');
    expect(respuesta.body).not.toHaveProperty('hash_sha256');
    const incorrecto = await request(app).get(`/api/v1/tramites/consulta-publica/${codigo}?h=${'f'.repeat(16)}`);
    expect(incorrecto.status).toBe(404);
  });

  it('no resuelve el QR de un expediente anulado', async () => {
    await lab.pool.query("UPDATE sigd_tra.expediente SET estado='ANULADO' WHERE expediente_id=$1", [expedienteId]);
    expect((await request(app).get(`/api/v1/tramites/consulta-publica/${codigo}?h=${huella}`)).status).toBe(404);
  });
});
