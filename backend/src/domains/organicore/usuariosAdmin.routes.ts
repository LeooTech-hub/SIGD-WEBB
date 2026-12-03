
import { Router } from "express";
import type { Pool } from "pg";

import { crearUsuariosAdminService } from "./usuariosAdmin.service.js";
import { crearUsuariosAdminController } from "./usuariosAdmin.controller.js";
import { autenticarJwt, autorizarPermisos, PERMISOS_RBAC } from "../../core/auth/auth.guard.js";

/**
 * OrganiCore - Rutas de administración de usuarios
 * Responsable: Leonardo
 * Rama: B_LEONARDO
 *
 * Endpoints:
 * GET  /api/v1/admin/usuarios
 * POST /api/v1/admin/usuarios
 * PUT  /api/v1/admin/usuarios/:id
 */

export function crearUsuariosAdminRouter(pool: Pool): Router {
  const router = Router();

  const service = crearUsuariosAdminService(pool);

  const controller = crearUsuariosAdminController(service);
  const autenticar = autenticarJwt;
  const permisoLectura = autorizarPermisos(pool, PERMISOS_RBAC.USUARIOS_LEER);
  const permisoGestion = autorizarPermisos(pool, PERMISOS_RBAC.USUARIOS_GESTIONAR);
  const permisoEliminacion = autorizarPermisos(pool, PERMISOS_RBAC.USUARIOS_ELIMINAR);

  /**
   * Catálogos institucionales y matriz de compatibilidad Área → Cargo → Rol → Alcance.
   */
  router.get(
    "/catalogos-institucionales",
    autenticar,
    permisoLectura,
    controller.obtenerCatalogosInstitucionales,
  );

  /**
   * Directorio institucional paginado.
   */
  router.get(
    "/",
    autenticar,
    permisoLectura,
    controller.listarUsuarios,
  );

  /**
   * Alta de usuario institucional.
   */
  router.post(
    "/",
    autenticar,
    permisoGestion,
    controller.crearUsuario,
  );

  /**
   * Actualización de usuario institucional.
   */
  router.put(
    "/:id",
    autenticar,
    permisoGestion,
    controller.actualizarUsuario,
  );

  /**
   * Consulta de dependencias activas antes de eliminar un usuario.
   */
  router.get(
    "/:id/dependencias",
    autenticar,
    permisoEliminacion,
    controller.obtenerDependenciasUsuario,
  );

  /**
   * Eliminación lógica auditada de usuario institucional.
   */
  router.delete(
    "/:id",
    autenticar,
    permisoEliminacion,
    controller.eliminarUsuario,
  );

  return router;
}
