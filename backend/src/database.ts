import { Pool } from 'pg';
import { SUPABASE_ROOT_CA } from './config/supabase-root-ca.js';

export function crearPool(databaseUrl: string): Pool {
  const connectionString = new URL(databaseUrl);
  // node-postgres can replace the explicit `ssl` object when SSL options are
  // present in the URL. Keep TLS configuration here so the Supabase CA is used.
  for (const parameter of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) {
    connectionString.searchParams.delete(parameter);
  }

  return new Pool({
    connectionString: connectionString.toString(),
    ssl: {
      ca: SUPABASE_ROOT_CA,
      rejectUnauthorized: true,
    },
    max: 20,
  });
}
