-- Refresco MGD en Vercel con el mínimo privilegio.
-- sigd_runtime puede leer las vistas, pero PostgreSQL reserva REFRESH al dueño.
-- Esta función sin parámetros tiene una lista fija de vistas y search_path seguro;
-- su propietario postgres refresca ambas vistas dentro de una sola transacción.
-- Reversión: REVOKE EXECUTE ... FROM sigd_runtime; DROP FUNCTION ...

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sigd_runtime') THEN
    RAISE EXCEPTION 'Falta el rol requerido sigd_runtime';
  END IF;
  IF to_regclass('sigd_tra.mv_kpis_mgd_mensual_v2') IS NULL
     OR to_regclass('sigd_tra.mv_tiempos_retencion_area_v2') IS NULL THEN
    RAISE EXCEPTION 'Faltan las vistas materializadas MGD v2 requeridas';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION sigd_tra.fn_refrescar_vistas_mgd()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW sigd_tra.mv_kpis_mgd_mensual_v2;
  REFRESH MATERIALIZED VIEW sigd_tra.mv_tiempos_retencion_area_v2;
END;
$$;

REVOKE ALL ON FUNCTION sigd_tra.fn_refrescar_vistas_mgd() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sigd_tra.fn_refrescar_vistas_mgd() TO sigd_runtime;
