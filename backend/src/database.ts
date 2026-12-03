import { Pool } from 'pg';
import { SUPABASE_ROOT_CA } from './config/supabase-root-ca.js';

export interface OpcionesPool {
  /** Máximo de conexiones simultáneas de ESTA instancia. */
  max?: number;
  /** Cierre de conexiones ociosas (ms). */
  idleTimeoutMillis?: number;
  /** Espera máxima para obtener una conexión del pool (ms). */
  connectionTimeoutMillis?: number;
  /** Permite liberar conexiones ociosas al drenar el runtime serverless. */
  allowExitOnIdle?: boolean;
}

/** Tamaño por defecto de un proceso Node persistente (`server.ts`). */
export const POOL_MAX_SERVIDOR = 10;
/**
 * Tamaño por defecto de una función serverless (`index.ts`, Vercel).
 *
 * El pooler de Supabase en modo sesión limita a `pool_size` (15) los clientes
 * de TODAS las instancias. Con 20 conexiones por instancia una sola carga del
 * tablero agotaba ese cupo y PostgreSQL respondía `EMAXCONNSESSION`, que se
 * publicaba como 500. Cada instancia serverless debe pedir pocas conexiones.
 */
export const POOL_MAX_SERVERLESS = 2;

function enteroPositivo(valor: string | undefined): number | undefined {
  if (valor === undefined || valor.trim() === '') return undefined;
  const numero = Number(valor);
  return Number.isInteger(numero) && numero > 0 ? numero : undefined;
}

/**
 * Resuelve el tamaño del pool: `DATABASE_POOL_MAX` del entorno tiene prioridad
 * para que operaciones pueda ajustarlo al plan de base de datos sin desplegar
 * código; si falta o es inválido se usa el valor por defecto del runtime.
 */
export function resolverMaxPool(
  porDefecto: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  return enteroPositivo(env.DATABASE_POOL_MAX) ?? porDefecto;
}

export function crearPool(databaseUrl: string, opciones: OpcionesPool = {}): Pool {
  const connectionString = new URL(databaseUrl);
  const sslHabilitado = process.env.DATABASE_SSL?.trim().toLowerCase() !== 'false';
  // node-postgres can replace the explicit `ssl` object when SSL options are
  // present in the URL. Keep TLS configuration here so the Supabase CA is used.
  for (const parameter of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) {
    connectionString.searchParams.delete(parameter);
  }

  return new Pool({
    connectionString: connectionString.toString(),
    ssl: sslHabilitado
      ? {
          ca: SUPABASE_ROOT_CA,
          rejectUnauthorized: true,
        }
      : false,
    max: opciones.max ?? resolverMaxPool(POOL_MAX_SERVIDOR),
    idleTimeoutMillis: opciones.idleTimeoutMillis ?? 10_000,
    connectionTimeoutMillis: opciones.connectionTimeoutMillis ?? 10_000,
    allowExitOnIdle: opciones.allowExitOnIdle ?? true,
  });
}
