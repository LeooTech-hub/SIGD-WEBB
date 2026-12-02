import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { crearRouterStorage, MAX_DOCUMENTO_BYTES, PG_STORAGE_BUCKET } from '../../../../src/core/storage/storage.router.js';
import { errorMiddleware } from '../../../../src/middleware/error-middleware.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const PERSONA_A = '11111111-1111-4111-8111-111111111112';
const USER_B = '22222222-2222-4222-8222-222222222222';
const PERSONA_B = '22222222-2222-4222-8222-222222222223';
const EXPEDIENTE_ID = '33333333-3333-4333-8333-333333333333';

interface CargaMem {
  carga_id: string;
  usuario_id: string;
  nombre_archivo: string;
  tamano_bytes: number;
  sha256: string;
  s3_bucket: string;
  s3_key: string;
  estado: 'PENDIENTE' | 'CONFIRMADO' | 'VINCULADO';
  expediente_id: string | null;
}

function crearMockPool() {
  const cargas = new Map<string, CargaMem>();
  const chunks = new Map<string, Map<number, Buffer>>();
  const adjuntos: Array<{
    documento_adjunto_id: string;
    expediente_id: string;
    nombre_archivo: string;
    tamano_bytes: number;
    sha256: string;
    s3_bucket: string;
    s3_key: string;
  }> = [];

  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ').trim();

    if (s.includes('FROM sigd_auth.sesion_usuario')) {
      return {
        rows: [{ id_usuario: params[1], activo: true, revocado_en: null, expira_en: new Date(Date.now() + 60_000) }],
        rowCount: 1,
      };
    }
    if (s.includes('SELECT DISTINCT ps.codigo AS permiso_codigo')) {
      return { rows: [], rowCount: 0 };
    }
    if (s.includes('FROM sigd_org.usuario_rol')) {
      return { rows: [{ rol_codigo: 'CIUDADANO', permiso_codigo: null }], rowCount: 1 };
    }
    if (s.includes('FROM sigd_auth.cuenta_usuario c LEFT JOIN')) {
      const uid = String(params[0]);
      const pid = uid === USER_A ? PERSONA_A : PERSONA_B;
      return { rows: [{ id_usuario: uid, id_persona: pid, area_id: null }], rowCount: 1 };
    }
    if (s.startsWith('INSERT INTO sigd_doc.carga_documento ')) {
      const cargaId = crypto.randomUUID();
      const [usuario_id, nombre_archivo, tamano_bytes, sha256, s3_bucket, s3_key] = params as [
        string, string, number, string, string, string,
      ];
      cargas.set(cargaId, {
        carga_id: cargaId,
        usuario_id,
        nombre_archivo,
        tamano_bytes: Number(tamano_bytes),
        sha256,
        s3_bucket,
        s3_key,
        estado: 'PENDIENTE',
        expediente_id: null,
      });
      return { rows: [{ carga_id: cargaId }], rowCount: 1 };
    }
    if (s.includes('FROM sigd_doc.carga_documento WHERE carga_id = $1 AND usuario_id = $2')) {
      const carga = cargas.get(String(params[0]));
      if (!carga || carga.usuario_id !== String(params[1])) return { rows: [], rowCount: 0 };
      return { rows: [carga], rowCount: 1 };
    }
    if (s.includes('SELECT COALESCE(SUM(tamano_bytes), 0)::text AS acumulado FROM sigd_doc.carga_documento_chunk')) {
      const map = chunks.get(String(params[0])) ?? new Map<number, Buffer>();
      const exclude = Number(params[1]);
      let total = 0;
      for (const [idx, buf] of map.entries()) {
        if (idx !== exclude) total += buf.length;
      }
      return { rows: [{ acumulado: String(total) }], rowCount: 1 };
    }
    if (s.startsWith('INSERT INTO sigd_doc.carga_documento_chunk')) {
      const [cargaId, indice, datos] = params as [string, number, Buffer];
      if (!chunks.has(cargaId)) chunks.set(cargaId, new Map());
      chunks.get(cargaId)!.set(Number(indice), Buffer.from(datos));
      return { rows: [], rowCount: 1 };
    }
    if (s.includes('FROM sigd_doc.carga_documento WHERE s3_key=$1 AND usuario_id=$2')) {
      const carga = Array.from(cargas.values()).find(
        (c) => c.s3_key === String(params[0]) && c.usuario_id === String(params[1]),
      );
      return { rows: carga ? [carga] : [], rowCount: carga ? 1 : 0 };
    }
    if (s.includes('SELECT indice_chunk, datos, tamano_bytes FROM sigd_doc.carga_documento_chunk WHERE carga_id = $1')) {
      const map = chunks.get(String(params[0])) ?? new Map<number, Buffer>();
      const rows = Array.from(map.entries())
        .sort(([a], [b]) => a - b)
        .map(([indice_chunk, datos]) => ({ indice_chunk, datos, tamano_bytes: datos.length }));
      return { rows, rowCount: rows.length };
    }
    if (s.startsWith('UPDATE sigd_doc.carga_documento SET s3_key=$1, estado=\'CONFIRMADO\'')) {
      const [newKey, cargaId] = params as [string, string];
      const carga = cargas.get(cargaId);
      if (!carga || carga.estado !== 'PENDIENTE') return { rows: [], rowCount: 0 };
      carga.s3_key = newKey;
      carga.estado = 'CONFIRMADO';
      return { rows: [{ carga_id: cargaId }], rowCount: 1 };
    }
    if (s.startsWith('DELETE FROM sigd_doc.carga_documento WHERE carga_id = $1')) {
      const [cargaId, uid] = params as [string, string];
      const carga = cargas.get(cargaId);
      if (!carga || carga.usuario_id !== uid || carga.expediente_id !== null || carga.estado === 'VINCULADO') {
        return { rows: [], rowCount: 0 };
      }
      cargas.delete(cargaId);
      chunks.delete(cargaId);
      return { rows: [{ carga_id: cargaId }], rowCount: 1 };
    }
    if (s.includes('FROM sigd_doc.carga_documento WHERE carga_id = $1 AND s3_bucket = $2')) {
      const carga = cargas.get(String(params[0]));
      if (!carga || carga.s3_bucket !== String(params[1]) || !['CONFIRMADO', 'VINCULADO'].includes(carga.estado)) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [carga], rowCount: 1 };
    }
    if (s.includes('FROM sigd_tra.expediente WHERE expediente_id=$1')) {
      return { rows: params[0] === EXPEDIENTE_ID ? [{ solicitante_id: PERSONA_A }] : [], rowCount: params[0] === EXPEDIENTE_ID ? 1 : 0 };
    }
    if (s.includes('FROM sigd_doc.documento_adjunto WHERE expediente_id=$1')) {
      const rows = adjuntos.filter((a) => a.expediente_id === String(params[0]));
      return { rows, rowCount: rows.length };
    }
    if (s.includes('FROM sigd_doc.carga_documento c WHERE c.carga_id = $1')) {
      const carga = cargas.get(String(params[0]));
      if (!carga || carga.s3_bucket !== String(params[1])) return { rows: [], rowCount: 0 };
      const map = chunks.get(carga.carga_id) ?? new Map();
      return {
        rows: [{
          carga_id: carga.carga_id,
          nombre_archivo: carga.nombre_archivo,
          tamano_bytes: carga.tamano_bytes,
          sha256: carga.sha256,
          total_chunks: map.size,
        }],
        rowCount: 1,
      };
    }
    if (s.includes('FROM sigd_doc.carga_documento_chunk ch JOIN sigd_doc.carga_documento c')) {
      const carga = cargas.get(String(params[0]));
      const buf = chunks.get(String(params[0]))?.get(Number(params[1]));
      if (!carga || !buf || carga.s3_bucket !== String(params[2])) return { rows: [], rowCount: 0 };
      return { rows: [{ datos: buf }], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v1', crearRouterStorage({ query } as unknown as Pool));
  app.use(errorMiddleware);

  const tokenA = firmarTokenAcceso({ sub: USER_A, sid: `${USER_A}-session-token`, roles: ['ESTUDIANTE'] });
  const tokenB = firmarTokenAcceso({ sub: USER_B, sid: `${USER_B}-session-token`, roles: ['ESTUDIANTE'] });

  return { app, tokenA, tokenB, cargas, chunks, adjuntos };
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Almacenamiento documental fragmentado en BD (PG Storage) y SHA-256', () => {
  let prevS3Endpoint: string | undefined;

  beforeEach(() => {
    prevS3Endpoint = process.env.S3_ENDPOINT;
    delete process.env.S3_ENDPOINT;
  });

  afterEach(() => {
    if (prevS3Endpoint === undefined) delete process.env.S3_ENDPOINT;
    else process.env.S3_ENDPOINT = prevS3Endpoint;
  });

  it('ejecuta flujo completo multi-chunk: presigned-url -> chunks -> confirmar-carga -> descarga completa y Range 206', async () => {
    const { app, tokenA, adjuntos } = crearMockPool();
    const parte1 = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1024, 0x41)]);
    const parte2 = Buffer.from('\n%%EOF\n');
    const pdfCompleto = Buffer.concat([parte1, parte2]);
    const sha = sha256Hex(pdfCompleto);

    const inicio = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        nombreArchivo: 'Solicitud N° 01 - Año (2026).pdf',
        mimeType: 'application/pdf',
        tamanoBytes: pdfCompleto.length,
        sha256Hash: sha,
      });

    expect(inicio.status).toBe(200);
    expect(inicio.body.uploadMode).toBe('chunked');
    expect(inicio.body.cargaId).toBeTruthy();

    const c0 = await request(app)
      .put(`${inicio.body.uploadUrl}/0`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Content-Type', 'application/octet-stream')
      .send(parte1);
    expect(c0.status).toBe(200);

    const c1 = await request(app)
      .put(`${inicio.body.uploadUrl}/1`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Content-Type', 'application/octet-stream')
      .send(parte2);
    expect(c1.status).toBe(200);

    const confirmado = await request(app)
      .post('/api/v1/storage/confirmar-carga')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ s3Key: inicio.body.s3Key, sha256Hash: sha });

    expect(confirmado.status).toBe(201);
    expect(confirmado.body).toMatchObject({
      idDocumentoAdjunto: inicio.body.cargaId,
      sha256: sha,
      verificadoServidor: true,
      confirmado: true,
    });

    // Simular vinculación al expediente y consultar documentos + descarga firmada
    adjuntos.push({
      documento_adjunto_id: inicio.body.cargaId,
      expediente_id: EXPEDIENTE_ID,
      nombre_archivo: 'Solicitud N° 01 - Año (2026).pdf',
      tamano_bytes: pdfCompleto.length,
      sha256: sha,
      s3_bucket: PG_STORAGE_BUCKET,
      s3_key: confirmado.body.s3Key,
    });

    const docsRes = await request(app)
      .get(`/api/v1/expedientes/${EXPEDIENTE_ID}/documentos`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(docsRes.status).toBe(200);
    expect(docsRes.body).toHaveLength(1);
    const downloadUrl = new URL(docsRes.body[0].downloadUrl, 'http://localhost');

    const fullDownload = await request(app)
      .get(`${downloadUrl.pathname}${downloadUrl.search}`)
      .buffer(true)
      .parse((res, cb) => {
        const bufs: Buffer[] = [];
        res.on('data', (d) => bufs.push(Buffer.from(d)));
        res.on('end', () => cb(null, Buffer.concat(bufs)));
      });

    expect(fullDownload.status).toBe(200);
    expect(fullDownload.headers['content-type']).toContain('application/pdf');
    expect(fullDownload.headers['x-content-sha256']).toBe(sha);
    expect(sha256Hex(fullDownload.body as Buffer)).toBe(sha);

    const rangeDownload = await request(app)
      .get(`${downloadUrl.pathname}${downloadUrl.search}`)
      .set('Range', 'bytes=0-4');
    expect(rangeDownload.status).toBe(206);
    expect(rangeDownload.headers['content-range']).toBe(`bytes 0-4/${pdfCompleto.length}`);
    expect(Buffer.from(rangeDownload.body).toString('ascii')).toBe('%PDF-');
  });

  it('rechaza archivo vacío (0 bytes), archivos > 20 MB, path traversal y extensión no PDF', async () => {
    const { app, tokenA } = crearMockPool();
    const dummySha = 'a'.repeat(64);

    const vacio = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nombreArchivo: 'vacio.pdf', mimeType: 'application/pdf', tamanoBytes: 0, sha256Hash: dummySha });
    expect(vacio.status).toBe(400);

    const excedido = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        nombreArchivo: 'gigante.pdf',
        mimeType: 'application/pdf',
        tamanoBytes: MAX_DOCUMENTO_BYTES + 1,
        sha256Hash: dummySha,
      });
    expect(excedido.status).toBe(400);

    const alLimite = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        nombreArchivo: 'exacto20mb.pdf',
        mimeType: 'application/pdf',
        tamanoBytes: MAX_DOCUMENTO_BYTES,
        sha256Hash: dummySha,
      });
    expect(alLimite.status).toBe(200);

    const traversal = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nombreArchivo: '../secreto.pdf', mimeType: 'application/pdf', tamanoBytes: 100, sha256Hash: dummySha });
    expect(traversal.status).toBe(400);

    const noPdf = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nombreArchivo: 'script.exe', mimeType: 'application/pdf', tamanoBytes: 100, sha256Hash: dummySha });
    expect(noPdf.status).toBe(400);
  });

  it('rechaza archivo con extensión .pdf falsa (bytes MZ / texto dañado) y discrepancia de SHA-256 en servidor', async () => {
    const { app, tokenA } = crearMockPool();
    const falsoExe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00exe-disfrazado');
    const inicioFalso = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        nombreArchivo: 'malware.exe.pdf',
        mimeType: 'application/pdf',
        tamanoBytes: falsoExe.length,
        sha256Hash: sha256Hex(falsoExe),
      });
    expect(inicioFalso.status).toBe(200);

    const chunkFalso = await request(app)
      .put(`${inicioFalso.body.uploadUrl}/0`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Content-Type', 'application/octet-stream')
      .send(falsoExe);
    expect(chunkFalso.status).toBe(400);

    // Discrepancia de SHA-256
    const pdfValido = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
    const shaIncorrecto = 'b'.repeat(64);
    const inicioAlterado = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        nombreArchivo: 'alterado.pdf',
        mimeType: 'application/pdf',
        tamanoBytes: pdfValido.length,
        sha256Hash: shaIncorrecto,
      });
    expect(inicioAlterado.status).toBe(200);

    await request(app)
      .put(`${inicioAlterado.body.uploadUrl}/0`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Content-Type', 'application/octet-stream')
      .send(pdfValido)
      .expect(200);

    const confirmAlterado = await request(app)
      .post('/api/v1/storage/confirmar-carga')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ s3Key: inicioAlterado.body.s3Key, sha256Hash: shaIncorrecto });
    expect(confirmAlterado.status).toBe(400);
  });

  it('impide acceso de otro usuario a cargas, eliminaciones y documentos de otro expediente', async () => {
    const { app, tokenA, tokenB } = crearMockPool();
    const pdf = Buffer.from('%PDF-1.4\ncontenido\n%%EOF');
    const sha = sha256Hex(pdf);

    const inicio = await request(app)
      .post('/api/v1/storage/presigned-url')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nombreArchivo: 'privado.pdf', mimeType: 'application/pdf', tamanoBytes: pdf.length, sha256Hash: sha });
    expect(inicio.status).toBe(200);

    const uploadB = await request(app)
      .put(`${inicio.body.uploadUrl}/0`)
      .set('Authorization', `Bearer ${tokenB}`)
      .set('Content-Type', 'application/octet-stream')
      .send(pdf);
    expect(uploadB.status).toBe(404);

    const delB = await request(app)
      .delete(`/api/v1/storage/cargas/${inicio.body.cargaId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(delB.status).toBe(404);

    const docsB = await request(app)
      .get(`/api/v1/expedientes/${EXPEDIENTE_ID}/documentos`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(docsB.status).toBe(403);

    const sinFirma = await request(app).get(`/api/v1/storage/archivo/${inicio.body.cargaId}`);
    expect(sinFirma.status).toBe(401);

    const delA = await request(app)
      .delete(`/api/v1/storage/cargas/${inicio.body.cargaId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(delA.status).toBe(200);
  });

  it('permite carga repetida del mismo documento PDF en sesiones distintas', async () => {
    const { app, tokenA } = crearMockPool();
    const pdf = Buffer.from('%PDF-1.4\nrepetido\n%%EOF');
    const sha = sha256Hex(pdf);

    for (let i = 0; i < 2; i++) {
      const inicio = await request(app)
        .post('/api/v1/storage/presigned-url')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ nombreArchivo: `copia-${i}.pdf`, mimeType: 'application/pdf', tamanoBytes: pdf.length, sha256Hash: sha });
      expect(inicio.status).toBe(200);
      await request(app)
        .put(`${inicio.body.uploadUrl}/0`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Content-Type', 'application/octet-stream')
        .send(pdf)
        .expect(200);
      await request(app)
        .post('/api/v1/storage/confirmar-carga')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ s3Key: inicio.body.s3Key, sha256Hash: sha })
        .expect(201);
    }
  });
});
