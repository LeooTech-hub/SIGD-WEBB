import express from 'express';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const envOriginal = {
  DATABASE_URL: process.env.DATABASE_URL,
  NODE_ENV: process.env.NODE_ENV,
  REDIS_URL: process.env.REDIS_URL,
};

beforeAll(() => {
  process.env.DATABASE_URL = 'postgres://demo:demo@127.0.0.1:5432/demo';
  process.env.NODE_ENV = 'test';
  delete process.env.REDIS_URL;
});

afterAll(() => {
  for (const [name, value] of Object.entries(envOriginal)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('Vercel Express entrypoint', () => {
  it('exports the API as a request handler without starting a long-lived server', async () => {
    const { default: app } = await import('../../src/index.js');
    const response = await request(app).get('/__vercel_entrypoint_probe__');

    expect(response.status).toBe(404);
  }, 15_000);

  it('abre el pool de forma perezosa y lo drena antes de cerrar la respuesta cuando no hay peticiones activas', async () => {
    const { crearPoolServerless, montarAppServerless } = await import('../../src/index.js');
    const endSpy = vi.fn(async () => undefined);
    const querySpy = vi.fn(async () => ({ rows: [{ ok: 1 }] }));
    const onSpy = vi.fn();

    const poolMock = {
      query: querySpy,
      connect: vi.fn(),
      end: endSpy,
      on: onSpy,
      totalCount: 1,
      idleCount: 1,
      waitingCount: 0,
    } as unknown as Pool;

    const serverlessPool = crearPoolServerless('postgres://demo:demo@127.0.0.1:5432/demo', 2, () => poolMock);
    const innerApp = express();
    innerApp.get('/ping-db', async (_req, res) => {
      await serverlessPool.pool.query('SELECT 1');
      res.json({ ok: true });
    });

    const app = montarAppServerless(serverlessPool, innerApp);
    expect(serverlessPool.tienePoolActivo()).toBe(false);

    const res = await request(app).get('/ping-db');
    expect(res.status).toBe(200);
    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(endSpy).toHaveBeenCalledTimes(1);
    expect(serverlessPool.tienePoolActivo()).toBe(false);
    expect(serverlessPool.peticionesActivas()).toBe(0);
  });
});
