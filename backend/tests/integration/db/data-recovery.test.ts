import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { esRecuperacionDatos, RECUPERACIONES_DATOS } from '../../../src/db/data-recovery.js';
import { ejecutarMigraciones, listarMigracionesAplicadas } from '../../../src/db/migrate.js';
import { iniciarClusterPostgresEfimero, type ClusterPostgresEfimero } from '../../helpers/ephemeral-postgres.helper.js';
import { crearPersonaPrueba } from '../../helpers/fixtures.helper.js';

const directorio = new URL('../../../migraciones/', import.meta.url);
const sql36 = readFileSync(new URL('36_sigd_usuarios_ficticios.sql', directorio), 'utf8');
// Fixture representativo del contrato histórico, nunca usado por la instalación limpia.
const cuentas = [...sql36.matchAll(/\('([^']+)', '([^']+)', '([^']+)', '(\d{8})'\)/g)]
  .map((match) => ({ antes: match[1], correo: match[2], despues: match[3], documento: match[4] }));
const seleccion = { recuperacionDatos: 'cuentas-ficticias' } as const;

async function snapshot(pool: Pool) {
  const tablas = ['sigd_auth.cuenta_usuario', 'sigd_auth.persona', 'sigd_auth.sesion_usuario',
    'sigd_org.usuario_rol', 'sigd_org.asignacion_personal', 'public.sigd_migraciones'];
  return Promise.all(tablas.map(async (tabla) => (await pool.query(
    `SELECT to_jsonb(t) AS fila FROM ${tabla} t ORDER BY to_jsonb(t)::text`,
  )).rows));
}

async function escenarioRecuperacion(pool: Pool) {
  expect(cuentas).toHaveLength(14);
  const hash = await argon2.hash(randomBytes(24), { type: argon2.argon2id, memoryCost: 8192, timeCost: 1, parallelism: 1 });
  for (const cuenta of cuentas) {
    if (cuenta.antes !== 'superadmin') {
      const persona = await crearPersonaPrueba(pool);
      await pool.query(`INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash)
        VALUES ($1, $2, $3, $4)`, [persona.personaId, cuenta.antes, cuenta.correo, hash]);
    }
    await pool.query(`UPDATE sigd_auth.cuenta_usuario SET activo=FALSE, intentos_fallidos=3,
      bloqueado_hasta=now()+interval '1 hour', password_hash=$2 WHERE correo=$1`, [cuenta.correo, hash]);
    await pool.query(`INSERT INTO sigd_auth.sesion_usuario (id_usuario, refresh_token, expira_en)
      SELECT id_usuario, $2, now()+interval '1 day' FROM sigd_auth.cuenta_usuario WHERE correo=$1`,
    [cuenta.correo, randomBytes(24).toString('hex')]);
  }
}

describe('instalación y recuperación: PostgreSQL 18 descartable, sin cuentas artificiales en instalación limpia', () => {
  let cluster: ClusterPostgresEfimero;
  beforeAll(async () => { cluster = await iniciarClusterPostgresEfimero(); }, 120_000);
  afterAll(async () => { await cluster?.detener(); });

  it('instala todos los SQL obligatorios, deja una cuenta y conserva datos e historial al reejecutar', async () => {
    await cluster.conBaseTemporalAislada(async ({ crearPool }) => {
      const pool = crearPool();
      const obligatorias = readdirSync(directorio).filter((nombre) => nombre.endsWith('.sql') && !esRecuperacionDatos(nombre)).sort();
      expect(await ejecutarMigraciones(pool)).toEqual(obligatorias);
      expect((await listarMigracionesAplicadas(pool)).map((fila) => fila.nombre_script)).toEqual(obligatorias);
      expect((await pool.query('SELECT usuario FROM sigd_auth.cuenta_usuario')).rows).toEqual([{ usuario: 'superadmin' }]);
      expect((await pool.query("SELECT tgname FROM pg_trigger WHERE tgname='tr_auto_hardening_superadmin_cuenta'")).rowCount).toBe(1);
      const antes = await snapshot(pool);
      expect(await ejecutarMigraciones(pool)).toEqual([]);
      expect(await snapshot(pool)).toEqual(antes);
    });
  });

  it('tener las 14 identidades no activa la recuperación; la selección explícita recupera sin cambiar UUID y es idempotente', async () => {
    await cluster.conBaseTemporalAislada(async ({ crearPool }) => {
      const pool = crearPool();
      await ejecutarMigraciones(pool);
      await escenarioRecuperacion(pool);
      const antes = await snapshot(pool);
      expect(await ejecutarMigraciones(pool)).toEqual([]);
      expect(await snapshot(pool)).toEqual(antes);
      const ids = (await pool.query('SELECT id_usuario, id_persona FROM sigd_auth.cuenta_usuario ORDER BY id_usuario')).rows;
      expect(await ejecutarMigraciones(pool, seleccion)).toEqual(Object.keys(RECUPERACIONES_DATOS));
      expect((await pool.query('SELECT id_usuario, id_persona FROM sigd_auth.cuenta_usuario ORDER BY id_usuario')).rows).toEqual(ids);
      const recuperadas = (await pool.query(`SELECT c.usuario, c.correo, c.activo, c.intentos_fallidos, c.bloqueado_hasta,
        p.id_documento FROM sigd_auth.cuenta_usuario c JOIN sigd_auth.persona p USING (id_persona)`)).rows;
      for (const cuenta of cuentas) expect(recuperadas.find((c) => c.correo === cuenta.correo)).toEqual({
        usuario: cuenta.despues, correo: cuenta.correo, activo: true, intentos_fallidos: 0,
        bloqueado_hasta: null, id_documento: cuenta.documento,
      });
      expect((await pool.query('SELECT 1 FROM sigd_auth.sesion_usuario WHERE revocado_en IS NULL')).rowCount).toBe(0);
      const registro = await listarMigracionesAplicadas(pool);
      for (const [nombre, checksum] of Object.entries(RECUPERACIONES_DATOS)) {
        expect(registro.find((fila) => fila.nombre_script === nombre)?.checksum_sha256).toBe(checksum);
      }
      const despues = await snapshot(pool);
      expect(await ejecutarMigraciones(pool, seleccion)).toEqual([]);
      expect(await snapshot(pool)).toEqual(despues);
    });
  });

  it('rechaza la recuperación de una instalación limpia y también de 14 cuentas con una identidad ajena', async () => {
    await cluster.conBaseTemporalAislada(async ({ crearPool }) => {
      const pool = crearPool();
      await ejecutarMigraciones(pool);
      let antes = await snapshot(pool);
      await expect(ejecutarMigraciones(pool, seleccion)).rejects.toThrow('14 identidades');
      expect(await snapshot(pool)).toEqual(antes);
      await escenarioRecuperacion(pool);
      await pool.query("UPDATE sigd_auth.cuenta_usuario SET correo='otra@example.test' WHERE usuario='12345678'");
      antes = await snapshot(pool);
      await expect(ejecutarMigraciones(pool, seleccion)).rejects.toThrow('14 identidades');
      expect(await snapshot(pool)).toEqual(antes);
    });
  });

  it('revierte cuentas, roles, sesiones, triggers e historial si falla la recuperación', async () => {
    await cluster.conBaseTemporalAislada(async ({ crearPool }) => {
      const pool = crearPool();
      await ejecutarMigraciones(pool);
      await escenarioRecuperacion(pool);
      await pool.query(`CREATE FUNCTION public.qa_rechazar_recuperacion() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'QA rollback recuperación'; END $$;
        CREATE TRIGGER qa_rechazar_recuperacion BEFORE UPDATE ON sigd_auth.sesion_usuario
        FOR EACH ROW EXECUTE FUNCTION public.qa_rechazar_recuperacion()`);
      const antes = await snapshot(pool);
      const triggers = async () => (await pool.query("SELECT tgname FROM pg_trigger WHERE tgname LIKE 'tr_auto_hardening%' ORDER BY tgname")).rows;
      const triggersAntes = await triggers();
      await expect(ejecutarMigraciones(pool, seleccion)).rejects.toThrow('QA rollback recuperación');
      expect(await snapshot(pool)).toEqual(antes);
      expect(await triggers()).toEqual(triggersAntes);
    });
  });

  it('respeta el ledger legado de la 36 y permite aplicar solo la recuperación 37 pendiente', async () => {
    await cluster.conBaseTemporalAislada(async ({ cliente, crearPool }) => {
      const pool = crearPool();
      await ejecutarMigraciones(pool);
      await escenarioRecuperacion(pool);
      await cliente.query('BEGIN');
      await cliente.query(sql36);
      await cliente.query('INSERT INTO public.sigd_migraciones (nombre_script, checksum_sha256) VALUES ($1,$2)',
        ['36_sigd_usuarios_ficticios.sql', RECUPERACIONES_DATOS['36_sigd_usuarios_ficticios.sql']]);
      await cliente.query('COMMIT');
      const legado = (await listarMigracionesAplicadas(pool)).find((r) => r.nombre_script.startsWith('36_'));
      const antes = await snapshot(pool);
      expect(await ejecutarMigraciones(pool)).toEqual([]);
      expect(await snapshot(pool)).toEqual(antes);
      expect(await ejecutarMigraciones(pool, seleccion)).toEqual(['37_sigd_credenciales_ficticias_hash.sql']);
      expect((await listarMigracionesAplicadas(pool)).find((r) => r.nombre_script.startsWith('36_'))).toEqual(legado);
      await pool.query("UPDATE public.sigd_migraciones SET checksum_sha256=repeat('0',64) WHERE nombre_script='36_sigd_usuarios_ficticios.sql'");
      await expect(ejecutarMigraciones(pool)).rejects.toThrow('Error de Integridad DDL');
    });
  });
});
