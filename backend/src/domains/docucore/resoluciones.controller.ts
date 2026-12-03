import { Request, Response, Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { UnauthorizedError } from '../../shared/domain/errors/index.js';
import { TIPOS_RESOLUCION } from './resoluciones.service.js';
import { crearResolucionFirmable, obtenerResolucionFirmable } from './resolucionFirmable.service.js';
import { autenticarJwt, autorizarAlgunPermiso, PERMISOS_RBAC } from '../../core/auth/auth.guard.js';
import {
  verificarAccesoExpediente,
} from './docucore.security.js';

// =============================================================================
// DocuCore · Controlador REST de Resoluciones Directorales
// Autor: Christian Jhoel Rodríguez Cari (B_CHRISTIAN) · Sprint 4 · T-BE-DC-03
// =============================================================================
// #32  POST   /api/v1/resoluciones/proyectar   (alta/actualización de borrador)
// #32  POST   /api/v1/resoluciones              (ruta alias frontend)
// #33  GET    /api/v1/resoluciones/proyectos/:id (consulta con render previo)
// #33  GET    /api/v1/resoluciones/:id          (ruta canónica del plan)
// =============================================================================

const esquemaProyectar = z.object({
  expedienteId: z.string().uuid(),
  tipoResolucion: z.enum(TIPOS_RESOLUCION),
  asunto: z.string().trim().min(10).max(500),
  visto: z.string().trim().min(10, 'El Visto debe tener al menos 10 caracteres.').max(10_000),
  considerandos: z.array(z.string().trim().min(10, 'Cada considerando debe tener al menos 10 caracteres.').max(10_000)).min(1).max(40),
  articulos: z
    .array(
      z.object({
        numero: z.number().int().positive('El número de artículo debe ser positivo.'),
        texto: z.string().trim().min(10, 'El texto del artículo debe tener al menos 10 caracteres.').max(10_000),
      }),
    )
    .min(1),
  distribucion: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
});

export function crearRouterResoluciones(pool: Pool): Router {
  const router = Router();
  router.use(autenticarJwt);

  async function proyectar(req: Request, res: Response): Promise<void> {
    const datos = esquemaProyectar.parse(req.body);
    const usuarioId = req.cuentaActual?.idUsuario;
    if (!usuarioId) throw new UnauthorizedError({ detail: 'Autenticación requerida.' });
    // SEC-02: sólo roles institucionales vigentes pueden proyectar en expedientes accesibles.
    await verificarAccesoExpediente(pool, usuarioId, datos.expedienteId, req.cuentaActual?.roles[0]);
    const contexto = getRequestContext();
    const proyecto = await crearResolucionFirmable(pool, {
      expedienteId: datos.expedienteId,
      tipoResolucion: datos.tipoResolucion,
      asunto: datos.asunto,
      visto: datos.visto,
      considerandos: datos.considerandos,
      articulos: datos.articulos,
      distribucion: datos.distribucion,
      usuarioId,
    });
    res.status(201).json({
      resolucionId: proyecto.id,
      numeroBorrador: proyecto.numero,
      cvd: proyecto.cvd,
      correlation_id: contexto?.correlation_id,
    });
  }

  async function obtenerProyecto(req: Request, res: Response): Promise<void> {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const proyecto = await obtenerResolucionFirmable(pool, id);
    if (!proyecto) {
      res.status(404).json({ code: 'RESOLUCION_NO_ENCONTRADA', message: 'No se encontró la resolución.' });
      return;
    }
    const usuarioId = req.cuentaActual?.idUsuario;
    if (!usuarioId) throw new UnauthorizedError({ detail: 'Autenticación requerida.' });
    // SEC-02: la consulta valida el acceso sobre el expediente, no sólo el ID de resolución.
    await verificarAccesoExpediente(pool, usuarioId, proyecto.expedienteId, req.cuentaActual?.roles[0]);
    const contexto = getRequestContext();
    res.status(200).json({
      resolucionId: proyecto.id,
      numero: proyecto.numero,
      tipoResolucion: proyecto.tipoResolucion,
      expedienteId: proyecto.expedienteId,
      estado: proyecto.estado,
      asunto: proyecto.asunto,
      visto: proyecto.visto,
      considerandos: proyecto.considerandos,
      articulos: proyecto.articulos,
      distribucion: proyecto.distribucion,
      html: proyecto.html,
      creadoEn: proyecto.creadoEn,
      documentoId: proyecto.documentoId,
      nombreArchivo: proyecto.nombreArchivo,
      hashSha256: proyecto.hashSha256,
      cvd: proyecto.cvd,
      correlation_id: contexto?.correlation_id,
    });
  }

  // Se registran primero las rutas específicas para no colisionar con /:id.
  const permisoProyectar = autorizarAlgunPermiso(
    pool,
    PERMISOS_RBAC.EXPEDIENTE_RESOLVER,
    PERMISOS_RBAC.FIRMA_FIRMAR,
  );
  router.post('/proyectar', permisoProyectar, (req, res, next) => {
    proyectar(req, res).catch(next);
  });
  router.get('/proyectos/:id', (req, res, next) => {
    obtenerProyecto(req, res).catch(next);
  });

  // Rutas alias (interop frontend y ruta canónica #33 del plan).
  router.post('/', permisoProyectar, (req, res, next) => {
    proyectar(req, res).catch(next);
  });
  router.get('/:id', (req, res, next) => {
    obtenerProyecto(req, res).catch(next);
  });

  return router;
}
