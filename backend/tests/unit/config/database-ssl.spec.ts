import { afterEach, describe, expect, it } from 'vitest';
import type { PoolConfig } from 'pg';
import { crearPool } from '../../../src/database.js';

describe('configuración TLS del pool de PostgreSQL', () => {
  let pool: ReturnType<typeof crearPool> | undefined;

  afterEach(async () => {
    await pool?.end();
    pool = undefined;
  });

  it('valida Supabase con su CA raíz y exige TLS aunque DATABASE_URL traiga sslmode', () => {
    pool = crearPool(
      'postgresql://sigd_runtime:secret@aws-1-sa-east-1.pooler.supabase.com:5432/postgres?sslmode=require',
    );

    const options = pool.options as PoolConfig;
    const connectionString = new URL(options.connectionString!);

    expect(connectionString.searchParams.has('sslmode')).toBe(false);
    expect(options.ssl).toEqual(
      expect.objectContaining({
        ca: expect.stringContaining('-----BEGIN CERTIFICATE-----'),
        rejectUnauthorized: true,
      }),
    );
  });
});
