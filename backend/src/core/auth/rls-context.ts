import type { PoolClient } from 'pg';
import type { AlcanceAbac } from './cuenta-actual.js';

export interface ContextoRls {
  idUsuario: string;
  rolActivo?: string;
  alcance?: AlcanceAbac;
  areaId?: string | null;
}

/**
 * Establece variables locales de sesión en PostgreSQL (`SET LOCAL` vía `set_config(..., true)`)
 * para que las políticas RLS evalúen identidad, rol activo, alcance ABAC y área.
 */
export async function aplicarContextoRls(
  cliente: Pick<PoolClient, 'query'>,
  ctx: ContextoRls,
): Promise<void> {
  await cliente.query(
    `SELECT set_config('app.current_user_id', $1, true),
            set_config('app.current_role', $2, true),
            set_config('app.current_scope', $3, true),
            set_config('app.current_area_id', $4, true)`,
    [
      ctx.idUsuario,
      ctx.rolActivo ?? '',
      ctx.alcance ?? 'AREA',
      ctx.areaId ?? '',
    ],
  );
}
