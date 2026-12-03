-- =============================================================================
-- Migración 40 · Eliminación lógica segura de usuarios y verificación de dependencias
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Incorporar columnas de baja lógica auditada en sigd_auth.cuenta_usuario
--      (eliminado_en, eliminado_por, motivo_eliminacion) conservando integridad
--      referencial de expedientes, documentos, pagos e historiales.
--   2. Proteger al último Superadministrador activo mediante trigger en BD.
--   3. Proveer función de verificación de dependencias operativas activas antes
--      de completar la baja de un usuario.
-- Nota: Idempotente, LF puro, sin BEGIN/COMMIT internos.
-- =============================================================================

ALTER TABLE sigd_auth.cuenta_usuario
  ADD COLUMN IF NOT EXISTS eliminado_en TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS eliminado_por UUID NULL REFERENCES sigd_auth.cuenta_usuario (id_usuario) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS motivo_eliminacion TEXT NULL;

DO $$
BEGIN
  ALTER TABLE sigd_auth.cuenta_usuario
    DROP CONSTRAINT IF EXISTS chk_cuenta_eliminada_consistente;
  ALTER TABLE sigd_auth.cuenta_usuario
    ADD CONSTRAINT chk_cuenta_eliminada_consistente
    CHECK (
      eliminado_en IS NULL
      OR (
        activo = FALSE
        AND motivo_eliminacion IS NOT NULL
        AND char_length(btrim(motivo_eliminacion)) >= 10
      )
    );
END $$ LANGUAGE plpgsql;

CREATE INDEX IF NOT EXISTS idx_cuenta_usuario_activas_no_eliminadas
  ON sigd_auth.cuenta_usuario (id_usuario)
  WHERE eliminado_en IS NULL;

-- Protección a nivel de base de datos contra desactivación, bloqueo o eliminación
-- del último Superadministrador activo no eliminado.
CREATE OR REPLACE FUNCTION sigd_auth.fn_proteger_ultimo_superadmin_baja()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, sigd_auth, sigd_org
AS $$
DECLARE
  v_es_superadmin BOOLEAN := FALSE;
  v_otros_activos INTEGER := 0;
  v_queda_inoperativo BOOLEAN := FALSE;
BEGIN
  v_queda_inoperativo := (
    NEW.eliminado_en IS NOT NULL
    OR NEW.activo = FALSE
    OR (NEW.bloqueado_hasta IS NOT NULL AND NEW.bloqueado_hasta > now())
  );

  IF NOT v_queda_inoperativo THEN
    RETURN NEW;
  END IF;

  IF to_regclass('sigd_org.usuario_rol') IS NULL OR to_regclass('sigd_org.rol_sistema') IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM sigd_org.usuario_rol ur
      JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
     WHERE ur.id_usuario = OLD.id_usuario
       AND r.codigo = 'ADMINISTRADOR'
       AND r.vigente = TRUE
       AND ur.vigente_desde <= now()
       AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
  ) INTO v_es_superadmin;

  IF NOT v_es_superadmin THEN
    RETURN NEW;
  END IF;

  SELECT COUNT(DISTINCT ur.id_usuario)::integer
    INTO v_otros_activos
    FROM sigd_org.usuario_rol ur
    JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
    JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario
   WHERE r.codigo = 'ADMINISTRADOR'
     AND r.vigente = TRUE
     AND ur.id_usuario <> OLD.id_usuario
     AND cu.activo = TRUE
     AND cu.eliminado_en IS NULL
     AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now())
     AND ur.vigente_desde <= now()
     AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now());

  IF v_otros_activos < 1 THEN
    RAISE EXCEPTION 'Debe permanecer al menos un Superadministrador activo en el sistema.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_proteger_ultimo_superadmin_baja ON sigd_auth.cuenta_usuario;
CREATE TRIGGER tr_proteger_ultimo_superadmin_baja
  BEFORE UPDATE OF eliminado_en, activo, bloqueado_hasta ON sigd_auth.cuenta_usuario
  FOR EACH ROW
  EXECUTE FUNCTION sigd_auth.fn_proteger_ultimo_superadmin_baja();

-- Función para inspeccionar dependencias operativas activas antes de eliminar un usuario
CREATE OR REPLACE FUNCTION sigd_auth.fn_dependencias_activas_usuario(p_usuario_id UUID)
RETURNS TABLE (
  expedientes_pendientes INTEGER,
  encargaturas_activas INTEGER,
  facultades_activas INTEGER,
  pagos_pendientes INTEGER
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, sigd_auth, sigd_org, sigd_tra, sigd_rut, sigd_tesoreria
AS $$
DECLARE
  v_area_id UUID;
  v_otros_operadores_area INTEGER := 0;
  v_expedientes_area INTEGER := 0;
  v_encargaturas INTEGER := 0;
  v_facultades INTEGER := 0;
  v_pagos INTEGER := 0;
BEGIN
  SELECT COALESCE(ap.area_id, pu.area_id)
    INTO v_area_id
    FROM sigd_auth.cuenta_usuario cu
    LEFT JOIN sigd_auth.perfil_usuario pu ON pu.id_usuario = cu.id_usuario
    LEFT JOIN LATERAL (
      SELECT asignacion.area_id
        FROM sigd_org.asignacion_personal asignacion
       WHERE asignacion.id_usuario = cu.id_usuario
         AND asignacion.vigente_desde <= now()
         AND (asignacion.vigente_hasta IS NULL OR asignacion.vigente_hasta > now())
       ORDER BY asignacion.vigente_desde DESC
       LIMIT 1
    ) ap ON TRUE
   WHERE cu.id_usuario = p_usuario_id;

  IF to_regclass('sigd_org.encargatura_despacho') IS NOT NULL THEN
    SELECT COUNT(*)::integer
      INTO v_encargaturas
      FROM sigd_org.encargatura_despacho e
     WHERE (e.usuario_id = p_usuario_id OR e.titular_usuario_id = p_usuario_id)
       AND e.vigente = TRUE
       AND (e.fin IS NULL OR e.fin > now());
  END IF;

  IF to_regclass('sigd_org.facultad_despacho') IS NOT NULL THEN
    SELECT COUNT(*)::integer
      INTO v_facultades
      FROM sigd_org.facultad_despacho f
     WHERE f.usuario_id = p_usuario_id
       AND f.vigente = TRUE;
  END IF;

  IF to_regclass('sigd_tesoreria.pago') IS NOT NULL THEN
    SELECT COUNT(*)::integer
      INTO v_pagos
      FROM sigd_tesoreria.pago p
     WHERE p.registrado_por = p_usuario_id
       AND p.estado = 'PENDIENTE_VALIDACION';
  END IF;

  IF v_area_id IS NOT NULL AND to_regclass('sigd_rut.estado_actual_expediente') IS NOT NULL THEN
    SELECT COUNT(DISTINCT ap.id_usuario)::integer
      INTO v_otros_operadores_area
      FROM sigd_org.asignacion_personal ap
      JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ap.id_usuario
     WHERE ap.area_id = v_area_id
       AND ap.id_usuario <> p_usuario_id
       AND ap.vigente_desde <= now()
       AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
       AND cu.activo = TRUE
       AND cu.eliminado_en IS NULL
       AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now());

    IF v_otros_operadores_area = 0 THEN
      SELECT COUNT(*)::integer
        INTO v_expedientes_area
        FROM sigd_rut.estado_actual_expediente est
       WHERE est.area_actual_id = v_area_id::text
         AND est.estado_nuevo NOT IN ('RESUELTO', 'ARCHIVADO');
    END IF;
  END IF;

  RETURN QUERY SELECT v_expedientes_area, v_encargaturas, v_facultades, v_pagos;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    GRANT EXECUTE ON FUNCTION sigd_auth.fn_dependencias_activas_usuario(UUID) TO sigd_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_runtime') THEN
    GRANT EXECUTE ON FUNCTION sigd_auth.fn_dependencias_activas_usuario(UUID) TO sigd_runtime;
  END IF;
END $$ LANGUAGE plpgsql;
