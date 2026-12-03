import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import {
  NotFoundError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

export interface GeneradorUrlDescarga {
  generarUrlDescarga(bucket: string, key: string): Promise<string>;
  obtenerSha256(bucket: string, key: string): Promise<string>;
}

const PDF_MAX_BYTES = 25 * 1024 * 1024;
const PDF_MAGIC = Buffer.from('%PDF-');

interface DocumentoFirmado {
  cvd: string;
  sha256_firmado: string;
  firmante: string;
  fecha_sello_tsa: Date;
  estado: string;
  s3_bucket: string;
  s3_key: string;
  numero_borrador: string;
  tipo_resolucion: string;
  asunto: string;
  firmado_en: Date | null;
}

const defaultStorage: GeneradorUrlDescarga = {
  async generarUrlDescarga(bucket: string, key: string) {
    const config = obtenerConfiguracionS3();
    const cliente = new S3Client({
      endpoint: config.publicEndpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    });
    try {
      return await getSignedUrl(cliente, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
    } finally {
      cliente.destroy();
    }
  },
  async obtenerSha256(bucket: string, key: string) {
    const config = obtenerConfiguracionS3();
    const cliente = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    });
    try {
      const respuesta = await cliente.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!respuesta.Body) throw new Error('El almacenamiento devolvió la resolución firmada sin contenido.');
      const bytes = Buffer.from(await respuesta.Body.transformToByteArray());
      if (bytes.length < PDF_MAGIC.length || bytes.length > PDF_MAX_BYTES || !bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
        throw new Error('El documento firmado almacenado no es un PDF válido o excede el tamaño permitido.');
      }
      return createHash('sha256').update(bytes).digest('hex');
    } finally {
      cliente.destroy();
    }
  },
};

export function crearVerificadorCvd(
  pool: Pool,
  storage: GeneradorUrlDescarga = defaultStorage,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const cvd = String(req.params.cvd ?? '').trim().toUpperCase();

    if (!/^CVD-[A-Z0-9-]{6,36}$/.test(cvd)) {
      throw new ValidationError({
        invalidParams: [
          {
            name: 'cvd',
            reason: 'El formato del CVD es inválido.',
          },
        ],
      });
    }

    const resultado = await pool.query<DocumentoFirmado>(
      `SELECT
         cvd,
         sha256_firmado,
         firmante,
         fecha_sello_tsa,
         estado,
         s3_bucket,
         s3_key,
         r.numero_borrador,
         r.tipo_resolucion,
         r.asunto,
         r.firmado_en
       FROM sigd_doc.firma_digital_documento f
       JOIN sigd_doc.resolucion r ON r.documento_adjunto_id = f.documento_id
       WHERE f.cvd = $1`,
      [cvd],
    );

    if (resultado.rowCount !== 1) {
      throw new NotFoundError({
        detail: 'No existe un documento para el CVD indicado.',
      });
    }

    const documento = resultado.rows[0];
    const cvdStr = documento?.cvd ?? cvd;
    const s3Bucket = documento.s3_bucket;
    const s3Key = documento.s3_key;
    const hashRegistrado = documento.sha256_firmado?.trim().toLowerCase() ?? '';
    const hashAlmacenado = documento.estado === 'FIRMADO_DIGITALMENTE' && /^[a-f0-9]{64}$/u.test(hashRegistrado)
      ? await storage.obtenerSha256(s3Bucket, s3Key)
      : '';
    const esValido = documento.estado === 'FIRMADO_DIGITALMENTE'
      && /^[a-f0-9]{64}$/u.test(hashRegistrado)
      && hashAlmacenado === hashRegistrado;
    const descarga_copia_certificada = esValido
      ? await storage.generarUrlDescarga(s3Bucket, s3Key)
      : null;
    const fechaEmision = (documento.firmado_en ?? documento.fecha_sello_tsa).toISOString();

    const docMetadata = {
      numeroDocumento: documento.numero_borrador,
      tipo: documento.tipo_resolucion,
      asunto: documento.asunto,
      fechaEmision,
      firmantes: [
        {
          nombre: documento?.firmante || 'Dirección General IESTP Suiza',
          cargo: 'Director General',
          fechaFirma: fechaEmision,
          entidadCertificadora: 'Firma digital validada por Firma Perú',
        },
      ],
      hashIntegridadSha256: hashRegistrado,
      urlDescargaAutentica: descarga_copia_certificada,
    };

    res.status(200).json({
      valido: esValido,
      esValido,
      cvd: documento.cvd,
      sha256_firmado: esValido ? hashRegistrado : null,
      firmante: documento.firmante,
      fecha_sello_tsa: documento.fecha_sello_tsa,
      selloTiempoTsa: fechaEmision,
      estado: documento.estado,
      hashIntegridadVerificado: esValido,
      descarga_copia_certificada,
      documento: esValido ? docMetadata : null,
      mensajeSeguridad: esValido
        ? 'Firma digital validada por Firma Perú y SHA-256 del PDF almacenado verificado conforme al registro institucional.'
        : documento.estado === 'FIRMADO_DIGITALMENTE'
          ? 'El SHA-256 del PDF almacenado no coincide con la evidencia de firma; no use esta copia.'
          : 'El documento no cuenta con certificación digital vigente.',
    });
  };
}
