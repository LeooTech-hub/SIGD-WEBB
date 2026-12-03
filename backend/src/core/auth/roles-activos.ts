import type { Pool, PoolClient } from 'pg';

export const rolCanonico = (codigo: string): string =>
  ({
    ADMINISTRADOR: 'SUPER_ADMIN',
    SECRETARIO: 'DOCENTE',
    ESPECIALISTA: 'DOCENTE',
    CIUDADANO: 'ESTUDIANTE',
  })[codigo] ?? codigo;

export type AlcancePerfil = 'PERSONAL' | 'AREA' | 'SUBAREAS' | 'GLOBAL';

export interface PerfilRolActivo {
  rol: string;
  permisos: string[];
  alcance: AlcancePerfil;
}

function mayorAlcance(actual: AlcancePerfil, candidato: unknown): AlcancePerfil {
  if (candidato === 'GLOBAL' || actual === 'GLOBAL') return 'GLOBAL';
  if (candidato === 'SUBAREAS' || actual === 'SUBAREAS') return 'SUBAREAS';
  if (candidato === 'AREA' || actual === 'AREA') return 'AREA';
  return 'PERSONAL';
}

/**
 * Obtiene los perfiles vigentes directamente desde PostgreSQL. Los roles
 * internos que representan el mismo perfil canónico se agrupan y sus permisos
 * se unen sin confiar en datos enviados por el cliente.
 */
export async function obtenerPerfilesActivos(
  pool: Pool | PoolClient,
  idUsuario: string,
): Promise<PerfilRolActivo[]> {
  const { rows } = await pool.query<{
    rol_codigo: string;
    permiso_codigo: string | null;
    alcance?: AlcancePerfil | null;
  }>(
    `SELECT r.codigo AS rol_codigo, ps.codigo AS permiso_codigo,
            COALESCE(ur.alcance, CASE WHEN r.codigo = 'CIUDADANO' THEN 'PERSONAL' ELSE 'AREA' END) AS alcance
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
       LEFT JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
       LEFT JOIN sigd_org.permiso_sistema ps ON ps.permiso_id = rp.permiso_id
      WHERE ur.id_usuario = $1
        AND r.vigente
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
      ORDER BY r.codigo, ps.codigo`,
    [idUsuario],
  );

  const perfiles = new Map<string, { permisos: Set<string>; alcance: AlcancePerfil }>();
  for (const fila of rows) {
    const rol = rolCanonico(fila.rol_codigo);
    const defecto: AlcancePerfil =
      rol === 'SUPER_ADMIN' ? 'GLOBAL' : rol === 'ESTUDIANTE' ? 'PERSONAL' : 'AREA';
    const inicial: AlcancePerfil =
      fila.alcance === 'PERSONAL' || fila.alcance === 'AREA' || fila.alcance === 'SUBAREAS' || fila.alcance === 'GLOBAL'
        ? fila.alcance
        : defecto;
    const existente = perfiles.get(rol) ?? { permisos: new Set<string>(), alcance: inicial };
    if (fila.permiso_codigo) existente.permisos.add(fila.permiso_codigo);
    existente.alcance = mayorAlcance(existente.alcance, fila.alcance ?? inicial);
    perfiles.set(rol, existente);
  }

  return [...perfiles.entries()]
    .map(([rol, info]) => ({ rol, permisos: [...info.permisos].sort(), alcance: info.alcance }))
    .sort((a, b) => a.rol.localeCompare(b.rol));
}
