import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { esRecuperacionDatos, opcionesRecuperacion, RECUPERACIONES_DATOS, verificarSqlRecuperacion } from '../../../src/db/data-recovery.js';
import { ejecutarMigraciones } from '../../../src/db/migrate.js';

const canonico = new URL('../../../migraciones/', import.meta.url);
const anteriores: string[] = [];
const directorioAnterior = process.env.MIGRATIONS_DIR;

afterEach(() => {
  if (directorioAnterior === undefined) delete process.env.MIGRATIONS_DIR;
  else process.env.MIGRATIONS_DIR = directorioAnterior;
  for (const directorio of anteriores.splice(0)) rmSync(directorio, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function laboratorio(registro: Record<string, string> = {}) {
  const directorio = mkdtempSync(path.join(os.tmpdir(), 'sigd-recovery-unit-'));
  anteriores.push(directorio);
  for (const nombre of Object.keys(RECUPERACIONES_DATOS)) {
    writeFileSync(path.join(directorio, nombre), readFileSync(new URL(nombre, canonico)));
  }
  writeFileSync(path.join(directorio, '38_obligatoria.sql'), "SELECT 'estructura obligatoria';");
  process.env.MIGRATIONS_DIR = directorio;
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('pg_try_advisory_lock')) return { rows: [{ adquirido: true }], rowCount: 1 };
    if (sql.startsWith('SELECT checksum_sha256')) {
      const hash = registro[String(params?.[0])];
      return { rows: hash ? [{ checksum_sha256: hash }] : [], rowCount: hash ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  });
  const release = vi.fn();
  const pool = { connect: vi.fn(async () => ({ query, release })) } as unknown as Pool;
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  return { pool, query, release, directorio };
}

describe('clasificación explícita de recuperaciones históricas', () => {
  it('fija los hashes originales de 36 y 37; todos los demás SQL siguen siendo obligatorios', () => {
    expect(Object.keys(RECUPERACIONES_DATOS)).toEqual(['36_sigd_usuarios_ficticios.sql', '37_sigd_credenciales_ficticias_hash.sql']);
    const archivos = readdirSync(canonico).filter((nombre) => nombre.endsWith('.sql')).sort();
    expect(archivos.filter(esRecuperacionDatos)).toEqual(Object.keys(RECUPERACIONES_DATOS));
    for (const nombre of Object.keys(RECUPERACIONES_DATOS)) {
      expect(() => verificarSqlRecuperacion(nombre, readFileSync(new URL(nombre, canonico), 'utf8'))).not.toThrow();
    }
    expect(esRecuperacionDatos('38_sigd_nueva.sql')).toBe(false);
    expect(esRecuperacionDatos('36_otro_archivo.sql')).toBe(false);
  });

  it.each([
    ['--apply', '--recover-data=cuentas-ficticias'],
    ['--recover-data=cuentas-ficticias', '--confirm-recovery'],
    ['--apply', '--confirm-recovery'],
    ['--apply', '--recover-data=otra', '--confirm-recovery'],
    ['--apply', '--recover-data=cuentas-ficticias', '--confirm-recovery', '--confirm-recovery'],
  ])('rechaza una recuperación sin selección y confirmación inequívocas: %j', (...args) => {
    expect(() => opcionesRecuperacion(args)).toThrow();
  });

  it('mantiene el modo normal y exige confirmación para activar el modo excepcional', () => {
    expect(opcionesRecuperacion([])).toEqual({});
    expect(opcionesRecuperacion(['--apply'])).toEqual({});
    expect(opcionesRecuperacion(['--apply', '--recover-data=cuentas-ficticias', '--confirm-recovery']))
      .toEqual({ recuperacionDatos: 'cuentas-ficticias' });
  });
});

describe('runner: historial, instalación normal y recuperación', () => {
  it('no ejecuta ni registra recuperaciones pendientes y aplica cualquier nueva migración obligatoria', async () => {
    const { pool, query } = laboratorio();
    await expect(ejecutarMigraciones(pool)).resolves.toEqual(['38_obligatoria.sql']);
    expect(console.warn).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO public.sigd_migraciones'))
      .map(([, params]) => params?.[0])).toEqual(['38_obligatoria.sql']);
    expect(query.mock.calls.some(([sql]) => sql.includes('DROP TRIGGER') || sql.startsWith('LOCK TABLE'))).toBe(false);
  });

  it('conserva entradas históricas sin reejecutar recuperaciones ya registradas', async () => {
    const { pool, query } = laboratorio({ ...RECUPERACIONES_DATOS });
    await expect(ejecutarMigraciones(pool, { recuperacionDatos: 'cuentas-ficticias' })).resolves.toEqual(['38_obligatoria.sql']);
    expect(query.mock.calls.some(([sql]) => sql.startsWith('LOCK TABLE') || /UPDATE public.sigd_migraciones|DELETE FROM public.sigd_migraciones/.test(sql))).toBe(false);
  });

  it('sigue rechazando un checksum histórico incorrecto aunque la recuperación no esté seleccionada', async () => {
    const { pool, query, release } = laboratorio({ '36_sigd_usuarios_ficticios.sql': '0'.repeat(64) });
    await expect(ejecutarMigraciones(pool)).rejects.toThrow('Error de Integridad DDL');
    expect(query).toHaveBeenCalledWith('ROLLBACK');
    expect(release).toHaveBeenCalledOnce();
  });

  it('rechaza cambios en un SQL de recuperación todavía no aplicado', async () => {
    const { pool, directorio } = laboratorio();
    writeFileSync(path.join(directorio, '36_sigd_usuarios_ficticios.sql'), 'SELECT 1;');
    await expect(ejecutarMigraciones(pool)).rejects.toThrow('recuperación histórica alterada');
  });

  it('abre una transacción nueva para recuperar y hace rollback al fallar las precondiciones', async () => {
    const { pool, query } = laboratorio();
    await expect(ejecutarMigraciones(pool, { recuperacionDatos: 'cuentas-ficticias' })).rejects.toThrow('14 identidades');
    const sql = query.mock.calls.map(([texto]) => texto);
    const bloqueo = sql.indexOf('LOCK TABLE sigd_auth.cuenta_usuario IN EXCLUSIVE MODE');
    expect(sql[bloqueo - 1]).toBe('BEGIN');
    expect(sql.slice(0, bloqueo)).toContain('COMMIT');
    expect(sql).toContain('ROLLBACK');
    expect(sql.some((texto) => texto.includes('DROP TRIGGER'))).toBe(false);
  });
});
