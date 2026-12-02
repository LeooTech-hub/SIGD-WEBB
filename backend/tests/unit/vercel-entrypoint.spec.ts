import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
});
