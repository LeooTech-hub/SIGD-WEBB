import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { OutboxWorker } from '../../../../src/audit/outbox-worker.js';

describe('canales independientes del Outbox', () => {
  it('usa el canal principal como opción predeterminada para no consumir correos', async () => {
    const query = vi.fn(async (sql: string, _params?: unknown[]) => sql.includes('FOR UPDATE SKIP LOCKED')
      ? { rows: [] }
      : { command: sql });
    const cliente = { query, release: vi.fn() } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => cliente) } as unknown as Pool;
    const worker = new OutboxWorker(pool, { despachar: vi.fn() });

    await expect(worker.ciclo()).resolves.toBe(0);

    const reserva = query.mock.calls.find(([sql]) => sql.includes('FOR UPDATE SKIP LOCKED'));
    expect(reserva?.[1]).toEqual([100, 'principal']);
  });

  it.each([
    ['correo', "tipo_evento LIKE 'CorreoExpediente%'"],
    ['principal', "tipo_evento NOT LIKE 'CorreoExpediente%'"],
  ] as const)('filtra %s por canal en la reserva del lote', async (canal, filtro) => {
    const query = vi.fn(async (sql: string, _params?: unknown[]) => sql.includes('FOR UPDATE SKIP LOCKED')
      ? { rows: [] }
      : { command: sql });
    const cliente = { query, release: vi.fn() } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => cliente) } as unknown as Pool;
    const worker = new OutboxWorker(pool, { despachar: vi.fn() }, { canal, lote: canal === 'correo' ? 1 : 100 });

    await expect(worker.ciclo()).resolves.toBe(0);

    const reserva = query.mock.calls.find(([sql]) => sql.includes('FOR UPDATE SKIP LOCKED'));
    expect(reserva?.[0]).toContain(filtro);
    expect(reserva?.[1]).toEqual([canal === 'correo' ? 1 : 100, canal]);
  });
});
