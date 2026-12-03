import { describe, expect, it, vi } from 'vitest';
import { RepositorioMgdAnalytics } from '../../../../src/domains/corelink/mgdAnalytics.repository.js';

function crearPool(marcas: Array<{ kpis: Date | null; retencion: Date | null }>) {
  const consultas: string[] = [];
  const cliente = {
    query: vi.fn(async (sql: string) => {
      consultas.push(sql);
      if (sql.includes('pg_advisory_lock')) return { rows: [{}] };
      if (sql.includes('pg_advisory_unlock')) return { rows: [{}] };
      if (sql.includes('MAX(actualizado_en)')) {
        return { rows: [{
          kpis: marcas[0]?.kpis ?? null,
          retencion: marcas[0]?.retencion ?? null,
        }] };
      }
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  return {
    pool: { connect: vi.fn(async () => cliente) } as never,
    cliente,
    consultas,
  };
}

describe('RepositorioMgdAnalytics.refrescarVistasMgdSiAntiguas', () => {
  it('refresca las dos vistas cuando están vacías y devuelve el sello posterior', async () => {
    const { pool, consultas } = crearPool([{ kpis: null, retencion: null }]);
    const repo = new RepositorioMgdAnalytics(pool);

    const sello = await repo.refrescarVistasMgdSiAntiguas();

    expect(sello).toMatch(/^vacio:vacio$/);
    expect(consultas.filter((sql) => sql.includes('fn_refrescar_vistas_mgd')).length).toBe(1);
    expect(consultas.some((sql) => sql.startsWith('REFRESH MATERIALIZED VIEW'))).toBe(false);
    expect(consultas.at(-1)).toContain('pg_advisory_unlock');
  });

  it('no refresca vistas actualizadas dentro de la ventana de frescura', async () => {
    const reciente = new Date();
    const { pool, consultas } = crearPool([{ kpis: reciente, retencion: reciente }]);
    const repo = new RepositorioMgdAnalytics(pool);

    const sello = await repo.refrescarVistasMgdSiAntiguas();

    expect(sello).toContain(reciente.toISOString());
    expect(consultas.some((sql) => sql.startsWith('REFRESH MATERIALIZED VIEW CONCURRENTLY'))).toBe(false);
  });
});
