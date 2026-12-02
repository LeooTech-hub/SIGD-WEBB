import type { Express } from 'express';
import { Pool } from 'pg';
import { construirApp } from './create-app.js';
import { requireDatabaseUrl } from './config/runtime-safety.js';

type VercelRuntime = {
  app: Express;
  pool: Pool;
};

const globalRuntime = globalThis as typeof globalThis & {
  __sigdVercelRuntime?: VercelRuntime;
};

// Reuse the pool and Express app across warm invocations. The standalone server
// and its polling workers stay in server.ts; Vercel serves only request handlers.
const runtime = globalRuntime.__sigdVercelRuntime ?? (() => {
  const pool = new Pool({
    connectionString: requireDatabaseUrl(),
    max: 3,
  });
  const app = construirApp(pool);

  return (globalRuntime.__sigdVercelRuntime = { app, pool });
})();

export default runtime.app;
