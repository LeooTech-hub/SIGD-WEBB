import type { NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import { AppError, ForbiddenError, UnauthorizedError } from '../../shared/domain/errors/index.js';
import { extraerTokenBearer, verificarTokenAcceso, type ClaimsJwt } from './jwt.service.js';
import { rolCanonico } from './roles-activos.js';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import type { AlcanceAbac } from './cuenta-actual.js';

export interface CuentaActual {
  idUsuario: string;
  roles: string[];
}

declare global {
  namespace Express {
    interface Request {
      cuentaActual?: CuentaActual;
    }
  }
}

export const PERMISOS_RBAC = {
  ADMIN_ACCESO: 'admin:acceso',
  ADMIN_USUARIOS: 'ADMIN_USUARIOS',
  DASHBOARD_LEER: 'dashboard:leer',
  USUARIOS_LEER: 'usuarios:leer',
  USUARIOS_GESTIONAR: 'usuarios:gestionar',
  USUARIOS_ELIMINAR: 'usuarios:eliminar',
  ROLES_LEER: 'roles:leer',
  ROLES_GESTIONAR: 'roles:gestionar',
  AUDITORIA_LEER: 'auditoria:leer',
  CONFIGURACION_GESTIONAR: 'configuracion:gestionar',
  ORGANIGRAMA_LEER: 'organigrama:leer',
  ORGANIGRAMA_GESTIONAR: 'organigrama:gestionar',
  MAESTRAS_LEER: 'maestras:leer',
  MAESTRAS_GESTIONAR: 'maestras:gestionar',
  CALENDARIO_LEER: 'calendario:leer',
  CALENDARIO_GESTIONAR: 'calendario:gestionar',
  TUPA_GESTIONAR: 'tupa:gestionar',
  REPORTE_LEER: 'REPORTE_LEER',
  REPORTES_EXPORTAR: 'reportes:exportar',
  TESORERIA_LEER: 'tesoreria:leer',
  TESORERIA_REGISTRAR: 'tesoreria:registrar',
  TESORERIA_VALIDAR: 'tesoreria:validar',
  TESORERIA_RESULTADO: 'tesoreria:resultado',
  TESORERIA_RUTAS_CONFIGURAR: 'tesoreria:rutas:configurar',
  TESORERIA_RUTAS_APROBAR: 'tesoreria:rutas:aprobar',
  TRAMITE_REGISTRAR: 'tramite:registrar',
  TRAMITE_RECIBIR: 'tramite:recibir',
  EXPEDIENTE_LEER: 'EXPEDIENTE_LEER',
  EXPEDIENTE_RECIBIR: 'expediente:recibir',
  EXPEDIENTE_DERIVAR: 'EXPEDIENTE_DERIVAR',
  EXPEDIENTE_EVALUAR: 'expediente:evaluar',
  EXPEDIENTE_OBSERVAR: 'expediente:observar',
  EXPEDIENTE_SUBSANAR: 'expediente:subsanar',
  EXPEDIENTE_RESOLVER: 'EXPEDIENTE_RESOLVER',
  EXPEDIENTE_ARCHIVAR: 'expediente:archivar',
  EXPEDIENTE_REABRIR: 'expediente:reabrir',
  EXPEDIENTE_DESCARGAR: 'expediente:descargar',
  EXPEDIENTE_ADJUNTAR: 'expediente:adjuntar',
  EXPEDIENTE_HISTORIAL: 'expediente:historial',
  EXPEDIENTE_SEGUIMIENTO: 'expediente:seguimiento',
  FIRMA_FIRMAR: 'FIRMA_FIRMAR',
} as const;

export type PermisoRbac = (typeof PERMISOS_RBAC)[keyof typeof PERMISOS_RBAC];

export function autenticarJwt(req: Request, _res: Response, next: NextFunction): void {
  const token = extraerTokenBearer(req.get('authorization'));
  if (!token) throw new UnauthorizedError({ detail: 'Token de acceso no proporcionado.' });

  const claims = verificarTokenAcceso(token);
  if (claims.scope !== undefined) {
    throw new UnauthorizedError({ detail: 'El token está limitado a un recurso específico.' });
  }
  setUsuarioId(claims.sub);
  req.cuentaActual = req.cuentaActual ?? { idUsuario: claims.sub, roles: claims.roles };
  next();
}

async function consultarPermisosVigentes(
  pool: Pool,
  cuenta: CuentaActual,
): Promise<Set<string>> {
  const { rows } = await pool.query<{ permiso_codigo: string }>(
    `SELECT DISTINCT ps.codigo AS permiso_codigo
       FROM sigd_auth.cuenta_usuario c
       JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente
       JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
       JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
      WHERE c.id_usuario = $1
        AND c.activo
        AND c.eliminado_en IS NULL
        AND (c.bloqueado_hasta IS NULL OR c.bloqueado_hasta <= now())
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
        AND CASE r.codigo
              WHEN 'ADMINISTRADOR' THEN 'SUPER_ADMIN'
              WHEN 'SECRETARIO' THEN 'DOCENTE'
              WHEN 'ESPECIALISTA' THEN 'DOCENTE'
              WHEN 'CIUDADANO' THEN 'ESTUDIANTE'
              ELSE r.codigo
            END = ANY($2::text[])`,
    [cuenta.idUsuario, cuenta.roles.map(rolCanonico)],
  );
  return new Set(rows.map((fila) => fila.permiso_codigo));
}

export function autorizarPermisos(pool: Pool, ...permisos: PermisoRbac[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const cuenta = req.cuentaActual;
    if (!cuenta) throw new UnauthorizedError({ detail: 'Autenticación requerida.' });

    const permisosVigentes = await consultarPermisosVigentes(pool, cuenta);
    if (!permisos.every((permiso) => permisosVigentes.has(permiso))) throw new ForbiddenError();

    next();
  };
}

export function autorizarAlgunPermiso(pool: Pool, ...permisos: PermisoRbac[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const cuenta = req.cuentaActual;
    if (!cuenta) throw new UnauthorizedError({ detail: 'Autenticación requerida.' });

    const permisosVigentes = await consultarPermisosVigentes(pool, cuenta);
    if (!permisos.some((permiso) => permisosVigentes.has(permiso))) throw new ForbiddenError();

    next();
  };
}

export function evaluarAlcanceAbac(
  alcance: AlcanceAbac,
  areaPathUsuario: string | null | undefined,
  areaPathObjetivo: string | null | undefined,
): boolean {
  if (alcance === 'GLOBAL') return true;
  if (alcance === 'PERSONAL') return false;
  if (!areaPathUsuario || !areaPathObjetivo) return false;
  if (alcance === 'SUBAREAS') {
    return areaPathObjetivo === areaPathUsuario || areaPathObjetivo.startsWith(`${areaPathUsuario}.`);
  }
  return areaPathObjetivo === areaPathUsuario;
}

export function autorizarAlcanceArea(
  pool: Pool,
  obtenerAreaId: (req: Request) => string | undefined,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const cuenta = req.cuentaActual;
    if (!cuenta) throw new UnauthorizedError({ detail: 'Autenticación requerida.' });
    if (cuenta.roles.includes('SUPER_ADMIN')) return next();

    const areaObjetivoId = obtenerAreaId(req);
    if (!areaObjetivoId) return next();

    const { rows } = await pool.query<{ autorizado: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM sigd_auth.cuenta_usuario cu
           JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
           JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente
           LEFT JOIN sigd_org.asignacion_personal ap
             ON ap.id_usuario = ur.id_usuario
            AND ap.vigente_desde <= now()
            AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
           LEFT JOIN sigd_org.area a_usr ON a_usr.area_id = COALESCE(ur.area_id, ap.area_id)
           JOIN sigd_org.area a_obj ON a_obj.area_id = $2
          WHERE cu.id_usuario = $1
            AND cu.activo = TRUE
            AND cu.eliminado_en IS NULL
            AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now())
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
            AND CASE r.codigo
                  WHEN 'ADMINISTRADOR' THEN 'SUPER_ADMIN'
                  WHEN 'SECRETARIO' THEN 'DOCENTE'
                  WHEN 'ESPECIALISTA' THEN 'DOCENTE'
                  WHEN 'CIUDADANO' THEN 'ESTUDIANTE'
                  ELSE r.codigo
                END = ANY($3::text[])
            AND (
              COALESCE(ur.alcance, 'AREA') = 'GLOBAL'
              OR (COALESCE(ur.alcance, 'AREA') = 'SUBAREAS' AND a_usr.path IS NOT NULL AND a_obj.path <@ a_usr.path)
              OR (COALESCE(ur.alcance, 'AREA') = 'AREA' AND a_usr.area_id = a_obj.area_id)
            )
       ) OR EXISTS (
         SELECT 1
           FROM sigd_org.encargatura_despacho e
           JOIN sigd_org.area_cargo ac ON ac.cargo_id = e.cargo_id AND ac.vigente = TRUE
           JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = e.usuario_id
          WHERE e.usuario_id = $1
            AND cu.activo = TRUE
            AND cu.eliminado_en IS NULL
            AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now())
            AND e.vigente = TRUE
            AND e.inicio <= now()
            AND (e.fin IS NULL OR e.fin > now())
            AND ac.area_id = $2
       ) AS autorizado`,
      [cuenta.idUsuario, areaObjetivoId, cuenta.roles.map(rolCanonico)],
    );
    if (!rows[0]?.autorizado) {
      throw new ForbiddenError({ detail: 'La operación está fuera de su alcance organizacional autorizado.' });
    }
    next();
  };
}

export interface IdentidadAutenticada {
  idUsuario: string;
  roles: string[];
 via: 'bearer' | 'query' | 'cabecera-interna';
}

/**
 * Resuelve la identidad del solicitante para los endpoints de streamed (SSE) y
 * de la cola de firma.
 *
 * Orden de precedencia (§4.8 de los endpoints #55 y #56):
 *   1. `Authorization: Bearer <jwt>` — vía autenticada.
 *   2. `?token=<jwt>` — compatibilidad con la API nativa `EventSource(url)`.
 *   3. `x-usuario-id` — ONLY la acepta si `ALLOW_HEADER_IDENTITY=true`, porque
 *      la API de `EventSource` no permite cabeceras personalizadas. En producción
 *      el valor por defecto es `false` para no aceptar identidades afirmadas por
 *      el cliente sin verificación criptográfica.
 */
export function resolverIdentidad(req: Request): IdentidadAutenticada {
  const bearer = extraerTokenBearer(req.get('authorization'));
  if (bearer) {
    const claims: ClaimsJwt = verificarTokenAcceso(bearer);
    if (claims.scope !== undefined) {
      throw new UnauthorizedError({ detail: 'El token está limitado a un recurso específico.' });
    }
    return { idUsuario: claims.sub, roles: claims.roles, via: 'bearer' };
  }

  const tokenQuery = typeof req.query.token === 'string' ? req.query.token : undefined;
  if (tokenQuery) {
    const claims = verificarTokenAcceso(tokenQuery);
    if (claims.scope !== undefined) {
      throw new UnauthorizedError({ detail: 'El token está limitado a un recurso específico.' });
    }
    return { idUsuario: claims.sub, roles: claims.roles, via: 'query' };
  }

  const cabecera = req.get('x-usuario-id');
  const cabeceraPermitida =
    process.env.NODE_ENV === 'test' && (process.env.ALLOW_HEADER_IDENTITY ?? 'false') === 'true';
  if (cabecera && cabecera.trim() !== '' && cabeceraPermitida) {
    return { idUsuario: cabecera.trim(), roles: [], via: 'cabecera-interna' };
  }

  throw new AppError({
    status: 401,
    code: 'UNAUTHORIZED',
    message: 'No autenticado.',
    detail: 'Debe autenticarse con Authorization: Bearer <jwt> o ?token=<jwt>.',
  });
}

export const ROLES_FIRMA = ['DIRECTOR', 'SUPER_ADMIN'] as const;

export interface FacultadFirma {
  puedeFirmar: boolean;
  roles: string[];
  facultadGlobal: boolean;
  tiposAutorizados: string[];
  motivo: string | null;
}

/**
 * Verifica las facultades legales de despacho del funcionario (Art. 5 del
 * Reglamento de Firmas): rol institucional DIRECTOR/ADMINISTRADOR o facultad de
 * despacho vigente en `sigd_org.facultad_despacho`, incluidas las suplencias
 * registradas en `sigd_org.encargatura_despacho`.
 */
export async function verificarFacultadFirma(
  pool: Pool,
  idUsuario: string,
  rolesDeclarados: string[] = [],
): Promise<FacultadFirma> {
  const rolesPerfilActivo = new Set(rolesDeclarados.map(rolCanonico));
  const resultado = await pool.query<{
    rol_codigo: string | null;
    tiene_permiso_firma?: boolean;
    tipo_resolucion: string | null;
    vigente: boolean;
    motivo_no_habilitado: string | null;
  }>(
    `SELECT r.codigo AS rol_codigo,
            EXISTS (
              SELECT 1
                FROM sigd_org.rol_permiso rp
                JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
               WHERE rp.rol_id = r.rol_id
                 AND ps.codigo = 'FIRMA_FIRMAR'
            ) AS tiene_permiso_firma,
            f.tipo_resolucion,
            f.vigente,
            f.motivo_no_habilitado
       FROM sigd_auth.cuenta_usuario cu
       JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
       LEFT JOIN sigd_org.facultad_despacho f
              ON f.usuario_id = ur.id_usuario
             AND f.cargo_id IS NOT NULL
      WHERE cu.id_usuario = $1
        AND cu.activo = TRUE
        AND cu.eliminado_en IS NULL
        AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now())
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
     UNION ALL
     SELECT NULL AS rol_codigo,
            TRUE AS tiene_permiso_firma,
            e.tipo_resolucion,
            e.vigente,
            e.motivo_no_habilitado
       FROM sigd_org.encargatura_despacho e
       JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = e.usuario_id
      WHERE e.usuario_id = $1
        AND cu.activo = TRUE
        AND cu.eliminado_en IS NULL
        AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now())
        AND e.vigente = TRUE
        AND e.inicio <= now()
        AND (e.fin IS NULL OR e.fin > now())`,
    [idUsuario],
  );

  const roles = new Set<string>();
  const tipos = new Set<string>();
  let facultadGlobal = false;
  let permisoFirmaPorRol = false;
  let motivo: string | null = null;

  for (const fila of resultado.rows) {
    // La base confirma la vigencia, pero no debe ampliar el perfil elegido en
    // el JWT. Un usuario multirrol solo ejerce el rol activo de esta sesión.
    if (fila.rol_codigo) {
      const rol = rolCanonico(fila.rol_codigo);
      if (rolesPerfilActivo.size === 0 || rolesPerfilActivo.has(rol)) {
        roles.add(rol);
        if (fila.tiene_permiso_firma) permisoFirmaPorRol = true;
      } else {
        continue;
      }
    }
    if (!fila.vigente) {
      motivo ??= fila.motivo_no_habilitado;
      continue;
    }
    if (fila.tipo_resolucion === null) facultadGlobal = true;
    else tipos.add(fila.tipo_resolucion);
  }

  const rolFirmante =
    permisoFirmaPorRol ||
    [...roles].some((rol) => (ROLES_FIRMA as readonly string[]).includes(rol));

  return {
    puedeFirmar: rolFirmante || facultadGlobal || tipos.size > 0,
    roles: [...roles],
    facultadGlobal: facultadGlobal || rolFirmante,
    tiposAutorizados: [...tipos],
    motivo,
  };
}
