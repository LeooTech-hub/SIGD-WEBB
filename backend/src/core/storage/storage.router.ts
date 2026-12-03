import crypto from 'node:crypto';
import express, { Router, type Request } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import {
  firmarTokenDescargaStorage,
  verificarTokenDescargaStorage,
} from '../auth/jwt.service.js';
import { cuentaActual } from '../auth/cuenta-actual.js';
import { verificarAccesoExpediente } from '../../domains/docucore/docucore.security.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';
import { generarUrlPresigned } from './s3-storage.service.js';

export const PG_STORAGE_BUCKET = 'pg-storage';
export const MAX_DOCUMENTO_BYTES = 20 * 1024 * 1024; // 20 MiB
export const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MiB (< 4.5 MB límite HTTP Vercel)
const MAX_CHUNKS_POR_ARCHIVO = Math.ceil(MAX_DOCUMENTO_BYTES / CHUNK_SIZE_BYTES) + 2;

const hashSchema = z
  .string()
  .trim()
  .regex(/^[a-f0-9]{64}$/i, 'La huella SHA-256 debe tener exactamente 64 dígitos hexadecimales.')
  .transform((v) => v.toLowerCase());

const entradaSchema = z.object({
  nombreArchivo: z
    .string()
    .trim()
    .min(5, 'El nombre del archivo es demasiado corto.')
    .max(255, 'El nombre del archivo supera los 255 caracteres.')
    .refine((v) => !/[\\/\x00-\x1f]/.test(v), 'El nombre del archivo contiene caracteres no permitidos.')
    .refine((v) => !v.includes('..'), 'El nombre del archivo no puede contener "..".')
    .refine((v) => /\.pdf$/i.test(v), 'Solo se permiten archivos con extensión .pdf.'),
  tamanoBytes: z
    .number()
    .int()
    .positive('El archivo no puede estar vacío.')
    .max(MAX_DOCUMENTO_BYTES, 'El archivo supera el tamaño máximo permitido de 20 MB.'),
  mimeType: z.literal('application/pdf'),
  sha256Hash: hashSchema,
});

interface FilaCarga {
  carga_id: string;
  usuario_id: string;
  nombre_archivo: string;
  tamano_bytes: string | number;
  sha256: string;
  s3_bucket: string;
  s3_key: string;
  estado: string;
  expediente_id: string | null;
}

interface FilaChunk {
  indice_chunk: number;
  datos: Buffer;
  tamano_bytes: number;
}

function sanitizarNombreDescarga(nombre: string): string {
  return nombre.replace(/["\\\r\n;]/g, '_').trim() || 'documento.pdf';
}

function resolverOrigenPublico(req: Request): string {
  const protoHeader = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const hostHeader = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host');
  if (!hostHeader) return '';
  const proto = protoHeader || req.protocol || 'https';
  return `${proto}://${hostHeader}`;
}

function construirUrlDescargaPg(
  req: Request,
  usuarioId: string,
  rolActivo: string,
  cargaId: string,
  expiraSegundos: number,
): string {
  const token = firmarTokenDescargaStorage(usuarioId, cargaId, rolActivo, expiraSegundos);
  const origen = resolverOrigenPublico(req);
  const ruta = `/api/v1/storage/archivo/${encodeURIComponent(cargaId)}?sig=${encodeURIComponent(token)}`;
  return origen ? `${origen}${ruta}` : ruta;
}

async function verificarAccesoCargaFirmada(
  pool: Pool,
  cargaId: string,
  usuarioId: string,
  rolActivo: string,
): Promise<void> {
  const { rows } = await pool.query<{
    usuario_id: string;
    expediente_id: string | null;
    s3_bucket: string;
    s3_key: string;
    notificado: boolean;
  }>(
    `SELECT c.usuario_id::text, c.expediente_id::text, c.s3_bucket, c.s3_key,
            EXISTS (
              SELECT 1 FROM sigd_auth.notificacion_casilla n
               WHERE n.usuario_id = $2
                 AND n.documento_url = 's3://' || c.s3_bucket || '/' || c.s3_key
            ) AS notificado
       FROM sigd_doc.carga_documento c
      WHERE carga_id = $1
        AND c.estado IN ('CONFIRMADO', 'VINCULADO')`,
    [cargaId, usuarioId],
  );
  const carga = rows[0];
  if (!carga) throw new NotFoundError({ detail: 'Documento no encontrado.' });
  if (carga.notificado) return;
  if (carga.expediente_id) {
    await verificarAccesoExpediente(pool, usuarioId, carga.expediente_id, rolActivo);
  } else if (carga.usuario_id !== usuarioId) {
    throw new ForbiddenError({ detail: 'El documento no pertenece a un expediente autorizado ni a su cuenta.' });
  }
}

function parsearRangoBytes(
  headerRange: string | undefined,
  totalBytes: number,
): { start: number; end: number } | null | 'INVALID' {
  if (!headerRange) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(headerRange.trim());
  if (!match) return 'INVALID';
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return 'INVALID';

  let start: number;
  let end: number;

  if (rawStart === '') {
    const suffixLength = Number(rawEnd);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return 'INVALID';
    start = Math.max(0, totalBytes - suffixLength);
    end = totalBytes - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? totalBytes - 1 : Number(rawEnd);
  }

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    start >= totalBytes
  ) {
    return 'INVALID';
  }

  return { start, end: Math.min(end, totalBytes - 1) };
}

export function crearRouterStorage(pool: Pool): Router {
  const router = Router();
  const config = obtenerConfiguracionS3();
  const configPublica = { ...config, endpoint: config.publicEndpoint };

  // Listado de documentos adjuntos de un expediente con URL segura de descarga
  router.get('/expedientes/:id/documentos', async (req, res) => {
    const cuenta = await cuentaActual(pool, req);
    const id = z.string().uuid().parse(req.params.id);
    const expediente = (
      await pool.query<{ solicitante_id: string }>(
        'SELECT solicitante_id FROM sigd_tra.expediente WHERE expediente_id=$1',
        [id],
      )
    ).rows[0];
    if (!expediente) throw new NotFoundError();
    if (expediente.solicitante_id !== cuenta.id_persona) {
      if (!cuenta.permisos.includes('EXPEDIENTE_LEER')) throw new ForbiddenError();
      await verificarAccesoExpediente(pool, cuenta.id_usuario, id, cuenta.roles[0]);
    }

    const { rows } = await pool.query<{
      documento_adjunto_id: string;
      nombre_archivo: string;
      tamano_bytes: string | number;
      sha256: string;
      s3_bucket: string;
      s3_key: string;
    }>(
      `SELECT documento_adjunto_id, nombre_archivo, tamano_bytes, sha256, s3_bucket, s3_key
         FROM sigd_doc.documento_adjunto
        WHERE expediente_id=$1
        ORDER BY creado_en`,
      [id],
    );

    res.json(
      rows.map((d) => ({
        id: d.documento_adjunto_id,
        nombreArchivo: d.nombre_archivo,
        tamanoBytes: Number(d.tamano_bytes),
        sha256: d.sha256,
        downloadUrl:
          d.s3_bucket === PG_STORAGE_BUCKET
            ? construirUrlDescargaPg(req, cuenta.id_usuario, cuenta.roles[0], d.documento_adjunto_id, config.presignExpirationSegundos)
            : generarUrlPresigned(d.s3_key, { ...configPublica, bucket: d.s3_bucket }, { metodo: 'GET' }),
      })),
    );
  });

  // Inicio de carga: S3 presigned si S3_ENDPOINT está configurado; PG chunked en entorno serverless
  router.post('/storage/presigned-url', async (req, res) => {
    const cuenta = await cuentaActual(pool, req);
    const datos = entradaSchema.parse({
      ...req.body,
      sha256Hash: req.body.sha256Hash ?? req.body.checksumSha256,
    });
    const s3Habilitado = Boolean(process.env.S3_ENDPOINT?.trim());
    const bucket = s3Habilitado ? config.bucket : PG_STORAGE_BUCKET;
    const key = `cargas/${cuenta.id_usuario}/${crypto.randomUUID()}.pdf`;

    const { rows } = await pool.query<{ carga_id: string }>(
      `INSERT INTO sigd_doc.carga_documento
         (usuario_id, nombre_archivo, tamano_bytes, sha256, s3_bucket, s3_key)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING carga_id`,
      [cuenta.id_usuario, datos.nombreArchivo, datos.tamanoBytes, datos.sha256Hash, bucket, key],
    );
    const cargaId = rows[0]?.carga_id;

    if (!s3Habilitado) {
      res.json({
        uploadMode: 'chunked' as const,
        cargaId,
        uploadUrl: `/api/v1/storage/cargas/${cargaId}/chunks`,
        s3Key: key,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
        expiresIn: config.presignExpirationSegundos,
      });
      return;
    }

    res.json({
      uploadMode: 'presigned' as const,
      cargaId,
      uploadUrl: generarUrlPresigned(key, configPublica, {
        metodo: 'PUT',
        contentType: datos.mimeType,
      }),
      s3Key: key,
      expiresIn: config.presignExpirationSegundos,
    });
  });

  // Recepción de fragmentos binarios (máx 2 MiB por chunk) para entorno serverless sin S3 externo
  router.put(
    '/storage/cargas/:cargaId/chunks/:indice',
    express.raw({ type: 'application/octet-stream', limit: '3mb' }),
    async (req, res) => {
      const cuenta = await cuentaActual(pool, req);
      const cargaId = z.string().uuid().parse(req.params.cargaId);
      const indice = z.coerce.number().int().min(0).max(MAX_CHUNKS_POR_ARCHIVO).parse(req.params.indice);

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw new ValidationError({
          message: 'El fragmento del documento PDF está vacío o tiene formato inválido.',
          invalidParams: [{ name: 'chunk', reason: 'Se requiere un cuerpo binario application/octet-stream no vacío.' }],
        });
      }

      const bytes = req.body;
      if (bytes.length > CHUNK_SIZE_BYTES + 1024) {
        throw new ValidationError({
          message: 'El fragmento excede el tamaño máximo permitido por bloque.',
          invalidParams: [{ name: 'chunk', reason: `Máximo permitido por fragmento: ${CHUNK_SIZE_BYTES} bytes.` }],
        });
      }

      const { rows } = await pool.query<FilaCarga>(
        `SELECT carga_id, usuario_id, nombre_archivo, tamano_bytes, sha256, s3_bucket, s3_key, estado, expediente_id
           FROM sigd_doc.carga_documento
          WHERE carga_id = $1 AND usuario_id = $2`,
        [cargaId, cuenta.id_usuario],
      );
      const carga = rows[0];
      if (!carga) throw new NotFoundError({ detail: 'La sesión de carga no existe.' });
      if (carga.estado !== 'PENDIENTE' || carga.s3_bucket !== PG_STORAGE_BUCKET) {
        throw new ValidationError({
          message: 'La sesión de carga ya no admite nuevos fragmentos.',
          invalidParams: [{ name: 'cargaId', reason: 'Estado o almacenamiento incompatible.' }],
        });
      }

      if (indice === 0 && (bytes.length < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-')) {
        throw new ValidationError({
          message: 'El archivo no contiene una firma binaria PDF válida (%PDF-).',
          invalidParams: [{ name: 'documento', reason: 'Cabecera mágica %PDF- inválida o archivo dañado.' }],
        });
      }

      const acumuladoRes = await pool.query<{ acumulado: string }>(
        `SELECT COALESCE(SUM(tamano_bytes), 0)::text AS acumulado
           FROM sigd_doc.carga_documento_chunk
          WHERE carga_id = $1 AND indice_chunk <> $2`,
        [cargaId, indice],
      );
      const acumuladoOtros = Number(acumuladoRes.rows[0]?.acumulado ?? 0);
      if (acumuladoOtros + bytes.length > Number(carga.tamano_bytes)) {
        throw new ValidationError({
          message: 'El tamaño acumulado excede el tamaño declarado del documento.',
          invalidParams: [{ name: 'tamanoBytes', reason: 'Suma de fragmentos superior al tamaño declarado.' }],
        });
      }

      await pool.query(
        `INSERT INTO sigd_doc.carga_documento_chunk (carga_id, indice_chunk, datos, tamano_bytes)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (carga_id, indice_chunk) DO UPDATE
           SET datos = EXCLUDED.datos,
               tamano_bytes = EXCLUDED.tamano_bytes,
               creado_en = now()`,
        [cargaId, indice, bytes, bytes.length],
      );

      res.status(200).json({ cargaId, indice, tamanoBytes: bytes.length });
    },
  );

  // Confirmación e integridad criptográfica SHA-256 en el servidor
  router.post('/storage/confirmar-carga', async (req, res) => {
    const cuenta = await cuentaActual(pool, req);
    const datos = z.object({ s3Key: z.string().min(3), sha256Hash: hashSchema }).parse(req.body);
    const { rows } = await pool.query<FilaCarga>(
      `SELECT carga_id, usuario_id, nombre_archivo, tamano_bytes, sha256, s3_bucket, s3_key, estado, expediente_id
         FROM sigd_doc.carga_documento
        WHERE s3_key=$1 AND usuario_id=$2`,
      [datos.s3Key, cuenta.id_usuario],
    );
    const carga = rows[0];
    if (!carga) throw new NotFoundError({ detail: 'No se encontró la carga solicitada.' });
    if (carga.sha256 !== datos.sha256Hash || carga.estado !== 'PENDIENTE') {
      throw new ValidationError({
        message: 'La huella SHA-256 o el estado de la carga no son válidos.',
        invalidParams: [
          {
            name: 'sha256Hash',
            reason: 'El hash SHA-256 o el estado PENDIENTE no coinciden con la carga registrada.',
          },
        ],
      });
    }

    const key = `documentos/${carga.carga_id}.pdf`;

    if (carga.s3_bucket === PG_STORAGE_BUCKET) {
      const chunkRes = await pool.query<FilaChunk>(
        `SELECT indice_chunk, datos, tamano_bytes
           FROM sigd_doc.carga_documento_chunk
          WHERE carga_id = $1
          ORDER BY indice_chunk ASC`,
        [carga.carga_id],
      );
      const chunks = chunkRes.rows;
      if (chunks.length === 0) {
        throw new ValidationError({
          message: 'No se recibieron los fragmentos del documento PDF.',
          invalidParams: [{ name: 'documento', reason: 'No existen fragmentos cargados para confirmar.' }],
        });
      }

      const hasher = crypto.createHash('sha256');
      let totalBytes = 0;

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (Number(chunk.indice_chunk) !== i) {
          throw new ValidationError({
            message: 'La carga del documento está incompleta (faltan fragmentos).',
            invalidParams: [{ name: 'documento', reason: `Falta el fragmento de índice ${i}.` }],
          });
        }
        const buf = Buffer.isBuffer(chunk.datos) ? chunk.datos : Buffer.from(chunk.datos);
        if (i === 0 && (buf.length < 5 || buf.subarray(0, 5).toString('ascii') !== '%PDF-')) {
          throw new ValidationError({
            message: 'El archivo almacenado no es un PDF válido (%PDF-).',
            invalidParams: [{ name: 'documento', reason: 'Cabecera binaria %PDF- inválida.' }],
          });
        }
        totalBytes += buf.length;
        hasher.update(buf);
      }

      if (totalBytes !== Number(carga.tamano_bytes)) {
        throw new ValidationError({
          message: 'El tamaño real del PDF almacenado no coincide con el declarado.',
          invalidParams: [
            {
              name: 'tamanoBytes',
              reason: `Recibido: ${totalBytes} bytes; esperado: ${carga.tamano_bytes} bytes.`,
            },
          ],
        });
      }

      const sha256Servidor = hasher.digest('hex');
      if (sha256Servidor !== carga.sha256) {
        throw new ValidationError({
          message: 'Discrepancia de integridad criptográfica: el SHA-256 calculado en el servidor no coincide con el enviado.',
          invalidParams: [
            {
              name: 'sha256Hash',
              reason: 'La huella SHA-256 real del documento no coincide con la declarada.',
            },
          ],
        });
      }

      const updated = await pool.query<{ carga_id: string }>(
        `UPDATE sigd_doc.carga_documento
            SET s3_key=$1, estado='CONFIRMADO'
          WHERE carga_id=$2 AND estado='PENDIENTE'
          RETURNING carga_id`,
        [key, carga.carga_id],
      );
      if (!updated.rowCount) {
        throw new ValidationError({
          message: 'No fue posible confirmar el documento.',
          invalidParams: [{ name: 'cargaId', reason: 'La carga ya fue procesada.' }],
        });
      }

      res.status(201).json({
        idDocumentoAdjunto: carga.carga_id,
        s3Key: key,
        sha256: sha256Servidor,
        verificadoServidor: true,
        confirmado: true,
      });
      return;
    }

    // Flujo S3 / MinIO cuando S3_ENDPOINT está habilitado
    const response = await fetch(generarUrlPresigned(carga.s3_key, config, { metodo: 'GET' }));
    if (!response.ok) {
      throw new ValidationError({
        message: 'No existe el archivo cargado en el almacenamiento.',
        invalidParams: [{ name: 'documento', reason: 'No existe el archivo cargado.' }],
      });
    }
    if (Number(response.headers.get('content-length')) !== Number(carga.tamano_bytes)) {
      throw new ValidationError({
        message: 'El tamaño del archivo en almacenamiento no coincide con el declarado.',
        invalidParams: [{ name: 'tamanoBytes', reason: 'Tamaño inconsistente en almacenamiento.' }],
      });
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const sha256Servidor = crypto.createHash('sha256').update(bytes).digest('hex');
    if (
      bytes.length !== Number(carga.tamano_bytes) ||
      bytes.subarray(0, 5).toString('ascii') !== '%PDF-' ||
      sha256Servidor !== carga.sha256
    ) {
      throw new ValidationError({
        message: 'El PDF, su tamaño o su huella SHA-256 no coincide con lo declarado.',
        invalidParams: [{ name: 'documento', reason: 'El PDF, tamano o SHA-256 no coincide.' }],
      });
    }

    const saved = await fetch(
      generarUrlPresigned(key, config, { metodo: 'PUT', contentType: 'application/pdf' }),
      { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: new Uint8Array(bytes) },
    );
    if (!saved.ok) throw new Error('No se pudo guardar el PDF verificado.');

    const updated = await pool.query<{ carga_id: string }>(
      `UPDATE sigd_doc.carga_documento
          SET s3_key=$1, estado='CONFIRMADO'
        WHERE carga_id=$2 AND estado='PENDIENTE'
        RETURNING carga_id`,
      [key, carga.carga_id],
    );
    if (!updated.rowCount) {
      throw new ValidationError({ invalidParams: [{ name: 'cargaId', reason: 'Estado no pendiente.' }] });
    }
    res.status(201).json({
      idDocumentoAdjunto: carga.carga_id,
      s3Key: key,
      sha256: sha256Servidor,
      verificadoServidor: true,
      confirmado: true,
    });
  });

  // Retirar o reemplazar una carga temporal antes de radicar el expediente
  router.delete('/storage/cargas/:cargaId', async (req, res) => {
    const cuenta = await cuentaActual(pool, req);
    const cargaId = z.string().uuid().parse(req.params.cargaId);
    const deleted = await pool.query<{ carga_id: string }>(
      `DELETE FROM sigd_doc.carga_documento
        WHERE carga_id = $1
          AND usuario_id = $2
          AND expediente_id IS NULL
          AND estado IN ('PENDIENTE', 'CONFIRMADO')
        RETURNING carga_id`,
      [cargaId, cuenta.id_usuario],
    );
    if (!deleted.rowCount) {
      throw new NotFoundError({ detail: 'La carga temporal no existe o ya fue vinculada.' });
    }
    res.status(200).json({ eliminado: true, cargaId });
  });

  // Autorización de descarga para adjuntos de expedientes y notificaciones de casilla
  router.get('/storage/download/:bucket/*key', async (req, res) => {
    const cuenta = await cuentaActual(pool, req);
    const bucket = String(req.params.bucket);
    const key = Array.isArray(req.params.key) ? req.params.key.join('/') : String(req.params.key);
    const { rows } = await pool.query<{
      autorizado: boolean;
      carga_id?: string | null;
      expediente_id: string | null;
      es_solicitante: boolean;
    }>(
      `SELECT true AS autorizado, d.documento_adjunto_id::text AS carga_id,
              e.expediente_id::text AS expediente_id, (e.solicitante_id = $4) AS es_solicitante
         FROM sigd_doc.documento_adjunto d
         JOIN sigd_tra.expediente e USING(expediente_id)
        WHERE d.s3_bucket=$1 AND d.s3_key=$2
          AND (e.solicitante_id=$4 OR $5::boolean)
       UNION ALL
       SELECT true AS autorizado, c.carga_id::text AS carga_id,
              c.expediente_id::text AS expediente_id, true AS es_solicitante
         FROM sigd_auth.notificacion_casilla n
         JOIN sigd_doc.carga_documento c ON c.s3_bucket=$1 AND c.s3_key=$2
        WHERE n.usuario_id=$3
          AND n.documento_url='s3://' || $1 || '/' || $2
          AND c.estado IN ('CONFIRMADO', 'VINCULADO')
       UNION ALL
       SELECT true AS autorizado, NULL::text AS carga_id,
              NULL::text AS expediente_id, true AS es_solicitante
         FROM sigd_auth.notificacion_casilla n
         JOIN sigd_doc.firma_digital_documento f
           ON f.s3_bucket = $1 AND f.s3_key = $2
        WHERE n.usuario_id = $3
          AND n.documento_url = 's3://' || $1 || '/' || $2
       ORDER BY es_solicitante DESC
       LIMIT 1`,
      [bucket, key, cuenta.id_usuario, cuenta.id_persona, cuenta.permisos.includes('EXPEDIENTE_LEER')],
    );
    const archivo = rows[0];
    if (!archivo) throw new NotFoundError();
    if (archivo.expediente_id && !archivo.es_solicitante) {
      if (!cuenta.permisos.includes('EXPEDIENTE_LEER')) throw new ForbiddenError();
      await verificarAccesoExpediente(pool, cuenta.id_usuario, archivo.expediente_id, cuenta.roles[0]);
    }

    const downloadUrl =
      bucket === PG_STORAGE_BUCKET && archivo.carga_id
        ? construirUrlDescargaPg(req, cuenta.id_usuario, cuenta.roles[0], archivo.carga_id, config.presignExpirationSegundos)
        : generarUrlPresigned(key, { ...configPublica, bucket }, { metodo: 'GET' });

    res.json({
      downloadUrl,
      expiraEnSegundos: config.presignExpirationSegundos,
    });
  });

  // Descarga autenticada con token firmado de corto alcance (?sig=...) para documentos en BD
  router.get('/storage/archivo/:cargaId', async (req, res) => {
    const cargaId = z.string().uuid().parse(req.params.cargaId);
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    if (!sig) throw new UnauthorizedError({ detail: 'Firma temporal de descarga requerida.' });
    const claims = verificarTokenDescargaStorage(sig);
    if (claims.resource !== cargaId) {
      throw new ForbiddenError({ detail: 'El enlace firmado no corresponde al documento solicitado.' });
    }

    const metaRes = await pool.query<FilaCarga>(
      `SELECT carga_id, usuario_id, nombre_archivo, tamano_bytes, sha256, s3_bucket, s3_key, estado, expediente_id
         FROM sigd_doc.carga_documento
        WHERE carga_id = $1
          AND s3_bucket = $2
          AND estado IN ('CONFIRMADO', 'VINCULADO')`,
      [cargaId, PG_STORAGE_BUCKET],
    );
    const carga = metaRes.rows[0];
    if (!carga) throw new NotFoundError({ detail: 'Documento no encontrado.' });
    await verificarAccesoCargaFirmada(pool, cargaId, claims.sub, claims.rolActivo);

    const totalBytes = Number(carga.tamano_bytes);
    const chunkRes = await pool.query<FilaChunk>(
      `SELECT indice_chunk, datos, tamano_bytes
         FROM sigd_doc.carga_documento_chunk
        WHERE carga_id = $1
        ORDER BY indice_chunk ASC`,
      [cargaId],
    );
    if (chunkRes.rows.length === 0) throw new NotFoundError({ detail: 'Contenido documental no disponible.' });

    const nombreSeguro = sanitizarNombreDescarga(carga.nombre_archivo);
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    const rango = parsearRangoBytes(req.get('range'), totalBytes);
    if (rango === 'INVALID') {
      res.status(416).set('Content-Range', `bytes */${totalBytes}`).end();
      return;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', `${disposition}; filename="${nombreSeguro}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-SHA256', carga.sha256);

    if (rango) {
      const length = rango.end - rango.start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${rango.start}-${rango.end}/${totalBytes}`);
      res.setHeader('Content-Length', String(length));

      let offset = 0;
      for (const ch of chunkRes.rows) {
        const buf = Buffer.isBuffer(ch.datos) ? ch.datos : Buffer.from(ch.datos);
        const chunkStart = offset;
        const chunkEnd = offset + buf.length - 1;
        offset += buf.length;
        if (chunkEnd < rango.start) continue;
        if (chunkStart > rango.end) break;
        const sliceStart = Math.max(0, rango.start - chunkStart);
        const sliceEnd = Math.min(buf.length, rango.end - chunkStart + 1);
        res.write(buf.subarray(sliceStart, sliceEnd));
      }
      res.end();
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(totalBytes));
    for (const ch of chunkRes.rows) {
      const buf = Buffer.isBuffer(ch.datos) ? ch.datos : Buffer.from(ch.datos);
      res.write(buf);
    }
    res.end();
  });

  // Metadatos y descarga por fragmentos para archivos > 4.5 MB en entornos serverless
  router.get('/storage/archivo/:cargaId/meta', async (req, res) => {
    const cargaId = z.string().uuid().parse(req.params.cargaId);
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    if (!sig) throw new UnauthorizedError({ detail: 'Firma temporal requerida.' });
    const claims = verificarTokenDescargaStorage(sig);
    if (claims.resource !== cargaId) throw new ForbiddenError();
    await verificarAccesoCargaFirmada(pool, cargaId, claims.sub, claims.rolActivo);

    const metaRes = await pool.query<{
      carga_id: string;
      nombre_archivo: string;
      tamano_bytes: string | number;
      sha256: string;
      total_chunks: number;
    }>(
      `SELECT c.carga_id, c.nombre_archivo, c.tamano_bytes, c.sha256,
              (SELECT count(*)::int FROM sigd_doc.carga_documento_chunk ch WHERE ch.carga_id = c.carga_id) AS total_chunks
         FROM sigd_doc.carga_documento c
        WHERE c.carga_id = $1 AND c.s3_bucket = $2 AND c.estado IN ('CONFIRMADO', 'VINCULADO')`,
      [cargaId, PG_STORAGE_BUCKET],
    );
    const meta = metaRes.rows[0];
    if (!meta) throw new NotFoundError();
    res.json({
      cargaId: meta.carga_id,
      nombreArchivo: meta.nombre_archivo,
      tamanoBytes: Number(meta.tamano_bytes),
      sha256: meta.sha256,
      totalChunks: meta.total_chunks,
    });
  });

  router.get('/storage/archivo/:cargaId/chunks/:indice', async (req, res) => {
    const cargaId = z.string().uuid().parse(req.params.cargaId);
    const indice = z.coerce.number().int().min(0).max(MAX_CHUNKS_POR_ARCHIVO).parse(req.params.indice);
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    if (!sig) throw new UnauthorizedError({ detail: 'Firma temporal requerida.' });
    const claims = verificarTokenDescargaStorage(sig);
    if (claims.resource !== cargaId) throw new ForbiddenError();
    await verificarAccesoCargaFirmada(pool, cargaId, claims.sub, claims.rolActivo);

    const chunkRes = await pool.query<{ datos: Buffer }>(
      `SELECT ch.datos
         FROM sigd_doc.carga_documento_chunk ch
         JOIN sigd_doc.carga_documento c USING (carga_id)
        WHERE ch.carga_id = $1
          AND ch.indice_chunk = $2
          AND c.s3_bucket = $3
          AND c.estado IN ('CONFIRMADO', 'VINCULADO')`,
      [cargaId, indice, PG_STORAGE_BUCKET],
    );
    const chunk = chunkRes.rows[0];
    if (!chunk) throw new NotFoundError();
    const buf = Buffer.isBuffer(chunk.datos) ? chunk.datos : Buffer.from(chunk.datos);
    res
      .status(200)
      .set({
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(buf.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      .end(buf);
  });

  return router;
}
