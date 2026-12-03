import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

import {
  asignarFoliacionContinua,
} from './foliacionAgn.service.js';

import {
  crearVerificadorCvd,
  type GeneradorUrlDescarga,
} from './validadorCvd.controller.js';
import { autenticarJwt, autorizarAlgunPermiso, PERMISOS_RBAC } from '../../core/auth/auth.guard.js';
import {
  verificarAccesoExpediente,
  verificarDocumentoDeExpediente,
  validarIdExpediente,
} from './docucore.security.js';

const foliacionSchema = z.object({
  documento_id: z.string().uuid(),
  total_folios: z.number().int().positive(),
});

export function crearRouterDocuCore(pool: Pool, cvdStorage?: GeneradorUrlDescarga): Router {
  const router = Router();

  router.post(
    '/v1/expedientes/:id/foliar-documento',
    autenticarJwt,
    autorizarAlgunPermiso(
      pool,
      PERMISOS_RBAC.EXPEDIENTE_DERIVAR,
      PERMISOS_RBAC.EXPEDIENTE_EVALUAR,
      PERMISOS_RBAC.EXPEDIENTE_RESOLVER,
      PERMISOS_RBAC.TRAMITE_RECIBIR,
    ),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const idParam = req.params.id;
        if (Array.isArray(idParam)) {
          throw new ValidationError({
            invalidParams: [{ name: 'id', reason: 'El ID de expediente no puede ser un arreglo.' }],
          });
        }
        if (!idParam || typeof idParam !== 'string' || !idParam.trim()) {
          throw new ValidationError({
            invalidParams: [{ name: 'id', reason: 'El ID de expediente es obligatorio.' }],
          });
        }

        const expedienteId = validarIdExpediente(idParam.trim());
        const datos = foliacionSchema.parse(req.body);
        const usuarioId = req.cuentaActual?.idUsuario;
        if (!usuarioId) throw new UnauthorizedError({ detail: 'Autenticación requerida.' });

        // SEC-02: el rol vigente y el acceso al expediente se validan antes de foliar.
        await verificarAccesoExpediente(pool, usuarioId, expedienteId, req.cuentaActual?.roles[0]);
        await verificarDocumentoDeExpediente(pool, datos.documento_id, expedienteId);

        const cliente = await pool.connect();
        try {
          await cliente.query('BEGIN');

          const foliacion = await asignarFoliacionContinua(
            cliente,
            expedienteId,
            datos.documento_id,
            datos.total_folios,
            usuarioId,
          );

          await cliente.query('COMMIT');

          return res.status(201).json(foliacion);
        } catch (error) {
          await cliente.query('ROLLBACK');
          throw error;
        } finally {
          cliente.release();
        }
      } catch (error) {
        return next(error);
      }
    },
  );

  // Cierra el callback legado que aceptaba una afirmación HMAC sin validar el
  // PAdES. La única entrada de PDFs firmados ahora es /api/v1/firma/peru, que
  // valida el archivo con el Validador oficial antes de persistir evidencia.
  router.post('/v1/firma/callback-refirma', (_req, res) => {
    res.status(410).json({
      code: 'CALLBACK_FIRMA_LEGADO_DESHABILITADO',
      message: 'Inicie la firma desde la bandeja del director con Firma Perú.',
    });
  });

  router.get(
    '/v1/validador-cvd/verificar/:cvd',
    crearVerificadorCvd(pool, cvdStorage),
  );

  return router;
}
