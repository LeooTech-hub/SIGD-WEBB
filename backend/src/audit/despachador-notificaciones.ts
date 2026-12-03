import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { EVENTO_CASILLA, type BusSse } from '../modules/corelink/sseStream.service.js';
import type { BridgeNotificacion } from '../core/realtime/bridge-notificacion.js';
import { ResendMailer, type CorreoResend } from './resend-mailer.js';
import type { DespachadorEvento, EventoPendiente } from './outbox-worker.js';

const EVENTOS_DIRECTOS = new Set([
  EVENTO_CASILLA,
  'expediente_observado',
  'expediente_resuelto',
  'resolucion_emitida',
]);

const EVENTOS_SEGUIMIENTO_RUTADOC = new Set([
  'ExpedienteRadicado',
  'ExpedienteCalificacionIniciada',
  'ExpedienteDerivado',
  'ExpedienteDerivacionRecibida',
  'ExpedienteRevisionIniciada',
  'ExpedienteEnviadoAFirma',
  'ExpedienteSubsanado',
  'ExpedienteArchivado',
]);

const datosRutaDoc = z.object({
  destinatario_usuario_id: z.string().uuid(),
  identidad: z.object({ expediente_id: z.string().uuid(), movimiento_id: z.string().uuid() }),
  datos_especificos: z.object({
    motivo: z.string().optional(),
    resultado_resumen: z.string().optional(),
    areaId: z.string().optional(),
  }),
});

const datosDirectos = z.object({
  correo_destinatario: z.string().trim().min(1).max(160),
  asunto: z.string().min(1).max(255).nullish(),
  cut: z.string().min(1).max(20).nullish(),
  tipo_acto: z.string().min(1).max(100).nullish(),
  numero_documento: z.string().min(1).max(100).nullish(),
  cuerpo: z.unknown().optional(),
  referencia: z.string().min(1).max(100).nullish(),
  documento_url: z.string().min(1).nullish(),
  hash_sha256: z.string().regex(/^[a-f0-9]{64}$/i).nullish(),
  cvd: z.string().min(1).max(64).nullish(),
});

type Destinatario = { id_usuario: string; correo: string };
type Deposito = { id: string; usuario_id: string };
const TIPO_GENERICO = 'Notificación de Acto Administrativo';

interface DatosDeposito {
  destinatario: Destinatario;
  asunto: string;
  cut?: string | null;
  tipoActo?: string | null;
  numeroDocumento?: string | null;
  cuerpo: unknown;
  referencia: string;
  documentoUrl?: string | null;
  hashSha256?: string | null;
  cvd?: string | null;
}

async function prepararRutaDoc(
  cliente: PoolClient, evento: EventoPendiente,
): Promise<DatosDeposito> {
  const payload = datosRutaDoc.safeParse(evento.payload);
  if (!payload.success) throw new Error('El evento RutaDoc no contiene un destinatario y una actuación válidos.');
  const { destinatario_usuario_id, identidad, datos_especificos } = payload.data;
  const { rows } = await cliente.query<Destinatario & { codigo_expediente: string }>(
    `SELECT c.id_usuario, c.correo, e.codigo_expediente
       FROM sigd_tra.expediente e
       JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id
      WHERE e.expediente_id = $1 AND c.id_usuario = $2 AND c.activo = TRUE`,
    [identidad.expediente_id, destinatario_usuario_id],
  );
  const destinatario = rows[0];
  if (!destinatario) throw new Error('El destinatario de Casilla no es una cuenta activa del solicitante.');

  if (evento.tipo_evento === 'ExpedienteObservado') {
    return {
      destinatario,
      asunto: 'Expediente observado',
      cut: destinatario.codigo_expediente,
      tipoActo: 'NOTIFICACION DE OBSERVACION',
      cuerpo: datos_especificos.motivo,
      referencia: identidad.movimiento_id,
    };
  }

  if (evento.tipo_evento === 'ExpedienteAtendido') {
    const resolucionFirmada = await cliente.query<{
      numero_borrador: string;
      s3_bucket: string;
      s3_key: string;
    }>(
      `SELECT r.numero_borrador, f.s3_bucket, f.s3_key
         FROM sigd_doc.resolucion r
         JOIN sigd_doc.firma_digital_documento f
           ON f.documento_id = r.documento_adjunto_id
          AND f.estado = 'FIRMADO_DIGITALMENTE'
        WHERE r.expediente_id = $1::uuid
          AND r.estado IN ('FIRMADA', 'NOTIFICADA')
        ORDER BY r.firmado_en DESC NULLS LAST, r.creado_en DESC
        LIMIT 1`,
      [identidad.expediente_id],
    );
    const actoFirmado = resolucionFirmada.rows[0];
    if (!actoFirmado) {
      throw new Error('El expediente atendido no tiene una resolución firmada digitalmente para entregar al solicitante.');
    }
    const documentoUrl = `s3://${actoFirmado.s3_bucket}/${actoFirmado.s3_key}`;
    const evidenciaDocumento = await verificarDocumento(
      cliente,
      documentoUrl,
      destinatario.id_usuario,
      destinatario.codigo_expediente,
    );

    return {
      destinatario,
      asunto: 'Resolución directoral emitida — Expediente atendido',
      cut: destinatario.codigo_expediente,
      tipoActo: 'RESOLUCION',
      numeroDocumento: actoFirmado.numero_borrador,
      cuerpo: `${datos_especificos.resultado_resumen ?? 'La resolución de su trámite fue emitida.'} Descargue la resolución firmada desde esta notificación.`,
      referencia: identidad.movimiento_id,
      documentoUrl,
      hashSha256: evidenciaDocumento.hash,
      cvd: evidenciaDocumento.cvd,
    };
  }

  if (evento.tipo_evento === 'ExpedienteRadicado') {
    return {
      destinatario,
      asunto: 'Documentación en proceso — Expediente radicado',
      cut: destinatario.codigo_expediente,
      tipoActo: 'NOTIFICACION DE INICIO DE PROCESO',
      cuerpo: 'Su documentación fue recibida y ya se encuentra en proceso de atención.',
      referencia: identidad.movimiento_id,
    };
  }

  if (evento.tipo_evento === 'ExpedienteDerivado') {
    let areaNombre: string | null = null;
    if (datos_especificos.areaId && /^[0-9a-f-]{36}$/i.test(datos_especificos.areaId)) {
      const areaRes = await cliente.query<{ nombre: string }>(
        'SELECT nombre FROM sigd_org.area WHERE area_id = $1::uuid',
        [datos_especificos.areaId],
      );
      areaNombre = areaRes.rows[0]?.nombre ?? null;
    }
    const detalleMotivo = datos_especificos.motivo ? ` Proveído: ${datos_especificos.motivo}` : '';
    return {
      destinatario,
      asunto: areaNombre ? `Tu trámite pasó al área: ${areaNombre}` : 'Tu trámite pasó de área',
      cut: destinatario.codigo_expediente,
      tipoActo: 'NOTIFICACION DE PASE DE AREA',
      cuerpo: areaNombre
        ? `Su documentación pasó al área de ${areaNombre}.${detalleMotivo}`
        : `Su documentación pasó a una nueva área de atención.${detalleMotivo}`,
      referencia: identidad.movimiento_id,
    };
  }

  if (evento.tipo_evento === 'ExpedienteSubsanado') {
    return {
      destinatario,
      asunto: 'Subsanación recibida — Documentación en proceso',
      cut: destinatario.codigo_expediente,
      tipoActo: 'NOTIFICACION DE SUBSANACION',
      cuerpo: datos_especificos.motivo || 'La subsanación fue registrada y su documentación continúa en proceso.',
      referencia: identidad.movimiento_id,
    };
  }

  const mensajesIntermedios: Record<string, { asunto: string; tipoActo: string; cuerpo: string }> = {
    ExpedienteCalificacionIniciada: {
      asunto: 'Comenzó la calificación de tu expediente',
      tipoActo: 'NOTIFICACION DE CALIFICACION',
      cuerpo: 'La institución inició la calificación de los requisitos presentados.',
    },
    ExpedienteDerivacionRecibida: {
      asunto: 'El área responsable recibió tu expediente',
      tipoActo: 'NOTIFICACION DE RECEPCION DE DERIVACION',
      cuerpo: 'El área de destino recibió el expediente y continuará con su revisión.',
    },
    ExpedienteRevisionIniciada: {
      asunto: 'Comenzó la revisión de tu expediente',
      tipoActo: 'NOTIFICACION DE REVISION',
      cuerpo: 'La institución inició la revisión del expediente.',
    },
    ExpedienteEnviadoAFirma: {
      asunto: 'Tu expediente pasó a firma institucional',
      tipoActo: 'NOTIFICACION DE ENVIO A FIRMA',
      cuerpo: 'El expediente está en la etapa de firma institucional. La resolución aún no está emitida.',
    },
  };
  const mensajeIntermedio = mensajesIntermedios[evento.tipo_evento];
  if (mensajeIntermedio) {
    return {
      destinatario,
      asunto: mensajeIntermedio.asunto,
      cut: destinatario.codigo_expediente,
      tipoActo: mensajeIntermedio.tipoActo,
      cuerpo: datos_especificos.motivo
        ? `${mensajeIntermedio.cuerpo} Motivo: ${datos_especificos.motivo}`
        : mensajeIntermedio.cuerpo,
      referencia: identidad.movimiento_id,
    };
  }

  return {
    destinatario,
    asunto: 'Documentación realizada al 100% — Expediente finalizado',
    cut: destinatario.codigo_expediente,
    tipoActo: 'NOTIFICACION DE FINALIZACION',
    cuerpo: 'Tu documentación ya fue realizada al 100% y el expediente ha sido cerrado formalmente.',
    referencia: identidad.movimiento_id,
  };
}

/** Una referencia de descarga solo se deposita si identifica un documento del solicitante. */
async function verificarDocumento(cliente: PoolClient, referencia: string, usuarioId: string, cut?: string | null) {
  const recurso = /^s3:\/\/([a-zA-Z0-9._-]+)\/(.+)$/.exec(referencia);
  if (!recurso || recurso[2].split('/').some((parte) => !parte || parte === '.' || parte === '..')) {
    throw new Error('La referencia S3 del acto de Casilla no es válida.');
  }

  const { rows } = await cliente.query<{ hash: string; cvd: string | null }>(
    `SELECT CASE WHEN f.s3_bucket = $1 AND f.s3_key = $2 THEN f.sha256_firmado ELSE d.sha256 END AS hash,
            CASE WHEN f.s3_bucket = $1 AND f.s3_key = $2 THEN f.cvd END AS cvd
       FROM sigd_doc.documento_adjunto d
       JOIN sigd_tra.expediente e USING (expediente_id)
       JOIN sigd_auth.cuenta_usuario c ON c.id_persona = e.solicitante_id
       LEFT JOIN sigd_doc.firma_digital_documento f ON f.documento_id = d.documento_adjunto_id
      WHERE c.id_usuario = $3 AND c.activo = TRUE
        AND ($4::text IS NULL OR e.codigo_expediente = $4)
        AND ((d.s3_bucket = $1 AND d.s3_key = $2) OR (f.s3_bucket = $1 AND f.s3_key = $2))
      LIMIT 2`,
    [recurso[1], recurso[2], usuarioId, cut ?? null],
  );
  if (rows.length !== 1) throw new Error('La referencia S3 no identifica un documento único del destinatario.');
  return rows[0];
}

async function prepararDirecto(cliente: PoolClient, evento: EventoPendiente): Promise<DatosDeposito> {
  const payload = datosDirectos.safeParse(evento.payload);
  if (!payload.success) throw new Error('El evento de Casilla no contiene un destinatario o metadatos válidos.');
  const datos = payload.data;
  const { rows } = await cliente.query<Destinatario>(
    `SELECT id_usuario, correo FROM sigd_auth.cuenta_usuario
      WHERE lower(correo) = lower($1) AND activo = TRUE LIMIT 2`,
    [datos.correo_destinatario],
  );
  if (rows.length !== 1) throw new Error('No se encontró una cuenta activa única para el destinatario de Casilla.');
  const destinatario = rows[0];
  const documento = datos.documento_url
    ? await verificarDocumento(cliente, datos.documento_url, destinatario.id_usuario, datos.cut)
    : null;
  if (documento && ((datos.hash_sha256 && datos.hash_sha256.toLowerCase() !== documento.hash.toLowerCase())
      || (datos.cvd && datos.cvd !== documento.cvd))) {
    throw new Error('El hash o CVD del evento no coincide con el documento de Casilla.');
  }

  return {
    destinatario,
    asunto: datos.asunto ?? evento.tipo_evento,
    cut: datos.cut,
    tipoActo: datos.tipo_acto,
    numeroDocumento: datos.numero_documento,
    cuerpo: datos.cuerpo,
    referencia: datos.referencia ?? evento.correlation_id ?? evento.id_evento,
    documentoUrl: datos.documento_url,
    hashSha256: documento?.hash ?? datos.hash_sha256,
    cvd: documento?.cvd ?? datos.cvd,
  };
}

export class DestinoCasilla {
  async depositar(evento: EventoPendiente, cliente: PoolClient): Promise<Deposito | undefined> {
    const observado = evento.tipo_evento === 'ExpedienteObservado';
    const rutaDocClasico = observado || evento.tipo_evento === 'ExpedienteAtendido';
    const rutaDocSeguimiento = EVENTOS_SEGUIMIENTO_RUTADOC.has(evento.tipo_evento);
    const rutaDoc = rutaDocClasico || rutaDocSeguimiento;
    if (!rutaDoc && !EVENTOS_DIRECTOS.has(evento.tipo_evento)) return;

    if (rutaDocSeguimiento && !evento.payload?.destinatario_usuario_id) {
      return;
    }

    // Una entrega previa sigue siendo válida aunque su cuenta se desactive después.
    const existente = await cliente.query(
      'SELECT 1 FROM sigd_auth.notificacion_casilla WHERE evento_outbox_id = $1',
      [evento.id_evento],
    );
    if (existente.rows.length > 0) return;

    const datos = rutaDoc
      ? await prepararRutaDoc(cliente, evento)
      : await prepararDirecto(cliente, evento);
    const { rows } = await cliente.query<Deposito>(
      `INSERT INTO sigd_auth.notificacion_casilla
         (evento_outbox_id, usuario_id, correo_destinatario, asunto, cut, tipo_acto,
          numero_documento, cuerpo, referencia, estado, documento_url, hash_sha256, cvd)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 'NO_LEIDO', $10, $11, $12)
       ON CONFLICT (evento_outbox_id) DO NOTHING
       RETURNING id, usuario_id`,
      [
        evento.id_evento, datos.destinatario.id_usuario, datos.destinatario.correo,
        datos.asunto, datos.cut ?? null, datos.tipoActo ?? TIPO_GENERICO,
        datos.numeroDocumento ?? null, JSON.stringify(datos.cuerpo ?? null), datos.referencia,
        datos.documentoUrl ?? null, datos.hashSha256 ?? null, datos.cvd ?? null,
      ],
    );
    return rows[0];
  }
}

const identidadExpediente = z.object({
  identidad: z.object({
    expediente_id: z.guid(),
    movimiento_id: z.guid(),
  }),
});

interface FilaCorreoTramite {
  cut: string;
  correo: string | null;
  nombre_solicitante: string | null;
  asunto: string;
  estado_nuevo: string;
  secuencia: string;
  fecha_hora: Date | string;
}

function escaparHtml(valor: string): string {
  return valor.replace(/[&<>"']/g, (caracter) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[caracter]!);
}

export class DestinoCorreoTramites {
  constructor(private readonly mailer: Pick<ResendMailer, 'send'> = new ResendMailer()) {}

  async enviar(evento: EventoPendiente, cliente: PoolClient): Promise<boolean> {
    if (evento.agregado !== 'Expediente' || !evento.tipo_evento.startsWith('CorreoExpediente')) return false;
    const identidad = identidadExpediente.safeParse(evento.payload);
    if (!identidad.success) throw new Error('El evento del expediente carece de IDs válidos para notificar por correo.');

    const { rows } = await cliente.query<FilaCorreoTramite>(
      `WITH movimientos AS (
         SELECT expediente_id, id_movimiento, estado_nuevo, secuencia, fecha_hora
           FROM sigd_rut.movimiento_tramite
         UNION ALL
         SELECT expediente_id, id_movimiento, estado_nuevo, secuencia, fecha_hora
           FROM sigd_rut.movimiento_compensatorio
       )
       SELECT e.codigo_expediente AS cut, e.correo_notificacion AS correo,
              e.nombre_solicitante, d.asunto, m.estado_nuevo, m.secuencia, m.fecha_hora
         FROM sigd_tra.expediente e
         JOIN sigd_doc.expediente d USING (expediente_id)
         JOIN movimientos m ON m.expediente_id = e.expediente_id AND m.id_movimiento = $2::uuid
        WHERE e.expediente_id = $1::uuid`,
      [identidad.data.identidad.expediente_id, identidad.data.identidad.movimiento_id],
    );
    const tramite = rows[0];
    if (!tramite?.correo) throw new Error('No se encontró el correo de notificación del solicitante para el evento.');

    const registrado = evento.tipo_evento === 'CorreoExpedienteRadicado';
    const host = (process.env.FRONTEND_PUBLICO_URL?.trim() || 'https://sigd-web-fronted.vercel.app').replace(/\/+$/, '');
    const urlSeguimiento = `${host}/consulta/${encodeURIComponent(tramite.cut)}`;
    const nombreSolicitante = tramite.nombre_solicitante?.trim() || 'solicitante';
    const nombre = escaparHtml(nombreSolicitante);
    const cut = escaparHtml(tramite.cut);
    const asuntoTramite = escaparHtml(tramite.asunto);
    const estado = escaparHtml(tramite.estado_nuevo);
    const fechaMovimiento = new Date(tramite.fecha_hora);
    const fechaMovimientoTexto = Number.isNaN(fechaMovimiento.getTime())
      ? ''
      : fechaMovimiento.toLocaleString('es-PE', { timeZone: 'America/Lima' });
    const detalleMovimiento = `Movimiento ${tramite.secuencia}${fechaMovimientoTexto ? ` · ${fechaMovimientoTexto}` : ''}`;
    const titulo = registrado ? 'Hemos recibido tu trámite' : 'Actualización del estado de tu trámite';
    const subject = registrado
      ? `Trámite recibido ${tramite.cut}`
      : `Actualización de trámite ${tramite.cut}: ${tramite.estado_nuevo}`;
    const text = [
      `Hola ${nombreSolicitante},`,
      registrado ? 'Hemos recibido tu trámite.' : 'El estado de tu trámite fue actualizado.',
      `CUT: ${tramite.cut}`,
      `Asunto: ${tramite.asunto}`,
      `Estado: ${tramite.estado_nuevo}`,
      detalleMovimiento,
      `Consulta el seguimiento en: ${urlSeguimiento}`,
    ].join('\n');
    const correo: CorreoResend = {
      to: tramite.correo,
      cc: process.env.NOTIFY_ING_EMAIL?.trim() || undefined,
      subject,
      text,
      html: `<p>Hola ${nombre},</p><p>${titulo}.</p><p><strong>CUT:</strong> ${cut}<br><strong>Asunto:</strong> ${asuntoTramite}<br><strong>Estado:</strong> ${estado}<br><strong>Actuación:</strong> ${escaparHtml(detalleMovimiento)}</p><p><a href="${escaparHtml(urlSeguimiento)}">Consultar el seguimiento del trámite</a></p>`,
      idempotencyKey: `evento/${evento.id_evento}`,
    };

    return this.mailer.send(correo);
  }
}

export function crearDespachadorPorDefecto(
  bus: BusSse,
  bridge?: BridgeNotificacion | null,
  mailer?: Pick<ResendMailer, 'send'>,
): DespachadorEvento {
  const casilla = new DestinoCasilla();
  const correoTramites = new DestinoCorreoTramites(mailer);
  const publicar = async (tipo: string, datos: Record<string, unknown>) => {
    bus.emitirEvento(tipo, datos);
    await bridge?.publicar(tipo, datos);
  };

  return {
    async despachar(evento, cliente) {
      if (evento.agregado === 'Expediente' && evento.tipo_evento.startsWith('CorreoExpediente')) {
        await correoTramites.enviar(evento, cliente);
        return async () => undefined;
      }
      const deposito = await casilla.depositar(evento, cliente);
      const metadata = { idEvento: evento.id_evento, correlationId: evento.correlation_id };
      return async () => {
        const avisos: Array<Promise<unknown>> = [];
        if (deposito) {
          avisos.push(publicar(EVENTO_CASILLA, { ...deposito, ...metadata, tipoEvento: EVENTO_CASILLA }));
        }
        if (evento.tipo_evento !== EVENTO_CASILLA) {
          avisos.push(publicar(evento.tipo_evento, {
            ...evento.payload, ...metadata, tipoEvento: evento.tipo_evento,
          }));
        }
        const resultados = await Promise.allSettled(avisos);
        for (const resultado of resultados) {
          if (resultado.status === 'rejected') throw resultado.reason;
        }
      };
    },
  };
}
