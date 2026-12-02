import express, { type Express, type Response } from 'express';
import type { Pool } from 'pg';
import { construirApp } from './create-app.js';
import { crearPool, POOL_MAX_SERVERLESS, resolverMaxPool } from './database.js';
import { requireDatabaseUrl } from './config/runtime-safety.js';

export interface PoolServerlessControlado {
  pool: Pool;
  iniciarPeticion: () => void;
  finalizarPeticion: () => Promise<void>;
  tienePoolActivo: () => boolean;
  peticionesActivas: () => number;
}

/**
 * Envuelve un `pg.Pool` perezoso para entornos serverless (Vercel):
 * - Abre conexiones solo cuando la petición realmente consulta PostgreSQL.
 * - Al terminar la última petición activa en esta instancia, cierra el pool
 *   antes de `res.end()` para no dejar sockets `idle` atrapados cuando Vercel
 *   congele el contenedor frente a Supavisor Session Mode (`pool_size: 15`).
 */
export function crearPoolServerless(
  databaseUrl: string,
  max: number,
  fabricaPool: typeof crearPool = crearPool,
): PoolServerlessControlado {
  let currentPool: Pool | null = null;
  let activeRequests = 0;

  function obtenerPool(): Pool {
    if (!currentPool) {
      currentPool = fabricaPool(databaseUrl, {
        max,
        idleTimeoutMillis: 1_000,
        allowExitOnIdle: true,
      });
      currentPool.on('error', () => undefined);
    }
    return currentPool;
  }

  async function drenarSiOcioso(): Promise<void> {
    if (activeRequests > 0 || !currentPool) return;
    const poolACerrar = currentPool;
    currentPool = null;
    await Promise.race([
      poolACerrar.end().catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 500)),
    ]);
  }

  const pool = new Proxy({} as Pool, {
    get(_target, prop) {
      if (prop === 'query' || prop === 'connect') {
        const instancia = obtenerPool();
        const metodo = instancia[prop] as (...args: unknown[]) => unknown;
        return (...args: unknown[]) => metodo.apply(instancia, args);
      }
      if (prop === 'end') {
        return async () => {
          const instancia = currentPool;
          currentPool = null;
          if (instancia) await instancia.end();
        };
      }
      if (prop === 'totalCount' || prop === 'idleCount' || prop === 'waitingCount') {
        return currentPool ? currentPool[prop] : 0;
      }
      if (prop === 'on' || prop === 'once' || prop === 'off' || prop === 'removeListener') {
        return (...args: unknown[]) => {
          if (!currentPool) return pool;
          const metodo = currentPool[prop] as (...a: unknown[]) => unknown;
          return metodo.apply(currentPool, args);
        };
      }
      if (!currentPool) return undefined;
      const valor = Reflect.get(currentPool, prop, currentPool);
      return typeof valor === 'function' ? valor.bind(currentPool) : valor;
    },
  });

  return {
    pool,
    iniciarPeticion: () => {
      activeRequests += 1;
    },
    finalizarPeticion: async () => {
      activeRequests = Math.max(0, activeRequests - 1);
      await drenarSiOcioso();
    },
    tienePoolActivo: () => currentPool !== null,
    peticionesActivas: () => activeRequests,
  };
}

export function montarAppServerless(
  serverlessPool: PoolServerlessControlado,
  appInterna: Express = construirApp(serverlessPool.pool),
): Express {
  const vercelApp = express();
  vercelApp.disable('x-powered-by');

  vercelApp.use((_req, res, next) => {
    serverlessPool.iniciarPeticion();
    let liberado = false;
    let finalizando = false;
    const originalEnd = res.end.bind(res) as (...args: unknown[]) => Response;

    res.once('close', () => {
      if (!liberado) {
        liberado = true;
        void serverlessPool.finalizarPeticion();
      }
    });

    res.end = ((...args: unknown[]) => {
      if (finalizando) return res;
      if (!liberado) {
        liberado = true;
        finalizando = true;
        void serverlessPool.finalizarPeticion().finally(() => {
          originalEnd(...args);
        });
        return res;
      }
      return originalEnd(...args);
    }) as typeof res.end;

    next();
  });

  vercelApp.use(appInterna);
  return vercelApp;
}

type VercelRuntime = {
  app: Express;
  serverlessPool: PoolServerlessControlado;
};

const globalRuntime = globalThis as typeof globalThis & {
  __sigdVercelRuntime?: VercelRuntime;
};

// Reuse the Express app across warm invocations while draining idle DB sockets
// when requests finish so Vercel container freezes do not exhaust Supavisor.
const runtime = globalRuntime.__sigdVercelRuntime ?? (() => {
  const max = resolverMaxPool(POOL_MAX_SERVERLESS);
  const serverlessPool = crearPoolServerless(requireDatabaseUrl(), max);
  const app = montarAppServerless(serverlessPool);

  return (globalRuntime.__sigdVercelRuntime = { app, serverlessPool });
})();

export default runtime.app;
