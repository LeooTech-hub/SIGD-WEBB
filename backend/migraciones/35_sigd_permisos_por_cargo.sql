-- Habilita lectura operativa de expedientes para Tesorería, con alcance ABAC
-- aplicado por el actor activo en RutaDoc y DocuCore. No concede acciones.
INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
SELECT r.rol_id, p.permiso_id
  FROM sigd_org.rol_sistema r
  JOIN sigd_org.permiso_sistema p ON p.codigo = 'EXPEDIENTE_LEER'
 WHERE r.codigo = 'TESORERO'
   AND r.vigente = TRUE
ON CONFLICT DO NOTHING;
