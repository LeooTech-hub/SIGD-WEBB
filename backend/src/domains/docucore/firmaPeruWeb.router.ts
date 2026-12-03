import { createHash, randomUUID } from 'node:crypto';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { z } from 'zod';

import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { autenticarJwt, verificarFacultadFirma, ROLES_FIRMA } from '../../core/auth/auth.guard.js';
import { cuentaActual } from '../../core/auth/cuenta-actual.js';
import { ForbiddenError, UnauthorizedError } from '../../shared/domain/errors/index.js';
import {
  verificarAccesoExpediente,
} from './docucore.security.js';
import {
  generarTokenFirmaPeru,
  TTL_SESION_FIRMA_PERU_SEGUNDOS,
  type FirmaPeruSessionStore,
  type SesionFirmaPeru,
} from './firmaPeruSession.store.js';
import { registrarCallbackRefirma } from './callbackRefirma.service.js';
import { resolverHostPublicoFirmaPeru } from './firmaPeruConfig.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import { atenderExpediente } from '../rutadoc/derivaciones.service.js';
import { despacharOutboxInmediato } from '../../audit/outbox-inmediato.js';

const PDF_MAX_BYTES = 25 * 1024 * 1024;
const PDF_MAGIC = Buffer.from('%PDF-');
const BASE_URL_FIRMADOR = 'https://apps.firmaperu.gob.pe/web/clientweb/firmaperu.min.js';

interface ConfiguracionFirmaPeru {
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  validadorUrl: string;
  validadorCredencial: string;
  hostPublico: string;
}

interface ResolucionFirmable {
  resolucion_id: string;
  expediente_id: string;
  cut: string;
  numero_borrador: string;
  tipo_resolucion: string;
  asunto: string;
  documento_id: string;
  nombre_archivo: string;
  s3_bucket: string;
  s3_key: string;
  sha256: string;
}

export interface RespuestaValidador {
  result?: unknown;
  signatures?: unknown;
  validSignatures?: unknown;
  trustedSignatures?: unknown;
  listSignatures?: unknown;
  errorMessage?: unknown;
}

interface FirmaValidada {
  firmante: string;
  fechaTsa: Date;
}

let tokenProveedorCache: { token: string; expiraEn: number } | null = null;

function errorRespuesta(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ code, message, retryable: status >= 500 });
}

function normalizarTexto(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function leerConfiguracion(): { config: ConfiguracionFirmaPeru | null; faltantes: string[] } {
  const faltantes: string[] = [];
  const clientId = process.env.FIRMA_PERU_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.FIRMA_PERU_CLIENT_SECRET?.trim() ?? '';
  const tokenUrl = process.env.FIRMA_PERU_TOKEN_URL?.trim() ?? '';
  const validadorUrl = process.env.FIRMA_PERU_VALIDATOR_URL?.trim() ?? '';
  const validadorCredencial = process.env.FIRMA_PERU_VALIDATOR_CREDENTIAL?.trim() ?? '';
  const hostPublico = resolverHostPublicoFirmaPeru();
  const s3AccessKey = process.env.S3_ACCESS_KEY?.trim() ?? '';
  const s3SecretKey = process.env.S3_SECRET_KEY?.trim() ?? '';
  const esCredencialEjemplo = (valor: string) => /^(EXAMPLE|REPLACE|CHANGE_ME)/iu.test(valor);

  if (!clientId || !clientSecret || !tokenUrl) faltantes.push('Falta habilitar las credenciales del Firmador Web Firma Perú.');
  if (!validadorUrl || !validadorCredencial) faltantes.push('Falta habilitar el Validador Firma Perú en la red de servidores institucional.');
  if (!process.env.REDIS_URL) faltantes.push('Falta configurar Redis para proteger las sesiones de firma.');
  if (!process.env.S3_ENDPOINT || !s3AccessKey || !s3SecretKey ||
      esCredencialEjemplo(s3AccessKey) || esCredencialEjemplo(s3SecretKey)) {
    faltantes.push('Falta configurar el almacenamiento de documentos institucional.');
  }

  try {
    if (new URL(tokenUrl).protocol !== 'https:') throw new Error('https requerido');
  } catch {
    if (clientId && clientSecret && tokenUrl) faltantes.push('La URL de obtención de credenciales del Firmador no es HTTPS válida.');
  }
  try {
    if (new URL(hostPublico).protocol !== 'https:') throw new Error('https requerido');
  } catch {
    faltantes.push('Falta una URL HTTPS pública para que el director descargue y devuelva el PDF firmado.');
  }
  try {
    const validador = new URL(validadorUrl);
    if (!['http:', 'https:'].includes(validador.protocol)) throw new Error('esquema inválido');
  } catch {
    if (validadorUrl) faltantes.push('La URL del Validador Firma Perú no es válida.');
  }

  if (faltantes.length > 0) return { config: null, faltantes };
  return {
    config: { clientId, clientSecret, tokenUrl, validadorUrl, validadorCredencial, hostPublico: hostPublico.replace(/\/+$/u, '') },
    faltantes,
  };
}

function crearClienteS3(): { cliente: S3Client; bucket: string } {
  const config = obtenerConfiguracionS3();
  return {
    cliente: new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
    }),
    bucket: config.bucket,
  };
}

async function obtenerObjetoS3(bucket: string, key: string): Promise<Buffer> {
  const { cliente } = crearClienteS3();
  try {
    const response = await cliente.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!response.Body) throw new Error('El almacenamiento devolvió el documento sin contenido.');
    const bytes = Buffer.from(await response.Body.transformToByteArray());
    if (bytes.length === 0 || bytes.length > PDF_MAX_BYTES || !bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
      throw new Error('El documento original no es un PDF válido o excede el tamaño permitido.');
    }
    return bytes;
  } finally {
    cliente.destroy();
  }
}

async function guardarObjetoS3(bucket: string, key: string, bytes: Buffer): Promise<void> {
  const { cliente } = crearClienteS3();
  try {
    await cliente.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: bytes,
      ContentType: 'application/pdf',
      Metadata: { sha256: sha256(bytes) },
    }));
  } finally {
    cliente.destroy();
  }
}

async function eliminarObjetoS3(bucket: string, key: string): Promise<void> {
  const { cliente } = crearClienteS3();
  try {
    await cliente.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } finally {
    cliente.destroy();
  }
}

function duracionToken(token: string, expiracionIndicada: unknown): number {
  if (typeof expiracionIndicada === 'number' && Number.isFinite(expiracionIndicada)) {
    return Math.max(60, expiracionIndicada);
  }
  try {
    const payload = token.split('.')[1];
    if (payload) {
      const exp = (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: unknown }).exp;
      if (typeof exp === 'number' && exp > Date.now() / 1000) return exp - Date.now() / 1000;
    }
  } catch {
    // Si el proveedor entrega un JWT opaco, se reutiliza por una ventana corta.
  }
  return 300;
}

async function obtenerTokenProveedor(config: ConfiguracionFirmaPeru): Promise<string> {
  if (tokenProveedorCache && tokenProveedorCache.expiraEn > Date.now() + 30_000) {
    return tokenProveedorCache.token;
  }
  const respuesta = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!respuesta.ok) throw new Error(`Firma Perú no pudo emitir el token de integración (${respuesta.status}).`);
  const payload = await respuesta.json() as Record<string, unknown>;
  const token = typeof payload.access_token === 'string'
    ? payload.access_token
    : typeof payload.token === 'string'
      ? payload.token
      : '';
  if (!token) throw new Error('La respuesta del Firmador no contiene un token de integración.');
  const vidaSegundos = duracionToken(token, payload.expires_in);
  tokenProveedorCache = { token, expiraEn: Date.now() + Math.max(60, vidaSegundos - 30) * 1000 };
  return token;
}

function construirUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/u, '')}${path}`;
}

async function buscarResolucionFirmable(pool: Pool, resolucionId: string): Promise<ResolucionFirmable | null> {
  const resultado = await pool.query<ResolucionFirmable>(
    `SELECT r.resolucion_id,
            r.expediente_id,
            e.codigo_expediente AS cut,
            r.numero_borrador,
            r.tipo_resolucion,
            r.asunto,
            a.documento_adjunto_id AS documento_id,
            a.nombre_archivo,
            a.s3_bucket,
            a.s3_key,
            a.sha256
       FROM sigd_doc.resolucion r
       JOIN sigd_doc.expediente e ON e.expediente_id = r.expediente_id
       JOIN sigd_doc.documento_adjunto a
         ON a.documento_adjunto_id = r.documento_adjunto_id
        AND a.expediente_id = r.expediente_id
       JOIN sigd_doc.tipo_documento td
         ON td.tipo_documental_id = a.tipo_documental_id
        AND td.vigente AND td.exige_firma
      WHERE r.resolucion_id = $1
        AND r.estado = 'EN_FIRMA'`,
    [resolucionId],
  );
  return resultado.rows[0] ?? null;
}

async function obtenerIdentidadFirmante(pool: Pool, usuarioId: string): Promise<{ nombre: string; dni: string } | null> {
  const resultado = await pool.query<{ nombre: string; dni: string }>(
    `SELECT COALESCE(NULLIF(BTRIM(pn.nombre_completo), ''), BTRIM(CONCAT_WS(' ', pn.nombres, pn.apellidos))) AS nombre,
            BTRIM(p.id_documento) AS dni
       FROM sigd_auth.cuenta_usuario c
       JOIN sigd_auth.persona p ON p.id_persona = c.id_persona
       JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
      WHERE c.id_usuario = $1
        AND c.activo
        AND p.tipo_documento_codigo = 'DNI'`,
    [usuarioId],
  );
  const fila = resultado.rows[0];
  if (!fila || !/^\d{8}$/u.test(fila.dni)) return null;
  return { nombre: fila.nombre, dni: fila.dni };
}

function leerTokenUrl(req: Request): string {
  const token = req.query.token;
  return typeof token === 'string' ? token : '';
}

function leerBoundary(contentType: string): string | null {
  const resultado = /boundary=(?:"([^"]+)"|([^;]+))/iu.exec(contentType);
  return (resultado?.[1] ?? resultado?.[2] ?? '').trim() || null;
}

function extraerArchivoFirmado(body: unknown, contentType: string): Buffer | null {
  if (!Buffer.isBuffer(body)) return null;
  const boundary = leerBoundary(contentType);
  if (!boundary || boundary.length > 200) return null;
  const separador = Buffer.from(`--${boundary}`);
  let inicio = body.indexOf(separador);
  let archivo: Buffer | null = null;
  let partes = 0;
  while (inicio >= 0) {
    inicio += separador.length;
    if (body.subarray(inicio, inicio + 2).equals(Buffer.from('--'))) break;
    if (!body.subarray(inicio, inicio + 2).equals(Buffer.from('\r\n'))) return null;
    const finCabeceras = body.indexOf(Buffer.from('\r\n\r\n'), inicio + 2);
    if (finCabeceras < 0) return null;
    const cabeceras = body.subarray(inicio + 2, finCabeceras).toString('latin1');
    const finParte = body.indexOf(Buffer.from(`\r\n--${boundary}`), finCabeceras + 4);
    if (finParte < 0) return null;
    partes += 1;
    const esArchivoFirmado = /content-disposition:\s*form-data;[^\r\n]*name="signed_file"[^\r\n]*filename="[^"]+"/iu.test(cabeceras);
    if (!esArchivoFirmado || !/content-type:\s*application\/pdf/iu.test(cabeceras) || partes !== 1) return null;
    archivo = body.subarray(finCabeceras + 4, finParte);
    inicio = finParte + 2;
    inicio = body.indexOf(separador, inicio);
  }
  return archivo;
}

function parsearFechaTsa(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const iso = new Date(value);
  if (!Number.isNaN(iso.getTime())) return iso;
  const fecha = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})([+-])(\d{2}):?(\d{2})$/u.exec(value.trim());
  if (!fecha) return null;
  const [, dia, mes, anio, hora, minuto, segundo, signo, offsetHora, offsetMinuto] = fecha;
  const valorIso = `${anio}-${mes}-${dia}T${hora}:${minuto}:${segundo}${signo}${offsetHora}:${offsetMinuto}`;
  const resultado = new Date(valorIso);
  return Number.isNaN(resultado.getTime()) ? null : resultado;
}

export function validarRespuestaFirmador(datos: RespuestaValidador, dni: string): FirmaValidada {
  if (normalizarTexto(String(datos.result ?? '')) !== 'RESULTADO VALIDO') {
    throw new Error('El Validador Firma Perú no declaró válida la firma digital.');
  }
  const totalFirmas = Number(datos.signatures);
  const firmasValidas = Number(datos.validSignatures);
  if (datos.trustedSignatures !== true || totalFirmas !== 1 || firmasValidas !== 1 || !Array.isArray(datos.listSignatures)) {
    throw new Error('El Validador no confirmó exactamente una firma válida y confiable.');
  }

  const firma = (datos.listSignatures as Array<Record<string, unknown>>).find((item) => {
    const estado = normalizarTexto(String(item.status ?? ''));
    const subjectDN = String(item.subjectDN ?? '');
    const dniCertificado = /(?:^|,)\s*SERIALNUMBER\s*=\s*(?:PNOPE-)?(\d{8})(?=,|$)/iu.exec(subjectDN)?.[1];
    return estado === 'VALIDO' && dniCertificado === dni;
  });
  if (!firma) throw new Error('La firma no corresponde al DNI del director autenticado.');
  const formato = normalizarTexto(String(firma.format ?? ''));
  if (!formato.includes('PADES')) throw new Error('La firma recibida no tiene formato PAdES.');
  const fechaTsa = parsearFechaTsa(firma.tsaDate);
  if (!fechaTsa) throw new Error('El Validador no confirmó el sello de tiempo de la firma.');
  const firmante = String(firma.signer ?? firma.subjectDN ?? '').trim();
  if (!firmante) throw new Error('El Validador no informó la identidad del firmante.');
  return { firmante, fechaTsa };
}

async function validarConFirmaPeru(
  config: ConfiguracionFirmaPeru,
  documento: Buffer,
  nombreArchivo: string,
  dni: string,
): Promise<FirmaValidada> {
  const formulario = new FormData();
  formulario.append('param', JSON.stringify({ documentExtension: 'pdf' }));
  formulario.append('credential', config.validadorCredencial);
  formulario.append('signed', new Blob([documento], { type: 'application/pdf' }), nombreArchivo);
  const endpoint = `${config.validadorUrl.replace(/\/+$/u, '')}/api/validation`;
  const respuesta = await fetch(endpoint, { method: 'POST', body: formulario, signal: AbortSignal.timeout(45_000) });
  if (!respuesta.ok) throw new Error(`El Validador Firma Perú respondió ${respuesta.status}.`);
  const payload = await respuesta.json() as RespuestaValidador;
  return validarRespuestaFirmador(payload, dni);
}

async function extraerDniFirmante(
  pool: Pool,
  idUsuario: string,
  expedienteId: string,
  tipoResolucion: string,
  roles: string[],
): Promise<void> {
  const facultad = await verificarFacultadFirma(pool, idUsuario, roles);
  if (!facultad.puedeFirmar || (!facultad.facultadGlobal && !facultad.tiposAutorizados.includes(tipoResolucion))) {
    throw new ForbiddenError({ detail: facultad.motivo ?? 'No tiene facultad vigente para firmar esta resolución.' });
  }
  await verificarAccesoExpediente(pool, idUsuario, expedienteId, roles[0]);
}

export function crearRouterFirmaPeru(pool: Pool, sesiones: FirmaPeruSessionStore): Router {
  const router = Router();
  const rolesFirma = async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const cuenta = await cuentaActual(pool, req);
      const tieneRolPermitido = cuenta.roles.some((rol: string) => (ROLES_FIRMA as readonly string[]).includes(rol));
      const tienePermiso = cuenta.permisos.includes('FIRMA_FIRMAR');
      if (!tieneRolPermitido && !tienePermiso) {
        const facultad = await verificarFacultadFirma(pool, cuenta.id_usuario, cuenta.roles);
        if (!facultad.puedeFirmar) {
          throw new ForbiddenError({ detail: 'Active un perfil autorizado o encargatura vigente para firmar resoluciones.' });
        }
      }
      next();
    } catch (error) {
      next(error);
    }
  };

  router.get('/estado', autenticarJwt, rolesFirma, async (req, res) => {
    try {
      const cuenta = await cuentaActual(pool, req);
      const { config: firmaPeru, faltantes } = leerConfiguracion();
      const redisDisponible = await sesiones.disponible();
      const identidad = await obtenerIdentidadFirmante(pool, cuenta.id_usuario);
      const bloqueos = [...faltantes];
      if (!redisDisponible) bloqueos.push('No se puede alcanzar Redis, requerido para evitar la reutilización de una sesión de firma.');
      if (!identidad) bloqueos.push('El perfil autenticado no tiene un DNI válido asociado a una persona natural.');
      res.json({
        proveedor: 'FIRMA_PERU_WEB',
        listo: Boolean(firmaPeru && redisDisponible && identidad),
        firmadorDisponible: Boolean(firmaPeru && redisDisponible && identidad),
        validadorDisponible: Boolean(firmaPeru && redisDisponible),
        firmanteNombre: identidad?.nombre ?? null,
        bloqueos: [...new Set(bloqueos)],
        urlFirmador: BASE_URL_FIRMADOR,
      });
    } catch (error) {
      console.error('No se pudo determinar la disponibilidad de Firma Perú:', error);
      errorRespuesta(res, 503, 'FIRMA_PERU_NO_DISPONIBLE', 'No se pudo consultar la disponibilidad de la firma digital.');
    }
  });

  router.post('/iniciar', autenticarJwt, rolesFirma, async (req, res) => {
    let sesionId: string | null = null;
    try {
      const datos = z.object({ resolucionId: z.string().uuid() }).strict().parse(req.body);
      const cuenta = await cuentaActual(pool, req);
      const identidad = await obtenerIdentidadFirmante(pool, cuenta.id_usuario);
      if (!identidad) {
        errorRespuesta(res, 409, 'DNI_FIRMANTE_REQUERIDO', 'El usuario director debe tener un DNI válido registrado en su perfil.');
        return;
      }
      const { config, faltantes } = leerConfiguracion();
      if (!config || faltantes.length > 0 || !(await sesiones.disponible())) {
        errorRespuesta(res, 503, 'FIRMA_PERU_NO_CONFIGURADA', 'La integración institucional de Firma Perú todavía no está configurada en todos sus servicios.');
        return;
      }
      const resolucion = await buscarResolucionFirmable(pool, datos.resolucionId);
      if (!resolucion) {
        errorRespuesta(res, 409, 'RESOLUCION_NO_FIRMABLE', 'La resolución no está en EN_FIRMA o no tiene un PDF adjunto marcado para firma.');
        return;
      }
      await extraerDniFirmante(pool, cuenta.id_usuario, resolucion.expediente_id, resolucion.tipo_resolucion, cuenta.roles);

      const pdfOriginal = await obtenerObjetoS3(resolucion.s3_bucket, resolucion.s3_key);
      const hashOriginal = sha256(pdfOriginal);
      if (hashOriginal !== resolucion.sha256.trim().toLowerCase()) {
        errorRespuesta(res, 409, 'DOCUMENTO_ORIGINAL_ALTERADO', 'El SHA-256 del PDF no coincide con el registro documental; no se inició la firma.');
        return;
      }

      const id = randomUUID();
      sesionId = id;
      const paramToken = generarTokenFirmaPeru();
      const sesion: SesionFirmaPeru = {
        id,
        paramTokenHash: hashToken(paramToken),
        // El token one-shot que consume el endpoint param también limita la
        // descarga y la carga firmada hasta el fin de esta sesión.
        uploadTokenHash: hashToken(paramToken),
        usuarioId: cuenta.id_usuario,
        expedienteId: resolucion.expediente_id,
        resolucionId: resolucion.resolucion_id,
        documentoId: resolucion.documento_id,
        s3Bucket: resolucion.s3_bucket,
        s3Key: resolucion.s3_key,
        nombreArchivo: resolucion.nombre_archivo,
        hashOriginal,
        cut: resolucion.cut,
        numeroBorrador: resolucion.numero_borrador,
        asunto: resolucion.asunto,
        firmanteNombre: identidad.nombre,
        firmanteDni: identidad.dni,
        expiraEn: new Date(Date.now() + TTL_SESION_FIRMA_PERU_SEGUNDOS * 1000).toISOString(),
      };
      if (!(await sesiones.crear(sesion, paramToken, TTL_SESION_FIRMA_PERU_SEGUNDOS))) {
        errorRespuesta(res, 503, 'SESION_FIRMA_NO_DISPONIBLE', 'No se pudo crear una sesión temporal de firma. Vuelva a intentarlo.');
        return;
      }

      const paramUrl = construirUrl(config.hostPublico, `/api/v1/firma/peru/sesiones/${id}/param`);
      const parametros = Buffer.from(JSON.stringify({
        param_url: paramUrl,
        param_token: paramToken,
        document_extension: 'pdf',
      }), 'utf8').toString('base64');
      const firma = await pool.query<{ estado: string }>(
        `SELECT estado FROM sigd_doc.resolucion WHERE resolucion_id = $1`,
        [resolucion.resolucion_id],
      );
      res.status(201).json({
        sesionId: id,
        parametros: parametros,
        puertoFirmador: 48596,
        urlFirmador: BASE_URL_FIRMADOR,
        numeroBorrador: resolucion.numero_borrador,
        cut: resolucion.cut,
        asunto: resolucion.asunto,
        firmanteNombre: identidad.nombre,
        expiraEn: sesion.expiraEn,
        estadoResolucion: firma.rows[0]?.estado ?? 'EN_FIRMA',
      });
    } catch (error) {
      if (sesionId) await sesiones.eliminar(sesionId).catch(() => undefined);
      if (error instanceof z.ZodError) {
        errorRespuesta(res, 400, 'SOLICITUD_FIRMA_INVALIDA', 'Indique una resolución válida para iniciar la firma.');
        return;
      }
      if (error instanceof ForbiddenError) {
        errorRespuesta(res, 403, 'FACULTAD_FIRMA_REQUERIDA', error.detail);
        return;
      }
      if (error instanceof UnauthorizedError) {
        errorRespuesta(res, 401, 'SESION_REQUERIDA', 'Inicie sesión para continuar.');
        return;
      }
      console.error('Error al iniciar la firma Firma Perú:', error);
      errorRespuesta(res, 503, 'FIRMA_PERU_NO_DISPONIBLE', 'No se pudo iniciar la firma. Verifique los servicios y la configuración institucional.');
    }
  });

  router.post('/sesiones/:id/param', async (req, res) => {
    try {
      const id = String(req.params.id ?? '');
      const paramToken = typeof req.body?.param_token === 'string' ? req.body.param_token : '';
      if (!paramToken) {
        errorRespuesta(res, 400, 'PARAM_TOKEN_REQUERIDO', 'El token de inicio de firma es obligatorio.');
        return;
      }
      const sesion = await sesiones.consumirParametros(id, paramToken);
      if (!sesion || Date.parse(sesion.expiraEn) <= Date.now()) {
        errorRespuesta(res, 410, 'SESION_FIRMA_EXPIRADA', 'La sesión de firma expiró o ya fue utilizada. Inicie otra solicitud.');
        return;
      }
      const { config } = leerConfiguracion();
      if (!config) {
        errorRespuesta(res, 503, 'FIRMA_PERU_NO_CONFIGURADA', 'No está disponible la configuración del Firmador y Validador institucional.');
        return;
      }
      const token = await obtenerTokenProveedor(config);
      const base = construirUrl(config.hostPublico, `/api/v1/firma/peru/sesiones/${id}`);
      const parametros = {
        signatureFormat: 'PAdES',
        signatureLevel: 'T',
        signaturePackaging: 'enveloped',
        documentToSign: `${base}/documento?token=${encodeURIComponent(paramToken)}`,
        certificateFilter: `.*FIR.*${sesion.firmanteDni}.*`,
        webTsa: '',
        userTsa: '',
        passwordTsa: '',
        theme: 'claro',
        visiblePosition: true,
        contactInfo: '',
        signatureReason: `Firma de resolución ${sesion.numeroBorrador} del expediente ${sesion.cut}`,
        bachtOperation: false,
        signatureStyle: 1,
        role: 'Director General',
        stampTextSize: 14,
        stampWordWrap: 37,
        uploadDocumentSigned: `${base}/documento-firmado?token=${encodeURIComponent(paramToken)}`,
        certificationSignature: false,
        token,
      };
      res.status(200).type('text/plain').send(Buffer.from(JSON.stringify(parametros), 'utf8').toString('base64'));
    } catch (error) {
      console.error('Error al entregar parámetros de Firma Perú:', error);
      errorRespuesta(res, 503, 'PARAMETROS_FIRMA_NO_DISPONIBLES', 'No se pudieron entregar los parámetros seguros al Firmador Firma Perú.');
    }
  });

  router.get('/sesiones/:id/documento', async (req, res) => {
    try {
      const id = String(req.params.id ?? '');
      const token = leerTokenUrl(req);
      const sesion = await sesiones.obtener(id);
      if (!sesion || !token || sesion.uploadTokenHash !== hashToken(token) || Date.parse(sesion.expiraEn) <= Date.now()) {
        errorRespuesta(res, 404, 'DOCUMENTO_FIRMA_NO_DISPONIBLE', 'El documento de firma no existe o la sesión expiró.');
        return;
      }
      const bytes = await obtenerObjetoS3(sesion.s3Bucket, sesion.s3Key);
      if (sha256(bytes) !== sesion.hashOriginal) {
        errorRespuesta(res, 409, 'DOCUMENTO_ORIGINAL_ALTERADO', 'El archivo cambió desde que se inició la sesión de firma.');
        return;
      }
      res.status(200);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${sesion.nombreArchivo.replace(/["\\\r\n]/gu, '_')}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(bytes);
    } catch (error) {
      console.error('Error al entregar documento a Firma Perú:', error);
      errorRespuesta(res, 503, 'DOCUMENTO_FIRMA_NO_DISPONIBLE', 'No se pudo recuperar el PDF original.');
    }
  });

  router.post(
    '/sesiones/:id/documento-firmado',
    express.raw({ type: 'multipart/form-data', limit: PDF_MAX_BYTES + 1024 * 1024 }),
    async (req, res) => {
      let objectBucket = '';
      let objectKey = '';
      let objectSaved = false;
      try {
        const id = String(req.params.id ?? '');
        const token = leerTokenUrl(req);
        const sesion = token ? await sesiones.consumirSubida(id, token) : null;
        if (!sesion || Date.parse(sesion.expiraEn) <= Date.now()) {
          errorRespuesta(res, 410, 'SESION_FIRMA_EXPIRADA', 'La sesión ya fue utilizada o expiró. Inicie una nueva solicitud.');
          return;
        }
        const documento = extraerArchivoFirmado(req.body, String(req.headers['content-type'] ?? ''));
        if (!documento || documento.length < PDF_MAGIC.length || documento.length > PDF_MAX_BYTES || !documento.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
          errorRespuesta(res, 400, 'PDF_FIRMADO_INVALIDO', 'Firma Perú no entregó un PDF firmado válido.');
          return;
        }
        const hashFirmado = sha256(documento);
        if (hashFirmado === sesion.hashOriginal) {
          errorRespuesta(res, 422, 'DOCUMENTO_SIN_FIRMA', 'El documento recibido no contiene cambios de firma.');
          return;
        }
        const { config } = leerConfiguracion();
        if (!config) {
          errorRespuesta(res, 503, 'FIRMA_PERU_NO_CONFIGURADA', 'No está disponible el Validador institucional.');
          return;
        }
        const validacion = await validarConFirmaPeru(config, documento, sesion.nombreArchivo, sesion.firmanteDni);
        objectBucket = sesion.s3Bucket;
        objectKey = `firmados/${sesion.expedienteId}/${sesion.resolucionId}/${id}.pdf`;
        await guardarObjetoS3(objectBucket, objectKey, documento);
        objectSaved = true;

        let cvdFirmado = '';
        const cliente = await pool.connect();
        try {
          await cliente.query('BEGIN');
          cvdFirmado = await registrarCallbackRefirma(cliente, {
            documento_id: sesion.documentoId,
            resolucion_id: sesion.resolucionId,
            sha256_firmado: hashFirmado,
            firmante: validacion.firmante,
            fecha_sello_tsa: validacion.fechaTsa.toISOString(),
            s3_bucket: objectBucket,
            s3_key: objectKey,
          });
          const actualizado = await cliente.query(
            `UPDATE sigd_doc.resolucion
                SET firmado_por = $2
              WHERE resolucion_id = $1
                AND expediente_id = $3
                AND estado = 'FIRMADA'`,
            [sesion.resolucionId, sesion.usuarioId, sesion.expedienteId],
          );
          if (actualizado.rowCount !== 1) throw new Error('La resolución cambió durante el registro de la firma.');
          // El token de subida es de un solo uso y pertenece a una sesión que
          // inició un director autorizado. Registrar esa identidad como actor
          // de la transición de RutaDoc posterior a la firma validada.
          setUsuarioId(sesion.usuarioId);
          await atenderExpediente(cliente, sesion.expedienteId, {
            resultado_resumen: `Resolución ${sesion.numeroBorrador} firmada digitalmente y validada. CVD: ${cvdFirmado}.`,
          }, { exigirArea: false });
          await cliente.query('COMMIT');
          // La firma y el movimiento RESUELTO ya quedaron comprometidos; desde
          // aquí nunca se debe borrar el PDF firmado aunque falle el despacho.
          objectSaved = false;
        } catch (error) {
          await cliente.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          cliente.release();
        }
        await despacharOutboxInmediato(pool);
        res.status(201).json({
          estado: 'FIRMADO_DIGITALMENTE',
          estadoExpediente: 'RESUELTO',
          notificacionEncolada: true,
          cvd: cvdFirmado,
          sha256Firmado: hashFirmado,
        });
      } catch (error) {
        if (objectSaved) await eliminarObjetoS3(objectBucket, objectKey).catch(() => undefined);
        console.error('Firma Perú rechazó o no pudo registrar el PDF firmado:', error);
        errorRespuesta(res, 422, 'VALIDACION_FIRMA_FALLIDA', error instanceof Error ? error.message : 'No se pudo validar la firma.');
      }
    },
  );

  router.get('/resoluciones/:resolucionId/estado', autenticarJwt, rolesFirma, async (req, res) => {
    try {
      const { resolucionId } = z.object({ resolucionId: z.string().uuid() }).parse(req.params);
      const cuenta = await cuentaActual(pool, req);
      const resultado = await pool.query<{
        expediente_id: string;
        estado_resolucion: string;
        estado_expediente: string;
        cvd: string | null;
        firmante: string | null;
        fecha_sello_tsa: string | null;
      }>(
        `SELECT r.expediente_id,
                r.estado AS estado_resolucion,
                COALESCE(ea.estado_nuevo, 'REGISTRADO') AS estado_expediente,
                f.cvd,
                f.firmante,
                f.fecha_sello_tsa::text
           FROM sigd_doc.resolucion r
           LEFT JOIN sigd_rut.estado_actual_expediente ea ON ea.expediente_id = r.expediente_id
           LEFT JOIN LATERAL (
             SELECT fd.cvd, fd.firmante, fd.fecha_sello_tsa
               FROM sigd_doc.documento_adjunto a
               JOIN sigd_doc.tipo_documento td
                 ON td.tipo_documental_id = a.tipo_documental_id
                AND td.vigente AND td.exige_firma
               JOIN sigd_doc.firma_digital_documento fd ON fd.documento_id = a.documento_adjunto_id
              WHERE a.documento_adjunto_id = r.documento_adjunto_id
                AND a.expediente_id = r.expediente_id
              ORDER BY a.creado_en DESC
              LIMIT 1
           ) f ON TRUE
          WHERE r.resolucion_id = $1`,
        [resolucionId],
      );
      const estado = resultado.rows[0];
      if (!estado) {
        errorRespuesta(res, 404, 'RESOLUCION_NO_ENCONTRADA', 'No se encontró la resolución.');
        return;
      }
      await verificarAccesoExpediente(pool, cuenta.id_usuario, estado.expediente_id);
      res.json({
        resolucionId,
        estado: estado.estado_resolucion,
        estadoExpediente: estado.estado_expediente,
        firmada: estado.estado_resolucion === 'FIRMADA' && Boolean(estado.cvd),
        cvd: estado.cvd,
        firmante: estado.firmante,
        fechaSelloTsa: estado.fecha_sello_tsa,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        errorRespuesta(res, 400, 'RESOLUCION_ID_INVALIDO', 'El identificador de la resolución no es válido.');
        return;
      }
      console.error('No se pudo consultar el estado de Firma Perú:', error);
      errorRespuesta(res, 503, 'ESTADO_FIRMA_NO_DISPONIBLE', 'No se pudo verificar el estado de la resolución.');
    }
  });

  return router;
}
