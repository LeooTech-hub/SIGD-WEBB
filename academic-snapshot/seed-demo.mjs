import { createRequire } from 'node:module';

const require = createRequire('/app/package.json');
const { Pool } = require('pg');
const argon2 = require('argon2');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query('BEGIN');
  const hash = await argon2.hash(process.env.ACADEMIC_DEMO_PASSWORD || 'hola12345', { type: argon2.argon2id });
  const existing = await client.query("SELECT id_usuario, id_persona FROM sigd_auth.cuenta_usuario WHERE usuario = 'demo.academico'");
  if (existing.rowCount === 0) {
    const person = await client.query("INSERT INTO sigd_auth.persona(tipo,id_documento) VALUES ('NATURAL','00000000') RETURNING id_persona");
    const personId = person.rows[0].id_persona;
    await client.query("INSERT INTO sigd_auth.persona_natural(id_persona,nombres,apellidos,nombre_completo,correo) VALUES ($1,'Demo','Académico','Demo Académico','demo@example.invalid')", [personId]);
    const account = await client.query("INSERT INTO sigd_auth.cuenta_usuario(id_persona,usuario,correo,password_hash) VALUES ($1,'demo.academico','demo@example.invalid',$2) RETURNING id_usuario", [personId, hash]);
    await client.query("INSERT INTO sigd_org.usuario_rol(id_usuario,rol_id) SELECT $1,rol_id FROM sigd_org.rol_sistema WHERE codigo='DIRECTOR'", [account.rows[0].id_usuario]);
  } else {
    const { id_usuario, id_persona } = existing.rows[0];
    await client.query("UPDATE sigd_auth.persona SET id_documento='00000000', tipo_documento_codigo='DNI' WHERE id_persona=$1", [id_persona]);
    await client.query("UPDATE sigd_auth.cuenta_usuario SET password_hash=$2, activo=TRUE, intentos_fallidos=0, bloqueado_hasta=NULL, requiere_cambio_password=FALSE, password_actualizado_en=now() WHERE id_usuario=$1", [id_usuario, hash]);
  }
  await client.query('COMMIT');
  console.log('Academic demo account ready. Credentials remain in the local ignored environment file.');
} catch (error) {
  await client.query('ROLLBACK');
  console.error('Academic demo seed failed:', error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
