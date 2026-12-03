-- =============================================================================
-- Migración 39 · Matriz institucional RBAC/ABAC, permisos granulares y cargos
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Incorporar el alcance ABAC 'PERSONAL' junto a 'AREA', 'SUBAREAS', 'GLOBAL'.
--   2. Completar los 16 permisos granulares institucionales (dashboard, ciclo de
--      expedientes, TUPA, reportes, eliminación lógica de usuarios, roles y
--      configuración de seguridad).
--   3. Segregar funciones mediante los roles ADMIN_PLATAFORMA, ASISTENTE_OPERATIVO
--      y CAJERO_TESORERIA aplicando principio de mínimo privilegio (OWASP SoD).
--   4. Consolidar la duplicidad RESPONSABLE_MESA_PARTES -> JEFE_MESA_PARTES sin
--      pérdida histórica y regularizar asignaciones en BD.
-- Nota: Idempotente, LF puro, sin BEGIN/COMMIT internos para compatibilidad con
--       el runner transaccional de migrate.ts.
-- =============================================================================

-- 1. Ampliar alcances ABAC permitidos para soportar PERSONAL, AREA, SUBAREAS, GLOBAL
DO $$
BEGIN
  IF to_regclass('sigd_org.permiso_sistema') IS NOT NULL THEN
    ALTER TABLE sigd_org.permiso_sistema
      DROP CONSTRAINT IF EXISTS chk_permiso_ambito;
    ALTER TABLE sigd_org.permiso_sistema
      ADD CONSTRAINT chk_permiso_ambito
      CHECK (ambito IN ('PERSONAL', 'AREA', 'SUBAREAS', 'GLOBAL'));
  END IF;

  IF to_regclass('sigd_org.rol_sistema') IS NOT NULL THEN
    ALTER TABLE sigd_org.rol_sistema
      DROP CONSTRAINT IF EXISTS chk_rol_alcance_maximo;
    ALTER TABLE sigd_org.rol_sistema
      ADD CONSTRAINT chk_rol_alcance_maximo
      CHECK (alcance_maximo IN ('PERSONAL', 'AREA', 'SUBAREAS', 'GLOBAL'));
  END IF;

  IF to_regclass('sigd_org.usuario_rol') IS NOT NULL THEN
    ALTER TABLE sigd_org.usuario_rol
      DROP CONSTRAINT IF EXISTS chk_usuario_rol_alcance;
    ALTER TABLE sigd_org.usuario_rol
      ADD CONSTRAINT chk_usuario_rol_alcance
      CHECK (alcance IN ('PERSONAL', 'AREA', 'SUBAREAS', 'GLOBAL'));
  END IF;

  IF to_regclass('sigd_org.cargo_rol') IS NOT NULL THEN
    ALTER TABLE sigd_org.cargo_rol
      DROP CONSTRAINT IF EXISTS chk_cargo_rol_alcance_default;
    ALTER TABLE sigd_org.cargo_rol
      DROP CONSTRAINT IF EXISTS chk_cargo_rol_alcances_validos;
    ALTER TABLE sigd_org.cargo_rol
      ADD CONSTRAINT chk_cargo_rol_alcance_default
      CHECK (alcance_predeterminado IN ('PERSONAL', 'AREA', 'SUBAREAS', 'GLOBAL'));
    ALTER TABLE sigd_org.cargo_rol
      ADD CONSTRAINT chk_cargo_rol_alcances_validos
      CHECK (
        array_length(alcances_permitidos, 1) >= 1
        AND alcances_permitidos <@ ARRAY['PERSONAL', 'AREA', 'SUBAREAS', 'GLOBAL']::TEXT[]
        AND alcance_predeterminado = ANY(alcances_permitidos)
      );
  END IF;
END $$ LANGUAGE plpgsql;

-- 2. Catálogo completo de permisos granulares del sistema
INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito)
VALUES
  ('dashboard:leer', 'Visualizar dashboard operativo y ejecutivo', 'AREA'),
  ('expediente:recibir', 'Recibir expedientes y derivaciones en unidad', 'AREA'),
  ('expediente:evaluar', 'Evaluar y calificar expedientes', 'AREA'),
  ('expediente:observar', 'Observar expedientes por requisitos', 'AREA'),
  ('expediente:subsanar', 'Subsanar observaciones documentales', 'PERSONAL'),
  ('expediente:archivar', 'Archivar expedientes concluidos', 'AREA'),
  ('expediente:reabrir', 'Reabrir expedientes archivados o resueltos', 'AREA'),
  ('expediente:descargar', 'Descargar documentos de expedientes autorizados', 'PERSONAL'),
  ('expediente:adjuntar', 'Adjuntar archivos PDF a expedientes o trámites', 'PERSONAL'),
  ('expediente:historial', 'Consultar historial documental del expediente', 'PERSONAL'),
  ('expediente:seguimiento', 'Realizar seguimiento de expedientes', 'PERSONAL'),
  ('reportes:exportar', 'Exportar reportes MGD en Excel y PDF', 'AREA'),
  ('tupa:gestionar', 'Gestionar procedimientos y catálogo TUPA', 'GLOBAL'),
  ('usuarios:eliminar', 'Eliminar usuarios lógicamente', 'GLOBAL'),
  ('roles:gestionar', 'Crear, editar y configurar roles y permisos', 'GLOBAL'),
  ('configuracion:gestionar', 'Administrar configuraciones y políticas de seguridad del sistema', 'GLOBAL')
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      ambito = EXCLUDED.ambito;

-- 3. Normalización de roles existentes y alta de roles por segregación de funciones
UPDATE sigd_org.rol_sistema
   SET alcance_maximo = 'PERSONAL',
       es_interno = FALSE,
       vigente = TRUE
 WHERE codigo = 'CIUDADANO';

INSERT INTO sigd_org.rol_sistema (codigo, nombre, descripcion, es_interno, alcance_maximo, vigente)
VALUES
  (
    'ADMIN_PLATAFORMA',
    'Administrador de Plataforma SIGD',
    'Gestión operativa de usuarios, organigrama, tablas maestras, calendario y TUPA sin facultades de eliminación de cuentas, mutación de roles críticos ni firma resolutiva.',
    TRUE,
    'GLOBAL',
    TRUE
  ),
  (
    'ASISTENTE_OPERATIVO',
    'Asistente / Apoyo Operativo',
    'Apoyo operativo en recepción, foliación, proyección, observación y derivación de expedientes dentro de su área asignada, sin facultad resolutiva ni firma.',
    TRUE,
    'AREA',
    TRUE
  ),
  (
    'CAJERO_TESORERIA',
    'Cajero de Tesorería',
    'Registro de comprobantes de pago y consulta del tarifario TUPA en ventanilla de caja, sin facultad de validación/conciliación bancaria (segregación de funciones).',
    TRUE,
    'AREA',
    TRUE
  )
ON CONFLICT (codigo) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      descripcion = EXCLUDED.descripcion,
      es_interno = EXCLUDED.es_interno,
      alcance_maximo = EXCLUDED.alcance_maximo,
      vigente = TRUE;

-- 4. Reconstrucción de matriz rol_permiso (principio de mínimo privilegio y SoD)
-- 4.1 ADMINISTRADOR: control total de plataforma excepto recaudación/validación contable de Tesorería
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r, sigd_org.permiso_sistema p
 WHERE rp.rol_id = r.rol_id
   AND rp.permiso_id = p.permiso_id
   AND r.codigo = 'ADMINISTRADOR'
   AND p.codigo IN ('tesoreria:registrar', 'tesoreria:validar');

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo NOT IN ('tesoreria:registrar', 'tesoreria:validar')
 WHERE r.codigo = 'ADMINISTRADOR'
ON CONFLICT DO NOTHING;

-- 4.2 ADMIN_PLATAFORMA: operación técnica sin eliminación lógica, roles ni políticas críticas
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r
 WHERE rp.rol_id = r.rol_id
   AND r.codigo = 'ADMIN_PLATAFORMA';

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'admin:acceso', 'dashboard:leer',
      'usuarios:leer', 'usuarios:gestionar',
      'roles:leer', 'auditoria:leer',
      'organigrama:leer', 'organigrama:gestionar',
      'maestras:leer', 'maestras:gestionar',
      'calendario:leer', 'calendario:gestionar',
      'tupa:gestionar',
      'REPORTE_LEER', 'reportes:exportar',
      'EXPEDIENTE_LEER', 'expediente:seguimiento', 'expediente:historial',
      'tesoreria:leer', 'tesoreria:resultado', 'tesoreria:rutas:configurar'
    )
 WHERE r.codigo = 'ADMIN_PLATAFORMA'
ON CONFLICT DO NOTHING;

-- 4.3 DIRECTOR: autoridad resolutiva y supervisión institucional (solo lectura en admin/auditoría/usuarios)
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r
 WHERE rp.rol_id = r.rol_id
   AND r.codigo = 'DIRECTOR';

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'dashboard:leer',
      'EXPEDIENTE_LEER', 'expediente:recibir', 'EXPEDIENTE_DERIVAR',
      'expediente:evaluar', 'expediente:observar', 'EXPEDIENTE_RESOLVER',
      'FIRMA_FIRMAR', 'expediente:archivar', 'expediente:reabrir',
      'expediente:descargar', 'expediente:adjuntar', 'expediente:historial', 'expediente:seguimiento',
      'REPORTE_LEER', 'reportes:exportar',
      'admin:acceso', 'organigrama:leer', 'calendario:leer',
      'auditoria:leer', 'usuarios:leer', 'roles:leer', 'maestras:leer',
      'tesoreria:leer', 'tesoreria:resultado', 'tesoreria:rutas:aprobar'
    )
 WHERE r.codigo = 'DIRECTOR'
ON CONFLICT DO NOTHING;

-- 4.4 ESPECIALISTA: jefes/responsables y evaluadores de unidades orgánicas
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r
 WHERE rp.rol_id = r.rol_id
   AND r.codigo = 'ESPECIALISTA';

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'dashboard:leer',
      'EXPEDIENTE_LEER', 'expediente:recibir', 'EXPEDIENTE_DERIVAR',
      'expediente:evaluar', 'expediente:observar', 'expediente:subsanar',
      'EXPEDIENTE_RESOLVER', 'expediente:archivar',
      'expediente:descargar', 'expediente:adjuntar', 'expediente:historial', 'expediente:seguimiento',
      'REPORTE_LEER', 'tesoreria:resultado'
    )
 WHERE r.codigo = 'ESPECIALISTA'
ON CONFLICT DO NOTHING;

-- 4.5 ASISTENTE_OPERATIVO: asistentes académicos y de dirección (sin facultad resolutiva ni firma)
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r
 WHERE rp.rol_id = r.rol_id
   AND r.codigo = 'ASISTENTE_OPERATIVO';

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'EXPEDIENTE_LEER', 'expediente:recibir', 'EXPEDIENTE_DERIVAR',
      'expediente:observar', 'expediente:subsanar',
      'expediente:descargar', 'expediente:adjuntar', 'expediente:historial', 'expediente:seguimiento',
      'tesoreria:resultado'
    )
 WHERE r.codigo = 'ASISTENTE_OPERATIVO'
ON CONFLICT DO NOTHING;

-- 4.6 MESA_PARTES: recepción documental, registro, verificación formal y derivación inicial
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r
 WHERE rp.rol_id = r.rol_id
   AND r.codigo = 'MESA_PARTES';

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'EXPEDIENTE_LEER', 'tramite:registrar', 'tramite:recibir',
      'expediente:recibir', 'EXPEDIENTE_DERIVAR', 'expediente:observar', 'expediente:subsanar',
      'expediente:descargar', 'expediente:adjuntar', 'expediente:historial', 'expediente:seguimiento',
      'tesoreria:resultado'
    )
 WHERE r.codigo = 'MESA_PARTES'
ON CONFLICT DO NOTHING;

-- 4.7 TESORERO: responsable de tesorería (registro, validación/conciliación, lectura de expedientes de su área)
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r
 WHERE rp.rol_id = r.rol_id
   AND r.codigo = 'TESORERO';

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'EXPEDIENTE_LEER', 'expediente:recibir',
      'expediente:descargar', 'expediente:historial', 'expediente:seguimiento',
      'tesoreria:leer', 'tesoreria:registrar', 'tesoreria:validar',
      'tesoreria:resultado', 'tesoreria:rutas:configurar',
      'REPORTE_LEER', 'reportes:exportar'
    )
 WHERE r.codigo = 'TESORERO'
ON CONFLICT DO NOTHING;

-- 4.8 CAJERO_TESORERIA: operador de caja (solo registro, sin validación bancaria — SoD)
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r
 WHERE rp.rol_id = r.rol_id
   AND r.codigo = 'CAJERO_TESORERIA';

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'EXPEDIENTE_LEER', 'expediente:recibir',
      'expediente:descargar', 'expediente:historial', 'expediente:seguimiento',
      'tesoreria:leer', 'tesoreria:registrar', 'tesoreria:resultado'
    )
 WHERE r.codigo = 'CAJERO_TESORERIA'
ON CONFLICT DO NOTHING;

-- 4.9 CIUDADANO: administrado/estudiante con alcance PERSONAL sobre sus propios trámites
DELETE FROM sigd_org.rol_permiso rp
 USING sigd_org.rol_sistema r
 WHERE rp.rol_id = r.rol_id
   AND r.codigo = 'CIUDADANO';

INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p
    ON p.codigo IN (
      'tramite:registrar', 'expediente:subsanar',
      'expediente:descargar', 'expediente:adjuntar',
      'expediente:historial', 'expediente:seguimiento'
    )
 WHERE r.codigo = 'CIUDADANO'
ON CONFLICT DO NOTHING;

-- 5. Consolidación de cargo duplicado RESPONSABLE_MESA_PARTES -> JEFE_MESA_PARTES sin pérdida histórica
DO $$
DECLARE
  v_cargo_ant UUID;
  v_cargo_nuevo UUID;
BEGIN
  SELECT cargo_id INTO v_cargo_ant FROM sigd_org.cargo WHERE codigo = 'RESPONSABLE_MESA_PARTES';
  SELECT cargo_id INTO v_cargo_nuevo FROM sigd_org.cargo WHERE codigo = 'JEFE_MESA_PARTES';

  IF v_cargo_ant IS NOT NULL AND v_cargo_nuevo IS NOT NULL THEN
    INSERT INTO sigd_org.asignacion_personal (id_usuario, cargo_id, area_id, vigente_desde, vigente_hasta)
    SELECT ap.id_usuario,
           v_cargo_nuevo,
           ap.area_id,
           GREATEST(now(), ap.vigente_desde + interval '1 microsecond'),
           NULL
      FROM sigd_org.asignacion_personal ap
     WHERE ap.cargo_id = v_cargo_ant
       AND ap.vigente_desde <= now()
       AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
       AND NOT EXISTS (
         SELECT 1 FROM sigd_org.asignacion_personal ex
          WHERE ex.id_usuario = ap.id_usuario
            AND ex.cargo_id = v_cargo_nuevo
            AND (ex.vigente_hasta IS NULL OR ex.vigente_hasta > now())
       );

    UPDATE sigd_org.asignacion_personal
       SET vigente_hasta = GREATEST(now(), vigente_desde + interval '1 microsecond')
     WHERE cargo_id = v_cargo_ant
       AND (vigente_hasta IS NULL OR vigente_hasta > now());

    UPDATE sigd_auth.perfil_usuario
       SET cargo_id = v_cargo_nuevo,
           actualizado_en = now()
     WHERE cargo_id = v_cargo_ant;

    UPDATE sigd_org.area_cargo
       SET vigente = FALSE,
           es_titular = FALSE
     WHERE cargo_id = v_cargo_ant;

    UPDATE sigd_org.cargo_rol
       SET vigente = FALSE,
           es_predeterminado = FALSE
     WHERE cargo_id = v_cargo_ant;

    UPDATE sigd_org.cargo
       SET vigente = FALSE,
           descripcion = 'Cargo histórico consolidado en JEFE_MESA_PARTES.'
     WHERE cargo_id = v_cargo_ant;
  END IF;
END $$ LANGUAGE plpgsql;

-- 6. Matriz definitiva Cargo <-> Rol y alcances ABAC permitidos
UPDATE sigd_org.cargo_rol cr
   SET vigente = FALSE,
       es_predeterminado = FALSE
  FROM sigd_org.cargo c, sigd_org.rol_sistema r
 WHERE cr.cargo_id = c.cargo_id
   AND cr.rol_id = r.rol_id
   AND (
     (c.codigo IN ('ASISTENTE_DIRECCION', 'ASISTENTE_ACADEMICO') AND r.codigo = 'ESPECIALISTA')
     OR (c.codigo = 'CAJERO' AND r.codigo = 'TESORERO')
   );

INSERT INTO sigd_org.cargo_rol (
  cargo_id, rol_id, es_predeterminado, alcances_permitidos, alcance_predeterminado, vigente
)
SELECT c.cargo_id, r.rol_id, m.es_predeterminado, m.alcances_permitidos, m.alcance_predeterminado, TRUE
  FROM (
    VALUES
      ('DIRECTOR_GENERAL', 'DIRECTOR', TRUE, ARRAY['SUBAREAS', 'GLOBAL']::TEXT[], 'GLOBAL'),
      ('ADMINISTRADOR_SISTEMA', 'ADMINISTRADOR', TRUE, ARRAY['GLOBAL']::TEXT[], 'GLOBAL'),
      ('ADMINISTRADOR_SISTEMA', 'ADMIN_PLATAFORMA', FALSE, ARRAY['GLOBAL']::TEXT[], 'GLOBAL'),
      ('ADMINISTRADOR_SISTEMA', 'ESPECIALISTA', FALSE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'AREA'),
      ('SECRETARIO_ACADEMICO', 'ESPECIALISTA', TRUE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'SUBAREAS'),
      ('JEFE_AREA_ACADEMICA', 'ESPECIALISTA', TRUE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'SUBAREAS'),
      ('JEFE_UNIDAD_ADMIN', 'ESPECIALISTA', TRUE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'SUBAREAS'),
      ('RESP_PROYECTOS_PROD', 'ESPECIALISTA', TRUE, ARRAY['AREA', 'SUBAREAS']::TEXT[], 'AREA'),
      ('RESP_ABAST_PATRIMONIO', 'ESPECIALISTA', TRUE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('ESPECIALISTA', 'ESPECIALISTA', TRUE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('ESPECIALISTA', 'ASISTENTE_OPERATIVO', FALSE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('ASISTENTE_DIRECCION', 'ASISTENTE_OPERATIVO', TRUE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('ASISTENTE_ACADEMICO', 'ASISTENTE_OPERATIVO', TRUE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('JEFE_MESA_PARTES', 'MESA_PARTES', TRUE, ARRAY['AREA', 'GLOBAL']::TEXT[], 'GLOBAL'),
      ('ASISTENTE_MESA_PARTES', 'MESA_PARTES', TRUE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('TESORERO', 'TESORERO', TRUE, ARRAY['AREA']::TEXT[], 'AREA'),
      ('CAJERO', 'CAJERO_TESORERIA', TRUE, ARRAY['AREA']::TEXT[], 'AREA')
  ) AS m(cargo_cod, rol_cod, es_predeterminado, alcances_permitidos, alcance_predeterminado)
  JOIN sigd_org.cargo c ON c.codigo = m.cargo_cod AND c.vigente = TRUE
  JOIN sigd_org.rol_sistema r ON r.codigo = m.rol_cod AND r.vigente = TRUE
ON CONFLICT (cargo_id, rol_id) DO UPDATE
  SET es_predeterminado = EXCLUDED.es_predeterminado,
      alcances_permitidos = EXCLUDED.alcances_permitidos,
      alcance_predeterminado = EXCLUDED.alcance_predeterminado,
      vigente = TRUE;

-- 7. Regularización segura de cuentas institucionales y asignaciones desalineadas en BD
-- 7.1 Alcance PERSONAL para asignaciones vigentes de CIUDADANO
UPDATE sigd_org.usuario_rol ur
   SET alcance = 'PERSONAL'
  FROM sigd_org.rol_sistema r
 WHERE r.rol_id = ur.rol_id
   AND r.codigo = 'CIUDADANO'
   AND ur.alcance <> 'PERSONAL'
   AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now());

-- 7.2 Reasignar cargo/rol coherente en cuentas de prueba con desalineaciones históricas
DO $$
DECLARE
  rec RECORD;
  v_area_id UUID;
  v_cargo_id UUID;
  v_rol_id UUID;
  v_usuario_id UUID;
  v_ts TIMESTAMPTZ := clock_timestamp();
BEGIN
  FOR rec IN
    SELECT * FROM (
      VALUES
        ('aeiou@iestpsuiza.edu.pe', 'MESA_PARTES', 'ASISTENTE_MESA_PARTES', 'MESA_PARTES', 'AREA'),
        ('piero.b@iestpsuiza.edu.pe', 'TESORERIA', 'TESORERO', 'TESORERO', 'AREA'),
        ('demo.asistente.direccion@iestpsuiza.edu.pe', 'DIR', 'ASISTENTE_DIRECCION', 'ASISTENTE_OPERATIVO', 'AREA'),
        ('demo.cajero@iestpsuiza.edu.pe', 'TESORERIA', 'CAJERO', 'CAJERO_TESORERIA', 'AREA'),
        ('demo.jefe.mesapartes@iestpsuiza.edu.pe', 'MESA_PARTES', 'JEFE_MESA_PARTES', 'MESA_PARTES', 'GLOBAL'),
        ('demo.asistente.academico@iestpsuiza.edu.pe', 'SEC_ACAD', 'ASISTENTE_ACADEMICO', 'ASISTENTE_OPERATIVO', 'AREA')
    ) AS t(correo, area_cod, cargo_cod, rol_cod, alcance)
  LOOP
    SELECT id_usuario INTO v_usuario_id FROM sigd_auth.cuenta_usuario WHERE lower(correo) = lower(rec.correo);
    SELECT area_id INTO v_area_id FROM sigd_org.area WHERE codigo = rec.area_cod AND vigente = TRUE;
    SELECT cargo_id INTO v_cargo_id FROM sigd_org.cargo WHERE codigo = rec.cargo_cod AND vigente = TRUE;
    SELECT rol_id INTO v_rol_id FROM sigd_org.rol_sistema WHERE codigo = rec.rol_cod AND vigente = TRUE;

    IF v_usuario_id IS NOT NULL AND v_area_id IS NOT NULL AND v_cargo_id IS NOT NULL AND v_rol_id IS NOT NULL THEN
      -- Regularizar asignacion_personal si no coincide exactamente
      IF NOT EXISTS (
        SELECT 1 FROM sigd_org.asignacion_personal ap
         WHERE ap.id_usuario = v_usuario_id
           AND ap.area_id = v_area_id
           AND ap.cargo_id = v_cargo_id
           AND ap.vigente_desde <= now()
           AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
      ) THEN
        UPDATE sigd_org.asignacion_personal
           SET vigente_hasta = GREATEST(v_ts, vigente_desde + interval '1 microsecond')
         WHERE id_usuario = v_usuario_id
           AND (vigente_hasta IS NULL OR vigente_hasta > now());

        INSERT INTO sigd_org.asignacion_personal (id_usuario, area_id, cargo_id, vigente_desde)
        VALUES (v_usuario_id, v_area_id, v_cargo_id, GREATEST(v_ts + interval '1 microsecond', now()));
      END IF;

      -- Sincronizar perfil_usuario
      INSERT INTO sigd_auth.perfil_usuario (id_usuario, area_id, cargo_id)
      VALUES (v_usuario_id, v_area_id, v_cargo_id)
      ON CONFLICT (id_usuario) DO UPDATE
        SET area_id = EXCLUDED.area_id,
            cargo_id = EXCLUDED.cargo_id,
            actualizado_en = now();

      -- Regularizar usuario_rol si no coincide exactamente
      IF NOT EXISTS (
        SELECT 1 FROM sigd_org.usuario_rol ur
         WHERE ur.id_usuario = v_usuario_id
           AND ur.rol_id = v_rol_id
           AND COALESCE(ur.area_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_area_id
           AND ur.alcance = rec.alcance
           AND ur.vigente_desde <= now()
           AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
      ) THEN
        UPDATE sigd_org.usuario_rol
           SET vigente_hasta = GREATEST(v_ts, vigente_desde + interval '1 microsecond')
         WHERE id_usuario = v_usuario_id
           AND (vigente_hasta IS NULL OR vigente_hasta > now());

        INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, vigente_desde, alcance)
        VALUES (v_usuario_id, v_rol_id, v_area_id, GREATEST(v_ts + interval '1 microsecond', now()), rec.alcance);
      END IF;
    END IF;
  END LOOP;
END $$ LANGUAGE plpgsql;
