export interface PostgresqlError extends Error {
  code?: string;
  constraint?: string;
  detail?: string;
}

export interface MapeoErrorPg {
  status: number;
  code: string;
  detail: string;
}

const MATRIZ_PG: Record<string, MapeoErrorPg> = {
  '23505': { status: 409, code: 'DUPLICATE_KEY', detail: 'El registro ya se encuentra registrado.' },
  '23503': { status: 400, code: 'FOREIGN_KEY_VIOLATION', detail: 'El recurso referenciado no es válido.' },
  '23502': { status: 400, code: 'NOT_NULL_VIOLATION', detail: 'Un campo obligatorio no fue proporcionado.' },
  P0001: { status: 422, code: 'DOMAIN_RULE', detail: 'Regla de negocio incumplida.' },
};

/**
 * Indisponibilidad transitoria de la base de datos.
 *
 * No es un defecto del servidor sino de capacidad o conectividad: el cliente
 * puede reintentar. Publicarla como 500 genérico ocultaba la causa real (p. ej.
 * `EMAXCONNSESSION` del pooler de Supabase) y el frontend no podía distinguirla.
 */
export const BD_NO_DISPONIBLE: MapeoErrorPg = {
  status: 503,
  code: 'DATABASE_UNAVAILABLE',
  detail: 'La base de datos está temporalmente saturada o no disponible. Intente nuevamente en unos segundos.',
};

/** SQLSTATE clase 08 (conexión), 53 (recursos) y 57P0x (servidor no disponible). */
const SQLSTATE_INDISPONIBLE = /^(08|53)[0-9A-Z]{3}$|^57P0[1-3]$/;
/** Códigos de pooler/red que no son SQLSTATE. */
const CODIGOS_INDISPONIBLES = new Set([
  'EMAXCONNSESSION',
  'EMAXCONN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
]);
/** Errores de `pg`/`pg-pool` que llegan sin `code`. */
const MENSAJES_INDISPONIBLES = [
  'timeout exceeded when trying to connect',
  'connection terminated unexpectedly',
  'connection terminated due to connection timeout',
  'max clients reached',
];

export function esErrorConexionBd(valor: unknown): boolean {
  if (!(valor instanceof Error)) return false;
  const code = (valor as PostgresqlError).code;
  if (typeof code === 'string' && (CODIGOS_INDISPONIBLES.has(code) || SQLSTATE_INDISPONIBLE.test(code))) {
    return true;
  }
  const mensaje = valor.message.toLowerCase();
  return MENSAJES_INDISPONIBLES.some((fragmento) => mensaje.includes(fragmento));
}

export function esErrorPostgresql(valor: unknown): valor is PostgresqlError {
  return (
    valor instanceof Error &&
    typeof (valor as PostgresqlError).code === 'string' &&
    (valor as PostgresqlError).code !== ''
  );
}

export function mapearErrorPostgresql(error: PostgresqlError): MapeoErrorPg {
  if (error.code && MATRIZ_PG[error.code]) {
    return MATRIZ_PG[error.code];
  }
  if (esErrorConexionBd(error)) return BD_NO_DISPONIBLE;
  return { status: 500, code: 'INTERNAL_ERROR', detail: 'Ocurrió un error interno en el servidor.' };
}
