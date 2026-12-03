import type { Pool, PoolClient, QueryResultRow } from 'pg';

import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { aplicarContextoRls } from '../../core/auth/rls-context.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import { Argon2Service } from '../identicore/argon2.service.js';
import {
  eliminarUsuarioAdminSchema,
  type ActualizarUsuarioAdminDTO,
  type AlcancePermiso,
  type CrearUsuarioAdminDTO,
  type EliminarUsuarioAdminDTO,
  type ListarUsuariosQuery,
} from './dto/usuarioAdmin.dto.js';

export interface ReferenciaCatalogo { id: string; nombre: string }
export interface UsuarioDirectorio extends QueryResultRow {
  id: string;
  idPersona: string;
  nombre: string;
  nombres?: string | null;
  apellidos?: string | null;
  telefono?: string | null;
  tipoDocumento?: string;
  documento: string;
  correo: string;
  area: ReferenciaCatalogo | null;
  cargo: ReferenciaCatalogo | null;
  rolInstitucional?: string | null;
  rol: ReferenciaCatalogo | null;
  roles: ReferenciaCatalogo[];
  alcance?: AlcancePermiso;
  permisos?: string[];
  requiereCambioPassword?: boolean;
  estado: 'ACTIVO' | 'INACTIVO' | 'BLOQUEADO';
  ultimoAcceso: Date | null;
}
export interface ResultadoUsuariosPaginado {
  datos: UsuarioDirectorio[];
  paginacion: { pagina: number; limite: number; total: number; totalPaginas: number };
}
export interface ActorAdminUsuarios {
  idUsuario?: string;
  esSuperAdmin?: boolean;
  esAdminPlataforma?: boolean;
  roles?: string[];
}

export interface DependenciasUsuarioEliminacion {
  usuarioId: string;
  expedientesPendientes: number;
  encargaturasActivas: number;
  facultadesActivas: number;
  pagosPendientes: number;
  requiereReasignacion: boolean;
  candidatosReasignacion: Array<{
    id: string;
    nombre: string;
    correo: string;
    area: string | null;
    rol: string | null;
  }>;
}

export interface ResultadoEliminacionUsuario {
  usuarioId: string;
  eliminado: boolean;
  eliminadoEn: string;
  eliminadoPor: string | null;
  motivo: string;
  reasignadoAId: string | null;
  sesionesRevocadas: number;
}

export interface CatalogosInstitucionalesResponse {
  tiposDocumento: Array<{ codigo: string; descripcion: string; largo: number; requiereRuc: boolean }>;
  areas: Array<{ id: string; codigo: string; nombre: string; padreId: string | null; path: string; nivel: number }>;
  cargos: Array<{ id: string; codigo: string; nombre: string; descripcion: string | null; rolInstitucional: string | null }>;
  roles: Array<{
    id: string;
    codigo: string;
    nombre: string;
    descripcion: string | null;
    alcanceMaximo: AlcancePermiso;
    restringidoSuperAdmin: boolean;
    permisos: Array<{ codigo: string; nombre: string; ambito: string }>;
  }>;
  matrizAreaCargo: Array<{ areaId: string; cargoId: string; esTitular: boolean }>;
  matrizCargoRol: Array<{
    cargoId: string;
    rolId: string;
    esPredeterminado: boolean;
    alcancesPermitidos: AlcancePermiso[];
    alcancePredeterminado: AlcancePermiso;
  }>;
  actorEsSuperAdmin: boolean;
}

type Consultable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

const PROYECCION_USUARIO = `
  SELECT cu.id_usuario AS id, cu.id_persona AS "idPersona",
    COALESCE(pn.nombre_completo, pj.razon_social, cu.usuario) AS nombre,
    pn.nombres, pn.apellidos, pn.telefono,
    COALESCE(p.tipo_documento_codigo, 'DNI') AS "tipoDocumento",
    p.id_documento AS documento, cu.correo,
    CASE WHEN a.area_id IS NULL THEN NULL ELSE jsonb_build_object('id', a.area_id, 'nombre', a.nombre) END AS area,
    CASE WHEN c.cargo_id IS NULL THEN NULL ELSE jsonb_build_object('id', c.cargo_id, 'nombre', c.nombre) END AS cargo,
    c.rol_institucional AS "rolInstitucional",
    roles_vigentes.roles -> 0 AS rol, roles_vigentes.roles AS roles,
    COALESCE(roles_vigentes.alcance_efectivo, 'AREA') AS alcance,
    COALESCE(roles_vigentes.permisos, '[]'::jsonb) AS permisos,
    COALESCE(cu.requiere_cambio_password, FALSE) AS "requiereCambioPassword",
    CASE WHEN NOT cu.activo THEN 'INACTIVO'
      WHEN cu.bloqueado_hasta IS NOT NULL AND cu.bloqueado_hasta > now() THEN 'BLOQUEADO'
      ELSE 'ACTIVO' END AS estado,
    cu.ultimo_acceso AS "ultimoAcceso"
  FROM sigd_auth.cuenta_usuario AS cu
  INNER JOIN sigd_auth.persona AS p ON p.id_persona = cu.id_persona
  LEFT JOIN sigd_auth.persona_natural AS pn ON pn.id_persona = p.id_persona
  LEFT JOIN sigd_auth.persona_juridica AS pj ON pj.id_persona = p.id_persona
  LEFT JOIN LATERAL (
    SELECT asignacion.area_id, asignacion.cargo_id
    FROM sigd_org.asignacion_personal AS asignacion
    WHERE asignacion.id_usuario = cu.id_usuario AND asignacion.vigente_desde <= now()
      AND (asignacion.vigente_hasta IS NULL OR asignacion.vigente_hasta > now())
    ORDER BY asignacion.vigente_desde DESC LIMIT 1
  ) AS ap ON TRUE
  LEFT JOIN sigd_org.area AS a ON a.area_id = ap.area_id
  LEFT JOIN sigd_org.cargo AS c ON c.cargo_id = ap.cargo_id
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id', rs.rol_id, 'nombre', rs.nombre)) FILTER (WHERE rs.rol_id IS NOT NULL), '[]'::jsonb) AS roles,
      CASE
        WHEN bool_or(relacion.alcance = 'GLOBAL') THEN 'GLOBAL'
        WHEN bool_or(relacion.alcance = 'SUBAREAS') THEN 'SUBAREAS'
        ELSE 'AREA'
      END AS alcance_efectivo,
      COALESCE(jsonb_agg(DISTINCT ps.codigo) FILTER (WHERE ps.codigo IS NOT NULL), '[]'::jsonb) AS permisos
    FROM sigd_org.usuario_rol AS relacion
    INNER JOIN sigd_org.rol_sistema AS rs ON rs.rol_id = relacion.rol_id
    LEFT JOIN sigd_org.rol_permiso AS rp ON rp.rol_id = rs.rol_id
    LEFT JOIN sigd_org.permiso_sistema AS ps ON ps.permiso_id = rp.permiso_id
    WHERE relacion.id_usuario = cu.id_usuario AND relacion.vigente_desde <= now()
      AND (relacion.vigente_hasta IS NULL OR relacion.vigente_hasta > now()) AND rs.vigente = TRUE
  ) AS roles_vigentes ON TRUE
`;

function esDuplicado(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

function traducirDuplicado(error: unknown): ConflictError {
  const constraint = typeof error === 'object' && error !== null && 'constraint' in error
    ? String((error as { constraint?: string }).constraint ?? '')
    : '';
  if (constraint.includes('correo')) {
    return new ConflictError({
      code: 'USUARIO_DUPLICADO',
      message: 'Ya existe una cuenta institucional registrada con este correo.',
      invalidParams: [{ name: 'correo', reason: 'Ya existe una cuenta institucional registrada con este correo.' }],
    });
  }
  if (constraint.includes('persona') || constraint.includes('usuario')) {
    return new ConflictError({
      code: 'USUARIO_DUPLICADO',
      message: 'El documento de identidad ya está registrado en el sistema.',
      invalidParams: [{ name: 'numeroDocumento', reason: 'Este número de documento ya se encuentra registrado.' }],
    });
  }
  return new ConflictError({ code: 'USUARIO_DUPLICADO', message: 'El documento, usuario o correo ya está registrado.' });
}

async function obtenerUsuario(db: Consultable, usuarioId: string): Promise<UsuarioDirectorio> {
  const resultado = await db.query<UsuarioDirectorio>(
    `${PROYECCION_USUARIO} WHERE cu.id_usuario = $1 AND cu.eliminado_en IS NULL`,
    [usuarioId],
  );
  const usuario = resultado.rows[0];
  if (!usuario) throw new NotFoundError({ message: 'El usuario indicado no existe.' });
  return usuario;
}

async function validarRoles(cliente: PoolClient, rolIds: string[]): Promise<void> {
  const unicos = [...new Set(rolIds)];
  if (!unicos.length) return;
  const resultado = await cliente.query<{ rol_id: string }>(
    'SELECT rol_id FROM sigd_org.rol_sistema WHERE rol_id = ANY($1::uuid[]) AND vigente = TRUE',
    [unicos],
  );
  if (resultado.rows.length !== unicos.length) {
    throw new AppError({ status: 422, code: 'ROL_INVALIDO', message: 'Uno o más roles no existen o están inactivos.' });
  }
  const externos = await cliente.query<{ externo: number }>(
    `SELECT 1 AS externo FROM sigd_org.rol_sistema
      WHERE rol_id = ANY($1::uuid[]) AND (COALESCE(es_interno, TRUE) = FALSE OR codigo = 'CIUDADANO')`,
    [unicos],
  );
  if (externos.rows.length > 0) {
    throw new ValidationError({
      message: 'El rol Ciudadano / Estudiante es exclusivo para administrados externos.',
      invalidParams: [{ name: 'rolId', reason: 'Seleccione un rol institucional interno.' }],
    });
  }
}

async function incluyeRolSuperAdmin(cliente: PoolClient, rolIds: string[]): Promise<boolean> {
  if (!rolIds.length) return false;
  const { rows } = await cliente.query<{ codigo: string }>(
    `SELECT codigo FROM sigd_org.rol_sistema WHERE rol_id = ANY($1::uuid[]) AND codigo = 'ADMINISTRADOR'`,
    [rolIds],
  );
  return rows.length > 0;
}

async function usuarioEsSuperAdminActivo(cliente: PoolClient, usuarioId: string): Promise<boolean> {
  const { rows } = await cliente.query<{ rol_id: string }>(
    `SELECT ur.rol_id
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
      WHERE ur.id_usuario = $1
        AND r.codigo = 'ADMINISTRADOR'
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
      LIMIT 1`,
    [usuarioId],
  );
  return rows.length > 0;
}

async function asegurarOtroSuperAdminActivo(cliente: PoolClient, usuarioId: string): Promise<void> {
  const { rows } = await cliente.query<{ otros: number }>(
    `SELECT COUNT(DISTINCT ur.id_usuario)::int AS otros
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
       JOIN sigd_auth.cuenta_usuario cu ON cu.id_usuario = ur.id_usuario
      WHERE r.codigo = 'ADMINISTRADOR'
        AND r.vigente = TRUE
        AND ur.id_usuario <> $1
        AND cu.activo = TRUE
        AND cu.eliminado_en IS NULL
        AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now())
        AND ur.vigente_desde <= now()
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
    [usuarioId],
  );
  if ((rows[0]?.otros ?? 0) < 1) {
    throw new ConflictError({
      code: 'ULTIMO_SUPERADMIN_PROTEGIDO',
      message: 'Debe permanecer al menos un Superadministrador activo en el sistema.',
    });
  }
}

async function validarAreaYCargoVigentes(
  cliente: PoolClient,
  areaId?: string,
  cargoId?: string,
): Promise<void> {
  if (areaId) {
    const { rows } = await cliente.query<{ vigente: boolean }>(
      'SELECT vigente FROM sigd_org.area WHERE area_id = $1',
      [areaId],
    );
    if (rows[0]?.vigente === false) {
      throw new AppError({ status: 422, code: 'REFERENCIA_INACTIVA', message: 'El área seleccionada está inactiva.' });
    }
  }
  if (cargoId) {
    const { rows } = await cliente.query<{ vigente: boolean }>(
      'SELECT vigente FROM sigd_org.cargo WHERE cargo_id = $1',
      [cargoId],
    );
    if (rows[0]?.vigente === false) {
      throw new AppError({ status: 422, code: 'REFERENCIA_INACTIVA', message: 'El cargo seleccionado está inactivo.' });
    }
  }
}

async function validarCompatibilidadAreaCargo(
  cliente: PoolClient,
  areaId: string,
  cargoId: string,
): Promise<void> {
  const { rows } = await cliente.query<{ valido: boolean; tiene_reglas: boolean }>(
    `SELECT
       EXISTS (
         SELECT 1 FROM sigd_org.area_cargo ac
          WHERE ac.area_id = $1 AND ac.cargo_id = $2 AND ac.vigente = TRUE
       ) AS valido,
       EXISTS (
         SELECT 1 FROM sigd_org.area_cargo ac
          WHERE ac.area_id = $1 AND ac.vigente = TRUE
       ) AS tiene_reglas`,
    [areaId, cargoId],
  );
  const regla = rows[0];
  if (regla?.tiene_reglas && !regla.valido) {
    throw new ValidationError({
      message: 'El cargo seleccionado no corresponde al área orgánica elegida.',
      invalidParams: [{
        name: 'cargoId',
        reason: 'El cargo seleccionado no pertenece a la unidad orgánica indicada.',
      }],
    });
  }
}

async function validarCompatibilidadCargoRolYAlcance(
  cliente: PoolClient,
  cargoId: string,
  rolIds: string[],
  alcanceSolicitado: AlcancePermiso | undefined,
  actor: ActorAdminUsuarios,
): Promise<AlcancePermiso> {
  if (!rolIds.length) return alcanceSolicitado ?? 'AREA';

  const { rows: reglasCargo } = await cliente.query<{
    rol_id: string;
    alcances_permitidos: AlcancePermiso[];
    alcance_predeterminado: AlcancePermiso;
  }>(
    `SELECT rol_id, alcances_permitidos, alcance_predeterminado
       FROM sigd_org.cargo_rol
      WHERE cargo_id = $1 AND vigente = TRUE`,
    [cargoId],
  );

  let alcanceResuelto: AlcancePermiso = alcanceSolicitado ?? 'AREA';

  if (reglasCargo.length > 0) {
    const mapa = new Map(reglasCargo.map((r) => [r.rol_id, r]));
    for (const rolId of rolIds) {
      const regla = mapa.get(rolId);
      if (!regla) {
        throw new ValidationError({
          message: 'El rol asignado no es compatible con el cargo institucional seleccionado.',
          invalidParams: [{
            name: 'rolId',
            reason: 'El rol seleccionado no es compatible con las funciones del cargo elegido.',
          }],
        });
      }
      if (alcanceSolicitado && !regla.alcances_permitidos.includes(alcanceSolicitado)) {
        throw new ValidationError({
          message: `El alcance ${alcanceSolicitado} no está autorizado para el cargo y rol seleccionados.`,
          invalidParams: [{
            name: 'alcance',
            reason: `Alcances permitidos para esta función: ${regla.alcances_permitidos.join(', ')}.`,
          }],
        });
      }
      if (!alcanceSolicitado) {
        alcanceResuelto = regla.alcance_predeterminado;
      }
    }
  }

  const { rows: rolesMeta } = await cliente.query<{ codigo: string; alcance_maximo: AlcancePermiso }>(
    `SELECT codigo, COALESCE(alcance_maximo, 'GLOBAL') AS alcance_maximo
       FROM sigd_org.rol_sistema
      WHERE rol_id = ANY($1::uuid[])`,
    [rolIds],
  );

  const ordenAlcance: Record<AlcancePermiso, number> = { PERSONAL: 0, AREA: 1, SUBAREAS: 2, GLOBAL: 3 };
  for (const r of rolesMeta) {
    if (ordenAlcance[alcanceResuelto] > ordenAlcance[r.alcance_maximo]) {
      throw new ValidationError({
        message: `El alcance ${alcanceResuelto} excede el límite permitido para el rol.`,
        invalidParams: [{
          name: 'alcance',
          reason: `El alcance máximo permitido para este rol es ${r.alcance_maximo}.`,
        }],
      });
    }
  }

  if (alcanceResuelto === 'GLOBAL' && !actor.esSuperAdmin) {
    const requiereSuperAdminPorAlcance = rolesMeta.some((r) => r.codigo === 'ADMINISTRADOR');
    if (requiereSuperAdminPorAlcance) {
      throw new ForbiddenError({ message: 'Solo SUPER_ADMIN puede otorgar alcance GLOBAL administrativo.' });
    }
  }

  return alcanceResuelto;
}

async function resolverRolPorDefectoNoPrivilegiado(cliente: PoolClient): Promise<string> {
  const { rows } = await cliente.query<{ rol_id: string }>(
    `SELECT rol_id
       FROM sigd_org.rol_sistema
      WHERE vigente = TRUE
        AND COALESCE(es_interno, TRUE) = TRUE
        AND codigo <> 'ADMINISTRADOR'
      ORDER BY CASE codigo
        WHEN 'ESPECIALISTA' THEN 1
        WHEN 'MESA_PARTES' THEN 2
        WHEN 'TESORERO' THEN 3
        ELSE 4
      END, nombre ASC
      LIMIT 1`,
  );
  if (!rows[0]?.rol_id) {
    throw new AppError({
      status: 422,
      code: 'ROL_REQUERIDO',
      message: 'No existe un rol institucional no privilegiado activo para asignar a la nueva cuenta.',
    });
  }
  return rows[0].rol_id;
}

export function crearUsuariosAdminService(pool: Pool) {
  async function obtenerCatalogosInstitucionales(
    actor: ActorAdminUsuarios = { esSuperAdmin: false },
  ): Promise<CatalogosInstitucionalesResponse> {
    const [docsRes, areasRes, cargosRes, rolesRes, areaCargoRes, cargoRolRes] = await Promise.all([
      pool.query<{ codigo: string; descripcion: string; largo: number; requiere_ruc: boolean }>(
        `SELECT codigo, descripcion, largo, requiere_ruc
           FROM sigd_auth.tipos_documento
          WHERE vigente = TRUE AND codigo IN ('DNI', 'CE', 'PASAPORTE')
          ORDER BY CASE codigo WHEN 'DNI' THEN 1 WHEN 'CE' THEN 2 ELSE 3 END`,
      ),
      pool.query<{ id: string; codigo: string; nombre: string; padreId: string | null; path: string; nivel: number }>(
        `SELECT area_id AS id, codigo, nombre, area_padre_id AS "padreId", path::text AS path, nivel
           FROM sigd_org.area
          WHERE vigente = TRUE
          ORDER BY path ASC`,
      ),
      pool.query<{ id: string; codigo: string; nombre: string; descripcion: string | null; rolInstitucional: string | null }>(
        `SELECT cargo_id AS id, codigo, nombre, descripcion,
                rol_institucional AS "rolInstitucional"
           FROM sigd_org.cargo
          WHERE vigente = TRUE
          ORDER BY nombre ASC`,
      ),
      pool.query<{
        id: string;
        codigo: string;
        nombre: string;
        descripcion: string | null;
        alcanceMaximo: AlcancePermiso;
        permisos: Array<{ codigo: string; nombre: string; ambito: string }>;
      }>(
        `SELECT r.rol_id AS id, r.codigo, r.nombre, r.descripcion,
                COALESCE(r.alcance_maximo, 'AREA') AS "alcanceMaximo",
                COALESCE(
                  jsonb_agg(
                    DISTINCT jsonb_build_object('codigo', p.codigo, 'nombre', p.nombre, 'ambito', p.ambito)
                  ) FILTER (WHERE p.codigo IS NOT NULL),
                  '[]'::jsonb
                ) AS permisos
           FROM sigd_org.rol_sistema r
           LEFT JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
           LEFT JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
          WHERE r.vigente = TRUE
            AND COALESCE(r.es_interno, TRUE) = TRUE
            AND r.codigo <> 'CIUDADANO'
          GROUP BY r.rol_id, r.codigo, r.nombre, r.descripcion, r.alcance_maximo
          ORDER BY CASE r.codigo
            WHEN 'MESA_PARTES' THEN 1
            WHEN 'ESPECIALISTA' THEN 2
            WHEN 'TESORERO' THEN 3
            WHEN 'DIRECTOR' THEN 4
            WHEN 'ADMINISTRADOR' THEN 5
            ELSE 6
          END, r.nombre ASC`,
      ),
      pool.query<{ areaId: string; cargoId: string; esTitular: boolean }>(
        `SELECT area_id AS "areaId", cargo_id AS "cargoId", es_titular AS "esTitular"
           FROM sigd_org.area_cargo
          WHERE vigente = TRUE`,
      ),
      pool.query<{
        cargoId: string;
        rolId: string;
        esPredeterminado: boolean;
        alcancesPermitidos: AlcancePermiso[];
        alcancePredeterminado: AlcancePermiso;
      }>(
        `SELECT cr.cargo_id AS "cargoId", cr.rol_id AS "rolId",
                cr.es_predeterminado AS "esPredeterminado",
                cr.alcances_permitidos AS "alcancesPermitidos",
                cr.alcance_predeterminado AS "alcancePredeterminado"
           FROM sigd_org.cargo_rol cr
           JOIN sigd_org.rol_sistema r ON r.rol_id = cr.rol_id AND r.vigente = TRUE
          WHERE cr.vigente = TRUE`,
      ),
    ]);

    return {
      tiposDocumento: docsRes.rows.map((d) => ({
        codigo: d.codigo,
        descripcion: d.descripcion,
        largo: Number(d.largo),
        requiereRuc: Boolean(d.requiere_ruc),
      })),
      areas: areasRes.rows,
      cargos: cargosRes.rows,
      roles: rolesRes.rows.map((r) => ({
        ...r,
        restringidoSuperAdmin: r.codigo === 'ADMINISTRADOR',
      })),
      matrizAreaCargo: areaCargoRes.rows,
      matrizCargoRol: cargoRolRes.rows,
      actorEsSuperAdmin: Boolean(actor.esSuperAdmin),
    };
  }

  async function listarUsuarios(filtros: ListarUsuariosQuery): Promise<ResultadoUsuariosPaginado> {
    const condiciones: string[] = ['cu.eliminado_en IS NULL'];
    const parametros: unknown[] = [];
    const agregar = (valor: unknown) => { parametros.push(valor); return `$${parametros.length}`; };
    if (filtros.busqueda) {
      const p = agregar(filtros.busqueda.trim());
      condiciones.push(
        `(to_tsvector('spanish', concat_ws(' ', pn.nombres, pn.apellidos, pj.razon_social, p.id_documento, cu.correo, a.nombre)) @@ websearch_to_tsquery('spanish', ${p})` +
        ` OR pn.nombre_completo ILIKE '%' || ${p} || '%' OR pj.razon_social ILIKE '%' || ${p} || '%'` +
        ` OR cu.usuario ILIKE '%' || ${p} || '%' OR p.id_documento ILIKE '%' || ${p} || '%'` +
        ` OR cu.correo ILIKE '%' || ${p} || '%' OR a.nombre ILIKE '%' || ${p} || '%')`,
      );
    }
    if (filtros.areaId) condiciones.push(`ap.area_id = ${agregar(filtros.areaId)}`);
    if (filtros.rolId) condiciones.push(`EXISTS (SELECT 1 FROM sigd_org.usuario_rol filtro_rol WHERE filtro_rol.id_usuario = cu.id_usuario AND filtro_rol.rol_id = ${agregar(filtros.rolId)} AND filtro_rol.vigente_desde <= now() AND (filtro_rol.vigente_hasta IS NULL OR filtro_rol.vigente_hasta > now()))`);
    if (filtros.estado === 'ACTIVO') condiciones.push('cu.activo = TRUE AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now())');
    else if (filtros.estado === 'INACTIVO') condiciones.push('cu.activo = FALSE');
    else if (filtros.estado === 'BLOQUEADO') condiciones.push('cu.activo = TRUE AND cu.bloqueado_hasta > now()');
    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const parametrosConteo = [...parametros];
    const limite = agregar(filtros.limite);
    const offset = agregar((filtros.pagina - 1) * filtros.limite);
    const [datos, conteo] = await Promise.all([
      pool.query<UsuarioDirectorio>(`${PROYECCION_USUARIO} ${where} ORDER BY nombre ASC LIMIT ${limite} OFFSET ${offset}`, parametros),
      pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM (${PROYECCION_USUARIO} ${where}) AS directorio`, parametrosConteo),
    ]);
    const total = conteo.rows[0]?.total ?? 0;
    return { datos: datos.rows, paginacion: { pagina: filtros.pagina, limite: filtros.limite, total, totalPaginas: total ? Math.ceil(total / filtros.limite) : 0 } };
  }

  async function crearUsuario(
    datos: CrearUsuarioAdminDTO,
    actor: ActorAdminUsuarios = { esSuperAdmin: true },
  ): Promise<UsuarioDirectorio> {
    const cliente = await pool.connect();
    try {
      const correoNormalizado = datos.correo.trim().toLowerCase();
      const documentoNormalizado = datos.numeroDocumento.trim().toUpperCase();
      const tipoDocumento = datos.tipoDocumento ?? 'DNI';
      const requiereCambio = datos.requiereCambioPassword ?? false;
      const passwordHash = await Argon2Service.hash(datos.passwordInicial);
      await cliente.query('BEGIN');
      if (actor.idUsuario) {
        await aplicarContextoRls(cliente, {
          idUsuario: actor.idUsuario,
          rolActivo: actor.esSuperAdmin ? 'SUPER_ADMIN' : (actor.roles?.[0] ?? ''),
          alcance: actor.esSuperAdmin ? 'GLOBAL' : 'AREA',
        });
      }

      const rolesSolicitados = [...new Set([...(datos.rolIds ?? []), ...(datos.rolId ? [datos.rolId] : [])])];
      if (rolesSolicitados.length > 0) {
        await validarRoles(cliente, rolesSolicitados);
        if (!actor.esSuperAdmin && await incluyeRolSuperAdmin(cliente, rolesSolicitados)) {
          throw new ForbiddenError({ message: 'Solo SUPER_ADMIN puede asignar el rol de Superadministrador.' });
        }
      }
      await validarAreaYCargoVigentes(cliente, datos.areaId, datos.cargoId);
      await validarCompatibilidadAreaCargo(cliente, datos.areaId, datos.cargoId);

      const rolesAsignar = rolesSolicitados.length > 0
        ? rolesSolicitados
        : [await resolverRolPorDefectoNoPrivilegiado(cliente)];

      const alcanceAsignar = await validarCompatibilidadCargoRolYAlcance(
        cliente,
        datos.cargoId,
        rolesAsignar,
        datos.alcance,
        actor,
      );

      const persona = await cliente.query<{ id_persona: string }>(
        'INSERT INTO sigd_auth.persona (tipo, id_documento, tipo_documento_codigo) VALUES ($1, $2, $3) RETURNING id_persona',
        [datos.tipo, documentoNormalizado, tipoDocumento],
      );
      const idPersona = persona.rows[0].id_persona;

      await cliente.query(
        `INSERT INTO sigd_auth.persona_documento_historial (id_persona, id_documento, tipo_documento, origen)
         SELECT $1, $2, td.id_tipo_documento, 'MANUAL'
           FROM sigd_auth.tipos_documento td
          WHERE td.codigo = $3`,
        [idPersona, documentoNormalizado, tipoDocumento],
      );

      if (datos.tipo === 'JURIDICA') {
        await cliente.query('INSERT INTO sigd_auth.persona_juridica (id_persona, razon_social) VALUES ($1, $2)', [idPersona, `${datos.nombres} ${datos.apellidos}`.trim()]);
      } else {
        await cliente.query(
          `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [idPersona, datos.nombres.trim(), datos.apellidos.trim(), `${datos.nombres.trim()} ${datos.apellidos.trim()}`.trim(), correoNormalizado, datos.telefono?.trim() || null],
        );
      }
      const cuenta = await cliente.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, requiere_cambio_password)
         VALUES ($1, $2, $3, $4, $5) RETURNING id_usuario`,
        [idPersona, documentoNormalizado, correoNormalizado, passwordHash, requiereCambio],
      );
      const usuarioId = cuenta.rows[0].id_usuario;
      await cliente.query('INSERT INTO sigd_org.asignacion_personal (id_usuario, area_id, cargo_id) VALUES ($1, $2, $3)', [usuarioId, datos.areaId, datos.cargoId]);
      await cliente.query(
        `INSERT INTO sigd_auth.perfil_usuario (id_usuario, area_id, cargo_id, telefono)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id_usuario) DO UPDATE
           SET area_id = EXCLUDED.area_id,
               cargo_id = EXCLUDED.cargo_id,
               telefono = COALESCE(EXCLUDED.telefono, sigd_auth.perfil_usuario.telefono),
               actualizado_en = now()`,
        [usuarioId, datos.areaId, datos.cargoId, datos.telefono?.trim() || null],
      );
      await cliente.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, alcance)
         SELECT $1, nuevo_rol, $3, $4 FROM unnest($2::uuid[]) AS nuevo_rol`,
        [usuarioId, rolesAsignar, datos.areaId, alcanceAsignar],
      );
      await registrarMutacion(cliente, {
        esquema: 'sigd_auth',
        tabla: 'cuenta_usuario',
        operacion: 'INSERT',
        datos_antes: null,
        datos_despues: {
          evento: 'CORRECTO',
          accion: 'USUARIO_CREADO',
          id_usuario: usuarioId,
          usuario: documentoNormalizado,
          tipo_documento: tipoDocumento,
          correo: correoNormalizado,
          area_id: datos.areaId,
          cargo_id: datos.cargoId,
          rol_ids: rolesAsignar,
          alcance: alcanceAsignar,
          requiere_cambio_password: requiereCambio,
        },
      });
      await cliente.query('COMMIT');
      return await obtenerUsuario(pool, usuarioId);
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (esDuplicado(error)) throw traducirDuplicado(error);
      throw error;
    } finally { cliente.release(); }
  }

  async function actualizarUsuario(
    usuarioId: string,
    datos: ActualizarUsuarioAdminDTO,
    actor: ActorAdminUsuarios = { esSuperAdmin: true },
  ): Promise<UsuarioDirectorio> {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      if (actor.idUsuario) {
        await aplicarContextoRls(cliente, {
          idUsuario: actor.idUsuario,
          rolActivo: actor.esSuperAdmin ? 'SUPER_ADMIN' : (actor.roles?.[0] ?? ''),
          alcance: actor.esSuperAdmin ? 'GLOBAL' : 'AREA',
        });
      }
      const existente = await cliente.query<{
        id_usuario: string;
        id_persona: string;
        correo?: string;
        activo?: boolean;
        bloqueado_hasta?: Date | string | null;
        eliminado_en?: Date | string | null;
      }>(
        'SELECT id_usuario, id_persona, correo, activo, bloqueado_hasta, eliminado_en FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1 FOR UPDATE',
        [usuarioId],
      );
      const cuenta = existente.rows[0];
      if (!cuenta) throw new NotFoundError({ message: 'El usuario indicado no existe.' });
      if (cuenta.eliminado_en) {
        throw new ConflictError({
          code: 'USUARIO_ELIMINADO',
          message: 'La cuenta del usuario ya fue eliminada de forma lógica y no admite modificaciones.',
        });
      }
      if (
        actor.idUsuario &&
        actor.idUsuario === usuarioId &&
        (datos.estado === 'INACTIVO' || datos.estado === 'BLOQUEADO')
      ) {
        throw new AppError({
          status: 403,
          code: 'AUTO_DESACTIVACION_PROHIBIDA',
          message: 'No puede desactivar ni bloquear su propia cuenta activa.',
        });
      }
      const rolesAgregar = [...new Set([...(datos.rolesAgregar ?? []), ...(datos.rolId ? [datos.rolId] : [])])];
      const rolesQuitar = [...new Set(datos.rolesQuitar ?? [])];
      const objetivoEsSuperAdmin = await usuarioEsSuperAdminActivo(cliente, usuarioId);
      if (!actor.esSuperAdmin) {
        if (objetivoEsSuperAdmin) {
          throw new ForbiddenError({ message: 'Solo SUPER_ADMIN puede modificar la cuenta de un Superadministrador.' });
        }
        if (await incluyeRolSuperAdmin(cliente, [...rolesAgregar, ...rolesQuitar])) {
          throw new ForbiddenError({ message: 'Solo SUPER_ADMIN puede asignar o retirar el rol de Superadministrador.' });
        }
      }
      if (objetivoEsSuperAdmin && (
        datos.estado === 'INACTIVO' ||
        datos.estado === 'BLOQUEADO' ||
        (rolesQuitar.length > 0 && await incluyeRolSuperAdmin(cliente, rolesQuitar))
      )) {
        await asegurarOtroSuperAdminActivo(cliente, usuarioId);
      }
      await validarAreaYCargoVigentes(cliente, datos.areaId, datos.cargoId);
      const correoNormalizado = datos.correo?.trim().toLowerCase() ?? null;
      if (datos.correo !== undefined || datos.estado !== undefined || datos.requiereCambioPassword !== undefined) {
        await cliente.query(
          `UPDATE sigd_auth.cuenta_usuario SET correo = COALESCE($2, correo),
             activo = CASE WHEN $3::text IS NULL THEN activo WHEN $3 = 'INACTIVO' THEN FALSE ELSE TRUE END,
             bloqueado_hasta = CASE WHEN $3::text IS NULL THEN bloqueado_hasta WHEN $3 = 'BLOQUEADO' THEN 'infinity'::timestamptz ELSE NULL END,
             intentos_fallidos = CASE WHEN $3 = 'ACTIVO' THEN 0 ELSE intentos_fallidos END,
             requiere_cambio_password = COALESCE($4, requiere_cambio_password)
           WHERE id_usuario = $1`,
          [usuarioId, correoNormalizado, datos.estado ?? null, datos.requiereCambioPassword ?? null],
        );
      }
      if (datos.nombres !== undefined || datos.apellidos !== undefined || datos.telefono !== undefined || datos.correo !== undefined) {
        await cliente.query(
          `UPDATE sigd_auth.persona_natural SET nombres = COALESCE($2, nombres), apellidos = COALESCE($3, apellidos),
             nombre_completo = concat_ws(' ', COALESCE($2, nombres), COALESCE($3, apellidos)),
             correo = COALESCE($6, correo),
             telefono = CASE WHEN $5::boolean THEN $4::text ELSE telefono END WHERE id_persona = $1`,
          [cuenta.id_persona, datos.nombres ?? null, datos.apellidos ?? null, datos.telefono ?? null, datos.telefono !== undefined, correoNormalizado],
        );
      }
      let asignacion: { area_id: string; cargo_id: string } | undefined;
      if (datos.areaId !== undefined || datos.cargoId !== undefined || datos.rolId || datos.rolesAgregar?.length || datos.alcance !== undefined) {
        const actual = await cliente.query<{ area_id: string; cargo_id: string }>(
          `SELECT area_id, cargo_id FROM sigd_org.asignacion_personal WHERE id_usuario = $1 AND vigente_desde <= now()
           AND (vigente_hasta IS NULL OR vigente_hasta > now()) ORDER BY vigente_desde DESC LIMIT 1`, [usuarioId],
        );
        asignacion = actual.rows[0];
      }
      const areaEfectiva = datos.areaId ?? asignacion?.area_id;
      const cargoEfectivo = datos.cargoId ?? asignacion?.cargo_id;
      if (datos.areaId !== undefined || datos.cargoId !== undefined) {
        if (!areaEfectiva || !cargoEfectivo) throw new AppError({ status: 422, code: 'ASIGNACION_INCOMPLETA', message: 'Se requieren área y cargo.' });
        await validarCompatibilidadAreaCargo(cliente, areaEfectiva, cargoEfectivo);
        await cliente.query(
          `UPDATE sigd_org.asignacion_personal
              SET vigente_hasta = GREATEST(now(), vigente_desde + interval '1 microsecond')
            WHERE id_usuario = $1 AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
          [usuarioId],
        );
        await cliente.query('INSERT INTO sigd_org.asignacion_personal (id_usuario, area_id, cargo_id) VALUES ($1, $2, $3)', [usuarioId, areaEfectiva, cargoEfectivo]);
        await cliente.query(
          `INSERT INTO sigd_auth.perfil_usuario (id_usuario, area_id, cargo_id, telefono)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (id_usuario) DO UPDATE
             SET area_id = EXCLUDED.area_id,
                 cargo_id = EXCLUDED.cargo_id,
                 telefono = COALESCE(EXCLUDED.telefono, sigd_auth.perfil_usuario.telefono),
                 actualizado_en = now()`,
          [usuarioId, areaEfectiva, cargoEfectivo, datos.telefono ?? null],
        );
      } else if (datos.telefono !== undefined) {
        await cliente.query(
          `UPDATE sigd_auth.perfil_usuario SET telefono = $2, actualizado_en = now() WHERE id_usuario = $1`,
          [usuarioId, datos.telefono],
        );
      }

      await validarRoles(cliente, rolesAgregar);
      let alcanceEfectivo: AlcancePermiso | undefined = datos.alcance;
      if (cargoEfectivo && (datos.cargoId !== undefined || rolesAgregar.length > 0 || datos.alcance !== undefined)) {
        const rolesParaValidar = rolesAgregar.length > 0
          ? rolesAgregar
          : (await cliente.query<{ rol_id: string }>(
              `SELECT rol_id FROM sigd_org.usuario_rol
                WHERE id_usuario = $1 AND vigente_desde <= now()
                  AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
              [usuarioId],
            )).rows.map((r) => r.rol_id);
        const rolesFinales = rolesParaValidar.filter((id) => !rolesQuitar.includes(id));
        if (rolesFinales.length > 0) {
          alcanceEfectivo = await validarCompatibilidadCargoRolYAlcance(
            cliente,
            cargoEfectivo,
            rolesFinales,
            datos.alcance,
            actor,
          );
        }
      }

      if (rolesQuitar.length) {
        await cliente.query(
          `UPDATE sigd_org.usuario_rol
              SET vigente_hasta = GREATEST(now(), vigente_desde + interval '1 microsecond')
            WHERE id_usuario = $1 AND rol_id = ANY($2::uuid[])
              AND vigente_desde <= now() AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
          [usuarioId, rolesQuitar],
        );
      }
      if (rolesAgregar.length) {
        await cliente.query(
          `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, alcance)
           SELECT $1, nuevo_rol, $3, $4 FROM unnest($2::uuid[]) AS nuevo_rol WHERE NOT EXISTS (
             SELECT 1 FROM sigd_org.usuario_rol actual WHERE actual.id_usuario = $1 AND actual.rol_id = nuevo_rol
             AND actual.vigente_desde <= now() AND (actual.vigente_hasta IS NULL OR actual.vigente_hasta > now()))`,
          [usuarioId, rolesAgregar, areaEfectiva ?? null, alcanceEfectivo ?? 'AREA'],
        );
      }
      if (datos.alcance !== undefined || datos.areaId !== undefined || alcanceEfectivo !== undefined) {
        await cliente.query(
          `UPDATE sigd_org.usuario_rol
              SET area_id = COALESCE($2, area_id),
                  alcance = COALESCE($3, alcance)
            WHERE id_usuario = $1
              AND vigente_desde <= now()
              AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
          [usuarioId, datos.areaId ?? null, alcanceEfectivo ?? null],
        );
      }
      if (rolesAgregar.length || rolesQuitar.length) {
        const vigentes = await cliente.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM sigd_org.usuario_rol WHERE id_usuario = $1 AND vigente_desde <= now()
           AND (vigente_hasta IS NULL OR vigente_hasta > now())`, [usuarioId],
        );
        if ((vigentes.rows[0]?.total ?? 0) < 1) throw new AppError({ status: 422, code: 'USUARIO_SIN_ROLES', message: 'El usuario debe conservar al menos un rol activo.' });
      }
      const cambioPrivilegiosOAreas =
        rolesAgregar.length > 0 ||
        rolesQuitar.length > 0 ||
        datos.areaId !== undefined ||
        datos.cargoId !== undefined ||
        datos.alcance !== undefined;
      if (
        datos.estado === 'INACTIVO' ||
        datos.estado === 'BLOQUEADO' ||
        (cambioPrivilegiosOAreas && actor.idUsuario !== usuarioId)
      ) {
        await cliente.query(
          `UPDATE sigd_auth.sesion_usuario SET revocado_en = now() WHERE id_usuario = $1 AND revocado_en IS NULL`,
          [usuarioId],
        );
      }
      const accionAuditoria = datos.estado === 'BLOQUEADO'
        ? 'USUARIO_BLOQUEADO'
        : datos.estado === 'INACTIVO'
          ? 'USUARIO_DESACTIVADO'
          : datos.estado === 'ACTIVO' && (cuenta.bloqueado_hasta || cuenta.activo === false)
            ? 'USUARIO_ACTIVADO_O_DESBLOQUEADO'
            : 'USUARIO_ACTUALIZADO';
      await registrarMutacion(cliente, {
        esquema: 'sigd_auth',
        tabla: 'cuenta_usuario',
        operacion: 'UPDATE',
        datos_antes: {
          id_usuario: usuarioId,
          correo: cuenta.correo ?? null,
          activo: cuenta.activo ?? null,
          bloqueado_hasta: cuenta.bloqueado_hasta ?? null,
        },
        datos_despues: {
          evento: 'CORRECTO',
          accion: accionAuditoria,
          id_usuario: usuarioId,
          correo: correoNormalizado ?? cuenta.correo ?? null,
          estado: datos.estado ?? null,
          area_id: areaEfectiva ?? null,
          cargo_id: cargoEfectivo ?? null,
          alcance: alcanceEfectivo ?? null,
          roles_agregar: rolesAgregar,
          roles_quitar: rolesQuitar,
        },
      });
      await cliente.query('COMMIT');
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      if (esDuplicado(error)) throw traducirDuplicado(error);
      throw error;
    } finally { cliente.release(); }
    return obtenerUsuario(pool, usuarioId);
  }

  async function revocarSesionesUsuario(usuarioId: string): Promise<number> {
    const resultado = await pool.query(`UPDATE sigd_auth.sesion_usuario SET revocado_en = now() WHERE id_usuario = $1 AND revocado_en IS NULL`, [usuarioId]);
    return resultado.rowCount ?? 0;
  }

  async function consultarDependenciasEnDb(
    db: Consultable,
    usuarioId: string,
  ): Promise<{
    expedientesPendientes: number;
    encargaturasActivas: number;
    facultadesActivas: number;
    pagosPendientes: number;
  }> {
    try {
      const { rows } = await db.query<{
        expedientes_pendientes: number;
        encargaturas_activas: number;
        facultades_activas: number;
        pagos_pendientes: number;
      }>(
        `SELECT expedientes_pendientes, encargaturas_activas, facultades_activas, pagos_pendientes
           FROM sigd_auth.fn_dependencias_activas_usuario($1)`,
        [usuarioId],
      );
      const fila = rows[0];
      return {
        expedientesPendientes: Number(fila?.expedientes_pendientes ?? 0),
        encargaturasActivas: Number(fila?.encargaturas_activas ?? 0),
        facultadesActivas: Number(fila?.facultades_activas ?? 0),
        pagosPendientes: Number(fila?.pagos_pendientes ?? 0),
      };
    } catch (error) {
      const pgErr = error as { code?: string };
      if (pgErr?.code === '42883') {
        return {
          expedientesPendientes: 0,
          encargaturasActivas: 0,
          facultadesActivas: 0,
          pagosPendientes: 0,
        };
      }
      throw error;
    }
  }

  async function obtenerDependenciasUsuario(usuarioId: string): Promise<DependenciasUsuarioEliminacion> {
    const existe = await pool.query<{ id_usuario: string; eliminado_en: Date | string | null }>(
      'SELECT id_usuario, eliminado_en FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1',
      [usuarioId],
    );
    const cuenta = existe.rows[0];
    if (!cuenta) {
      throw new NotFoundError({ message: 'El usuario indicado no existe.' });
    }
    if (cuenta.eliminado_en) {
      throw new ConflictError({
        code: 'USUARIO_ELIMINADO',
        message: 'La cuenta del usuario ya fue eliminada de forma lógica.',
      });
    }

    const deps = await consultarDependenciasEnDb(pool, usuarioId);
    const candidatos = await pool.query<{
      id: string;
      nombre: string;
      correo: string;
      area: string | null;
      rol: string | null;
    }>(
      `SELECT DISTINCT ON (cu.id_usuario)
              cu.id_usuario AS id,
              COALESCE(NULLIF(pn.nombre_completo, ''), pj.razon_social, cu.usuario) AS nombre,
              cu.correo,
              a.nombre AS area,
              r.nombre AS rol
         FROM sigd_auth.cuenta_usuario cu
         JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
         LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
         LEFT JOIN sigd_auth.persona_juridica pj ON pj.id_persona = cu.id_persona
         LEFT JOIN LATERAL (
           SELECT asignacion.area_id
             FROM sigd_org.asignacion_personal asignacion
            WHERE asignacion.id_usuario = cu.id_usuario
              AND asignacion.vigente_desde <= now()
              AND (asignacion.vigente_hasta IS NULL OR asignacion.vigente_hasta > now())
            ORDER BY asignacion.vigente_desde DESC
            LIMIT 1
         ) ap ON TRUE
         LEFT JOIN sigd_org.area a ON a.area_id = ap.area_id
         JOIN sigd_org.usuario_rol ur
           ON ur.id_usuario = cu.id_usuario
          AND ur.vigente_desde <= now()
          AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
         JOIN sigd_org.rol_sistema r
           ON r.rol_id = ur.rol_id
          AND r.vigente = TRUE
          AND COALESCE(r.es_interno, TRUE) = TRUE
        WHERE cu.id_usuario <> $1
          AND cu.activo = TRUE
          AND cu.eliminado_en IS NULL
          AND (cu.bloqueado_hasta IS NULL OR cu.bloqueado_hasta <= now())
        ORDER BY cu.id_usuario, nombre ASC`,
      [usuarioId],
    );

    const requiereReasignacion =
      deps.expedientesPendientes > 0 ||
      deps.encargaturasActivas > 0 ||
      deps.facultadesActivas > 0;

    return {
      usuarioId,
      ...deps,
      requiereReasignacion,
      candidatosReasignacion: candidatos.rows,
    };
  }

  async function eliminarUsuario(
    usuarioId: string,
    datos: EliminarUsuarioAdminDTO,
    actor: ActorAdminUsuarios = { esSuperAdmin: true },
  ): Promise<ResultadoEliminacionUsuario> {
    const parsed = eliminarUsuarioAdminSchema.parse(datos);
    if (actor.idUsuario && actor.idUsuario === usuarioId) {
      throw new AppError({
        status: 403,
        code: 'AUTO_ELIMINACION_PROHIBIDA',
        message: 'Un administrador no puede eliminar su propia cuenta.',
      });
    }

    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      if (actor.idUsuario) {
        await aplicarContextoRls(cliente, {
          idUsuario: actor.idUsuario,
          rolActivo: actor.esSuperAdmin ? 'SUPER_ADMIN' : (actor.roles?.[0] ?? ''),
          alcance: actor.esSuperAdmin ? 'GLOBAL' : 'AREA',
        });
      }

      const existente = await cliente.query<{
        id_usuario: string;
        id_persona: string;
        correo: string;
        activo: boolean;
        bloqueado_hasta: Date | string | null;
        eliminado_en: Date | string | null;
      }>(
        `SELECT id_usuario, id_persona, correo, activo, bloqueado_hasta, eliminado_en
           FROM sigd_auth.cuenta_usuario
          WHERE id_usuario = $1
          FOR UPDATE`,
        [usuarioId],
      );
      const cuenta = existente.rows[0];
      if (!cuenta) {
        throw new NotFoundError({ message: 'El usuario indicado no existe.' });
      }
      if (cuenta.eliminado_en) {
        throw new ConflictError({
          code: 'USUARIO_ELIMINADO',
          message: 'La cuenta del usuario ya fue eliminada de forma lógica.',
        });
      }

      const { rows: rolesTargetRows } = await cliente.query<{ codigo: string }>(
        `SELECT DISTINCT r.codigo
           FROM sigd_org.usuario_rol ur
           JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
          WHERE ur.id_usuario = $1
            AND r.vigente = TRUE
            AND ur.vigente_desde <= now()
            AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
        [usuarioId],
      );
      const codigosTarget = rolesTargetRows.map((r) => r.codigo);
      const targetTienePrivilegioSuperior = codigosTarget.some((codigo) =>
        codigo === 'ADMINISTRADOR' || codigo === 'ADMIN_PLATAFORMA' || codigo === 'DIRECTOR',
      );
      if (targetTienePrivilegioSuperior && !actor.esSuperAdmin) {
        throw new AppError({
          status: 403,
          code: 'JERARQUIA_INSUFICIENTE',
          message: 'No tiene autorización para eliminar cuentas con privilegios directivos o administrativos superiores.',
        });
      }

      if (codigosTarget.includes('ADMINISTRADOR')) {
        await asegurarOtroSuperAdminActivo(cliente, usuarioId);
      }

      const deps = await consultarDependenciasEnDb(cliente, usuarioId);
      const requiereReasignacion =
        deps.expedientesPendientes > 0 ||
        deps.encargaturasActivas > 0 ||
        deps.facultadesActivas > 0;

      if (requiereReasignacion && !parsed.reasignarAId) {
        throw new ConflictError({
          code: 'DEPENDENCIAS_PENDIENTES',
          message: 'El usuario mantiene expedientes pendientes o encargaturas/facultades vigentes. Debe seleccionar un responsable de reasignación antes de completar la eliminación.',
        });
      }

      if (parsed.reasignarAId) {
        if (parsed.reasignarAId === usuarioId) {
          throw new ValidationError({
            message: 'No puede reasignar responsabilidades al mismo usuario que se está eliminando.',
            invalidParams: [{ name: 'reasignarAId', reason: 'Seleccione un usuario activo distinto.' }],
          });
        }
        const destino = await cliente.query<{ id_usuario: string }>(
          `SELECT id_usuario
             FROM sigd_auth.cuenta_usuario
            WHERE id_usuario = $1
              AND activo = TRUE
              AND eliminado_en IS NULL
              AND (bloqueado_hasta IS NULL OR bloqueado_hasta <= now())
            FOR UPDATE`,
          [parsed.reasignarAId],
        );
        if (!destino.rows[0]) {
          throw new AppError({
            status: 422,
            code: 'DESTINATARIO_REASIGNACION_INVALIDO',
            message: 'El usuario seleccionado para reasignación no existe o no se encuentra activo.',
          });
        }

        await cliente.query(
          `UPDATE sigd_org.encargatura_despacho e
              SET usuario_id = $2
            WHERE e.usuario_id = $1
              AND e.vigente = TRUE
              AND (e.fin IS NULL OR e.fin > now())
              AND NOT EXISTS (
                SELECT 1
                  FROM sigd_org.encargatura_despacho dup
                 WHERE dup.usuario_id = $2
                   AND dup.cargo_id = e.cargo_id
                   AND dup.vigente = TRUE
                   AND (dup.fin IS NULL OR dup.fin > now())
              )`,
          [usuarioId, parsed.reasignarAId],
        );
        await cliente.query(
          `UPDATE sigd_org.encargatura_despacho
              SET vigente = FALSE,
                  fin = COALESCE(fin, now())
            WHERE (usuario_id = $1 OR titular_usuario_id = $1)
              AND vigente = TRUE
              AND (fin IS NULL OR fin > now())`,
          [usuarioId],
        );

        await cliente.query(
          `UPDATE sigd_org.facultad_despacho f
              SET usuario_id = $2
            WHERE f.usuario_id = $1
              AND f.vigente = TRUE
              AND NOT EXISTS (
                SELECT 1
                  FROM sigd_org.facultad_despacho dup
                 WHERE dup.usuario_id = $2
                   AND dup.vigente = TRUE
              )`,
          [usuarioId, parsed.reasignarAId],
        );
        await cliente.query(
          `UPDATE sigd_org.facultad_despacho
              SET vigente = FALSE
            WHERE usuario_id = $1
              AND vigente = TRUE`,
          [usuarioId],
        );
      }

      const bajaRes = await cliente.query<{ eliminado_en: Date | string }>(
        `UPDATE sigd_auth.cuenta_usuario
            SET activo = FALSE,
                bloqueado_hasta = NULL,
                eliminado_en = now(),
                eliminado_por = $2,
                motivo_eliminacion = $3
          WHERE id_usuario = $1
            AND eliminado_en IS NULL
          RETURNING eliminado_en`,
        [usuarioId, actor.idUsuario ?? null, parsed.motivo],
      );
      const eliminadoEnIso = bajaRes.rows[0]?.eliminado_en
        ? new Date(bajaRes.rows[0].eliminado_en).toISOString()
        : new Date().toISOString();

      const sesionesRes = await cliente.query(
        `UPDATE sigd_auth.sesion_usuario
            SET revocado_en = now()
          WHERE id_usuario = $1
            AND revocado_en IS NULL`,
        [usuarioId],
      );

      await cliente.query(
        `UPDATE sigd_org.usuario_rol
            SET vigente_hasta = GREATEST(now(), vigente_desde + interval '1 microsecond')
          WHERE id_usuario = $1
            AND vigente_desde <= now()
            AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
        [usuarioId],
      );
      await cliente.query(
        `UPDATE sigd_org.asignacion_personal
            SET vigente_hasta = GREATEST(now(), vigente_desde + interval '1 microsecond')
          WHERE id_usuario = $1
            AND vigente_desde <= now()
            AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
        [usuarioId],
      );

      await registrarMutacion(cliente, {
        esquema: 'sigd_auth',
        tabla: 'cuenta_usuario',
        operacion: 'UPDATE',
        datos_antes: {
          id_usuario: usuarioId,
          correo: cuenta.correo,
          activo: cuenta.activo,
          bloqueado_hasta: cuenta.bloqueado_hasta,
          roles: codigosTarget,
        },
        datos_despues: {
          evento: 'CORRECTO',
          accion: 'USUARIO_ELIMINADO_LOGICO',
          id_usuario: usuarioId,
          activo: false,
          eliminado_en: eliminadoEnIso,
          eliminado_por: actor.idUsuario ?? null,
          motivo_eliminacion: parsed.motivo,
          reasignado_a_id: parsed.reasignarAId ?? null,
          dependencias: deps,
          sesiones_revocadas: sesionesRes.rowCount ?? 0,
        },
      });

      await cliente.query('COMMIT');
      return {
        usuarioId,
        eliminado: true,
        eliminadoEn: eliminadoEnIso,
        eliminadoPor: actor.idUsuario ?? null,
        motivo: parsed.motivo,
        reasignadoAId: parsed.reasignarAId ?? null,
        sesionesRevocadas: sesionesRes.rowCount ?? 0,
      };
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  return {
    obtenerCatalogosInstitucionales,
    listarUsuarios,
    crearUsuario,
    actualizarUsuario,
    revocarSesionesUsuario,
    obtenerDependenciasUsuario,
    eliminarUsuario,
  };
}
export type UsuariosAdminService = ReturnType<typeof crearUsuariosAdminService>;
