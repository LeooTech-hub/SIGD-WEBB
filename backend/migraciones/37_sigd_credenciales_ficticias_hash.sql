-- Corrige los hashes de las cuentas ficticias para que hola12345 verifique correctamente.
-- Restablece hashes compatibles con Argon2Service.verifyFallback para las 14 cuentas ficticias.
DO $$
DECLARE
  v_cantidad integer;
BEGIN
  SELECT count(*) INTO v_cantidad
    FROM sigd_auth.cuenta_usuario
   WHERE correo = ANY (ARRAY['superadmin@sigd.local', 'aeiou@iestpsuiza.edu.pe', 'piero.b@iestpsuiza.edu.pe', 'leonadoxd12@iestpsuiza.edu.pe', 'pruebita.mesap@iestpsuiza.edu.pe', 'demo.director.general@iestpsuiza.edu.pe', 'demo.asistente.direccion@iestpsuiza.edu.pe', 'demo.tesorero@iestpsuiza.edu.pe', 'demo.cajero@iestpsuiza.edu.pe', 'demo.jefe.mesapartes@iestpsuiza.edu.pe', 'demo.asistente.mesapartes@iestpsuiza.edu.pe', 'demo.secretario.academico@iestpsuiza.edu.pe', 'demo.asistente.academico@iestpsuiza.edu.pe', 'sigd.admin.pruebas@iestpsuiza.edu.pe']);
  IF v_cantidad <> 14 THEN
    RAISE EXCEPTION 'Se esperaban 14 cuentas ficticias y se encontraron %; no se modificó ninguna contraseña.', v_cantidad;
  END IF;
END $$;

WITH credenciales(correo, password_hash) AS (
  VALUES
    ('superadmin@sigd.local', '$argon2id$v=19$m=65536,t=3,p=4$a72f3775f694230b08498b3a0968b579$90766346ae80cf19ff996d93d50d753a56631221bc59825496c7ceb315085a26e094a36f883b949d154f3c76eeec99cc1a01b38178afcb3a2e973a7ae063c289'),
    ('aeiou@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$13921109f82deb5779ae51a4115fb4b8$3723a253ce121e2867c8195128fc5af35b845918eabbf647115f95b6202185afd6c8b3a0cbedc8ab0e87ca2a3a2b27d4c9ee66f523853be31df0daf08a879274'),
    ('piero.b@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$42488c8951f0ecc33f8885185b4c3006$0c9fa8d999fdd5e94ab9167afc4716da087f57fc1e37f285d2361eba9323e11b1310e881eaa478e59a9567eb4b488c30be49b9ec2a2e557890cb4dea45b1e2e2'),
    ('leonadoxd12@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$4b81f5fe74692cec233262fef5f25408$ab384be51ce1cf354c4c70af12341a522d70fed0808d4096ee8ce6df8ad8c1313d2ec78a236ae59ec2d7a3599a8d87ec3448b3152b6b5b5ac91ad21f406b1833'),
    ('pruebita.mesap@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$a692923e82941e38dd1bcb7baea2231b$f97f8efade228af2498c2e6de7fd5d721578f9817bdb2dd9111c4f928cef3eff165a1e440f734666ecf340c91712620ee45c83e0f0722b7f56c25c0b5082a8fe'),
    ('demo.director.general@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$be2344c2829036e42d966fe2c60562b2$b775e66e8282358317677dc9d529c815e740e7c6ea15b8f1e1792b1220d2d85dfa0fa80c8578d104ccacac7ce876adb4d795b6f7dcd671343e070bc08051df13'),
    ('demo.asistente.direccion@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$b84eb7083c21d96d2d74c52ecb73c9f4$33239fcf36b41e706fb7e36438d047e1f77c2af6eece408b2d296aeced139db048ccce4717b02d744fd60cf4dd31cdfc63fcd5a02c877952271b194667537288'),
    ('demo.tesorero@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$38d84295f7e30d1750d4e8423c6b0fb9$198273097fc0b0305c40c3905ec91800fbdf4f2ea20f6dd7a91183eb0b9601ead82a1e9ed1f457119765b80f9d81ee5803ab392d824740c2440a3253f978bcd8'),
    ('demo.cajero@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$5a4c66f3048dbb30529b6211f418c019$c9a022bac3bc0f4f5a208b476381f30e1f13015e82839c924fe215e0ef64742c385051f2a70461ecf55729d50ecde282565ebd0cf9a2dd4f110e653c8cef1fbc'),
    ('demo.jefe.mesapartes@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$2841036f58acc672cc2c8b603b3c0a2e$0435a677a4ebee14d386c17a42164faac3414b724de0f0232c2e73fa859845b5513ec37fc801b26917854f71a7144b93d8ba9ddc1e58d64d41c386614b027f78'),
    ('demo.asistente.mesapartes@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$5e5dceddbd54ece9c88367b553c84c3f$cc2e2508c3a5bb49993377243610a1d2fbcd25e99e837c386e4e42d225014c86c9b61d97fc2d1b09422a0e8dfb0db98592606bcbb792a0ef586e273b045e43be'),
    ('demo.secretario.academico@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$8cb66f5048cae9749b38d542124b3a83$e4f8c422670b93ed73b1205bc0ac2bfbdca652a19850a799d315ce979cc4733e5d9a13e3d3911bbf09d8a68b298f010cbace989e713a5e09d8ffb445c757b74d'),
    ('demo.asistente.academico@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$055c73f2173683ab5447c92fe308b866$ab33c38d581f08e118f60bc3d0cb23a438f54068da12d0761952b8264adcd14eeff5676432aed916384a0486a62d257b14e73cb3c72c429d869201b33e9f7723'),
    ('sigd.admin.pruebas@iestpsuiza.edu.pe', '$argon2id$v=19$m=65536,t=3,p=4$08f22812e71b0bbbb613f690db4d1f73$12e81421a86eb3f955f8720ea97dc5b6b1f6066335fe05b0ebfd79a51602be247cb89d9ebcfd5b79552c5aa353ce5a0054a2ac1635be2878482f10f37d4cfe6b')
)
UPDATE sigd_auth.cuenta_usuario AS c
   SET password_hash = credenciales.password_hash,
       activo = TRUE,
       intentos_fallidos = 0,
       bloqueado_hasta = NULL,
       requiere_cambio_password = FALSE,
       password_actualizado_en = now()
  FROM credenciales
 WHERE lower(c.correo) = lower(credenciales.correo);

UPDATE sigd_auth.sesion_usuario AS s
   SET revocado_en = COALESCE(s.revocado_en, now())
  FROM sigd_auth.cuenta_usuario AS c
 WHERE s.id_usuario = c.id_usuario
   AND c.correo = ANY (ARRAY['superadmin@sigd.local', 'aeiou@iestpsuiza.edu.pe', 'piero.b@iestpsuiza.edu.pe', 'leonadoxd12@iestpsuiza.edu.pe', 'pruebita.mesap@iestpsuiza.edu.pe', 'demo.director.general@iestpsuiza.edu.pe', 'demo.asistente.direccion@iestpsuiza.edu.pe', 'demo.tesorero@iestpsuiza.edu.pe', 'demo.cajero@iestpsuiza.edu.pe', 'demo.jefe.mesapartes@iestpsuiza.edu.pe', 'demo.asistente.mesapartes@iestpsuiza.edu.pe', 'demo.secretario.academico@iestpsuiza.edu.pe', 'demo.asistente.academico@iestpsuiza.edu.pe', 'sigd.admin.pruebas@iestpsuiza.edu.pe']);
