import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../../migraciones/32_sigd_usuarios_rbac_abac.sql', import.meta.url), 'utf8');

describe('migración 32 · normalización organizacional, RBAC y ABAC', () => {
  it('mantiene formato LF puro sin BEGIN/COMMIT internos para el runner transaccional', () => {
    expect(sql).not.toContain('\r');
    expect(sql).not.toMatch(/^\s*BEGIN\s*;/im);
    expect(sql).not.toMatch(/^\s*COMMIT\s*;/im);
  });

  it('consolida SECRETARIO en ESPECIALISTA sin eliminar registros ni violar historial', () => {
    expect(sql).toContain("codigo = 'SECRETARIO'");
    expect(sql).toContain("codigo = 'ESPECIALISTA'");
    expect(sql).toContain('vigente = FALSE');
    expect(sql).not.toMatch(/DELETE\s+FROM\s+sigd_org\.rol_sistema/i);
  });

  it('remedia privilegios excesivos de MESA_PARTES y segrega TESORERO', () => {
    expect(sql).toContain("r.codigo = 'MESA_PARTES'");
    expect(sql).toContain("('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'tramite:registrar', 'tramite:recibir')");
    expect(sql).toContain("r.codigo = 'TESORERO'");
    expect(sql).toContain("('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar')");
  });

  it('crea tablas relacionales area_cargo y cargo_rol, índices de unicidad y grants a sigd_app', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS sigd_org.area_cargo');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS sigd_org.cargo_rol');
    expect(sql).toContain('uq_area_nombre_norm');
    expect(sql).toContain('uq_cargo_nombre_norm');
    expect(sql).toContain('uq_rol_nombre_norm');
    expect(sql).toContain('uq_cuenta_usuario_correo_lower');
    expect(sql).toContain('GRANT SELECT, INSERT, UPDATE ON sigd_org.area_cargo TO sigd_app');
    expect(sql).toContain('GRANT SELECT, INSERT, UPDATE ON sigd_org.cargo_rol TO sigd_app');
  });
});
