import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Pool } from 'pg';

import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { ConflictError, NotFoundError } from '../../shared/domain/errors/index.js';
import { CvdStampService } from './cvdStamp.service.js';
import { renderizarResolucionHTML, TIPOS_RESOLUCION, type ArticuloResolutivo, type TipoResolucion } from './resoluciones.service.js';

const PDF_MAX_BYTES = 25 * 1024 * 1024;
const MARGEN = 54;
const ALTO_LINEA = 15;

export interface DatosProyectarResolucion {
  expedienteId: string;
  tipoResolucion: TipoResolucion;
  asunto: string;
  visto: string;
  considerandos: string[];
  articulos: ArticuloResolutivo[];
  distribucion?: string[];
  usuarioId: string;
}
export interface ProyectoResolucion {
  id: string;
  numero: string;
  tipoResolucion: TipoResolucion;
  expedienteId: string;
  estado: string;
  asunto: string;
  visto: string;
  considerandos: string[];
  articulos: ArticuloResolutivo[];
  distribucion: string[];
  html: string;
  creadoEn: string;
  documentoId: string | null;
  nombreArchivo: string | null;
  hashSha256: string | null;
  cvd: string;
}

interface FilaResolucion {
  resolucion_id: string;
  numero_borrador: string;
  tipo_resolucion: TipoResolucion;
  expediente_id: string;
  estado: string;
  asunto: string;
  visto: string;
  considerandos: unknown;
  articulos: unknown;
  distribucion: unknown;
  contenido_html: string;
  creado_en: string;
  documento_id: string | null;
  nombre_archivo: string | null;
  sha256: string | null;
  cvd: string;
}

function arregloJson<T>(valor: unknown): T[] {
  if (Array.isArray(valor)) return valor as T[];
  if (typeof valor === 'string') {
    try {
      const analizado: unknown = JSON.parse(valor);
      return Array.isArray(analizado) ? analizado as T[] : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapearResolucion(fila: FilaResolucion): ProyectoResolucion {
  return {
    id: fila.resolucion_id,
    numero: fila.numero_borrador,
    tipoResolucion: fila.tipo_resolucion,
    expedienteId: fila.expediente_id,
    estado: fila.estado,
    asunto: fila.asunto,
    visto: fila.visto,
    considerandos: arregloJson<string>(fila.considerandos),
    articulos: arregloJson<ArticuloResolutivo>(fila.articulos),
    distribucion: arregloJson<string>(fila.distribucion),
    html: fila.contenido_html,
    creadoEn: new Date(fila.creado_en).toISOString(),
    documentoId: fila.documento_id,
    nombreArchivo: fila.nombre_archivo,
    hashSha256: fila.sha256?.trim().toLowerCase() ?? null,
    cvd: fila.cvd,
  };
}

function ajustarTexto(texto: string, fuente: PDFFont, tamano: number, ancho: number): string[] {
  const palabras = texto.trim().split(/\s+/u).filter(Boolean);
  const lineas: string[] = [];
  let actual = '';
  for (const palabra of palabras) {
    const propuesta = actual ? `${actual} ${palabra}` : palabra;
    if (fuente.widthOfTextAtSize(propuesta, tamano) <= ancho) {
      actual = propuesta;
      continue;
    }
    if (actual) lineas.push(actual);
    actual = palabra;
    if (fuente.widthOfTextAtSize(actual, tamano) > ancho) {
      let fragmento = '';
      for (const caracter of Array.from(actual)) {
        if (fuente.widthOfTextAtSize(fragmento + caracter, tamano) > ancho && fragmento) {
          lineas.push(fragmento);
          fragmento = caracter;
        } else fragmento += caracter;
      }
      actual = fragmento;
    }
  }
  if (actual) lineas.push(actual);
  return lineas.length ? lineas : [''];
}

async function crearPdfResolucion(datos: DatosProyectarResolucion, numero: string, distribucion: string[]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(numero);
  pdf.setSubject(datos.asunto);
  pdf.setCreator('Sistema Integral de Gestión Documentaria - IESTP Suiza');
  pdf.setProducer('SIGD DocuCore');
  const regular = await pdf.embedFont(StandardFonts.TimesRoman);
  const negrita = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const anchoPagina = 595.28;
  const altoPagina = 841.89;
  const anchoTexto = anchoPagina - MARGEN * 2;
  let pagina: PDFPage = pdf.addPage([anchoPagina, altoPagina]);
  let y = altoPagina - MARGEN;

  const nuevaPaginaSiHaceFalta = (lineas = 1) => {
    if (y - lineas * ALTO_LINEA < MARGEN) {
      pagina = pdf.addPage([anchoPagina, altoPagina]);
      y = altoPagina - MARGEN;
    }
  };
  const escribir = (texto: string, fuente = regular, tamano = 11, sangria = 0) => {
    const lineas = ajustarTexto(texto, fuente, tamano, anchoTexto - sangria);
    for (const linea of lineas) {
      nuevaPaginaSiHaceFalta();
      pagina.drawText(linea, { x: MARGEN + sangria, y, size: tamano, font: fuente, color: rgb(0.08, 0.08, 0.08) });
      y -= ALTO_LINEA;
    }
  };
  const tituloSeccion = (texto: string) => {
    y -= 7;
    nuevaPaginaSiHaceFalta(2);
    escribir(texto, negrita, 11);
    y -= 2;
  };

  const nombreInstitucion = 'INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO “SUIZA”';
  const lineasInstitucion = ajustarTexto(nombreInstitucion, negrita, 10, anchoTexto);
  for (const linea of lineasInstitucion) {
    pagina.drawText(linea, { x: (anchoPagina - negrita.widthOfTextAtSize(linea, 10)) / 2, y, size: 10, font: negrita });
    y -= ALTO_LINEA;
  }
  pagina.drawLine({ start: { x: MARGEN, y: y + 4 }, end: { x: anchoPagina - MARGEN, y: y + 4 }, thickness: 1.2, color: rgb(0.12, 0.12, 0.12) });
  y -= 16;
  for (const linea of ajustarTexto(datos.tipoResolucion.replaceAll('_', ' '), negrita, 11, anchoTexto)) {
    pagina.drawText(linea, { x: (anchoPagina - negrita.widthOfTextAtSize(linea, 11)) / 2, y, size: 11, font: negrita });
    y -= ALTO_LINEA;
  }
  for (const linea of ajustarTexto(`RESOLUCIÓN ${numero}`, negrita, 12, anchoTexto)) {
    pagina.drawText(linea, { x: (anchoPagina - negrita.widthOfTextAtSize(linea, 12)) / 2, y, size: 12, font: negrita });
    y -= ALTO_LINEA;
  }
  y -= 10;
  const fecha = new Intl.DateTimeFormat('es-PE', { dateStyle: 'long', timeZone: 'America/Lima' }).format(new Date());
  escribir(`Pucallpa, ${fecha}`, regular, 11);
  y -= 4;
  tituloSeccion('ASUNTO:');
  escribir(datos.asunto, regular, 11, 16);
  tituloSeccion('VISTO:');
  escribir(datos.visto, regular, 11, 16);
  tituloSeccion('CONSIDERANDO:');
  for (const considerando of datos.considerandos) escribir(considerando, regular, 11, 16);
  tituloSeccion('SE RESUELVE:');
  for (const articulo of datos.articulos) escribir(`ARTÍCULO ${articulo.numero}°.- ${articulo.texto}`, regular, 11, 16);
  if (distribucion.length > 0) {
    tituloSeccion('REGÍSTRESE, COMUNÍQUESE Y ARCHÍVESE.');
    tituloSeccion('DISTRIBUCIÓN:');
    for (const destino of distribucion) escribir(`• ${destino}`, regular, 10, 16);
  }
  y -= 26;
  escribir('La autenticidad de este documento puede verificarse en el Validador CVD institucional.', regular, 9);
  const bytes = Buffer.from(await pdf.save());
  if (bytes.length === 0 || bytes.length > PDF_MAX_BYTES) throw new Error('El PDF generado está vacío o excede el tamaño máximo permitido.');
  return bytes;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function crearResolucionFirmable(pool: Pool, datos: DatosProyectarResolucion): Promise<ProyectoResolucion> {
  const cliente = await pool.connect();
  let objectKey = '';
  let objectBucket = '';
  let objectSaved = false;
  let s3: S3Client | null = null;
  try {
    await cliente.query('BEGIN');
    const expediente = await cliente.query<{ codigo_expediente: string; estado_actual: string }>(
      `SELECT e.codigo_expediente,
              COALESCE(estado.estado_nuevo, 'REGISTRADO') AS estado_actual
         FROM sigd_doc.expediente e
         LEFT JOIN sigd_rut.estado_actual_expediente estado ON estado.expediente_id = e.expediente_id
        WHERE e.expediente_id = $1
        FOR UPDATE OF e`,
      [datos.expedienteId],
    );
    const filaExpediente = expediente.rows[0];
    if (!filaExpediente) throw new NotFoundError({ detail: 'El expediente institucional no existe.' });
    if (filaExpediente.estado_actual !== 'EN_REVISION') {
      throw new ConflictError({
        code: 'EXPEDIENTE_NO_LISTO_PARA_RESOLUCION',
        detail: 'El expediente debe estar en revisión para proyectar su resolución.',
      });
    }

    const activa = await cliente.query(
      `SELECT 1 FROM sigd_doc.resolucion
        WHERE expediente_id = $1
          AND estado IN ('BORRADOR_PENDIENTE_FIRMA', 'EN_FIRMA')
        LIMIT 1`,
      [datos.expedienteId],
    );
    if (activa.rowCount) {
      throw new ConflictError({ code: 'RESOLUCION_ACTIVA_EXISTENTE', detail: 'El expediente ya tiene una resolución pendiente de firma.' });
    }

    const anio = Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'America/Lima' }).format(new Date()));
    await cliente.query(
      `INSERT INTO sigd_doc.secuencia_anual_resolucion (anio_fiscal, secuencia)
       VALUES ($1, 0) ON CONFLICT (anio_fiscal) DO NOTHING`,
      [anio],
    );
    const correlativo = await cliente.query<{ secuencia: number }>(
      `UPDATE sigd_doc.secuencia_anual_resolucion
          SET secuencia = secuencia + 1,
              ultimo_numero_generado = 'RD-' || anio_fiscal || '-' || LPAD((secuencia + 1)::text, 6, '0'),
              actualizado_en = now()
        WHERE anio_fiscal = $1
        RETURNING secuencia`,
      [anio],
    );
    const secuencia = correlativo.rows[0]?.secuencia;
    if (!secuencia) throw new Error('No se pudo asignar el correlativo anual de resolución.');
    const numero = `RD-${anio}-${String(secuencia).padStart(6, '0')}`;
    const abreviaturaCvd: Record<TipoResolucion, string> = {
      DIRECTORAL_TITULACION: 'TIT',
      DIRECTORAL_CONVALIDACION: 'CONV',
      DIRECTORAL_ADMINISTRATIVA: 'ADMIN',
    };
    const cvd = `CVD-${anio}-${abreviaturaCvd[datos.tipoResolucion]}-${String(secuencia).padStart(6, '0')}-${randomBytes(8).toString('hex').toUpperCase()}`;
    const resolucionId = randomUUID();
    const documentoId = randomUUID();
    const nombreArchivo = `${numero}.pdf`;
    const distribucion = datos.distribucion ?? [];
    const contenidoHtml = renderizarResolucionHTML({
      numero,
      tipoResolucion: datos.tipoResolucion,
      asunto: datos.asunto,
      visto: datos.visto,
      considerandos: datos.considerandos,
      articulos: datos.articulos,
      distribucion,
    });
    const pdfBase = await crearPdfResolucion(datos, numero, distribucion);
    const portalPublico = process.env.SIGD_PUBLIC_URL?.trim() || 'https://sigd-web-fronted.vercel.app';
    let urlPortal: URL;
    try {
      urlPortal = new URL(portalPublico);
    } catch {
      throw new Error('SIGD_PUBLIC_URL debe ser una dirección HTTPS válida para generar el QR de verificación.');
    }
    if (urlPortal.protocol !== 'https:') {
      throw new Error('SIGD_PUBLIC_URL debe usar HTTPS para generar el QR de verificación.');
    }
    const pdfSelladoCvd = await new CvdStampService(urlPortal.origin).estampar(pdfBase, cvd);
    const bytes = Buffer.from(pdfSelladoCvd);
    if (bytes.length === 0 || bytes.length > PDF_MAX_BYTES) throw new Error('El PDF firmado excede el tamaño máximo permitido.');
    const hash = sha256(bytes);
    const configS3 = obtenerConfiguracionS3();
    objectBucket = configS3.bucket;
    objectKey = `resoluciones/${datos.expedienteId}/${resolucionId}/${nombreArchivo}`;
    s3 = new S3Client({
      endpoint: configS3.endpoint,
      region: configS3.region,
      forcePathStyle: configS3.forcePathStyle,
      credentials: { accessKeyId: configS3.accessKey, secretAccessKey: configS3.secretKey },
    });
    await s3.send(new PutObjectCommand({
      Bucket: objectBucket,
      Key: objectKey,
      Body: bytes,
      ContentType: 'application/pdf',
      Metadata: { sha256: hash, expediente: filaExpediente.codigo_expediente },
    }));
    objectSaved = true;

    const tipo = await cliente.query<{ tipo_documental_id: string }>(
      `SELECT tipo_documental_id FROM sigd_doc.tipo_documento
        WHERE codigo = 'RESOLUCION_DIRECTORAL' AND vigente AND exige_firma`,
    );
    if (!tipo.rows[0]) throw new Error('No está habilitado el tipo documental RESOLUCION_DIRECTORAL firmable. Aplique la migración de Firma Perú.');

    await cliente.query(
      `INSERT INTO sigd_doc.documento_adjunto
         (documento_adjunto_id, expediente_id, tipo_documental_id, nombre_archivo,
          s3_bucket, s3_key, sha256, tamano_bytes, mime_type, magic_bytes, subido_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'application/pdf', $9, $10)`,
      [documentoId, datos.expedienteId, tipo.rows[0].tipo_documental_id, nombreArchivo,
        objectBucket, objectKey, hash, bytes.length, bytes.subarray(0, 8).toString('hex'), datos.usuarioId],
    );
    await cliente.query(
      `INSERT INTO sigd_doc.resolucion
         (resolucion_id, expediente_id, documento_adjunto_id, numero_borrador,
          cvd, tipo_resolucion, asunto, estado, fecha_proyeccion, proyectado_por,
          visto, considerandos, articulos, distribucion, contenido_html)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'BORRADOR_PENDIENTE_FIRMA', CURRENT_DATE, $8,
               $9, $10::jsonb, $11::jsonb, $12::jsonb, $13)`,
      [resolucionId, datos.expedienteId, documentoId, numero, cvd, datos.tipoResolucion, datos.asunto,
        datos.usuarioId, datos.visto, JSON.stringify(datos.considerandos), JSON.stringify(datos.articulos),
        JSON.stringify(distribucion), contenidoHtml],
    );
    const { rows } = await cliente.query<FilaResolucion>(
      `SELECT r.resolucion_id, r.numero_borrador, r.cvd, r.tipo_resolucion, r.expediente_id,
              r.estado, r.asunto, r.visto, r.considerandos, r.articulos, r.distribucion,
              r.contenido_html, r.creado_en::text,
              a.documento_adjunto_id AS documento_id, a.nombre_archivo, a.sha256
         FROM sigd_doc.resolucion r
         JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = r.documento_adjunto_id
        WHERE r.resolucion_id = $1`,
      [resolucionId],
    );
    await cliente.query('COMMIT');
    return mapearResolucion(rows[0]);
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => undefined);
    if (objectSaved && s3) await s3.send(new DeleteObjectCommand({ Bucket: objectBucket, Key: objectKey })).catch(() => undefined);
    throw error;
  } finally {
    s3?.destroy();
    cliente.release();
  }
}

export async function obtenerResolucionFirmable(pool: Pool, id: string): Promise<ProyectoResolucion | null> {
  const resultado = await pool.query<FilaResolucion>(
    `SELECT r.resolucion_id, r.numero_borrador, r.cvd, r.tipo_resolucion, r.expediente_id,
            r.estado, r.asunto, r.visto, r.considerandos, r.articulos, r.distribucion,
            r.contenido_html, r.creado_en::text,
            a.documento_adjunto_id AS documento_id, a.nombre_archivo, a.sha256
       FROM sigd_doc.resolucion r
       LEFT JOIN sigd_doc.documento_adjunto a ON a.documento_adjunto_id = r.documento_adjunto_id
      WHERE r.resolucion_id = $1`,
    [id],
  );
  return resultado.rows[0] ? mapearResolucion(resultado.rows[0]) : null;
}
