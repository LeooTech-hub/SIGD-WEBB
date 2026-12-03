import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import request from 'supertest';
import { crearDespachadorPorDefecto } from '../../../../src/audit/despachador-notificaciones.js';
import { OutboxWorker } from '../../../../src/audit/outbox-worker.js';
import { insertarEvento } from '../../../../src/audit/evento-outbox.repository.js';
import { obtenerConfiguracionS3 } from '../../../../src/config/s3.config.js';
import { generarUrlPresigned } from '../../../../src/core/storage/s3-storage.service.js';
import { construirApp } from '../../../../src/create-app.js';
import { atenderExpediente, registrarActuacion } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { crearContexto, runWithContext } from '../../../../src/shared/request-context/request-context.js';
import {
  abrirPostgresCasilla, crearCiudadanoCasilla, crearExpedienteCasilla,
  encolarActoCasilla, iniciarS3Casilla, prepararActoCasilla,
} from '../../../helpers/casilla-fixtures.js';

process.env.AUTH_JWT_SECRET ??= 'test-only-jwt-secret-for-postgres-integration';

async function leerHastaHeartbeat(respuesta: Response) {
  const reader = respuesta.body?.getReader();
  if (!reader) throw new Error('El stream no devolvió un cuerpo.');
  const decoder = new TextDecoder();
  let trama = '';
  try {
    while (!trama.includes(':heartbeat')) {
      const { done, value } = await reader.read();
      if (done) throw new Error('Se cerró SSE antes del heartbeat.');
      trama += decoder.decode(value, { stream: true });
    }
    return trama;
  } finally {
    await reader.cancel();
  }
}

describe('Casilla con PostgreSQL 18 temporal', () => {
  let pool: Pool;
  let workerPool: Pool;
  let ciudadano: Awaited<ReturnType<typeof crearCiudadanoCasilla>>;
  let otro: typeof ciudadano;
  let notificacionId: string;
  let accessToken: string;
  let otroToken: string;

  beforeAll(async () => {
    ({ pool, workerPool } = await abrirPostgresCasilla());
    ciudadano = await crearCiudadanoCasilla(pool, 'alfa');
    otro = await crearCiudadanoCasilla(pool, 'beta');
    const app = construirApp(pool);
    async function login(cuenta: typeof ciudadano): Promise<string> {
      const respuesta = await request(app).post('/api/v1/auth/login')
        .send({ identificador: cuenta.usuario, password: cuenta.password });
      expect(respuesta.status).toBe(200);
      expect(typeof respuesta.body.accessToken).toBe('string');
      return respuesta.body.accessToken;
    }
    accessToken = await login(ciudadano);
    otroToken = await login(otro);
    const notificacion = await pool.query<{ id: string }>(
      `INSERT INTO sigd_auth.notificacion_casilla (usuario_id, asunto, tipo_acto, estado)
       VALUES ($1, 'Aviso de prueba', 'RESOLUCION', 'NO_LEIDO') RETURNING id`, [ciudadano.id],
    );
    notificacionId = notificacion.rows[0].id;
  });

  afterAll(async () => { await Promise.all([workerPool?.end(), pool?.end()]); });

  it('conserva un único acuse bajo dos solicitudes concurrentes y no fabrica metadatos', async () => {
    const app = construirApp(pool);
    const endpoint = `/api/v1/casilla/notificaciones/${notificacionId}/acuse`;
    const leer = () => request(app).patch(`/api/v1/casilla/notificaciones/${notificacionId}/lectura`)
      .set('Authorization', `Bearer ${accessToken}`);
    const [lectura, lecturaConcurrente] = await Promise.all([leer(), leer()]);
    expect(lectura.status).toBe(200);
    expect(lecturaConcurrente.status).toBe(200);
    expect(lecturaConcurrente.body.leidoEn).toBe(lectura.body.leidoEn);
    expect(lectura.body.id).toBe(notificacionId);
    expect(lectura.body.estado).toBe('LEIDO');
    expect(lectura.body.actoAdministrativo.tipoActo).toBe('RESOLUCION');

    const respuestas = await Promise.all([
      request(app).post(endpoint).set('Authorization', `Bearer ${accessToken}`).send({ confirmacionAdministrado: true }),
      request(app).post(endpoint).set('Authorization', `Bearer ${accessToken}`).send({ confirmacionAdministrado: true }),
    ]);
    expect(respuestas.map((respuesta) => respuesta.status).sort()).toEqual([200, 201]);
    expect(respuestas[0].body.data.idAcuse).toBe(respuestas[1].body.data.idAcuse);
    expect(respuestas[0].body.data.hashSha256Acuse).toBe(respuestas[1].body.data.hashSha256Acuse);
    expect(respuestas[0].body.data.timestampGeneracionIso).toBe(respuestas[1].body.data.timestampGeneracionIso);
    expect(respuestas[0].body.data.cvdAcuse).toBe('');
    expect(respuestas[0].body.data.destinatario.numeroDocumento).toBe('No registrado');
    const repetido = await request(app).post(endpoint).set('Authorization', `Bearer ${accessToken}`);
    expect(repetido.status).toBe(200);
    expect(repetido.body.data).toEqual(respuestas[0].body.data);
    const fila = await pool.query<{ id_acuse: string; acuse_hash_sha256: string }>(
      'SELECT id_acuse, acuse_hash_sha256 FROM sigd_auth.notificacion_casilla WHERE id=$1', [notificacionId],
    );
    expect(fila.rows[0].id_acuse).toBe(respuestas[0].body.data.idAcuse);
    expect(fila.rows[0].acuse_hash_sha256).toBe(respuestas[0].body.data.hashSha256Acuse);

    const lecturaPosterior = await request(app).patch(`/api/v1/casilla/notificaciones/${notificacionId}/lectura`)
      .set('Authorization', `Bearer ${accessToken}`);
    expect(lecturaPosterior.status).toBe(200);
    expect(lecturaPosterior.body.estado).toBe('NOTIFICADO');
    expect(lecturaPosterior.body.leidoEn).toBe(lectura.body.leidoEn);

    const bandeja = await request(app).get('/api/v1/casilla/notificaciones')
      .query({ tipo: 'RESOLUCION', estado: 'NOTIFICADO' }).set('Authorization', `Bearer ${accessToken}`);
    expect(bandeja.status).toBe(200);
    expect(bandeja.body.notificaciones.map((item: { id: string }) => item.id)).toContain(notificacionId);
    expect(bandeja.body.notificaciones[0].numeroNotificacion).toBe(notificacionId);

    const otroTipo = await request(app).get('/api/v1/casilla/notificaciones')
      .query({ tipo: 'OTRO' }).set('Authorization', `Bearer ${accessToken}`);
    expect(otroTipo.status).toBe(200);
    expect(otroTipo.body.notificaciones.map((item: { id: string }) => item.id)).not.toContain(notificacionId);

    const ajeno = `Bearer ${otroToken}`;
    expect((await request(app).get(`/api/v1/casilla/notificaciones/${notificacionId}`)
      .set('Authorization', ajeno)).status).toBe(404);
    expect((await request(app).get(`${endpoint}/descargar`).set('Authorization', ajeno)).status).toBe(404);
    const contadorAjeno = await request(app).get('/api/v1/casilla/estadisticas').set('Authorization', ajeno);
    expect(contadorAjeno.status).toBe(200);
    expect(contadorAjeno.body.total).toBe(0);
  });

  it('revierte un depósito fallido y registra una sola entrega al reintentar el evento de RutaDoc', async () => {
    const area = randomUUID();
    await pool.query("INSERT INTO sigd_org.area (area_id, codigo, nombre) VALUES ($1, $2, 'Area QA')",
      [area, `QA-${area.slice(0, 8)}`]);
    const expediente = await crearExpedienteCasilla(pool, ciudadano.personaId, area);
    // Evidencia ficticia solo en esta base aislada: valida depósito, no una firma criptográfica real.
    const hashFirmado = createHash('sha256').update(`Resolución QA ${expediente.id}`).digest('hex');
    const bucketFirmado = 'qa-firma-aislada';
    const keyFirmado = `resoluciones/${expediente.id}.pdf`;
    const documento = await pool.query<{ documento_adjunto_id: string }>(
      `INSERT INTO sigd_doc.documento_adjunto
        (expediente_id, tipo_documental_id, nombre_archivo, s3_bucket, s3_key, sha256, tamano_bytes, mime_type)
       SELECT $1, tipo_documental_id, 'resolucion QA.pdf', $2, $3, $4, 128, 'application/pdf'
         FROM sigd_doc.tipo_documento WHERE codigo='RESOLUCION_DIRECTORAL'
       RETURNING documento_adjunto_id`, [expediente.id, bucketFirmado, keyFirmado, hashFirmado],
    );
    const firma = await pool.query<{ cvd: string }>(
      `INSERT INTO sigd_doc.firma_digital_documento
        (documento_id, sha256_firmado, firmante, fecha_sello_tsa, s3_bucket, s3_key)
       VALUES ($1, $2, 'Evidencia QA aislada', now(), $3, $4) RETURNING cvd`,
      [documento.rows[0].documento_adjunto_id, hashFirmado, bucketFirmado, keyFirmado],
    );
    await pool.query(
      `INSERT INTO sigd_doc.resolucion
        (expediente_id, numero_borrador, tipo_resolucion, asunto, estado, fecha_proyeccion, firmado_en, documento_adjunto_id)
       VALUES ($1, 'RD-2026-900001', 'DIRECTORAL_ADMINISTRATIVA', 'Resolución ficticia QA', 'FIRMADA', current_date, now(), $2)`,
      [expediente.id, documento.rows[0].documento_adjunto_id],
    );
    const contexto = crearContexto({ usuario_id: otro.id, unidad_organica_id: area });
    const productor = await pool.connect();
    try {
      await productor.query('BEGIN');
      await runWithContext(contexto, async () => {
        await registrarActuacion(productor, expediente.id, 'RECEPCION', {}, 'ActuacionQA');
        await registrarActuacion(productor, expediente.id, 'INICIAR_CALIFICACION', {}, 'ActuacionQA');
        await registrarActuacion(productor, expediente.id, 'OBSERVACION',
          { motivo: 'Se requiere completar la solicitud' }, 'ExpedienteObservado');
        await registrarActuacion(productor, expediente.id, 'CORRECCION', {}, 'ActuacionQA');
        await registrarActuacion(productor, expediente.id, 'INICIAR_REVISION', {}, 'ActuacionQA');
        await registrarActuacion(productor, expediente.id, 'ENVIAR_A_FIRMA', {}, 'ActuacionQA');
        await atenderExpediente(productor, expediente.id, { resultado_resumen: 'Atención ficticia' });
      });
      await productor.query('COMMIT');
    } catch (error) {
      await productor.query('ROLLBACK');
      throw error;
    } finally {
      productor.release();
    }
    const { rows } = await pool.query<{ id: string; tipo: string; movimiento: string; usuario: string }>(
      `SELECT id_evento AS id, tipo_evento AS tipo, payload #>> '{identidad,movimiento_id}' AS movimiento,
              payload ->> 'destinatario_usuario_id' AS usuario
         FROM sigd_audit.evento_outbox
        WHERE correlation_id = $1 AND tipo_evento IN ('ExpedienteAtendido', 'ExpedienteObservado')
        ORDER BY tipo_evento DESC`,
      [contexto.correlation_id],
    );
    expect(rows.map(({ tipo, usuario }) => ({ tipo, usuario }))).toEqual([
      { tipo: 'ExpedienteObservado', usuario: ciudadano.id },
      { tipo: 'ExpedienteAtendido', usuario: ciudadano.id },
    ]);
    const [observado, atendido] = rows;
    const idEvento = observado.id;
    const bus = new BusSse();
    const emitir = vi.spyOn(bus, 'emitirEvento');
    const avisosObservacion = () => emitir.mock.calls.filter(([tipo, datos]) =>
      tipo === 'casilla_notificacion' && datos !== null && typeof datos === 'object'
      && 'idEvento' in datos && datos.idEvento === idEvento);
    const despachador = crearDespachadorPorDefecto(bus);
    const workerConFallo = new OutboxWorker(workerPool, {
      async despachar(evento, cliente) {
        const publicar = await despachador.despachar(evento, cliente);
        if (evento.id_evento === idEvento) await cliente.query('SELECT 1 / 0');
        return publicar;
      },
    }, { backoffBaseMs: 1 });
    const consultarDeposito = () => pool.query(
      `SELECT usuario_id, cut, tipo_acto, cuerpo, documento_url, estado, referencia
         FROM sigd_auth.notificacion_casilla WHERE evento_outbox_id = $1`, [idEvento],
    );
    const consultarEstado = (id = idEvento) => pool.query(
      'SELECT estado, intentos FROM sigd_audit.evento_outbox WHERE id_evento = $1', [id],
    );

    expect((await workerPool.query('SELECT current_user AS rol')).rows).toEqual([{ rol: 'sigd_worker' }]);
    await expect(workerPool.query('SELECT password_hash FROM sigd_auth.cuenta_usuario'))
      .rejects.toMatchObject({ code: '42501' });
    await expect(workerPool.query('UPDATE sigd_auth.notificacion_casilla SET id_acuse = NULL WHERE false'))
      .rejects.toMatchObject({ code: '42501' });
    await workerConFallo.ciclo();
    expect((await consultarDeposito()).rows).toEqual([]);
    expect((await consultarEstado()).rows).toEqual([{ estado: 'PENDIENTE', intentos: 1 }]);
    expect((await consultarEstado(atendido.id)).rows).toEqual([{ estado: 'PROCESADO', intentos: 0 }]);
    expect(avisosObservacion()).toHaveLength(0);

    const publicaciones: Array<{ estado: unknown; depositos: number }> = [];
    const despachadorObservado: typeof despachador = {
      async despachar(evento, cliente) {
        const publicar = await despachador.despachar(evento, cliente);
        if (evento.id_evento !== idEvento || !publicar) return publicar;
        return async () => {
          // El lector usa otra conexión: solo ve ambos cambios después del COMMIT.
          publicaciones.push({
            estado: (await consultarEstado()).rows[0],
            depositos: (await consultarDeposito()).rows.length,
          });
          await publicar();
        };
      },
    };
    const worker = new OutboxWorker(workerPool, despachadorObservado);
    const app = construirApp(pool, { busSse: bus });
    const server = app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No se abrió el servidor SSE de prueba.');
      const abrirStream = (token: string) => fetch(
        `http://127.0.0.1:${address.port}/api/v1/realtime/stream?canales=casilla`,
        { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) },
      );
      const [propio, ajeno] = await Promise.all([abrirStream(accessToken), abrirStream(otroToken)]);
      expect(propio.status).toBe(200);
      expect(ajeno.status).toBe(200);
      await Promise.all([worker.ciclo(), new OutboxWorker(workerPool, despachadorObservado).ciclo()]);
      bus.emitirHeartbeat();
      const [trama, tramaAjena] = await Promise.all([leerHastaHeartbeat(propio), leerHastaHeartbeat(ajeno)]);
      expect(trama).toContain('event: casilla_notificacion');
      expect(trama).toContain(idEvento);
      expect(tramaAjena).not.toContain('event: casilla_notificacion');
      expect(publicaciones).toEqual([{ estado: { estado: 'PROCESADO', intentos: 1 }, depositos: 1 }]);
    } finally {
      bus.cerrarTodos();
      server.close();
      server.closeAllConnections();
    }

    await pool.query("UPDATE sigd_audit.evento_outbox SET estado = 'PENDIENTE' WHERE id_evento = $1", [idEvento]);
    await worker.ciclo();
    expect((await consultarDeposito()).rows).toEqual([{
      usuario_id: ciudadano.id, cut: expediente.cut, tipo_acto: 'NOTIFICACION DE OBSERVACION',
      cuerpo: 'Se requiere completar la solicitud', documento_url: null, estado: 'NO_LEIDO', referencia: observado.movimiento,
    }]);
    expect((await consultarEstado()).rows).toEqual([{ estado: 'PROCESADO', intentos: 1 }]);
    expect(avisosObservacion()).toHaveLength(1);
    expect((await pool.query(
      `SELECT usuario_id, cuerpo, tipo_acto, numero_documento, documento_url, hash_sha256, cvd
         FROM sigd_auth.notificacion_casilla WHERE evento_outbox_id = $1`, [atendido.id],
    )).rows).toEqual([{
      usuario_id: ciudadano.id,
      cuerpo: 'Atención ficticia Descargue la resolución firmada desde esta notificación.',
      tipo_acto: 'RESOLUCION', numero_documento: 'RD-2026-900001',
      documento_url: `s3://${bucketFirmado}/${keyFirmado}`, hash_sha256: hashFirmado, cvd: firma.rows[0].cvd,
    }]);

    const auth = `Bearer ${accessToken}`;
    const antes = await request(app).get('/api/v1/casilla/estadisticas').set('Authorization', auth);
    await pool.query(
      "INSERT INTO sigd_auth.notificacion_casilla (usuario_id, asunto, estado) VALUES ($1, 'Aviso histórico', 'PENDIENTE')",
      [ciudadano.id],
    );
    const stats = await request(app).get('/api/v1/casilla/estadisticas').set('Authorization', auth);
    const lista = await request(app).get('/api/v1/casilla/notificaciones')
      .query({ estado: 'NO_LEIDO' }).set('Authorization', auth);
    expect(antes.status).toBe(200);
    expect(stats.status).toBe(200);
    expect(lista.status).toBe(200);
    expect(stats.body.noLeidos).toBe(antes.body.noLeidos + 1);
    expect(lista.body.meta.totalItems).toBe(stats.body.noLeidos);
    expect(lista.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ asunto: 'Aviso histórico', estado: 'NO_LEIDO' }),
      expect.objectContaining({ cut: expediente.cut, estado: 'NO_LEIDO' }),
    ]));
  });

  it('busca por número documental y clasifica las observaciones con los mismos tipos en detalle y filtros', async () => {
    const avisos = await pool.query<{ id: string }>(
      `INSERT INTO sigd_auth.notificacion_casilla (usuario_id, asunto, tipo_acto, numero_documento)
       VALUES ($1, 'Aviso A', 'NOTIFICACION_OBSERVACION', 'DOC-QA-11'),
              ($1, 'Aviso B', 'Notificación Observación', 'DOC-QA-12'),
              ($1, 'Aviso C', 'Notificación de Observación', 'DOC-QA-13'),
              ($1, 'Aviso D', 'Notificación de Acto Administrativo', 'DOC-QA-14')
       RETURNING id`,
      [ciudadano.id],
    );
    const app = construirApp(pool);
    const auth = `Bearer ${accessToken}`;
    const filtrar = (tipo: string, busqueda: string) => request(app).get('/api/v1/casilla/notificaciones')
      .query({ tipo, busqueda }).set('Authorization', auth);
    const observaciones = await filtrar('NOTIFICACION_OBSERVACION', 'DOC-QA-1');
    expect(observaciones.status).toBe(200);
    expect(observaciones.body.meta.totalItems).toBe(3);
    expect(observaciones.body.data).toEqual(expect.arrayContaining(avisos.rows.slice(0, 3).map(({ id }) =>
      expect.objectContaining({ id, tipo: 'NOTIFICACION_OBSERVACION' }))));

    const otros = await filtrar('OTRO', 'DOC-QA-14');
    expect(otros.status).toBe(200);
    expect(otros.body.data).toEqual([expect.objectContaining({ id: avisos.rows[3].id, tipo: 'OTRO' })]);
    const detalle = await request(app).get(`/api/v1/casilla/notificaciones/${avisos.rows[1].id}`).set('Authorization', auth);
    expect(detalle.status).toBe(200);
    expect(detalle.body).toMatchObject({ tipo: 'NOTIFICACION_OBSERVACION', numeroDocumento: 'DOC-QA-12' });
  });

  it('autoriza por titular y entrega el PDF real desde S3 por URL firmada', async () => {
    const origen = 'http://127.0.0.1:5173';
    const s3 = await iniciarS3Casilla(origen);
    const variables = Object.entries(s3.env).map(([key, value]) => {
      const previo = process.env[key];
      process.env[key] = value;
      return [key, previo] as const;
    });
    try {
      const expediente = await crearExpedienteCasilla(pool, ciudadano.personaId);
      const acto = await prepararActoCasilla(pool, s3, expediente);
      const evento = await encolarActoCasilla(pool, ciudadano.correo, expediente.cut, acto);
      const worker = new OutboxWorker(workerPool, crearDespachadorPorDefecto(new BusSse()));
      await worker.ciclo();
      const { rows } = await pool.query<{ id: string; hash_sha256: string }>(
        'SELECT id, hash_sha256 FROM sigd_auth.notificacion_casilla WHERE evento_outbox_id = $1', [evento],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].hash_sha256).toBe(acto.hash);
      const app = construirApp(pool);
      const ruta = `/api/v1/casilla/notificaciones/${rows[0].id}/documento/descargar`;
      const propio = await request(app).get(ruta).set('Authorization', `Bearer ${accessToken}`);
      expect(propio.status).toBe(200);
      expect(propio.body.downloadUrl).toContain('acto%20QA.pdf');
      const enlace = await request(app).get(propio.body.downloadUrl).set('Authorization', `Bearer ${accessToken}`);
      expect(enlace.status).toBe(200);
      const firmado = new URL(enlace.body.downloadUrl);
      expect(firmado.origin).toBe(s3.env.S3_PUBLIC_ENDPOINT);
      expect(firmado.searchParams.has('X-Amz-Signature')).toBe(true);

      const descarga = await fetch(firmado, { headers: { Origin: origen }, signal: AbortSignal.timeout(10_000) });
      expect(descarga.status).toBe(200);
      expect([origen, '*']).toContain(descarga.headers.get('access-control-allow-origin'));
      expect(descarga.headers.get('content-type')).toContain('application/pdf');
      expect(createHash('sha256').update(Buffer.from(await descarga.arrayBuffer())).digest('hex')).toBe(acto.hash);

      const ajeno = `Bearer ${otroToken}`;
      expect((await request(app).get(ruta).set('Authorization', ajeno)).status).toBe(404);
      expect((await request(app).get(propio.body.downloadUrl).set('Authorization', ajeno)).status).toBe(404);
      const sinFirma = new URL(firmado);
      sinFirma.search = '';
      const rechazo = await fetch(sinFirma, { signal: AbortSignal.timeout(10_000) });
      await rechazo.body?.cancel();
      expect(rechazo.status).toBe(403);

      const config = obtenerConfiguracionS3();
      const vencido = generarUrlPresigned(acto.key, config, {
        ahora: new Date(Date.now() - 5 * 60_000), expiraSegundos: 60,
      });
      const expirada = await fetch(vencido, { signal: AbortSignal.timeout(10_000) });
      await expirada.body?.cancel();
      expect(expirada.status).toBe(403);
      const ausente = await fetch(generarUrlPresigned(`casilla/${randomUUID()}.pdf`, config), {
        signal: AbortSignal.timeout(10_000),
      });
      await ausente.body?.cancel();
      expect(ausente.status).toBe(404);
    } finally {
      for (const [key, previo] of variables) {
        if (previo === undefined) delete process.env[key];
        else process.env[key] = previo;
      }
      await s3.detener();
    }
  }, 180_000);

  it('mantiene pendiente una atención sin resolución firmada, sin depositar ni publicar un aviso', async () => {
    const expediente = await crearExpedienteCasilla(pool, ciudadano.personaId);
    const cliente = await pool.connect();
    let id: string;
    try {
      id = await runWithContext(crearContexto({ usuario_id: otro.id }), () => insertarEvento(cliente, {
        agregado: 'Expediente', tipo_evento: 'ExpedienteAtendido',
        payload: {
          destinatario_usuario_id: ciudadano.id,
          identidad: { expediente_id: expediente.id, movimiento_id: randomUUID() },
          contexto: { usuario_actor_id: otro.id }, datos_especificos: { resultado_resumen: 'Atención QA sin firma' },
        },
      }));
    } finally { cliente.release(); }
    const bus = new BusSse();
    const publicar = vi.spyOn(bus, 'emitirEvento');
    await new OutboxWorker(workerPool, crearDespachadorPorDefecto(bus)).ciclo();
    expect((await pool.query('SELECT estado, intentos FROM sigd_audit.evento_outbox WHERE id_evento=$1', [id])).rows)
      .toEqual([{ estado: 'PENDIENTE', intentos: 1 }]);
    expect((await pool.query('SELECT id FROM sigd_auth.notificacion_casilla WHERE evento_outbox_id=$1', [id])).rowCount).toBe(0);
    expect(publicar.mock.calls.some(([, datos]) => datos !== null && typeof datos === 'object'
      && 'idEvento' in datos && datos.idEvento === id)).toBe(false);
  });
});
