import type { Request } from 'express';
import type { Pool } from 'pg';
import { extraerTokenBearer } from './jwt.service.js';
import { UnauthorizedError } from '../../shared/domain/errors/index.js';
import { verificarSesionActiva } from './sesion-activa.js';

export { rolCanonico } from './roles-activos.js';
export type AlcanceAbac = 'PERSONAL' | 'AREA' | 'SUBAREAS' | 'GLOBAL';

export async function cuentaActual(pool: Pool, req: Request) {
 const token = extraerTokenBearer(req.get('authorization'));
 if (!token) throw new UnauthorizedError();
 const claims = await verificarSesionActiva(pool, token);
 const { rows } = await pool.query<{
  id_usuario: string;
  id_persona: string | null;
  area_id: string | null;
  area_path?: string | null;
 }>(`SELECT c.id_usuario, c.id_persona, COALESCE(p.area_id, ap.area_id) AS area_id, a.path::text AS area_path
  FROM sigd_auth.cuenta_usuario c LEFT JOIN sigd_auth.perfil_usuario p USING(id_usuario)
  LEFT JOIN LATERAL (
    SELECT asignacion.area_id
      FROM sigd_org.asignacion_personal asignacion
     WHERE asignacion.id_usuario = c.id_usuario
       AND asignacion.vigente_desde <= now()
       AND (asignacion.vigente_hasta IS NULL OR asignacion.vigente_hasta > now())
     ORDER BY asignacion.vigente_desde DESC
     LIMIT 1
  ) ap ON TRUE
  LEFT JOIN sigd_org.area a ON a.area_id = COALESCE(p.area_id, ap.area_id)
  WHERE c.id_usuario=$1
    AND c.activo
    AND c.eliminado_en IS NULL
    AND (c.bloqueado_hasta IS NULL OR c.bloqueado_hasta <= now())`, [claims.sub]);
 if (!rows[0]) throw new UnauthorizedError();
 const rolActivo = claims.rolActivo || claims.roles[0];
 const permisos = await pool.query<{ permiso_codigo: string; alcance?: AlcanceAbac }>(
  `SELECT DISTINCT ps.codigo AS permiso_codigo,
          COALESCE(ur.alcance, CASE WHEN r.codigo = 'CIUDADANO' THEN 'PERSONAL' ELSE 'AREA' END) AS alcance
     FROM sigd_org.usuario_rol ur
     JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente
     JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
     JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
    WHERE ur.id_usuario = $1
      AND ur.vigente_desde <= now()
      AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
      AND CASE r.codigo WHEN 'ADMINISTRADOR' THEN 'SUPER_ADMIN' WHEN 'SECRETARIO' THEN 'DOCENTE'
        WHEN 'ESPECIALISTA' THEN 'DOCENTE' WHEN 'CIUDADANO' THEN 'ESTUDIANTE' ELSE r.codigo END = $2`,
  [claims.sub, rolActivo],
 );
 if (!rolActivo) throw new UnauthorizedError({ detail: 'El perfil activo ya no está vigente.' });
 let alcance: AlcanceAbac =
  rolActivo === 'SUPER_ADMIN' ? 'GLOBAL' : rolActivo === 'ESTUDIANTE' ? 'PERSONAL' : 'AREA';
 let alcanceInicializado = false;
 for (const fila of permisos.rows) {
  if (!fila.alcance) continue;
  if (!alcanceInicializado) {
   alcance = fila.alcance;
   alcanceInicializado = true;
   continue;
  }
  if (fila.alcance === 'GLOBAL') { alcance = 'GLOBAL'; break; }
  if (fila.alcance === 'SUBAREAS') alcance = 'SUBAREAS';
  else if (fila.alcance === 'AREA' && alcance === 'PERSONAL') alcance = 'AREA';
 }
 return {
  ...rows[0],
  area_path: rows[0].area_path ?? null,
  alcance,
  roles: [rolActivo],
  rolesAutorizados: claims.rolesAutorizados,
  permisos: [...new Set(permisos.rows.map((fila) => fila.permiso_codigo))],
 };
}
