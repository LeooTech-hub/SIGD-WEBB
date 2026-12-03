import { describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { insertarEvento } from '../../../src/audit/evento-outbox.repository.js';

describe('insertarEvento', () => {
  it('crea un evento independiente de correo para los eventos de expediente', async () => {
    const query = vi.fn(async (sql: string, _params?: unknown[]) => ({
      rows: sql.includes('RETURNING id_evento') ? [{ id_evento: 'evento-original' }] : [],
    }));

    await expect(insertarEvento({ query } as unknown as PoolClient, {
      agregado: 'Expediente',
      tipo_evento: 'ExpedienteArchivado',
      payload: { identidad: { expediente_id: 'e', movimiento_id: 'm' } },
    })).resolves.toBe('evento-original');

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[1]).toEqual([
      null,
      'Expediente',
      'CorreoExpedienteArchivado',
      JSON.stringify({ identidad: { expediente_id: 'e', movimiento_id: 'm' } }),
    ]);
  });
});
