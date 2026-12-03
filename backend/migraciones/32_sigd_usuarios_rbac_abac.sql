-- =============================================================================
-- Migración 32 · Normalización organizacional, matriz RBAC/ABAC y registro seguro
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Ampliar sigd_org.area.codigo, permisos/alcances ABAC y campos de seguridad.
--   2. Completar catálogo de tipos de documento (CE, PASAPORTE).
--   3. Estructurar el organigrama institucional alineado al TUPA 2026.
--   4. Consolidar cargos y roles evitando duplicidades semánticas y remediando
--      permisos excesivos (p.ej. MESA_PARTES).
--   5. Crear tablas relacionales sigd_org.area_cargo y sigd_org.cargo_rol.
--   6. Establecer índices de unicidad normalizada y permisos mínimos a sigd_app.
-- Nota: Idempotente, LF puro, sin BEGIN/COMMIT internos para compatibilidad con
--       el runner transaccional de migrate.ts.
-- =============================================================================

-- 1. Ampliación de columnas y restricciones base
DO $$
BEGIN
  IF to_regclass('sigd_org.area') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS tr_area_set_path ON sigd_org.area;
    ALTER TABLE sigd_org.area
      ALTER COLUMN codigo TYPE VARCHAR(30);
    CREATE TRIGGER tr_area_set_path
      BEFORE INSERT OR UPDATE OF area_padre_id, codigo ON sigd_org.area
      FOR EACH ROW EXECUTE FUNCTION sigd_org.fn_area_set_path();
  END IF;

  IF to_regclass('sigd_org.permiso_sistema') IS NOT NULL THEN
    ALTER TABLE sigd_org.permiso_sistema
      DROP CONSTRAINT IF EXISTS chk_permiso_ambito;
    ALTER TABLE sigd_org.permiso_sistema
      ADD CONSTRAINT chk_permiso_ambito
      CHECK (ambito IN ('AREA', 'SUBAREAS', 'GLOBAL'));
  END IF;

  IF to_regclass('sigd_org.rol_sistema') IS NOT NULL THEN
    ALTER TABLE sigd_org.rol_sistema
      ADD COLUMN IF NOT EXISTS es_interno BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS alcance_maximo VARCHAR(12) NOT NULL DEFAULT 'AREA';

    ALTER TABLE sigd_org.rol_sistema
      DROP CONSTRAINT IF EXISTS chk_rol_alcance_maximo;
    ALTER TABLE sigd_org.rol_sistema
      ADD CONSTRAINT chk_rol_alcance_maximo
      CHECK (alcance_maximo IN ('AREA', 'SUBAREAS', 'GLOBAL'));
  END IF;

  IF to_regclass('sigd_org.usuario_rol') IS NOT NULL THEN
    ALTER TABLE sigd_org.usuario_rol
      ADD COLUMN IF NOT EXISTS alcance VARCHAR(12) NOT NULL DEFAULT 'AREA';

    ALTER TABLE sigd_org.usuario_rol
      DROP CONSTRAINT IF EXISTS chk_usuario_rol_alcance;
    ALTER TABLE sigd_org.usuario_rol
      ADD CONSTRAINT chk_usuario_rol_alcance
      CHECK (alcance IN ('AREA', 'SUBAREAS', 'GLOBAL'));
  END IF;

  IF to_regclass('sigd_auth.persona') IS NOT NULL THEN
    ALTER TABLE sigd_auth.persona
      ADD COLUMN IF NOT EXISTS tipo_documento_codigo VARCHAR(10) NOT NULL DEFAULT 'DNI';

    ALTER TABLE sigd_auth.persona
      DROP CONSTRAINT IF EXISTS chk_persona_tipo_documento_codigo;
    ALTER TABLE sigd_auth.persona
      ADD CONSTRAINT chk_persona_tipo_documento_codigo
      CHECK (tipo_documento_codigo IN ('DNI', 'CE', 'RUC', 'PASAPORTE'));
  END IF;

  IF to_regclass('sigd_auth.cuenta_usuario') IS NOT NULL THEN
    ALTER TABLE sigd_auth.cuenta_usuario
      ADD COLUMN IF NOT EXISTS requiere_cambio_password BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS password_actualizado_en TIMESTAMPTZ NULL;
  END IF;
END $$ LANGUAGE plpgsql;

-- Backfill seguro de tipo_documento_codigo para personas existentes según longitud/formato
DO $$
BEGIN
  IF to_regclass('sigd_auth.persona') IS NOT NULL THEN
    UPDATE sigd_auth.persona
       SET tipo_documento_codigo = 'RUC'
     WHERE tipo = 'JURIDICA'
       AND id_documento ~ '^[0-9]{11}$'
       AND tipo_documento_codigo <> 'RUC';
  END IF;
END $$ LANGUAGE plpgsql;

-- 2. Catálogo civil de tipos de documento (DNI, CE, RUC, PASAPORTE)
INSERT INTO sigd_auth.tipos_documento (codigo, descripcion, requiere_ruc, largo, vigente)
VALUES
  ('DNI', 'Documento Nacional de Identidad', FALSE, 8, TRUE),
  ('CE', 'Carné de Extranjería', FALSE, 12, TRUE),
  ('RUC', 'Registro Único de Contribuyentes', TRUE, 11, TRUE),
  ('PASAPORTE', 'Pasaporte', FALSE, 12, TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET descripcion = EXCLUDED.descripcion,
      largo = EXCLUDED.largo,
      vigente = TRUE;

-- 3. Áreas orgánicas alineadas al TUPA 2026 (sin inventar dependencias externas)
INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, vigente)
VALUES ('DIR', 'Dirección General', NULL, 'temporal'::ltree, TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      area_padre_id = NULL,
      vigente = TRUE;

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, vigente)
SELECT v.codigo, v.nombre, dir.area_id, 'temporal'::ltree, TRUE
  FROM sigd_org.area dir
 CROSS JOIN (
   VALUES
     ('SEC_ACAD', 'Secretaría Académica'),
     ('AREA_ACADEMICA', 'Área Académica'),
     ('MESA_PARTES', 'Mesa de Partes'),
     ('UNIDAD_ADMINISTRATIVA', 'Unidad Administrativa'),
     ('PROYECTOS_PRODUCTIVOS', 'Área de Proyectos Productivos')
 ) AS v(codigo, nombre)
 WHERE dir.codigo = 'DIR'
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      area_padre_id = EXCLUDED.area_padre_id,
      vigente = TRUE;

INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path, vigente)
SELECT v.codigo, v.nombre, ua.area_id, 'temporal'::ltree, TRUE
  FROM sigd_org.area ua
 CROSS JOIN (
   VALUES
     ('TESORERIA', 'Tesorería'),
     ('ABASTECIMIENTO_PATRIMONIO', 'Abastecimiento y Patrimonio')
 ) AS v(codigo, nombre)
 WHERE ua.codigo = 'UNIDAD_ADMINISTRATIVA'
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      area_padre_id = EXCLUDED.area_padre_id,
      vigente = TRUE;

-- 4. Catálogo normalizado de cargos institucionales (puestos y responsabilidades)
INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente)
VALUES
  ('DIRECTOR_GENERAL', 'Director General', 'Titular de la Dirección General y autoridad resolutiva del IESTP "Suiza".', TRUE),
  ('ADMINISTRADOR_SISTEMA', 'Administrador de Plataforma SIGD', 'Responsable técnico de configuración, soporte y seguridad del SIGD.', TRUE),
  ('SECRETARIO_ACADEMICO', 'Secretario Académico', 'Responsable de la Secretaría Académica; gestión de expedientes académicos, certificados, constancias, titulación y proyección de Resoluciones Directorales (TUPA ACA-01 a ACA-44).', TRUE),
  ('JEFE_AREA_ACADEMICA', 'Jefe de Área Académica', 'Responsable del Área Académica; control de prácticas preprofesionales y designación de docentes supervisores de EFSRT (TUPA PRO-01 a PRO-04).', TRUE),
  ('RESPONSABLE_MESA_PARTES', 'Responsable de Mesa de Partes', 'Personal de recepción presencial y virtual, verificación formal, registro y derivación documental.', TRUE),
  ('JEFE_UNIDAD_ADMIN', 'Jefe de Unidad Administrativa', 'Responsable de la Unidad Administrativa; autorización de proveídos, control de deudores y firma de papeletas de salida de bienes (TUPA ACA-38, BIE-03 a BIE-17).', TRUE),
  ('TESORERO', 'Tesorero', 'Responsable de recaudación, registro y validación oficial de pagos de derechos del TUPA 2026.', TRUE),
  ('RESP_PROYECTOS_PROD', 'Responsable de Proyectos Productivos', 'Responsable de servicios productivos, Centro de Idiomas, CEPRETEC 2026 y entrega de bienes (TUPA PRO-01 a PRO-15, BIE-09 a BIE-17).', TRUE),
  ('RESP_ABAST_PATRIMONIO', 'Responsable de Abastecimiento y Patrimonio', 'Responsable del control patrimonial y visación de salida de bienes institucionales (TUPA BIE-09 a BIE-17).', TRUE),
  ('ESPECIALISTA', 'Especialista / Asistente de Unidad', 'Personal técnico o asistente de apoyo para evaluación y tramitación de expedientes en su unidad orgánica.', TRUE)
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      descripcion = EXCLUDED.descripcion,
      vigente = TRUE;

-- 5. Consolidación de roles equivalentes (SECRETARIO -> ESPECIALISTA) sin pérdida histórica
DO $$
DECLARE
  v_rol_secretario UUID;
  v_rol_especialista UUID;
BEGIN
  SELECT rol_id INTO v_rol_secretario FROM sigd_org.rol_sistema WHERE codigo = 'SECRETARIO';
  SELECT rol_id INTO v_rol_especialista FROM sigd_org.rol_sistema WHERE codigo = 'ESPECIALISTA';

  IF v_rol_secretario IS NOT NULL AND v_rol_especialista IS NOT NULL THEN
    INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde, vigente_hasta, alcance)
    SELECT ur.id_usuario,
           v_rol_especialista,
           ur.area_id,
           GREATEST(now(), ur.vigente_desde + interval '1 microsecond'),
           NULL,
           COALESCE(ur.alcance, 'AREA')
      FROM sigd_org.usuario_rol ur
     WHERE ur.rol_id = v_rol_secretario
       AND ur.vigente_desde <= now()
       AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
       AND NOT EXISTS (
         SELECT 1
           FROM sigd_org.usuario_rol ex
          WHERE ex.id_usuario = ur.id_usuario
            AND ex.rol_id = v_rol_especialista
            AND COALESCE(ex.area_id, '00000000-0000-0000-0000-000000000000'::uuid)
              = COALESCE(ur.area_id, '00000000-0000-0000-0000-000000000000'::uuid)
            AND (ex.vigente_hasta IS NULL OR ex.vigente_hasta > now())
       );

    UPDATE sigd_org.usuario_rol
       SET vigente_hasta = GREATEST(now(), vigente_desde + interval '1 microsecond')
     WHERE rol_id = v_rol_secretario
       AND (vigente_hasta IS NULL OR vigente_hasta > now());

    UPDATE sigd_org.rol_sistema
       SET vigente = FALSE,
           descripcion = 'Rol histórico consolidado en ESPECIALISTA (Responsable / Evaluador de Unidad).'
     WHERE rol_id = v_rol_secretario;
  END IF;
END $$ LANGUAGE plpgsql;

-- Normalización de los roles canónicos del sistema
UPDATE sigd_org.rol_sistema
   SET nombre = 'Superadministrador del Sistema',
       descripcion = 'Administración técnica total de la plataforma SIGD, seguridad, usuarios, roles y auditoría.',
       es_interno = TRUE,
       alcance_maximo = 'GLOBAL',
       vigente = TRUE
 WHERE codigo = 'ADMINISTRADOR';

UPDATE sigd_org.rol_sistema
   SET nombre = 'Autoridad Resolutiva',
       descripcion = 'Emisión de resoluciones directorales, firma digital institucional, supervisión de reportes y aprobación de rutas TUPA.',
       es_interno = TRUE,
       alcance_maximo = 'GLOBAL',
       vigente = TRUE
 WHERE codigo = 'DIRECTOR';

UPDATE sigd_org.rol_sistema
   SET nombre = 'Responsable / Evaluador de Unidad',
       descripcion = 'Evaluación técnica/académica de procedimientos, proyección de actos, derivación y atención resolutiva dentro de su unidad.',
       es_interno = TRUE,
       alcance_maximo = 'SUBAREAS',
       vigente = TRUE
 WHERE codigo = 'ESPECIALISTA';

UPDATE sigd_org.rol_sistema
   SET nombre = 'Operador de Recepción Documental',
       descripcion = 'Recepción presencial y virtual de documentos, verificación formal, registro de trámites y derivación inicial.',
       es_interno = TRUE,
       alcance_maximo = 'GLOBAL',
       vigente = TRUE
 WHERE codigo = 'MESA_PARTES';

UPDATE sigd_org.rol_sistema
   SET nombre = 'Operador de Tesorería',
       descripcion = 'Registro, validación y conciliación oficial de comprobantes de pago de derechos del TUPA 2026.',
       es_interno = TRUE,
       alcance_maximo = 'AREA',
       vigente = TRUE
 WHERE codigo = 'TESORERO';

UPDATE sigd_org.rol_sistema
   SET nombre = 'Ciudadano / Estudiante',
       descripcion = 'Acceso externo restringido al portal de trámites y Casilla Electrónica del administrado.',
       es_interno = FALSE,
       alcance_maximo = 'AREA',
       vigente = TRUE
 WHERE codigo = 'CIUDADANO';

-- Backfill de alcance ABAC en asignaciones de rol activas
UPDATE sigd_org.usuario_rol ur
   SET alcance = 'GLOBAL'
  FROM sigd_org.rol_sistema r
 WHERE r.rol_id = ur.rol_id
   AND r.codigo IN ('ADMINISTRADOR', 'DIRECTOR')
   AND ur.alcance = 'AREA';

-- 6. Permisos granulares y remediación RBAC por principio de mínimo privilegio
INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito)
VALUES
  ('tramite:registrar', 'Registrar trámites y expedientes', 'GLOBAL'),
  ('tramite:recibir', 'Recibir y verificar documentos en ventanilla', 'AREA')
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      ambito = EXCLUDED.ambito;

-- MESA_PARTES: retirar privilegios administrativos/resolutivos indebidos y dejar solo recepción y derivación
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r, sigd_org.permiso_sistema p
 WHERE rp.rol_id = r.rol_id
   AND rp.permiso_id = p.permiso_id
   AND r.codigo = 'MESA_PARTES'
   AND p.codigo NOT IN ('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'tramite:registrar', 'tramite:recibir');

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN ('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'tramite:registrar', 'tramite:recibir')
 WHERE r.codigo = 'MESA_PARTES'
ON CONFLICT DO NOTHING;

-- ESPECIALISTA: gestión de expedientes de su unidad y consulta mínima de resultado de tesorería
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN ('EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RESOLVER', 'tesoreria:resultado')
 WHERE r.codigo = 'ESPECIALISTA'
ON CONFLICT DO NOTHING;

-- TESORERO: estrictamente operación de Tesorería (sin acceso administrativo ni resolutivo)
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r, sigd_org.permiso_sistema p
 WHERE rp.rol_id = r.rol_id
   AND rp.permiso_id = p.permiso_id
   AND r.codigo = 'TESORERO'
   AND p.codigo NOT IN ('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar');

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN ('tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar')
 WHERE r.codigo = 'TESORERO'
ON CONFLICT DO NOTHING;

-- DIRECTOR: autoridad resolutiva y supervisión institucional (sin administración técnica de usuarios/roles)
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RESOLVER',
      'FIRMA_FIRMAR', 'REPORTE_LEER', 'admin:acceso',
      'organigrama:leer', 'calendario:leer', 'tesoreria:leer',
      'tesoreria:resultado', 'tesoreria:rutas:aprobar'
    )
 WHERE r.codigo = 'DIRECTOR'
ON CONFLICT DO NOTHING;

-- ADMINISTRADOR: administración técnica completa conservando segregación contable
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo NOT IN ('tesoreria:registrar', 'tesoreria:validar')
 WHERE r.codigo = 'ADMINISTRADOR'
ON CONFLICT DO NOTHING;

-- 7. Matrices relacionales de compatibilidad Área <-> Cargo y Cargo <-> Rol/Alcance
CREATE TABLE IF NOT EXISTS sigd_org.area_cargo (
    area_id     UUID    NOT NULL REFERENCES sigd_org.area (area_id) ON DELETE CASCADE,
    cargo_id    UUID    NOT NULL REFERENCES sigd_org.cargo (cargo_id) ON DELETE CASCADE,
    es_titular  BOOLEAN NOT NULL DEFAULT FALSE,
    vigente     BOOLEAN NOT NULL DEFAULT TRUE,
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_area_cargo PRIMARY KEY (area_id, cargo_id)
);

CREATE TABLE IF NOT EXISTS sigd_org.cargo_rol (
    cargo_id               UUID        NOT NULL REFERENCES sigd_org.cargo (cargo_id) ON DELETE CASCADE,
    rol_id                 UUID        NOT NULL REFERENCES sigd_org.rol_sistema (rol_id) ON DELETE CASCADE,
    es_predeterminado      BOOLEAN     NOT NULL DEFAULT FALSE,
    alcances_permitidos    TEXT[]      NOT NULL DEFAULT ARRAY['AREA']::TEXT[],
    alcance_predeterminado VARCHAR(12) NOT NULL DEFAULT 'AREA',
    vigente                BOOLEAN     NOT NULL DEFAULT TRUE,
    creado_en              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_cargo_rol PRIMARY KEY (cargo_id, rol_id),
    CONSTRAINT chk_cargo_rol_alcance_default
      CHECK (alcance_predeterminado IN ('AREA', 'SUBAREAS', 'GLOBAL')),
    CONSTRAINT chk_cargo_rol_alcances_validos
      CHECK (
        array_length(alcances_permitidos, 1) >= 1
        AND alcances_permitidos <@ ARRAY['AREA', 'SUBAREAS', 'GLOBAL']::TEXT[]
        AND alcance_predeterminado = ANY(alcances_permitidos)
      )
);

-- Poblamiento de matriz Área <-> Cargo según TUPA 2026
INSERT INTO sigd_org.area_cargo (area_id, cargo_id, es_titular, vigente)
SELECT a.area_id, c.cargo_id, m.es_titular, TRUE
  FROM (
    VALUES
      ('DIR', 'DIRECTOR_GENERAL', TRUE),
      ('DIR', 'ADMINISTRADOR_SISTEMA', FALSE),
      ('DIR', 'ESPECIALISTA', FALSE),
      ('SEC_ACAD', 'SECRETARIO_ACADEMICO', TRUE),
      ('SEC_ACAD', 'ESPECIALISTA', FALSE),
      ('AREA_ACADEMICA', 'JEFE_AREA_ACADEMICA', TRUE),
      ('AREA_ACADEMICA', 'ESPECIALISTA', FALSE),
      ('MESA_PARTES', 'RESPONSABLE_MESA_PARTES', TRUE),
      ('UNIDAD_ADMINISTRATIVA', 'JEFE_UNIDAD_ADMIN', TRUE),
      ('UNIDAD_ADMINISTRATIVA', 'ADMINISTRADOR_SISTEMA', FALSE),
      ('UNIDAD_ADMINISTRATIVA', 'ESPECIALISTA', FALSE),
      ('TESORERIA', 'TESORERO', TRUE),
      ('ABASTECIMIENTO_PATRIMONIO', 'RESP_ABAST_PATRIMONIO', TRUE),
      ('ABASTECIMIENTO_PATRIMONIO', 'ESPECIALISTA', FALSE),
      ('PROYECTOS_PRODUCTIVOS', 'RESP_PROYECTOS_PROD', TRUE),
      ('PROYECTOS_PRODUCTIVOS', 'ESPECIALISTA', FALSE)
  ) AS m(area_cod, cargo_cod, es_titular)
  JOIN sigd_org.area a ON a.codigo = m.area_cod
  JOIN sigd_org.cargo c ON c.codigo = m.cargo_cod
ON CONFLICT (area_id, cargo_id) DO UPDATE
  SET es_titular = EXCLUDED.es_titular,
      vigente = TRUE;

-- Poblamiento de matriz Cargo <-> Rol y alcances ABAC permitidos
INSERT INTO sigd_org.cargo_rol (
  cargo_id, rol_id, es_predeterminado, alcances_permitidos, alcance_predeterminado, vigente
)
SELECT c.cargo_id, r.rol_id, m.es_predeterminado, m.alcances_permitidos, m.alcance_predeterminado, TRUE
  FROM (
    VALUES
      ('DIRECTOR_GENERAL', 'DIRECTOR', TRUE, ARRAY['GLOBAL', 'SUBAREAS']::TEXT[], 'GLOBAL'),
      ('ADMINISTRADOR_SISTEMA', 'ADMINISTRADOR', TRUE, ARRAY['GLOBAL']::TEXT[], 'GLOBAL'),
      ('ADMINISTRADOR_SISTEMA', 'ESPECIALISTA', FALSE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'AREA'),
      ('SECRETARIO_ACADEMICO', 'ESPECIALISTA', TRUE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'SUBAREAS'),
      ('JEFE_AREA_ACADEMICA', 'ESPECIALISTA', TRUE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'SUBAREAS'),
      ('JEFE_UNIDAD_ADMIN', 'ESPECIALISTA', TRUE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'SUBAREAS'),
      ('RESP_PROYECTOS_PROD', 'ESPECIALISTA', TRUE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'AREA'),
      ('RESP_ABAST_PATRIMONIO', 'ESPECIALISTA', TRUE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('RESPONSABLE_MESA_PARTES', 'MESA_PARTES', TRUE, ARRAY['AREA', 'GLOBAL']::TEXT[], 'AREA'),
      ('TESORERO', 'TESORERO', TRUE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('ESPECIALISTA', 'ESPECIALISTA', TRUE, ARRAY['AREA']::TEXT[], 'AREA')
  ) AS m(cargo_cod, rol_cod, es_predeterminado, alcances_permitidos, alcance_predeterminado)
  JOIN sigd_org.cargo c ON c.codigo = m.cargo_cod
  JOIN sigd_org.rol_sistema r ON r.codigo = m.rol_cod
ON CONFLICT (cargo_id, rol_id) DO UPDATE
  SET es_predeterminado = EXCLUDED.es_predeterminado,
      alcances_permitidos = EXCLUDED.alcances_permitidos,
      alcance_predeterminado = EXCLUDED.alcance_predeterminado,
      vigente = TRUE;

-- 8. Índices de unicidad normalizada para prevenir futuras duplicidades semánticas
CREATE UNIQUE INDEX IF NOT EXISTS uq_area_nombre_norm
  ON sigd_org.area (lower(btrim(nombre)))
  WHERE vigente = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_cargo_nombre_norm
  ON sigd_org.cargo (lower(btrim(nombre)))
  WHERE vigente = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_rol_nombre_norm
  ON sigd_org.rol_sistema (lower(btrim(nombre)))
  WHERE vigente = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_cuenta_usuario_correo_lower
  ON sigd_auth.cuenta_usuario (lower(btrim(correo)));

-- 9. Privilegios mínimos para los roles de aplicación en PostgreSQL
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT SELECT, INSERT, UPDATE ON sigd_org.area_cargo TO sigd_app;
    GRANT SELECT, INSERT, UPDATE ON sigd_org.cargo_rol TO sigd_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON sigd_org.area_cargo TO sigd_runtime;
    GRANT SELECT, INSERT, UPDATE ON sigd_org.cargo_rol TO sigd_runtime;
  END IF;
END $$ LANGUAGE plpgsql;
