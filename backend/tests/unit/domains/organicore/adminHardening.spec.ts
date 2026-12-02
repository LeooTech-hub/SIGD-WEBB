import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import request from 'supertest';

import { construirApp } from '../../../../src/create-app.js';
import { firmarTokenAcceso } from '../../../../src/core/auth/jwt.service.js';
import { CalendarioService } from '../../../../src/domains/organicore/calendario.service.js';
import { OrganigramaService } from '../../../../src/domains/organicore/organigrama.service.js';
import { TablasMaestrasService } from '../../../../src/domains/organicore/tablasMaestras.service.js';
import { crearUsuariosAdminService } from '../../../../src/domains/organicore/usuariosAdmin.service.js';
import { actualizarUsuarioAdminSchema } from '../../../../src/domains/organicore/dto/usuarioAdmin.dto.js';
import { ConflictError, ForbiddenError, ValidationError } from '../../../../src/shared/domain/errors/index.js';

const SUPER_ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const DIRECTOR_ID = '22222222-2222-4222-8222-222222222222';
const AREA_ID = '33333333-3333-4333-8333-333333333333';
const CARGO_ID = '44444444-4444-4444-8444-444444444444';
const ROL_ADMIN_ID = '55555555-5555-4555-8555-555555555555';

describe('Hardening integral de Administración (M05)', () => {
  it('impide retirar permisos críticos admin:acceso o roles:leer de SUPER_ADMIN', async () => {
    const token = firmarTokenAcceso({
      sub: SUPER_ADMIN_ID,
      sid: 'sid-admin-session-token-1234',
      roles: ['SUPER_ADMIN'],
      rolesAutorizados: ['SUPER_ADMIN'],
      rolActivo: 'SUPER_ADMIN',
    });
    const client = { query: vi.fn(async () => ({ rows: [] })), release: vi.fn() } as unknown as PoolClient;
    const pool = {
      connect: vi.fn(async () => client),
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT DISTINCT ps.codigo AS permiso_codigo')) {
          return { rows: [{ permiso_codigo: 'admin:acceso' }, { permiso_codigo: 'roles:leer' }] };
        }
        if (sql.includes('FROM sigd_auth.sesion_usuario s')) {
          return { rows: [{ id_usuario: SUPER_ADMIN_ID, activo: true, revocado_en: null, expira_en: new Date(Date.now() + 60_000) }] };
        }
        if (sql.includes('FROM sigd_org.usuario_rol ur') && sql.includes('ps.codigo AS permiso_codigo')) {
          return { rows: [{ rol_codigo: 'ADMINISTRADOR', permiso_codigo: 'admin:acceso' }] };
        }
        if (sql.includes('FROM sigd_auth.cuenta_usuario c LEFT JOIN sigd_auth.perfil_usuario')) {
          return { rows: [{ id_usuario: SUPER_ADMIN_ID, id_persona: null, area_id: null }] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const app = construirApp(pool);
    const res = await request(app)
      .put('/api/v1/admin/roles/SUPER_ADMIN/permisos')
      .set('Authorization', `Bearer ${token}`)
      .send({ permisos: ['usuarios:leer'] });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PERMISOS_CRITICOS_PROTEGIDOS');
  });

  it('rechaza creación de roles vía /tablas-maestras/roles cuando el actor no es SUPER_ADMIN', async () => {
    const tokenDirector = firmarTokenAcceso({
      sub: DIRECTOR_ID,
      sid: 'sid-director-session-token-1234',
      roles: ['DIRECTOR'],
      rolesAutorizados: ['DIRECTOR'],
      rolActivo: 'DIRECTOR',
    });
    const pool = {
      connect: vi.fn(),
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT DISTINCT ps.codigo AS permiso_codigo')) {
          return { rows: [{ permiso_codigo: 'admin:acceso' }, { permiso_codigo: 'maestras:gestionar' }] };
        }
        if (sql.includes('FROM sigd_auth.sesion_usuario s')) {
          return { rows: [{ id_usuario: DIRECTOR_ID, activo: true, revocado_en: null, expira_en: new Date(Date.now() + 60_000) }] };
        }
        if (sql.includes('FROM sigd_org.usuario_rol ur') && sql.includes('ps.codigo AS permiso_codigo')) {
          return { rows: [{ rol_codigo: 'DIRECTOR', permiso_codigo: 'maestras:gestionar' }] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    const app = construirApp(pool);
    const res = await request(app)
      .post('/api/v1/admin/tablas-maestras/roles')
      .set('Authorization', `Bearer ${tokenDirector}`)
      .send({ codigo: 'FAKE_ROLE', nombre: 'Rol Falso' });

    expect(res.status).toBe(403);
  });

  it('rechaza códigos de área con guion (-) que romperían text2ltree', async () => {
    const svc = new TablasMaestrasService({ query: vi.fn() } as unknown as Pool);
    await expect(svc.crear('areas', { codigo: 'ARE-001', nombre: 'Área Inválida' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('corrige el cálculo de nivel ltree (/ 2) al mover subárboles en OrganigramaService', async () => {
    const consultas: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        consultas.push(sql);
        if (sql.includes('SELECT path::text AS path FROM sigd_org.area')) {
          return { rows: [{ path: 'a.DIR' }], rowCount: 1 };
        }
        if (sql.includes('SELECT 1 FROM sigd_org.area WHERE area_id')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('SELECT vigente FROM sigd_org.area')) {
          return { rows: [{ vigente: true }], rowCount: 1 };
        }
        if (sql.includes('UPDATE sigd_org.area SET')) {
          return { rows: [{ id: AREA_ID, codigo: 'DIR', nombre: 'Dirección', padreId: DIRECTOR_ID, path: 'a.ROOT.a.DIR', nivel: 2, vigente: true }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool;

    await new OrganigramaService(pool).actualizarUnidad(AREA_ID, { padreId: DIRECTOR_ID });
    const updateHijos = consultas.find((sql) => sql.includes('subpath(path'));
    expect(updateHijos).toContain('/ 2)::smallint');
  });

  it('usa dias_laborales de configuracion_jornada en calcularPlazo y permite actualizar feriados', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM sigd_org.calendario_laboral')) return { rows: [] };
      if (sql.includes('FROM sigd_org.configuracion_jornada')) {
        // Lunes a Sábado (1..6) laborales
        return { rows: [{ dias_laborales: [1, 2, 3, 4, 5, 6] }] };
      }
      return { rows: [] };
    });
    const svc = new CalendarioService({ query } as unknown as Pool);
    // Viernes 2026-08-14 + 1 día hábil con sábado laborable = Sábado 2026-08-15
    const plazo = await svc.calcularPlazo('2026-08-14', 1);
    expect(plazo.fecha_vencimiento).toBe('2026-08-15');
  });

  it('previene escalamiento a ADMINISTRADOR y protege al último SUPER_ADMIN activo', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT id_usuario, id_persona, correo')) {
          return { rows: [{ id_usuario: SUPER_ADMIN_ID, id_persona: DIRECTOR_ID, correo: 'admin@iestpsuiza.edu.pe', activo: true, bloqueado_hasta: null }] };
        }
        if (sql.includes("r.codigo = 'ADMINISTRADOR'") && sql.includes('LIMIT 1')) {
          return { rows: [{ rol_id: ROL_ADMIN_ID }] };
        }
        if (sql.includes('COUNT(DISTINCT ur.id_usuario)::int AS otros')) {
          return { rows: [{ otros: 0 }] };
        }
        if (sql.includes('SELECT rol_id FROM sigd_org.rol_sistema')) {
          return { rows: [{ rol_id: ROL_ADMIN_ID }] };
        }
        if (sql.includes("codigo = 'ADMINISTRADOR'")) {
          return { rows: [{ codigo: 'ADMINISTRADOR' }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;
    const pool = { connect: vi.fn(async () => client), query: vi.fn() } as unknown as Pool;
    const svc = crearUsuariosAdminService(pool);

    await expect(
      svc.crearUsuario({
        tipo: 'NATURAL',
        numeroDocumento: '74444444',
        nombres: 'Usuario',
        apellidos: 'Escalado',
        correo: 'escalado@iestpsuiza.edu.pe',
        passwordInicial: 'ClaveSegura2026!',
        areaId: AREA_ID,
        cargoId: CARGO_ID,
        rolId: ROL_ADMIN_ID,
      }, { esSuperAdmin: false }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      svc.actualizarUsuario(SUPER_ADMIN_ID, { estado: 'INACTIVO' }, { esSuperAdmin: true }),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(() => actualizarUsuarioAdminSchema.parse({ rolId: ROL_ADMIN_ID, rolesQuitar: [ROL_ADMIN_ID] })).toThrow();
  });
});
