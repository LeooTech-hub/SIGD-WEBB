import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const rutaMigracion = fileURLToPath(
  new URL('../../../migraciones/34_sigd_matriz_institucional.sql', import.meta.url),
);

describe('migración de matriz institucional de Administración', () => {
  it('define los ocho perfiles institucionales y sus relaciones área-cargo sin reasignar usuarios', () => {
    expect(existsSync(rutaMigracion)).toBe(true);
    const sql = readFileSync(rutaMigracion, 'utf8');

    expect(sql).toContain('rol_institucional');
    for (const label of [
      'Director', 'Asistente', 'Responsable de Tesorería', 'Operador de Tesorería',
      'Supervisor', 'Operador de Mesa de Partes', 'Responsable de Secretaría', 'Operador de Secretaría',
    ]) expect(sql).toContain(label);
    expect(sql).toContain('INSERT INTO sigd_org.area_cargo');
    expect(sql).toContain('ON CONFLICT');
    expect(sql).not.toMatch(/UPDATE\s+sigd_org\.usuario_rol/i);
  });
});
