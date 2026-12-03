import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../../migraciones/39_sigd_worker_resolucion_firmada.sql', import.meta.url), 'utf8');

describe('permisos mínimos de entrega de resolución firmada', () => {
  it('permite al worker solo las columnas nuevas consultadas por el despachador', () => {
    expect(sql).toMatch(/GRANT SELECT \(expediente_id, numero_borrador, documento_adjunto_id, estado, firmado_en, creado_en\)\s+ON sigd_doc\.resolucion TO sigd_worker/);
    expect(sql).toMatch(/GRANT SELECT \(estado\)\s+ON sigd_doc\.firma_digital_documento TO sigd_worker/);
    expect(sql).not.toMatch(/GRANT\s+ALL|GRANT\s+SELECT\s+ON|GRANT\s+(?:INSERT|UPDATE|DELETE)|TO\s+PUBLIC/i);
  });
});
