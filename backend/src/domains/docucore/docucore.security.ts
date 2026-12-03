import type { NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { rolCanonico, obtenerPerfilesActivos } from '../../core/auth/roles-activos.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../shared/domain/errors/index.js';

export const ROLES_DOCUCORE = {
  FOLIAR: ['ADMINISTRADOR', 'MESA_PARTES', 'SECRETARIO', 'ESPECIALISTA'],
  PROYECTAR_RESOLUCION: ['ADMINISTRADOR', 'SECRETARIO', 'ESPECIALISTA'],
  FIRMAR: ['ADMINISTRADOR', 'DIRECTOR'],
} as const;

export type RolDocuCore = (typeof ROLES_DOCUCORE)[keyof typeof ROLES_DOCUCORE][number];

export async function obtenerRolesActivos(pool: Pool, usuarioId: string): Promise<string[]> {
  const resultado = await pool.query<{ codigo: string }>(
    `SELECT DISTINCT r.codigo
       FROM sigd_auth.cuenta_usuario u
       JOIN sigd_org.usuario_rol ur ON ur.id_usuario = u.id_usuario
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
      WHERE u.id_usuario = $1
        AND u.activo
        AND r.vigente
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
    [usuarioId],
  );
  return resultado.rows.map(({ codigo }) => codigo);
}

export function requerirRolActivo(pool: Pool, ...rolesPermitidos: readonly RolDocuCore[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const cuenta = req.cuentaActual;
    if (!cuenta) throw new UnauthorizedError({ detail: 'Autenticación requerida.' });
    const rolActivo = cuenta.roles[0];
    if (!rolActivo) throw new UnauthorizedError({ detail: 'El perfil activo no está definido.' });

    const rolCanonicoActivo = rolCanonico(rolActivo);
    const permitidos = new Set(rolesPermitidos.map(rolCanonico));
    const perfilesVigentes = await obtenerPerfilesActivos(pool, cuenta.idUsuario);
    if (!permitidos.has(rolCanonicoActivo) || !perfilesVigentes.some((perfil) => perfil.rol === rolCanonicoActivo)) {
      throw new ForbiddenError({ detail: 'El rol activo no está autorizado para esta operación.' });
    }

    next();
  };
}

export async function verificarPermisoActivo(
  pool: Pool,
  usuarioId: string,
  rolActivo: string,
  permiso: string,
): Promise<void> {
  const resultado = await pool.query<{ autorizado: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM sigd_org.usuario_rol ur
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente
         JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
         JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
        WHERE ur.id_usuario = $1
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          AND ps.codigo = $3
          AND CASE r.codigo
                WHEN 'ADMINISTRADOR' THEN 'SUPER_ADMIN'
                WHEN 'SECRETARIO' THEN 'DOCENTE'
                WHEN 'ESPECIALISTA' THEN 'DOCENTE'
                WHEN 'CIUDADANO' THEN 'ESTUDIANTE'
                ELSE r.codigo
              END = $2
     ) AS autorizado`,
    [usuarioId, rolActivo, permiso],
  );
  if (!resultado.rows[0]?.autorizado) {
    throw new ForbiddenError({ detail: `El perfil activo no tiene el permiso ${permiso}.` });
  }
}

export function validarIdExpediente(valor: string): string {
  const resultado = z.string().uuid().safeParse(valor);
  if (!resultado.success) {
    throw new ValidationError({
      invalidParams: [{ name: 'expedienteId', reason: 'Debe ser un UUID válido.' }],
    });
  }
  return resultado.data;
}

/**
 * SEC-02: resuelve la propiedad y asignación vigente en base de datos; los IDs
 * enviados por el cliente nunca constituyen autorización por sí solos.
 */
export async function verificarAccesoExpediente(
  pool: Pool,
  usuarioId: string,
  expedienteId: string,
  rolActivo: string,
): Promise<void> {
  const id = validarIdExpediente(expedienteId);
  const acceso = await pool.query<{ autorizado: boolean }>(
    `WITH cuenta AS (
       SELECT c.id_usuario, c.id_persona,
              COALESCE(ur.area_id, p.area_id, ap.area_id) AS area_id,
              a.codigo AS area_codigo, a.path::text AS area_path
         FROM sigd_auth.cuenta_usuario c
         LEFT JOIN sigd_auth.perfil_usuario p ON p.id_usuario = c.id_usuario
         LEFT JOIN LATERAL (
           SELECT a.area_id
             FROM sigd_org.asignacion_personal a
            WHERE a.id_usuario = c.id_usuario
              AND a.vigente_desde <= now()
              AND (a.vigente_hasta IS NULL OR a.vigente_hasta > now())
            ORDER BY a.vigente_desde DESC
            LIMIT 1
         ) ap ON TRUE
         LEFT JOIN sigd_org.usuario_rol ur
           ON ur.id_usuario = c.id_usuario
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
         LEFT JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente
         LEFT JOIN sigd_org.area a ON a.area_id = COALESCE(ur.area_id, p.area_id, ap.area_id)
        WHERE c.id_usuario = $2 AND c.activo
          AND CASE r.codigo
                WHEN 'ADMINISTRADOR' THEN 'SUPER_ADMIN'
                WHEN 'SECRETARIO' THEN 'DOCENTE'
                WHEN 'ESPECIALISTA' THEN 'DOCENTE'
                WHEN 'CIUDADANO' THEN 'ESTUDIANTE'
                ELSE r.codigo
              END = $3
     ), perfil_activo AS (
       SELECT ur.id_usuario, COALESCE(ur.area_id, u.area_id) AS area_id,
              COALESCE(ur.alcance, 'AREA') AS alcance
         FROM sigd_org.usuario_rol ur
         JOIN cuenta u ON u.id_usuario = ur.id_usuario
         JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente
         JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
         JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id AND ps.codigo = 'EXPEDIENTE_LEER'
        WHERE ur.id_usuario = $2
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
          AND CASE r.codigo
                WHEN 'ADMINISTRADOR' THEN 'SUPER_ADMIN'
                WHEN 'SECRETARIO' THEN 'DOCENTE'
                WHEN 'ESPECIALISTA' THEN 'DOCENTE'
                WHEN 'CIUDADANO' THEN 'ESTUDIANTE'
                ELSE r.codigo
              END = $3
     )
     SELECT
       EXISTS (
         SELECT 1
           FROM sigd_doc.expediente e
           JOIN cuenta u ON TRUE
           LEFT JOIN sigd_tra.expediente te ON te.expediente_id = e.expediente_id
           LEFT JOIN sigd_rut.estado_actual_expediente actual ON actual.expediente_id = e.expediente_id
           LEFT JOIN sigd_org.area a_exp ON a_exp.area_id =
             COALESCE(actual.area_actual_id, te.area_destino_id::text, e.area_actual_id::text)::uuid
          WHERE e.expediente_id = $1
            AND (
              e.solicitante_id = u.id_persona
              OR EXISTS (
                SELECT 1
                  FROM perfil_activo pa
                  LEFT JOIN sigd_org.area a_usr ON a_usr.area_id = pa.area_id
                 WHERE pa.id_usuario = u.id_usuario
                   AND ($3 <> 'TESORERO' OR (pa.alcance = 'AREA' AND u.area_codigo = 'TESORERIA'))
                   AND (
                     pa.alcance = 'GLOBAL'
                     OR (pa.alcance = 'SUBAREAS' AND a_exp.path IS NOT NULL AND a_usr.path IS NOT NULL AND a_exp.path <@ a_usr.path)
                     OR (pa.alcance = 'AREA' AND pa.area_id = COALESCE(actual.area_actual_id, te.area_destino_id::text, e.area_actual_id::text)::uuid)
                   )
              )
            )
       ) OR EXISTS (
         SELECT 1
           FROM sigd_tra.expediente e
           JOIN cuenta u ON TRUE
           LEFT JOIN sigd_rut.estado_actual_expediente actual ON actual.expediente_id = e.expediente_id
           LEFT JOIN sigd_org.area a_exp ON a_exp.area_id = COALESCE(actual.area_actual_id, e.area_destino_id::text)::uuid
          WHERE e.expediente_id = $1
            AND (
              e.solicitante_id = u.id_persona
              OR EXISTS (
                SELECT 1
                  FROM perfil_activo pa
                  LEFT JOIN sigd_org.area a_usr ON a_usr.area_id = pa.area_id
                 WHERE pa.id_usuario = u.id_usuario
                   AND ($3 <> 'TESORERO' OR (pa.alcance = 'AREA' AND u.area_codigo = 'TESORERIA'))
                   AND (
                     pa.alcance = 'GLOBAL'
                     OR (pa.alcance = 'SUBAREAS' AND a_exp.path IS NOT NULL AND a_usr.path IS NOT NULL AND a_exp.path <@ a_usr.path)
                     OR (pa.alcance = 'AREA' AND pa.area_id::text = COALESCE(actual.area_actual_id, e.area_destino_id::text))
                   )
              )
            )
       ) AS autorizado`,
    [id, usuarioId, rolActivo],
  );

  if (!acceso.rows[0]?.autorizado) {
    const existe = await pool.query(
      `SELECT 1 FROM sigd_doc.expediente WHERE expediente_id = $1
       UNION ALL SELECT 1 FROM sigd_tra.expediente WHERE expediente_id = $1 LIMIT 1`, [id]);
    if (!existe.rowCount) throw new NotFoundError({ detail: 'El expediente indicado no existe.' });
    throw new ForbiddenError({ detail: 'No tiene permisos activos sobre este expediente.' });
  }
}

export async function verificarDocumentoDeExpediente(
  pool: Pool,
  documentoId: string,
  expedienteId: string,
): Promise<void> {
  const documento = await pool.query<{ expediente_id: string }>(
    `SELECT expediente_id
       FROM sigd_doc.documento_adjunto
      WHERE documento_adjunto_id = $1`,
    [documentoId],
  );
  const fila = documento.rows[0];
  if (!fila) throw new NotFoundError({ detail: 'El documento indicado no existe.' });
  if (fila.expediente_id !== expedienteId) {
    throw new ForbiddenError({ detail: 'El documento no pertenece al expediente indicado.' });
  }
}
