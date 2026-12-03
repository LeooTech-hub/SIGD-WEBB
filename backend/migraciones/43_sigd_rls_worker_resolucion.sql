-- =============================================================================
-- Migración 42 · Política RLS de lectura mínima para sigd_worker sobre sigd_doc.resolucion
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   Asegurar que sigd_worker cuente con política RLS SELECT explícita sobre
--   sigd_doc.resolucion, complementando el GRANT de columnas mínimas de
--   39_sigd_worker_resolucion_firmada.sql cuando RLS está habilitado (migración 41).
-- Nota: Idempotente, LF puro, sin BEGIN/COMMIT internos.
-- =============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_worker')
     AND to_regclass('sigd_doc.resolucion') IS NOT NULL THEN
    DROP POLICY IF EXISTS sigd_rls_worker_resolucion ON sigd_doc.resolucion;
    CREATE POLICY sigd_rls_worker_resolucion ON sigd_doc.resolucion
      FOR SELECT TO sigd_worker USING (true);
  END IF;
END $$ LANGUAGE plpgsql;
