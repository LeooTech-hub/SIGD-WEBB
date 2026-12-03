import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Pool } from 'pg';
import { DerivarExpedienteSchema } from './dto/derivarExpediente.dto.js';
import { AtenderExpedienteSchema } from './dto/atenderExpediente.dto.js';
import { ArchivarExpedienteSchema } from './dto/archivarExpediente.dto.js';
import { derivarExpediente, atenderExpediente, archivarExpediente, registrarActuacion } from './derivaciones.service.js';
import type { ActorRutaDoc } from './rutadoc.types.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import { z } from 'zod';
import type { EventoRutaDoc } from './rutadoc.fsm.js';
import { despacharOutboxInmediato } from '../../audit/outbox-inmediato.js';

const ROLES_DERIVAR = new Set(['SUPER_ADMIN', 'DIRECTOR', 'MESA_PARTES', 'DOCENTE']);
const ROLES_RESOLVER = new Set(['SUPER_ADMIN', 'DIRECTOR', 'DOCENTE']);
const ROLES_FIRMAR = new Set(['SUPER_ADMIN', 'DIRECTOR']);
const motivoTransicionSchema = z.object({
  motivo: z.string().trim().min(10).max(1000),
}).strict();

function tienePermisoORol(
  actor: ActorRutaDoc | undefined,
  permisos: string | readonly string[],
  rolesFallback: ReadonlySet<string>,
): boolean {
  if (!actor) return true;
  if (actor.roles.includes('SUPER_ADMIN')) return true;
  const lista = Array.isArray(permisos) ? permisos : [permisos];
  if (Array.isArray(actor.permisos)) {
    return lista.some((permiso) => actor.permisos!.includes(permiso));
  }
  return actor.roles.some((rol) => rolesFallback.has(rol));
}

async function exigirAutorizacionOperacion(
  res: Response,
  permisos: string | readonly string[],
  rolesFallback: ReadonlySet<string>,
  expedienteId?: string,
  permitirPropietario = false,
): Promise<void> {
  const actor = res.locals.actorRutaDoc as ActorRutaDoc | undefined;
  if (!actor) return;
  const tieneRbac = tienePermisoORol(actor, permisos, rolesFallback);
  if (tieneRbac) {
    if (expedienteId && actor.puedeVerExpediente) {
      const puedeVer = await actor.puedeVerExpediente(expedienteId);
      if (!puedeVer) {
        throw new ForbiddenError({ detail: 'El expediente está fuera de su alcance organizacional autorizado.' });
      }
    }
    return;
  }
  if (permitirPropietario && expedienteId && actor.puedeVerExpediente) {
    const puedeVer = await actor.puedeVerExpediente(expedienteId);
    if (puedeVer) return;
  }
  throw new ForbiddenError({ detail: 'No cuenta con permisos vigentes para ejecutar esta actuación.' });
}

export function crearRouterDerivaciones(pool: Pool): Router {
  const router = Router();

  const crearHandlerTransicion = (
    evento: EventoRutaDoc,
    estado: string,
    tipoEvento: string,
    permiso: string | readonly string[],
    roles: ReadonlySet<string>,
    exigirArea: boolean,
    alRegistrar?: (cliente: import('pg').PoolClient, expedienteId: string) => Promise<void>,
  ) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      await exigirAutorizacionOperacion(res, permiso, roles, expedienteId);
      const { motivo } = motivoTransicionSchema.parse(req.body);
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await registrarActuacion(cliente, expedienteId, evento, { motivo }, tipoEvento, exigirArea);
        if (alRegistrar) await alRegistrar(cliente, expedienteId);
        await cliente.query('COMMIT');
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
      await despacharOutboxInmediato(pool);
      res.status(200).json({
        ok: true,
        expedienteId,
        estado,
        mensaje: 'La transición fue registrada correctamente.',
      });
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/iniciar-calificacion', crearHandlerTransicion(
    'INICIAR_CALIFICACION', 'EN_CALIFICACION', 'ExpedienteCalificacionIniciada',
    ['expediente:evaluar', 'EXPEDIENTE_RESOLVER'], ROLES_RESOLVER, true,
  ));
  router.post('/:id/iniciar-revision', crearHandlerTransicion(
    'INICIAR_REVISION', 'EN_REVISION', 'ExpedienteRevisionIniciada',
    ['expediente:evaluar', 'EXPEDIENTE_RESOLVER'], ROLES_RESOLVER, true,
  ));
  router.post('/:id/recibir-derivacion', crearHandlerTransicion(
    'RECEPCION', 'EN_REVISION', 'ExpedienteDerivacionRecibida',
    ['expediente:recibir', 'expediente:evaluar', 'EXPEDIENTE_RESOLVER'], ROLES_RESOLVER, true,
  ));
  router.post('/:id/enviar-a-firma', crearHandlerTransicion(
    'ENVIAR_A_FIRMA', 'EN_FIRMA', 'ExpedienteEnviadoAFirma',
    ['EXPEDIENTE_RESOLVER', 'expediente:evaluar'], ROLES_RESOLVER, true,
    async (cliente, expedienteId) => {
      const borrador = await cliente.query<{ resolucion_id: string }>(
        `SELECT r.resolucion_id
           FROM sigd_doc.resolucion r
          WHERE r.expediente_id = $1::uuid
            AND r.estado = 'BORRADOR_PENDIENTE_FIRMA'
            AND EXISTS (
              SELECT 1
                FROM sigd_doc.documento_adjunto a
                JOIN sigd_doc.tipo_documento td
                  ON td.tipo_documental_id = a.tipo_documental_id
                 AND td.vigente
                 AND td.exige_firma
               WHERE a.documento_adjunto_id = r.documento_adjunto_id
                 AND a.expediente_id = r.expediente_id
            )
          ORDER BY r.creado_en DESC
          LIMIT 1
          FOR UPDATE OF r`,
        [expedienteId],
      );
      const resolucion = borrador.rows[0];
      if (!resolucion) {
        throw new ConflictError({
          code: 'RESOLUCION_FIRMABLE_REQUERIDA',
          detail: 'Antes de enviar el expediente a firma debe existir un borrador de resolución y un PDF adjunto cuyo tipo documental exija firma.',
        });
      }

      const actualizada = await cliente.query(
        `UPDATE sigd_doc.resolucion
            SET estado = 'EN_FIRMA'
          WHERE resolucion_id = $1
            AND estado = 'BORRADOR_PENDIENTE_FIRMA'`,
        [resolucion.resolucion_id],
      );
      if (actualizada.rowCount !== 1) {
        throw new ConflictError({
          code: 'RESOLUCION_ESTADO_CAMBIADO',
          detail: 'El borrador de resolución cambió de estado y no puede enviarse a firma.',
        });
      }
    },
  ));

  // Endpoint #24 (T-BE-RD-06) - Derivación Documentaria
  // Prefijo esperado en app.ts: /api/v1/expedientes
  const handlerDerivar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      await exigirAutorizacionOperacion(res, 'EXPEDIENTE_DERIVAR', ROLES_DERIVAR, expedienteId);
      // 1. Validación del contrato de entrada mediante Zod
      const datos = DerivarExpedienteSchema.parse(req.body);

      // 2. Obtener conexión del pool para garantizar atomicidad
      const cliente = await pool.connect();

      try {
        await cliente.query('BEGIN');

        // 3. Ejecución de la lógica de negocio
        await derivarExpediente(cliente, expedienteId, datos);

        // 4. Confirmar transacción
        await cliente.query('COMMIT');
        await despacharOutboxInmediato(pool);

        res.status(200).json({
          ok: true,
          mensaje: 'Derivación procesada y registrada exitosamente.',
          expediente_id: expedienteId,
          derivacionId: expedienteId,
          nuevoEstado: 'DERIVADO',
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/derivar', handlerDerivar);
  router.post('/:id/movimientos/derivar', handlerDerivar);

  // Endpoint #25 (T-BE-RD-07) - Atención Resolutiva
  router.post('/:id/atender', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      await exigirAutorizacionOperacion(res, 'FIRMA_FIRMAR', ROLES_FIRMAR, expedienteId);
      const datos = AtenderExpedienteSchema.parse(req.body);
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const resolucionFirmada = await cliente.query(
          `SELECT 1
             FROM sigd_doc.resolucion
            WHERE expediente_id = $1::uuid
              AND estado = 'FIRMADA'
            LIMIT 1`,
          [expedienteId],
        );
        if (resolucionFirmada.rowCount !== 1) {
          throw new ConflictError({
            code: 'RESOLUCION_FIRMADA_REQUERIDA',
            detail: 'No se puede resolver el expediente sin una resolución firmada digitalmente y registrada por la pasarela institucional.',
          });
        }
        await atenderExpediente(cliente, expedienteId, datos);
        await cliente.query('COMMIT');
        await despacharOutboxInmediato(pool);
        res.status(200).json({
          ok: true,
          mensaje: 'Atención resolutiva registrada exitosamente.',
          expediente_id: expedienteId,
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  // Endpoint (T-BE-RD-08) - Archivado Formal
  router.post('/:id/archivar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      await exigirAutorizacionOperacion(res, ['expediente:archivar', 'EXPEDIENTE_RESOLVER'], ROLES_RESOLVER, expedienteId);
      const datos = ArchivarExpedienteSchema.parse(req.body);
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await archivarExpediente(cliente, expedienteId, datos);
        await cliente.query('COMMIT');
        await despacharOutboxInmediato(pool);
        res.status(200).json({
          ok: true,
          mensaje: 'Archivado fisico registrado exitosamente.',
          expediente_id: expedienteId,
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  });

  // Endpoints #29-acum (T-BE-RD-11) — Acumulación de Expedientes (Art. 160 LPAG)
  const handlerAcumular = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedientePrincipalId = String(req.params.id);
      await exigirAutorizacionOperacion(res, 'EXPEDIENTE_DERIVAR', ROLES_DERIVAR, expedientePrincipalId);
      const accesorioId = req.body.expedienteAccesorioId || (Array.isArray(req.body.conexos) && req.body.conexos[0]?.id) || req.body.accesorioId;
      const actoResolutivo = req.body.actoResolutivo || req.body.motivo || 'Acumulación de expedientes conexos conforme al Art. 160 LPAG';

      if (!accesorioId) {
        throw new ValidationError({
          message: 'Parámetros inválidos para acumulación.',
          invalidParams: [
            { name: 'expedienteAccesorioId', reason: 'Se requiere el identificador del expediente accesorio a acumular.' },
          ],
        });
      }

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const resultado = await cliente.query<{ id_acumulacion: string }>(
          'SELECT sigd_tra.acumular_expediente($1::uuid, $2::uuid, $3::text) AS id_acumulacion',
          [expedientePrincipalId, accesorioId, actoResolutivo],
        );
        await cliente.query('COMMIT');

        res.status(200).json({
          ok: true,
          mensaje: 'Expediente acumulado formalmente según Art. 160 LPAG.',
          idAcumulacion: resultado.rows[0]?.id_acumulacion,
          expedientePrincipalId,
          expedienteAccesorioId: accesorioId,
        });
      } catch (error: any) {
        await cliente.query('ROLLBACK').catch(() => {});
        if (error?.code === '02000') {
          throw new NotFoundError({ detail: error.message || 'Expediente principal o accesorio no encontrado.' });
        }
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/acumular', handlerAcumular);
  router.post('/:id/movimientos/acumular', handlerAcumular);

  // Endpoints #25-obs — Observación de Expediente
  const handlerObservar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      await exigirAutorizacionOperacion(res, ['expediente:observar', 'EXPEDIENTE_DERIVAR'], ROLES_DERIVAR, expedienteId);
      const motivo = req.body.motivo || req.body.observacion || 'Expediente observado por requisitos pendientes';

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await registrarActuacion(cliente, expedienteId, 'OBSERVACION', { motivo }, 'ExpedienteObservado');

        await cliente.query('COMMIT');
        await despacharOutboxInmediato(pool);

        res.status(200).json({
          ok: true,
          mensaje: 'Observación registrada exitosamente.',
          expedienteId,
          motivo,
          estado: 'OBSERVADO',
          slaPaused: true,
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/observar', handlerObservar);
  router.post('/:id/movimientos/observar', handlerObservar);

  // Endpoints #26-sub — Subsanación de Expediente
  const handlerSubsanar = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const expedienteId = String(req.params.id);
      await exigirAutorizacionOperacion(res, ['expediente:subsanar', 'EXPEDIENTE_DERIVAR'], ROLES_DERIVAR, expedienteId, true);
      const motivo = req.body.motivo || req.body.detalle || 'Subsanación de observaciones presentada por el administrado';

      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await registrarActuacion(cliente, expedienteId, 'CORRECCION', { motivo }, 'ExpedienteSubsanado');

        await cliente.query('COMMIT');
        await despacharOutboxInmediato(pool);

        res.status(200).json({
          ok: true,
          mensaje: 'Subsanación registrada exitosamente.',
          expedienteId,
          motivo,
          estado: 'SUBSANADO',
        });
      } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        cliente.release();
      }
    } catch (error) {
      next(error);
    }
  };

  router.post('/:id/subsanar', handlerSubsanar);
  router.post('/:id/movimientos/subsanar', handlerSubsanar);

  return router;
}

