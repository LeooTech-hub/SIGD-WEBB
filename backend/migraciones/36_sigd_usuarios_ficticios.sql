-- SIGD-WEBB: normaliza las 14 cuentas ficticias usadas para pruebas.
-- Conserva UUID y relaciones de negocio, pero unifica credenciales de prueba,
-- reemplaza documentos de ejemplo con DNI ficticios de ocho dígitos y reactiva
-- la cuenta superadmin con su rol y asignación organizacional.

-- La política anterior deshabilitaba superadmin al detectar cualquier otra cuenta
-- administradora. En este sistema de pruebas deben poder operar todas las cuentas.
DROP TRIGGER IF EXISTS tr_auto_hardening_superadmin_cuenta ON sigd_auth.cuenta_usuario;
DROP TRIGGER IF EXISTS tr_auto_hardening_superadmin ON sigd_org.usuario_rol;

DO $$
DECLARE
  v_cantidad integer;
BEGIN
  SELECT count(*) INTO v_cantidad FROM sigd_auth.cuenta_usuario;
  IF v_cantidad <> 14 THEN
    RAISE EXCEPTION 'Se esperaban 14 cuentas ficticias y se encontraron %; no se aplicó el restablecimiento.', v_cantidad;
  END IF;
END $$;

WITH cuentas(usuario_actual, correo, usuario_nuevo, documento) AS (
  VALUES
    ('superadmin', 'superadmin@sigd.local', 'superadmin', '99000001'),
    ('12345678', 'aeiou@iestpsuiza.edu.pe', '99000002', '99000002'),
    ('73546984', 'piero.b@iestpsuiza.edu.pe', '99000003', '99000003'),
    ('74851201', 'leonadoxd12@iestpsuiza.edu.pe', '99000004', '99000004'),
    ('76787978', 'pruebita.mesap@iestpsuiza.edu.pe', '99000005', '99000005'),
    ('DEMO26001', 'demo.director.general@iestpsuiza.edu.pe', '99000006', '99000006'),
    ('DEMO26002', 'demo.asistente.direccion@iestpsuiza.edu.pe', '99000007', '99000007'),
    ('DEMO26003', 'demo.tesorero@iestpsuiza.edu.pe', '99000008', '99000008'),
    ('DEMO26004', 'demo.cajero@iestpsuiza.edu.pe', '99000009', '99000009'),
    ('DEMO26005', 'demo.jefe.mesapartes@iestpsuiza.edu.pe', '99000010', '99000010'),
    ('DEMO26006', 'demo.asistente.mesapartes@iestpsuiza.edu.pe', '99000011', '99000011'),
    ('DEMO26007', 'demo.secretario.academico@iestpsuiza.edu.pe', '99000012', '99000012'),
    ('DEMO26008', 'demo.asistente.academico@iestpsuiza.edu.pe', '99000013', '99000013'),
    ('SIGDTESTADMIN001', 'sigd.admin.pruebas@iestpsuiza.edu.pe', '99000014', '99000014')
)
UPDATE sigd_auth.cuenta_usuario AS c
   SET usuario = m.usuario_nuevo,
       password_hash = '$argon2id$v=19$m=65536,t=3,p=4$c8a4dc5d802a72b7150058e6e13e92f2$017f906df5dd25927b71a2f27f860805670b274ffa7576fefc824d499967869bafd96659cc8cc0b3f1651b7976a373a96acebf581d47cc75105fa8a72a0299ac',
       activo = TRUE,
       intentos_fallidos = 0,
       bloqueado_hasta = NULL,
       requiere_cambio_password = FALSE,
       password_actualizado_en = now()
  FROM cuentas AS m
 WHERE c.usuario = m.usuario_actual
   AND c.correo = m.correo;

WITH cuentas(usuario_nuevo, correo, documento) AS (
  VALUES
    ('superadmin', 'superadmin@sigd.local', '99000001'),
    ('99000002', 'aeiou@iestpsuiza.edu.pe', '99000002'),
    ('99000003', 'piero.b@iestpsuiza.edu.pe', '99000003'),
    ('99000004', 'leonadoxd12@iestpsuiza.edu.pe', '99000004'),
    ('99000005', 'pruebita.mesap@iestpsuiza.edu.pe', '99000005'),
    ('99000006', 'demo.director.general@iestpsuiza.edu.pe', '99000006'),
    ('99000007', 'demo.asistente.direccion@iestpsuiza.edu.pe', '99000007'),
    ('99000008', 'demo.tesorero@iestpsuiza.edu.pe', '99000008'),
    ('99000009', 'demo.cajero@iestpsuiza.edu.pe', '99000009'),
    ('99000010', 'demo.jefe.mesapartes@iestpsuiza.edu.pe', '99000010'),
    ('99000011', 'demo.asistente.mesapartes@iestpsuiza.edu.pe', '99000011'),
    ('99000012', 'demo.secretario.academico@iestpsuiza.edu.pe', '99000012'),
    ('99000013', 'demo.asistente.academico@iestpsuiza.edu.pe', '99000013'),
    ('99000014', 'sigd.admin.pruebas@iestpsuiza.edu.pe', '99000014')
)
UPDATE sigd_auth.persona AS p
   SET id_documento = m.documento,
       tipo_documento_codigo = 'DNI'
  FROM sigd_auth.cuenta_usuario AS c
  JOIN cuentas AS m ON m.usuario_nuevo = c.usuario AND m.correo = c.correo
 WHERE p.id_persona = c.id_persona;

WITH cuentas(correo, documento) AS (
  VALUES
    ('superadmin@sigd.local', '99000001'),
    ('aeiou@iestpsuiza.edu.pe', '99000002'),
    ('piero.b@iestpsuiza.edu.pe', '99000003'),
    ('leonadoxd12@iestpsuiza.edu.pe', '99000004'),
    ('pruebita.mesap@iestpsuiza.edu.pe', '99000005'),
    ('demo.director.general@iestpsuiza.edu.pe', '99000006'),
    ('demo.asistente.direccion@iestpsuiza.edu.pe', '99000007'),
    ('demo.tesorero@iestpsuiza.edu.pe', '99000008'),
    ('demo.cajero@iestpsuiza.edu.pe', '99000009'),
    ('demo.jefe.mesapartes@iestpsuiza.edu.pe', '99000010'),
    ('demo.asistente.mesapartes@iestpsuiza.edu.pe', '99000011'),
    ('demo.secretario.academico@iestpsuiza.edu.pe', '99000012'),
    ('demo.asistente.academico@iestpsuiza.edu.pe', '99000013'),
    ('sigd.admin.pruebas@iestpsuiza.edu.pe', '99000014')
)
UPDATE sigd_auth.persona_documento_historial AS h
   SET id_documento = m.documento
  FROM sigd_auth.cuenta_usuario AS c
  JOIN cuentas AS m ON m.correo = c.correo
 WHERE h.id_persona = c.id_persona;

UPDATE sigd_auth.sesion_usuario AS s
   SET revocado_en = COALESCE(s.revocado_en, now())
  FROM sigd_auth.cuenta_usuario AS c
 WHERE s.id_usuario = c.id_usuario;

-- Recupera el rol ADMINISTRADOR vigente de la cuenta semilla.
UPDATE sigd_org.usuario_rol AS ur
   SET vigente_desde = now(),
       vigente_hasta = NULL,
       alcance = 'GLOBAL'
  FROM sigd_auth.cuenta_usuario AS c
  JOIN sigd_org.rol_sistema AS r ON r.codigo = 'ADMINISTRADOR'
 WHERE c.usuario = 'superadmin'
   AND c.correo = 'superadmin@sigd.local'
   AND ur.id_usuario = c.id_usuario
   AND ur.rol_id = r.rol_id;

INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, alcance)
SELECT c.id_usuario, r.rol_id, 'GLOBAL'
  FROM sigd_auth.cuenta_usuario AS c
  JOIN sigd_org.rol_sistema AS r ON r.codigo = 'ADMINISTRADOR' AND r.vigente = TRUE
 WHERE c.usuario = 'superadmin'
   AND c.correo = 'superadmin@sigd.local'
   AND NOT EXISTS (
     SELECT 1 FROM sigd_org.usuario_rol AS ur
      WHERE ur.id_usuario = c.id_usuario
        AND ur.rol_id = r.rol_id
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
   );

-- El directorio muestra el área y cargo desde asignacion_personal.
UPDATE sigd_org.asignacion_personal AS ap
   SET area_id = a.area_id,
       cargo_id = ca.cargo_id,
       vigente_desde = now(),
       vigente_hasta = NULL
  FROM sigd_auth.cuenta_usuario AS c
  JOIN sigd_org.area AS a ON a.codigo = 'DIR' AND a.vigente = TRUE
  JOIN sigd_org.cargo AS ca ON ca.codigo = 'ADMINISTRADOR_SISTEMA' AND ca.vigente = TRUE
 WHERE c.usuario = 'superadmin'
   AND c.correo = 'superadmin@sigd.local'
   AND ap.id_usuario = c.id_usuario
   AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now());

INSERT INTO sigd_org.asignacion_personal (id_usuario, area_id, cargo_id)
SELECT c.id_usuario, a.area_id, ca.cargo_id
  FROM sigd_auth.cuenta_usuario AS c
  JOIN sigd_org.area AS a ON a.codigo = 'DIR' AND a.vigente = TRUE
  JOIN sigd_org.cargo AS ca ON ca.codigo = 'ADMINISTRADOR_SISTEMA' AND ca.vigente = TRUE
 WHERE c.usuario = 'superadmin'
   AND c.correo = 'superadmin@sigd.local'
   AND NOT EXISTS (
     SELECT 1 FROM sigd_org.asignacion_personal AS ap
      WHERE ap.id_usuario = c.id_usuario
        AND ap.vigente_desde <= now()
        AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
   );

INSERT INTO sigd_auth.perfil_usuario (id_usuario, area_id, cargo_id)
SELECT c.id_usuario, a.area_id, ca.cargo_id
  FROM sigd_auth.cuenta_usuario AS c
  JOIN sigd_org.area AS a ON a.codigo = 'DIR' AND a.vigente = TRUE
  JOIN sigd_org.cargo AS ca ON ca.codigo = 'ADMINISTRADOR_SISTEMA' AND ca.vigente = TRUE
 WHERE c.usuario = 'superadmin'
   AND c.correo = 'superadmin@sigd.local'
ON CONFLICT (id_usuario) DO UPDATE
  SET area_id = EXCLUDED.area_id,
      cargo_id = EXCLUDED.cargo_id,
      actualizado_en = now();
