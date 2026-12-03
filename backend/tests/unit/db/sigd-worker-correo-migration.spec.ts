import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../../migraciones/35_sigd_worker_correo_tramites.sql', import.meta.url), 'utf8');

describe('migración 35 · permisos mínimos del worker de correo', () => {
  it('concede solo lectura de las columnas usadas para componer el correo', () => {
    expect(sql).toContain('GRANT USAGE ON SCHEMA sigd_rut TO sigd_worker');
    expect(sql).toContain('GRANT SELECT (correo_notificacion, nombre_solicitante)');
    expect(sql).toContain('GRANT SELECT (expediente_id, asunto)');
    expect(sql).toMatch(/GRANT SELECT \(expediente_id, id_movimiento, estado_nuevo, secuencia, fecha_hora\)\s+ON sigd_rut\.movimiento_tramite TO sigd_worker/);
    expect(sql).toMatch(/GRANT SELECT \(expediente_id, id_movimiento, estado_nuevo, secuencia, fecha_hora\)\s+ON sigd_rut\.movimiento_compensatorio TO sigd_worker/);
    expect(sql).not.toMatch(/GRANT\s+ALL|GRANT\s+SELECT\s+ON\s+sigd_(?:tra|doc|rut)/i);
  });
});
