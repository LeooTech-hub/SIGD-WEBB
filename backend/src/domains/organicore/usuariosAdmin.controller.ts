import type {
  Request,
  Response,
  NextFunction,
} from "express";

import {
  listarUsuariosQuerySchema,
  crearUsuarioAdminSchema,
  actualizarUsuarioAdminSchema,
  usuarioIdParamSchema,
  eliminarUsuarioAdminSchema,
} from "./dto/usuarioAdmin.dto.js";

import type {
  UsuariosAdminService,
} from "./usuariosAdmin.service.js";

/**
 * OrganiCore - Controller de administración de usuarios
 * Responsable: Leonardo
 * Rama: B_LEONARDO
 *
 * Endpoints:
 * - GET  /api/v1/admin/usuarios
 * - POST /api/v1/admin/usuarios
 * - PUT  /api/v1/admin/usuarios/:id
 */

export function crearUsuariosAdminController(
  service: UsuariosAdminService,
) {
  /**
   * GET /api/v1/admin/usuarios/catalogos-institucionales
   *
   * Catálogos normalizados y matriz de compatibilidad Área → Cargo → Rol → Alcance.
   */
  async function obtenerCatalogosInstitucionales(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const resultado = await service.obtenerCatalogosInstitucionales({
        idUsuario: req.cuentaActual?.idUsuario,
        esSuperAdmin: req.cuentaActual?.roles.includes('SUPER_ADMIN') ?? false,
      });
      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/usuarios
   *
   * Directorio institucional paginado.
   */
  async function listarUsuarios(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const filtros =
        listarUsuariosQuerySchema.parse(
          req.query,
        );

      const resultado =
        await service.listarUsuarios(
          filtros,
        );

      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/v1/admin/usuarios
   *
   * Valida los datos del usuario institucional
   * y delega las reglas de negocio al servicio.
   */
  async function crearUsuario(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const datos =
        crearUsuarioAdminSchema.parse(
          req.body,
        );

      const resultado =
        await service.crearUsuario(
          datos,
          {
            idUsuario: req.cuentaActual?.idUsuario,
            esSuperAdmin: req.cuentaActual?.roles.includes('SUPER_ADMIN') ?? false,
          },
        );

      res.status(201).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/v1/admin/usuarios/:id
   *
   * Valida el identificador y los datos
   * enviados para la actualización.
   */
  async function actualizarUsuario(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const { id } =
        usuarioIdParamSchema.parse(
          req.params,
        );

      const datos =
        actualizarUsuarioAdminSchema.parse(
          req.body,
        );

      const resultado =
        await service.actualizarUsuario(
          id,
          datos,
          {
            idUsuario: req.cuentaActual?.idUsuario,
            esSuperAdmin: req.cuentaActual?.roles.includes('SUPER_ADMIN') ?? false,
            esAdminPlataforma: req.cuentaActual?.roles.includes('ADMIN_PLATAFORMA') ?? false,
            roles: req.cuentaActual?.roles ?? [],
          },
        );

      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/v1/admin/usuarios/:id/dependencias
   */
  async function obtenerDependenciasUsuario(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      const resultado = await service.obtenerDependenciasUsuario(id);
      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/v1/admin/usuarios/:id
   */
  async function eliminarUsuario(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const { id } = usuarioIdParamSchema.parse(req.params);
      const datos = eliminarUsuarioAdminSchema.parse(req.body);
      const resultado = await service.eliminarUsuario(id, datos, {
        idUsuario: req.cuentaActual?.idUsuario,
        esSuperAdmin: req.cuentaActual?.roles.includes('SUPER_ADMIN') ?? false,
        esAdminPlataforma: req.cuentaActual?.roles.includes('ADMIN_PLATAFORMA') ?? false,
        roles: req.cuentaActual?.roles ?? [],
      });
      res.status(200).json(resultado);
    } catch (error) {
      next(error);
    }
  }

  return {
    obtenerCatalogosInstitucionales,
    listarUsuarios,
    crearUsuario,
    actualizarUsuario,
    obtenerDependenciasUsuario,
    eliminarUsuario,
  };
}

export type UsuariosAdminController =
  ReturnType<
    typeof crearUsuariosAdminController
  >;