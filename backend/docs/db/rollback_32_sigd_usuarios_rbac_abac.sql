-- =============================================================================
-- Plan de Reversión · Migración 32 (sigd_usuarios_rbac_abac)
-- Uso exclusivo en caso de contingencia controlada tras respaldo previo.
-- =============================================================================

BEGIN;

DROP INDEX IF EXISTS sigd_auth.uq_cuenta_usuario_correo_lower;
DROP INDEX IF EXISTS sigd_org.uq_rol_nombre_norm;
DROP INDEX IF EXISTS sigd_org.uq_cargo_nombre_norm;
DROP INDEX IF EXISTS sigd_org.uq_area_nombre_norm;

DROP TABLE IF EXISTS sigd_org.cargo_rol;
DROP TABLE IF EXISTS sigd_org.area_cargo;

ALTER TABLE IF EXISTS sigd_org.usuario_rol
  DROP CONSTRAINT IF EXISTS chk_usuario_rol_alcance,
  DROP COLUMN IF EXISTS alcance;

ALTER TABLE IF EXISTS sigd_org.rol_sistema
  DROP CONSTRAINT IF EXISTS chk_rol_alcance_maximo,
  DROP COLUMN IF EXISTS alcance_maximo,
  DROP COLUMN IF EXISTS es_interno;

ALTER TABLE IF EXISTS sigd_auth.cuenta_usuario
  DROP COLUMN IF EXISTS password_actualizado_en,
  DROP COLUMN IF EXISTS requiere_cambio_password;

ALTER TABLE IF EXISTS sigd_auth.persona
  DROP CONSTRAINT IF EXISTS chk_persona_tipo_documento_codigo,
  DROP COLUMN IF EXISTS tipo_documento_codigo;

UPDATE sigd_org.rol_sistema
   SET vigente = TRUE,
       descripcion = 'Proyección y preparación de resoluciones y expedientes de titulación'
 WHERE codigo = 'SECRETARIO';

DELETE FROM public.sigd_migraciones
 WHERE nombre_script = '32_sigd_usuarios_rbac_abac.sql';

COMMIT;
