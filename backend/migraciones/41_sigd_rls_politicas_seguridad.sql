-- =============================================================================
-- Migración 41 · Políticas Row Level Security (RLS) integrales en Supabase
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1. Revocar accesos anónimos/autenticados directos de PostgREST (`anon` y
--      `authenticated`) sobre todos los esquemas `sigd_*` y `public.sigd_migraciones`.
--   2. Habilitar Row Level Security (RLS) en TODAS las tablas de `sigd_*` y
--      `public.sigd_migraciones`.
--   3. Definir funciones de contexto transaccional (`app.current_user_id`,
--      `app.current_role`, `app.current_scope`, `app.current_area_id`) y
--      políticas RBAC/ABAC en base de datos para `sigd_app` / `sigd_runtime` /
--      `sigd_worker`.
--   4. Garantizar inmutabilidad (sin políticas DELETE en tablas históricas/auditoría
--      ni UPDATE en bitácora WORM) y permisos mínimos sobre `secuencia_anual_resolucion`.
-- Nota: Idempotente, LF puro, sin BEGIN/COMMIT internos.
-- =============================================================================

-- 1. Asegurar privilegios de runtime sobre secuencia_anual_resolucion (migración 38)
DO $$
BEGIN
  IF to_regclass('sigd_doc.secuencia_anual_resolucion') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
      GRANT SELECT, INSERT, UPDATE ON sigd_doc.secuencia_anual_resolucion TO sigd_app;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_runtime') THEN
      GRANT SELECT, INSERT, UPDATE ON sigd_doc.secuencia_anual_resolucion TO sigd_runtime;
    END IF;
  END IF;
END $$ LANGUAGE plpgsql;

-- 2. Revocar cualquier privilegio directo de anon/authenticated (PostgREST)
DO $$
DECLARE
  v_schema TEXT;
  v_role TEXT;
BEGIN
  FOR v_role IN SELECT unnest(ARRAY['anon', 'authenticated']) LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
      FOR v_schema IN
        SELECT nspname FROM pg_namespace WHERE nspname LIKE 'sigd_%'
      LOOP
        EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I', v_schema, v_role);
        EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA %I FROM %I', v_schema, v_role);
        EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA %I FROM %I', v_schema, v_role);
        EXECUTE format('REVOKE USAGE ON SCHEMA %I FROM %I', v_schema, v_role);
      END LOOP;

      IF to_regclass('public.sigd_migraciones') IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON TABLE public.sigd_migraciones FROM %I', v_role);
      END IF;
    END IF;
  END LOOP;
END $$ LANGUAGE plpgsql;

-- 3. Funciones de contexto RLS para evaluación ABAC/RBAC en PostgreSQL
CREATE OR REPLACE FUNCTION sigd_auth.fn_rls_usuario_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN NULLIF(current_setting('app.current_user_id', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN NULLIF(current_setting('app.current_user_id', true), '')::uuid
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION sigd_auth.fn_rls_rol_activo()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_role', true), '');
$$;

CREATE OR REPLACE FUNCTION sigd_auth.fn_rls_alcance()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(NULLIF(current_setting('app.current_scope', true), ''), 'AREA');
$$;

CREATE OR REPLACE FUNCTION sigd_auth.fn_rls_area_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN NULLIF(current_setting('app.current_area_id', true), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN NULLIF(current_setting('app.current_area_id', true), '')::uuid
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION sigd_auth.fn_rls_tiene_permiso(p_codigo TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, sigd_auth, sigd_org
AS $$
DECLARE
  v_uid UUID := sigd_auth.fn_rls_usuario_id();
  v_rol TEXT := sigd_auth.fn_rls_rol_activo();
  v_ok BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM sigd_auth.cuenta_usuario c
      JOIN sigd_org.usuario_rol ur ON ur.id_usuario = c.id_usuario
      JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id AND r.vigente = TRUE
      JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
      JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
     WHERE c.id_usuario = v_uid
       AND c.activo = TRUE
       AND c.eliminado_en IS NULL
       AND (c.bloqueado_hasta IS NULL OR c.bloqueado_hasta <= now())
       AND ur.vigente_desde <= now()
       AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
       AND p.codigo = p_codigo
       AND (
         v_rol IS NULL
         OR CASE r.codigo
              WHEN 'ADMINISTRADOR' THEN 'SUPER_ADMIN'
              WHEN 'SECRETARIO' THEN 'DOCENTE'
              WHEN 'ESPECIALISTA' THEN 'DOCENTE'
              WHEN 'CIUDADANO' THEN 'ESTUDIANTE'
              ELSE r.codigo
            END = v_rol
       )
  ) INTO v_ok;

  RETURN COALESCE(v_ok, FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION sigd_auth.fn_rls_acceso_area(p_area_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, sigd_auth, sigd_org
AS $$
DECLARE
  v_uid UUID := sigd_auth.fn_rls_usuario_id();
  v_alcance TEXT := sigd_auth.fn_rls_alcance();
  v_area_ctx UUID := sigd_auth.fn_rls_area_id();
  v_ok BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN TRUE;
  END IF;
  IF v_alcance = 'GLOBAL' THEN
    RETURN TRUE;
  END IF;
  IF p_area_id IS NULL THEN
    RETURN FALSE;
  END IF;
  IF v_alcance = 'PERSONAL' THEN
    RETURN FALSE;
  END IF;

  IF v_alcance = 'AREA' THEN
    IF v_area_ctx IS NOT NULL AND v_area_ctx = p_area_id THEN
      RETURN TRUE;
    END IF;
    SELECT EXISTS (
      SELECT 1
        FROM sigd_org.asignacion_personal ap
       WHERE ap.id_usuario = v_uid
         AND ap.area_id = p_area_id
         AND ap.vigente_desde <= now()
         AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
    ) OR EXISTS (
      SELECT 1
        FROM sigd_org.encargatura_despacho e
        JOIN sigd_org.area_cargo ac ON ac.cargo_id = e.cargo_id AND ac.vigente = TRUE
       WHERE e.usuario_id = v_uid
         AND e.vigente = TRUE
         AND e.inicio <= now()
         AND (e.fin IS NULL OR e.fin > now())
         AND ac.area_id = p_area_id
    ) INTO v_ok;
    RETURN COALESCE(v_ok, FALSE);
  END IF;

  IF v_alcance = 'SUBAREAS' THEN
    SELECT EXISTS (
      SELECT 1
        FROM sigd_org.area a_obj
        LEFT JOIN sigd_org.area a_ctx ON a_ctx.area_id = v_area_ctx
       WHERE a_obj.area_id = p_area_id
         AND (
           (a_ctx.path IS NOT NULL AND a_obj.path <@ a_ctx.path)
           OR EXISTS (
             SELECT 1
               FROM sigd_org.asignacion_personal ap
               JOIN sigd_org.area a_ap ON a_ap.area_id = ap.area_id
              WHERE ap.id_usuario = v_uid
                AND ap.vigente_desde <= now()
                AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
                AND a_obj.path <@ a_ap.path
           )
           OR EXISTS (
             SELECT 1
               FROM sigd_org.encargatura_despacho e
               JOIN sigd_org.area_cargo ac ON ac.cargo_id = e.cargo_id AND ac.vigente = TRUE
               JOIN sigd_org.area a_enc ON a_enc.area_id = ac.area_id
              WHERE e.usuario_id = v_uid
                AND e.vigente = TRUE
                AND e.inicio <= now()
                AND (e.fin IS NULL OR e.fin > now())
                AND a_obj.path <@ a_enc.path
           )
         )
    ) INTO v_ok;
    RETURN COALESCE(v_ok, FALSE);
  END IF;

  RETURN FALSE;
END;
$$;

DO $$
DECLARE
  v_role TEXT;
BEGIN
  FOR v_role IN SELECT unnest(ARRAY['sigd_app', 'sigd_runtime', 'sigd_worker']) LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION sigd_auth.fn_rls_usuario_id() TO %I', v_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION sigd_auth.fn_rls_rol_activo() TO %I', v_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION sigd_auth.fn_rls_alcance() TO %I', v_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION sigd_auth.fn_rls_area_id() TO %I', v_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION sigd_auth.fn_rls_tiene_permiso(TEXT) TO %I', v_role);
      EXECUTE format('GRANT EXECUTE ON FUNCTION sigd_auth.fn_rls_acceso_area(UUID) TO %I', v_role);
    END IF;
  END LOOP;
END $$ LANGUAGE plpgsql;

-- 4. Habilitar RLS en TODAS las tablas de sigd_* y public.sigd_migraciones
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT schemaname, tablename
      FROM pg_tables
     WHERE schemaname LIKE 'sigd_%'
        OR (schemaname = 'public' AND tablename = 'sigd_migraciones')
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', r.schemaname, r.tablename);
  END LOOP;
END $$ LANGUAGE plpgsql;

-- 5. Políticas RLS específicas para tablas críticas e inmutabilidad WORM
DO $$
DECLARE
  r RECORD;
  v_pol TEXT;
BEGIN
  -- Limpiar políticas previas administradas por esta migración para idempotencia
  FOR r IN
    SELECT schemaname, tablename, policyname
      FROM pg_policies
     WHERE policyname LIKE 'sigd_rls_%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_app') THEN
    -- 5.1 Bitácora WORM: solo SELECT e INSERT para sigd_app (jamás UPDATE ni DELETE)
    IF to_regclass('sigd_audit.bitacora_auditoria') IS NOT NULL THEN
      CREATE POLICY sigd_rls_bitacora_select ON sigd_audit.bitacora_auditoria
        FOR SELECT TO sigd_app USING (true);
      CREATE POLICY sigd_rls_bitacora_insert ON sigd_audit.bitacora_auditoria
        FOR INSERT TO sigd_app WITH CHECK (true);
    END IF;

    -- 5.2 Cuentas de usuario: sin DELETE físico; UPDATE restringido cuando hay contexto de usuario
    IF to_regclass('sigd_auth.cuenta_usuario') IS NOT NULL THEN
      CREATE POLICY sigd_rls_cuenta_select ON sigd_auth.cuenta_usuario
        FOR SELECT TO sigd_app USING (true);
      CREATE POLICY sigd_rls_cuenta_insert ON sigd_auth.cuenta_usuario
        FOR INSERT TO sigd_app WITH CHECK (true);
      CREATE POLICY sigd_rls_cuenta_update ON sigd_auth.cuenta_usuario
        FOR UPDATE TO sigd_app
        USING (
          sigd_auth.fn_rls_usuario_id() IS NULL
          OR id_usuario = sigd_auth.fn_rls_usuario_id()
          OR sigd_auth.fn_rls_tiene_permiso('usuarios:gestionar')
          OR sigd_auth.fn_rls_tiene_permiso('usuarios:eliminar')
        )
        WITH CHECK (
          sigd_auth.fn_rls_usuario_id() IS NULL
          OR id_usuario = sigd_auth.fn_rls_usuario_id()
          OR sigd_auth.fn_rls_tiene_permiso('usuarios:gestionar')
          OR sigd_auth.fn_rls_tiene_permiso('usuarios:eliminar')
        );
    END IF;

    -- 5.3 Casilla Electrónica: lectura/acuse propio o GLOBAL cuando hay contexto de usuario
    IF to_regclass('sigd_auth.notificacion_casilla') IS NOT NULL THEN
      CREATE POLICY sigd_rls_casilla_select ON sigd_auth.notificacion_casilla
        FOR SELECT TO sigd_app
        USING (
          sigd_auth.fn_rls_usuario_id() IS NULL
          OR usuario_id = sigd_auth.fn_rls_usuario_id()
          OR sigd_auth.fn_rls_alcance() = 'GLOBAL'
        );
      CREATE POLICY sigd_rls_casilla_insert ON sigd_auth.notificacion_casilla
        FOR INSERT TO sigd_app WITH CHECK (true);
      CREATE POLICY sigd_rls_casilla_update ON sigd_auth.notificacion_casilla
        FOR UPDATE TO sigd_app
        USING (
          sigd_auth.fn_rls_usuario_id() IS NULL
          OR usuario_id = sigd_auth.fn_rls_usuario_id()
          OR sigd_auth.fn_rls_alcance() = 'GLOBAL'
        )
        WITH CHECK (
          sigd_auth.fn_rls_usuario_id() IS NULL
          OR usuario_id = sigd_auth.fn_rls_usuario_id()
          OR sigd_auth.fn_rls_alcance() = 'GLOBAL'
        );
    END IF;

    -- 5.4 Expedientes (sigd_tra.expediente): ABAC por solicitante o área/subáreas/global; sin DELETE físico
    IF to_regclass('sigd_tra.expediente') IS NOT NULL THEN
      CREATE POLICY sigd_rls_tra_exp_select ON sigd_tra.expediente
        FOR SELECT TO sigd_app
        USING (
          sigd_auth.fn_rls_usuario_id() IS NULL
          OR solicitante_id = (
            SELECT cu.id_persona FROM sigd_auth.cuenta_usuario cu WHERE cu.id_usuario = sigd_auth.fn_rls_usuario_id()
          )
          OR (
            sigd_auth.fn_rls_tiene_permiso('EXPEDIENTE_LEER')
            AND (
              sigd_auth.fn_rls_alcance() = 'GLOBAL'
              OR sigd_auth.fn_rls_acceso_area(area_destino_id)
              OR EXISTS (
                SELECT 1
                  FROM sigd_rut.estado_actual_expediente est
                 WHERE est.expediente_id = sigd_tra.expediente.expediente_id
                   AND est.area_actual_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                   AND sigd_auth.fn_rls_acceso_area(est.area_actual_id::uuid)
              )
            )
          )
        );
      CREATE POLICY sigd_rls_tra_exp_insert ON sigd_tra.expediente
        FOR INSERT TO sigd_app WITH CHECK (true);
      CREATE POLICY sigd_rls_tra_exp_update ON sigd_tra.expediente
        FOR UPDATE TO sigd_app USING (true) WITH CHECK (true);
    END IF;

    -- 5.5 Expedientes (sigd_doc.expediente): ABAC por solicitante o área/subáreas/global; sin DELETE físico
    IF to_regclass('sigd_doc.expediente') IS NOT NULL THEN
      CREATE POLICY sigd_rls_doc_exp_select ON sigd_doc.expediente
        FOR SELECT TO sigd_app
        USING (
          sigd_auth.fn_rls_usuario_id() IS NULL
          OR solicitante_id = (
            SELECT cu.id_persona FROM sigd_auth.cuenta_usuario cu WHERE cu.id_usuario = sigd_auth.fn_rls_usuario_id()
          )
          OR (
            sigd_auth.fn_rls_tiene_permiso('EXPEDIENTE_LEER')
            AND (
              sigd_auth.fn_rls_alcance() = 'GLOBAL'
              OR sigd_auth.fn_rls_acceso_area(area_actual_id)
            )
          )
        );
      CREATE POLICY sigd_rls_doc_exp_insert ON sigd_doc.expediente
        FOR INSERT TO sigd_app WITH CHECK (true);
      CREATE POLICY sigd_rls_doc_exp_update ON sigd_doc.expediente
        FOR UPDATE TO sigd_app USING (true) WITH CHECK (true);
    END IF;

    -- 5.6 Documentos adjuntos: hereda visibilidad ABAC del expediente; sin DELETE físico
    IF to_regclass('sigd_doc.documento_adjunto') IS NOT NULL THEN
      CREATE POLICY sigd_rls_doc_adj_select ON sigd_doc.documento_adjunto
        FOR SELECT TO sigd_app
        USING (
          sigd_auth.fn_rls_usuario_id() IS NULL
          OR EXISTS (
            SELECT 1 FROM sigd_tra.expediente e WHERE e.expediente_id = sigd_doc.documento_adjunto.expediente_id
          )
          OR EXISTS (
            SELECT 1 FROM sigd_doc.expediente ed WHERE ed.expediente_id = sigd_doc.documento_adjunto.expediente_id
          )
        );
      CREATE POLICY sigd_rls_doc_adj_insert ON sigd_doc.documento_adjunto
        FOR INSERT TO sigd_app WITH CHECK (true);
      CREATE POLICY sigd_rls_doc_adj_update ON sigd_doc.documento_adjunto
        FOR UPDATE TO sigd_app USING (true) WITH CHECK (true);
    END IF;

    -- 5.7 Resto de tablas sigd_* accesibles para sigd_app (preservando inmutabilidad donde no hay DELETE)
    FOR r IN
      SELECT schemaname, tablename
        FROM pg_tables
       WHERE schemaname LIKE 'sigd_%'
         AND NOT (schemaname = 'sigd_audit' AND tablename = 'bitacora_auditoria')
         AND NOT (schemaname = 'sigd_auth' AND tablename IN ('cuenta_usuario', 'notificacion_casilla'))
         AND NOT (schemaname = 'sigd_tra' AND tablename = 'expediente')
         AND NOT (schemaname = 'sigd_doc' AND tablename IN ('expediente', 'documento_adjunto'))
    LOOP
      v_pol := format('sigd_rls_%s_%s_app', r.schemaname, r.tablename);
      IF (r.schemaname = 'sigd_rut' AND r.tablename LIKE 'movimiento_%')
         OR (r.schemaname = 'sigd_tesoreria' AND r.tablename IN ('pago', 'pago_evento', 'ruta_atencion_evento')) THEN
        EXECUTE format('CREATE POLICY %I ON %I.%I FOR SELECT TO sigd_app USING (true)', v_pol || '_sel', r.schemaname, r.tablename);
        EXECUTE format('CREATE POLICY %I ON %I.%I FOR INSERT TO sigd_app WITH CHECK (true)', v_pol || '_ins', r.schemaname, r.tablename);
        EXECUTE format('CREATE POLICY %I ON %I.%I FOR UPDATE TO sigd_app USING (true) WITH CHECK (true)', v_pol || '_upd', r.schemaname, r.tablename);
      ELSE
        EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL TO sigd_app USING (true) WITH CHECK (true)', v_pol, r.schemaname, r.tablename);
      END IF;
    END LOOP;
  END IF;

  -- 5.8 Políticas mínimas para sigd_worker (outbox y correo de trámites)
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_worker') THEN
    IF to_regclass('sigd_audit.evento_outbox') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_outbox ON sigd_audit.evento_outbox
        FOR ALL TO sigd_worker USING (true) WITH CHECK (true);
    END IF;
    IF to_regclass('sigd_auth.cuenta_usuario') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_cuenta ON sigd_auth.cuenta_usuario
        FOR SELECT TO sigd_worker USING (true);
    END IF;
    IF to_regclass('sigd_auth.notificacion_casilla') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_casilla_sel ON sigd_auth.notificacion_casilla
        FOR SELECT TO sigd_worker USING (true);
      CREATE POLICY sigd_rls_worker_casilla_ins ON sigd_auth.notificacion_casilla
        FOR INSERT TO sigd_worker WITH CHECK (true);
    END IF;
    IF to_regclass('sigd_tra.expediente') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_tra_exp ON sigd_tra.expediente
        FOR SELECT TO sigd_worker USING (true);
    END IF;
    IF to_regclass('sigd_doc.expediente') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_doc_exp ON sigd_doc.expediente
        FOR SELECT TO sigd_worker USING (true);
    END IF;
    IF to_regclass('sigd_doc.documento_adjunto') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_doc_adj ON sigd_doc.documento_adjunto
        FOR SELECT TO sigd_worker USING (true);
    END IF;
    IF to_regclass('sigd_doc.firma_digital_documento') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_firma ON sigd_doc.firma_digital_documento
        FOR SELECT TO sigd_worker USING (true);
    END IF;
    IF to_regclass('sigd_rut.movimiento_tramite') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_mov ON sigd_rut.movimiento_tramite
        FOR SELECT TO sigd_worker USING (true);
    END IF;
    IF to_regclass('sigd_rut.movimiento_compensatorio') IS NOT NULL THEN
      CREATE POLICY sigd_rls_worker_mov_comp ON sigd_rut.movimiento_compensatorio
        FOR SELECT TO sigd_worker USING (true);
    END IF;
  END IF;
END $$ LANGUAGE plpgsql;
