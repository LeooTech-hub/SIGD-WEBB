import type { Pool, PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../../../src/shared/domain/errors/index.js';
import { crearUsuariosAdminService } from '../../../../src/domains/organicore/usuariosAdmin.service.js';

const ACTOR_ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const REEMPLAZO_ID = '33333333-3333-4333-8333-333333333333';
const PERSONA_ID = '44444444-4444-4444-8444-444444444444';
const AREA_ID = '55555555-5555-4555-8555-555555555555';
const CARGO_ID = '66666666-6666-4666-8666-666666666666';

describe('UsuariosAdminService · eliminación lógica y seguridad de ciclo de vida', () => {
  it('verifica dependencias activas y devuelve candidatos vigentes para reasignación', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1')) {
        return { rows: [{ id_usuario: TARGET_ID, eliminado_en: null }], rowCount: 1 };
      }
      if (sql.includes('fn_dependencias_activas_usuario')) {
        return {
          rows: [{
            expedientes_pendientes: 2,
            encargaturas_activas: 1,
            facultades_activas: 0,
            pagos_pendientes: 0,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM sigd_auth.cuenta_usuario cu')) {
        return {
          rows: [{
            id: REEMPLAZO_ID,
            nombre: 'Ana María Torres',
            correo: 'atorres@iestpsuiza.edu.pe',
            area: 'Secretaría Académica',
            rol: 'Especialista',
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const svc = crearUsuariosAdminService({ query } as unknown as Pool);
    const res = await svc.obtenerDependenciasUsuario(TARGET_ID);

    expect(res).toEqual({
      usuarioId: TARGET_ID,
      expedientesPendientes: 2,
      encargaturasActivas: 1,
      facultadesActivas: 0,
      pagosPendientes: 0,
      requiereReasignacion: true,
      candidatosReasignacion: [
        {
          id: REEMPLAZO_ID,
          nombre: 'Ana María Torres',
          correo: 'atorres@iestpsuiza.edu.pe',
          area: 'Secretaría Académica',
          rol: 'Especialista',
        },
      ],
    });
  });

  it('impide auto-eliminación del administrador y eliminación sin motivo válido', async () => {
    const svc = crearUsuariosAdminService({ query: vi.fn() } as unknown as Pool);

    await expect(
      svc.eliminarUsuario(
        ACTOR_ADMIN_ID,
        { motivo: 'Cese de funciones administrativas en unidad' },
        { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: true },
      ),
    ).rejects.toMatchObject({
      status: 403,
      code: 'AUTO_ELIMINACION_PROHIBIDA',
    });

    await expect(
      svc.eliminarUsuario(
        TARGET_ID,
        { motivo: 'corto' },
        { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: true },
      ),
    ).rejects.toThrow();
  });

  it('impide eliminar al último Superadministrador activo (409)', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              id_usuario: TARGET_ID,
              id_persona: PERSONA_ID,
              correo: 'super@iestpsuiza.edu.pe',
              activo: true,
              bloqueado_hasta: null,
              eliminado_en: null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT DISTINCT r.codigo')) {
          return { rows: [{ codigo: 'ADMINISTRADOR' }], rowCount: 1 };
        }
        if (sql.includes('COUNT(DISTINCT ur.id_usuario)::int AS otros')) {
          return { rows: [{ otros: 0 }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client), query: vi.fn() } as unknown as Pool;

    const svc = crearUsuariosAdminService(pool);
    await expect(
      svc.eliminarUsuario(
        TARGET_ID,
        { motivo: 'Intento de baja de último superadministrador' },
        { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: true },
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('impide que un usuario sin rol SUPER_ADMIN elimine una cuenta de jerarquía superior', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM sigd_auth.cuenta_usuario') && sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              id_usuario: TARGET_ID,
              id_persona: PERSONA_ID,
              correo: 'director@iestpsuiza.edu.pe',
              activo: true,
              bloqueado_hasta: null,
              eliminado_en: null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT DISTINCT r.codigo')) {
          return { rows: [{ codigo: 'DIRECTOR' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client), query: vi.fn() } as unknown as Pool;

    const svc = crearUsuariosAdminService(pool);
    await expect(
      svc.eliminarUsuario(
        TARGET_ID,
        { motivo: 'Intento de escalamiento vertical sobre Dirección' },
        { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: false, esAdminPlataforma: true },
      ),
    ).rejects.toMatchObject({
      status: 403,
      code: 'JERARQUIA_INSUFICIENTE',
    });
  });

  it('exige reasignación cuando hay dependencias pendientes y ejecuta eliminación lógica al incluirla', async () => {
    const consultas: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        consultas.push(sql);
        if (sql.includes('WHERE id_usuario = $1') && sql.includes('FOR UPDATE') && sql.includes('eliminado_en')) {
          return {
            rows: [{
              id_usuario: TARGET_ID,
              id_persona: PERSONA_ID,
              correo: 'operador@iestpsuiza.edu.pe',
              activo: true,
              bloqueado_hasta: null,
              eliminado_en: null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT id_usuario') && sql.includes('bloqueado_hasta IS NULL') && sql.includes('FOR UPDATE')) {
          return { rows: [{ id_usuario: REEMPLAZO_ID }], rowCount: 1 };
        }
        if (sql.includes('SELECT DISTINCT r.codigo')) {
          return { rows: [{ codigo: 'MESA_PARTES' }], rowCount: 1 };
        }
        if (sql.includes('fn_dependencias_activas_usuario')) {
          return {
            rows: [{
              expedientes_pendientes: 1,
              encargaturas_activas: 1,
              facultades_activas: 1,
              pagos_pendientes: 0,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('RETURNING eliminado_en')) {
          return { rows: [{ eliminado_en: '2026-12-03T19:00:00.000Z' }], rowCount: 1 };
        }
        if (sql.includes('UPDATE sigd_auth.sesion_usuario')) {
          return { rows: [], rowCount: 2 };
        }
        return { rows: [], rowCount: 1 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client), query: vi.fn() } as unknown as Pool;
    const svc = crearUsuariosAdminService(pool);

    // 1. Sin reasignarAId debe rechazar con 409 DEPENDENCIAS_PENDIENTES
    await expect(
      svc.eliminarUsuario(
        TARGET_ID,
        { motivo: 'Término de contrato del personal de mesa de partes' },
        { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: true },
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: 'DEPENDENCIAS_PENDIENTES',
    });

    // 2. Con reasignarAId completa reasignación, baja lógica, revocación de sesiones/roles y auditoría
    consultas.length = 0;
    const res = await svc.eliminarUsuario(
      TARGET_ID,
      {
        motivo: 'Término de contrato del personal de mesa de partes',
        reasignarAId: REEMPLAZO_ID,
      },
      { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: true },
    );

    const joined = consultas.join('\n');
    expect(res.eliminado).toBe(true);
    expect(res.reasignadoAId).toBe(REEMPLAZO_ID);
    expect(res.sesionesRevocadas).toBe(2);
    expect(joined).toContain('UPDATE sigd_org.encargatura_despacho');
    expect(joined).toContain('UPDATE sigd_org.facultad_despacho');
    expect(joined).toContain('SET activo = FALSE');
    expect(joined).toContain('eliminado_en = now()');
    expect(joined).toContain('UPDATE sigd_auth.sesion_usuario');
    expect(joined).toContain('UPDATE sigd_org.usuario_rol');
    expect(joined).toContain('UPDATE sigd_org.asignacion_personal');
    expect(joined).toContain('INSERT INTO sigd_audit.bitacora_auditoria');
    expect(consultas.at(-1)).toBe('COMMIT');
  });

  it('revoca sesiones activas cuando cambia rol/área/alcance y rechaza modificar cuentas eliminadas', async () => {
    const consultas: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        consultas.push(sql);
        if (sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              id_usuario: TARGET_ID,
              id_persona: PERSONA_ID,
              correo: 'user@iestpsuiza.edu.pe',
              activo: false,
              bloqueado_hasta: null,
              eliminado_en: '2026-12-03T10:00:00.000Z',
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = {
      connect: vi.fn(async () => client),
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    } as unknown as Pool;
    const svc = crearUsuariosAdminService(pool);

    await expect(
      svc.actualizarUsuario(
        TARGET_ID,
        { estado: 'ACTIVO' },
        { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: true },
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    await expect(
      svc.actualizarUsuario(
        ACTOR_ADMIN_ID,
        { estado: 'INACTIVO' },
        { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: true },
      ),
    ).rejects.toBeInstanceOf(AppError);

    // Verificar revocación de sesión al cambiar área en usuario activo distinto del actor
    const clientActivo = {
      query: vi.fn(async (sql: string) => {
        consultas.push(sql);
        if (sql.includes('FOR UPDATE')) {
          return {
            rows: [{
              id_usuario: TARGET_ID,
              id_persona: PERSONA_ID,
              correo: 'user@iestpsuiza.edu.pe',
              activo: true,
              bloqueado_hasta: null,
              eliminado_en: null,
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('SELECT rol_id FROM sigd_org.usuario_rol')) {
          return { rows: [{ rol_id: REEMPLAZO_ID }], rowCount: 1 };
        }
        if (sql.includes('SELECT codigo, COALESCE(alcance_maximo')) {
          return { rows: [{ codigo: 'ESPECIALISTA', alcance_maximo: 'SUBAREAS' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const poolActivo = {
      connect: vi.fn(async () => clientActivo),
      query: vi.fn(async () => ({
        rows: [{
          id: TARGET_ID,
          idPersona: PERSONA_ID,
          nombre: 'Usuario Prueba',
          documento: '70000001',
          correo: 'user@iestpsuiza.edu.pe',
          area: { id: AREA_ID, nombre: 'Área' },
          cargo: { id: CARGO_ID, nombre: 'Cargo' },
          rol: { id: REEMPLAZO_ID, nombre: 'Especialista' },
          roles: [{ id: REEMPLAZO_ID, nombre: 'Especialista' }],
          estado: 'ACTIVO',
          ultimoAcceso: null,
        }],
        rowCount: 1,
      })),
    } as unknown as Pool;
    consultas.length = 0;
    await crearUsuariosAdminService(poolActivo).actualizarUsuario(
      TARGET_ID,
      { areaId: AREA_ID, cargoId: CARGO_ID },
      { idUsuario: ACTOR_ADMIN_ID, esSuperAdmin: true },
    );
    expect(consultas.join('\n')).toContain('UPDATE sigd_auth.sesion_usuario');
  });

  it('devuelve NotFoundError si el usuario consultado para dependencias no existe', async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const svc = crearUsuariosAdminService({ query } as unknown as Pool);
    await expect(svc.obtenerDependenciasUsuario(TARGET_ID)).rejects.toBeInstanceOf(NotFoundError);
  });
});
