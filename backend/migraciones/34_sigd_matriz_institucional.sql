-- Matriz institucional de Administración: Área -> Cargo -> Perfil institucional.
-- El perfil institucional es descriptivo y permanece separado de rol_sistema/RBAC.
-- No modifica asignaciones de roles ni registros de usuarios existentes.

ALTER TABLE sigd_org.cargo
  ADD COLUMN IF NOT EXISTS rol_institucional VARCHAR(120);

INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, rol_institucional, vigente)
VALUES
  ('DIRECTOR_GENERAL', 'Director General', 'Titular de la Dirección General.', 'Director', TRUE),
  ('ASISTENTE_DIRECCION', 'Asistente de Dirección', 'Apoyo administrativo de la Dirección General.', 'Asistente', TRUE),
  ('TESORERO', 'Tesorero', 'Responsable de la gestión de Tesorería.', 'Responsable de Tesorería', TRUE),
  ('CAJERO', 'Cajero', 'Operación de caja en Tesorería.', 'Operador de Tesorería', TRUE),
  ('JEFE_MESA_PARTES', 'Jefe de Mesa de Partes', 'Supervisión de la recepción documental.', 'Supervisor', TRUE),
  ('ASISTENTE_MESA_PARTES', 'Asistente de Mesa de Partes', 'Atención y operación de Mesa de Partes.', 'Operador de Mesa de Partes', TRUE),
  ('SECRETARIO_ACADEMICO', 'Secretario Académico', 'Responsable de la Secretaría Académica.', 'Responsable de Secretaría', TRUE),
  ('ASISTENTE_ACADEMICO', 'Asistente Académico', 'Apoyo operativo de la Secretaría Académica.', 'Operador de Secretaría', TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      rol_institucional = EXCLUDED.rol_institucional,
      vigente = TRUE;

INSERT INTO sigd_org.area_cargo (area_id, cargo_id, es_titular, vigente)
SELECT a.area_id, c.cargo_id, m.es_titular, TRUE
  FROM (VALUES
    ('DIR', 'DIRECTOR_GENERAL', TRUE),
    ('DIR', 'ASISTENTE_DIRECCION', FALSE),
    ('TESORERIA', 'TESORERO', TRUE),
    ('TESORERIA', 'CAJERO', FALSE),
    ('MESA_PARTES', 'JEFE_MESA_PARTES', TRUE),
    ('MESA_PARTES', 'ASISTENTE_MESA_PARTES', FALSE),
    ('SEC_ACAD', 'SECRETARIO_ACADEMICO', TRUE),
    ('SEC_ACAD', 'ASISTENTE_ACADEMICO', FALSE)
  ) AS m(area_codigo, cargo_codigo, es_titular)
  JOIN sigd_org.area a ON a.codigo = m.area_codigo AND a.vigente = TRUE
  JOIN sigd_org.cargo c ON c.codigo = m.cargo_codigo AND c.vigente = TRUE
ON CONFLICT (area_id, cargo_id) DO UPDATE
  SET es_titular = EXCLUDED.es_titular,
      vigente = TRUE;

-- Defaults RBAC existentes, de mínimo alcance; no se crean roles ni permisos implícitos.
INSERT INTO sigd_org.cargo_rol (
  cargo_id, rol_id, es_predeterminado, alcances_permitidos, alcance_predeterminado, vigente
)
SELECT c.cargo_id, r.rol_id, TRUE, ARRAY['AREA']::TEXT[], 'AREA', TRUE
  FROM (VALUES
    ('ASISTENTE_DIRECCION', 'ESPECIALISTA'),
    ('CAJERO', 'TESORERO'),
    ('JEFE_MESA_PARTES', 'MESA_PARTES'),
    ('ASISTENTE_MESA_PARTES', 'MESA_PARTES'),
    ('ASISTENTE_ACADEMICO', 'ESPECIALISTA')
  ) AS m(cargo_codigo, rol_codigo)
  JOIN sigd_org.cargo c ON c.codigo = m.cargo_codigo AND c.vigente = TRUE
  JOIN sigd_org.rol_sistema r ON r.codigo = m.rol_codigo AND r.vigente = TRUE
ON CONFLICT (cargo_id, rol_id) DO UPDATE
  SET es_predeterminado = EXCLUDED.es_predeterminado,
      alcances_permitidos = EXCLUDED.alcances_permitidos,
      alcance_predeterminado = EXCLUDED.alcance_predeterminado,
      vigente = TRUE;
