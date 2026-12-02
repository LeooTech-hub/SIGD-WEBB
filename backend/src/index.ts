import type { Express } from 'express';
import type { Pool } from 'pg';
import { construirApp } from './create-app.js';
import { crearPool, POOL_MAX_SERVERLESS, resolverMaxPool } from './database.js';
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
  // Pocas conexiones por instancia: el cupo del pooler es compartido por todas
  // las instancias serverless que Vercel levante en paralelo.
  const pool = crearPool(requireDatabaseUrl(), { max: resolverMaxPool(POOL_MAX_SERVERLESS) });
  const app = construirApp(pool);

  return (globalRuntime.__sigdVercelRuntime = { app, pool });
})();

export default runtime.app;
