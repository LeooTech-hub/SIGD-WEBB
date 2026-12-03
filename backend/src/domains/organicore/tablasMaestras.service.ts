import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';

import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../shared/domain/errors/index.js';
import { getRequestContext } from '../../shared/request-context/request-context.js';
import { CacheMemoria } from './calendario.service.js';

export const TTL_TABLAS_MAESTRAS_MS = 24 * 60 * 60 * 1000;
export const TTL_TABLAS_MAESTRAS_SEGUNDOS = TTL_TABLAS_MAESTRAS_MS / 1000;
export const CACHE_CONTROL_TABLAS_MAESTRAS = 'private, no-cache';
export const CLAVE_CACHE_MAESTRAS_ACTIVOS = 'organicore:tablas-maestras:v2:activos';
export const CLAVE_CACHE_MAESTRAS_TODOS = 'organicore:tablas-maestras:v2:todos';

export const CLAVES_CATALOGO = ['areas', 'cargos', 'roles', 'tipos_documentales'] as const;
export type ClaveCatalogo = (typeof CLAVES_CATALOGO)[number];

export interface ItemCatalogo extends QueryResultRow {
  id: string;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  vigente: boolean;
  extra: Record<string, unknown>;
}

export interface CatalogoMaestro {
  clave: ClaveCatalogo;
  descripcion: string;
  total: number;
  items: ItemCatalogo[];
}

export interface TablasMaestras {
  generado_en: string;
  solo_activos: boolean;
  ttl_segundos: number;
  total_catalogos: number;
  catalogos_disponibles: number;
  catalogos: CatalogoMaestro[];
}

export interface GuardarItemCatalogo {
  codigo: string;
  nombre: string;
  descripcion?: string | null;
  padreId?: string | null;
  extension?: string;
  mimeType?: string;
  tamanoMaximoMb?: number;
  exigeFirma?: boolean;
}

const REGEX_CODIGO_AREA = /^[A-Za-z0-9._]{1,30}$/;

function validarCodigoArea(codigo: string): void {
  if (!REGEX_CODIGO_AREA.test(codigo)) {
    throw new ValidationError({
      invalidParams: [{
        name: 'codigo',
        reason: 'El código de área debe tener entre 1 y 30 caracteres alfanuméricos, punto o guion bajo (sin guiones).',
      }],
    });
  }
}

interface DefinicionCatalogo {
  clave: ClaveCatalogo;
  descripcion: string;
  seleccionar: string;
  insertar: string;
  actualizar: string;
}

const CATALOGOS: Record<ClaveCatalogo, DefinicionCatalogo> = {
  areas: {
    clave: 'areas',
    descripcion: 'Áreas del organigrama institucional.',
    seleccionar: `SELECT area_id AS id, codigo, nombre, NULL::text AS descripcion, vigente,
      jsonb_build_object('padreId', area_padre_id, 'path', path::text, 'nivel', nivel) AS extra
      FROM sigd_org.area WHERE ($1 = FALSE OR vigente = TRUE) ORDER BY path`,
    insertar: `INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path)
      VALUES ($1, $2, $3, 'temporal'::ltree)`,
    actualizar: `UPDATE sigd_org.area SET codigo = $2, nombre = $3, area_padre_id = $4 WHERE area_id = $1`,
  },
  cargos: {
    clave: 'cargos',
    descripcion: 'Cargos institucionales.',
    seleccionar: `SELECT cargo_id AS id, codigo, nombre, descripcion, vigente, '{}'::jsonb AS extra
      FROM sigd_org.cargo WHERE ($1 = FALSE OR vigente = TRUE) ORDER BY nombre`,
    insertar: 'INSERT INTO sigd_org.cargo (codigo, nombre, descripcion) VALUES ($1, $2, $3)',
    actualizar: 'UPDATE sigd_org.cargo SET codigo = $2, nombre = $3, descripcion = $4 WHERE cargo_id = $1',
  },
  roles: {
    clave: 'roles',
    descripcion: 'Roles canónicos del sistema.',
    seleccionar: `SELECT rol_id AS id, codigo, nombre, descripcion, vigente, '{}'::jsonb AS extra
      FROM sigd_org.rol_sistema WHERE ($1 = FALSE OR vigente = TRUE) ORDER BY nombre`,
    insertar: 'INSERT INTO sigd_org.rol_sistema (codigo, nombre, descripcion) VALUES ($1, $2, $3)',
    actualizar: 'UPDATE sigd_org.rol_sistema SET codigo = $2, nombre = $3, descripcion = $4 WHERE rol_id = $1',
  },
  tipos_documentales: {
    clave: 'tipos_documentales',
    descripcion: 'Tipos documentales oficiales.',
    seleccionar: `SELECT tipo_documental_id AS id, codigo, nombre, NULL::text AS descripcion, vigente,
      jsonb_build_object('extension', extension, 'mimeType', mime_type,
        'tamanoMaximoMb', tamano_maximo_mb, 'exigeFirma', exige_firma) AS extra
      FROM sigd_doc.tipo_documento WHERE ($1 = FALSE OR vigente = TRUE) ORDER BY nombre`,
    insertar: `INSERT INTO sigd_doc.tipo_documento (codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma)
      VALUES ($1, $2, COALESCE($3, 'pdf'), COALESCE($4, 'application/pdf'), COALESCE($5, 25), COALESCE($6, FALSE))`,
    actualizar: `UPDATE sigd_doc.tipo_documento
      SET codigo = $2, nombre = $3,
          extension = COALESCE($4, extension),
          mime_type = COALESCE($5, mime_type),
          tamano_maximo_mb = COALESCE($6, tamano_maximo_mb),
          exige_firma = COALESCE($7, exige_firma)
      WHERE tipo_documental_id = $1`,
  },
};

function idColumn(clave: ClaveCatalogo): string {
  return { areas: 'area_id', cargos: 'cargo_id', roles: 'rol_id', tipos_documentales: 'tipo_documental_id' }[clave];
}

function tableName(clave: ClaveCatalogo): string {
  return { areas: 'sigd_org.area', cargos: 'sigd_org.cargo', roles: 'sigd_org.rol_sistema', tipos_documentales: 'sigd_doc.tipo_documento' }[clave];
}

function traducirError(error: unknown): never {
  const postgres = error as { code?: string; constraint?: string };
  if (postgres.code === '23505') {
    const porNombre = String(postgres.constraint ?? '').includes('nombre');
    throw new ConflictError({
      code: 'CODIGO_MAESTRO_DUPLICADO',
      message: porNombre
        ? 'Ya existe un registro activo con el mismo nombre en esta tabla maestra.'
        : 'El código ya existe en esta tabla maestra.',
    });
  }
  if (postgres.code === '23503') {
    throw new AppError({ status: 422, code: 'REFERENCIA_MAESTRA_INVALIDA', message: 'La referencia seleccionada no existe.' });
  }
  throw error;
}

export interface TablasMaestrasServiceOpciones {
  cache?: CacheMemoria<TablasMaestras>;
  ttlMs?: number;
  ahora?: () => string;
}

export class TablasMaestrasService {
  private readonly cache: CacheMemoria<TablasMaestras>;
  private readonly ahora: () => string;

  constructor(private readonly pool: Pool, opciones: TablasMaestrasServiceOpciones = {}) {
    this.cache = opciones.cache ?? new CacheMemoria<TablasMaestras>(opciones.ttlMs ?? TTL_TABLAS_MAESTRAS_MS);
    this.ahora = opciones.ahora ?? (() => new Date().toISOString());
  }

  public async listarMaestras(soloActivos = true, forzarRecarga = false): Promise<TablasMaestras> {
    const claveCache = soloActivos ? CLAVE_CACHE_MAESTRAS_ACTIVOS : CLAVE_CACHE_MAESTRAS_TODOS;
    if (forzarRecarga) this.cache.invalidar(claveCache);
    return this.cache.obtenerOCargar(claveCache, async () => {
      const catalogos = await Promise.all(Object.values(CATALOGOS).map(async (definicion) => {
        const resultado = await this.pool.query<ItemCatalogo>(definicion.seleccionar, [soloActivos]);
        return {
          clave: definicion.clave,
          descripcion: definicion.descripcion,
          total: resultado.rowCount ?? resultado.rows.length,
          items: resultado.rows,
        };
      }));
      return {
        generado_en: this.ahora(),
        solo_activos: soloActivos,
        ttl_segundos: TTL_TABLAS_MAESTRAS_SEGUNDOS,
        total_catalogos: catalogos.length,
        catalogos_disponibles: catalogos.length,
        catalogos,
      };
    });
  }

  public async crear(clave: ClaveCatalogo, datos: GuardarItemCatalogo): Promise<void> {
    try {
      const codigo = datos.codigo.trim().toUpperCase();
      const nombre = datos.nombre.trim();
      if (clave === 'areas') validarCodigoArea(codigo);
      const base = [codigo, nombre];
      const valores = clave === 'areas'
        ? [...base, datos.padreId ?? null]
        : clave === 'tipos_documentales'
          ? [
              ...base,
              datos.extension?.trim().toLowerCase() ?? null,
              datos.mimeType?.trim() ?? null,
              datos.tamanoMaximoMb ?? null,
              datos.exigeFirma ?? null,
            ]
          : [...base, datos.descripcion?.trim() || null];

      if (clave === 'areas' && typeof this.pool.connect === 'function') {
        await this.ejecutarEnTransaccion(async (cliente) => {
          if (datos.padreId) {
            await this.verificarPadreAreaVigente(cliente, datos.padreId);
          }
          const creada = await cliente.query<{ id: string }>(
            `${CATALOGOS.areas.insertar} RETURNING area_id AS id`,
            valores,
          );
          if (creada.rows[0]?.id) {
            await cliente.query(
              `INSERT INTO sigd_org.area_cargo (area_id, cargo_id, es_titular, vigente)
               SELECT $1, cargo_id, FALSE, TRUE
                 FROM sigd_org.cargo
                WHERE codigo = 'ESPECIALISTA' AND vigente = TRUE
               ON CONFLICT (area_id, cargo_id) DO NOTHING`,
              [creada.rows[0].id],
            );
          }
          await this.registrarAuditoriaTx(cliente, clave, 'INSERT', null, {
            codigo, nombre, padreId: datos.padreId ?? null,
          });
        });
      } else {
        await this.pool.query(CATALOGOS[clave].insertar, valores);
        await this.registrarAuditoria(clave, 'INSERT', null, { codigo, nombre, padreId: datos.padreId ?? null, descripcion: datos.descripcion ?? null });
      }
      this.invalidarCache();
    } catch (error) { traducirError(error); }
  }

  public async actualizar(clave: ClaveCatalogo, id: string, datos: GuardarItemCatalogo): Promise<void> {
    try {
      const codigo = datos.codigo.trim().toUpperCase();
      const nombre = datos.nombre.trim();
      if (clave === 'areas') {
        validarCodigoArea(codigo);
        if (datos.padreId === id) {
          throw new ConflictError({ code: 'JERARQUIA_CICLO_INVALIDO', message: 'Un área no puede depender de sí misma.' });
        }
      }
      const base = [id, codigo, nombre];
      const valores = clave === 'areas'
        ? [...base, datos.padreId ?? null]
        : clave === 'tipos_documentales'
          ? [
              ...base,
              datos.extension?.trim().toLowerCase() ?? null,
              datos.mimeType?.trim() ?? null,
              datos.tamanoMaximoMb ?? null,
              datos.exigeFirma ?? null,
            ]
          : [...base, datos.descripcion?.trim() || null];

      if (typeof this.pool.connect === 'function') {
        await this.ejecutarEnTransaccion(async (cliente) => {
          if (clave === 'roles') {
            const previo = await cliente.query<{ codigo: string }>(
              'SELECT codigo FROM sigd_org.rol_sistema WHERE rol_id = $1 FOR UPDATE',
              [id],
            );
            if (!previo.rows[0]) throw new NotFoundError({ message: 'El registro maestro indicado no existe.' });
            if (previo.rows[0].codigo === 'ADMINISTRADOR' && codigo !== 'ADMINISTRADOR') {
              throw new ConflictError({
                code: 'ROL_PROTEGIDO',
                message: 'No se puede modificar el código del rol principal de Superadministrador.',
              });
            }
          }
          if (clave === 'areas') {
            const actual = await cliente.query<{ path: string }>(
              'SELECT path::text AS path FROM sigd_org.area WHERE area_id = $1 FOR UPDATE',
              [id],
            );
            if (!actual.rows[0]) throw new NotFoundError({ message: 'El registro maestro indicado no existe.' });
            if (datos.padreId) {
              await this.verificarPadreAreaVigente(cliente, datos.padreId);
              const ciclo = await cliente.query(
                'SELECT 1 FROM sigd_org.area WHERE area_id = $1 AND path <@ $2::ltree',
                [datos.padreId, actual.rows[0].path],
              );
              if (ciclo.rowCount) {
                throw new ConflictError({
                  code: 'JERARQUIA_CICLO_INVALIDO',
                  message: 'Un área no puede depender de uno de sus descendientes.',
                });
              }
            }
            const actualizado = await cliente.query<{ path: string }>(
              `UPDATE sigd_org.area SET codigo = $2, nombre = $3, area_padre_id = $4 WHERE area_id = $1 RETURNING path::text AS path`,
              valores,
            );
            const nuevoPath = actualizado.rows[0]?.path;
            if (nuevoPath && nuevoPath !== actual.rows[0].path) {
              await cliente.query(
                `UPDATE sigd_org.area
                    SET path = $2::ltree || subpath(path, nlevel($1::ltree)),
                        nivel = (nlevel($2::ltree || subpath(path, nlevel($1::ltree))) / 2)::smallint
                  WHERE path <@ $1::ltree AND area_id <> $3`,
                [actual.rows[0].path, nuevoPath, id],
              );
            }
          } else {
            const resultado = await cliente.query(CATALOGOS[clave].actualizar, valores);
            if (!resultado.rowCount) throw new NotFoundError({ message: 'El registro maestro indicado no existe.' });
          }
          await this.registrarAuditoriaTx(cliente, clave, 'UPDATE', { id }, {
            id, codigo, nombre, padreId: datos.padreId ?? null, descripcion: datos.descripcion ?? null,
          });
        });
      } else {
        const resultado = await this.pool.query(CATALOGOS[clave].actualizar, valores);
        if (!resultado.rowCount) throw new NotFoundError({ message: 'El registro maestro indicado no existe.' });
        await this.registrarAuditoria(clave, 'UPDATE', { id }, { id, codigo, nombre, padreId: datos.padreId ?? null, descripcion: datos.descripcion ?? null });
      }
      this.invalidarCache();
    } catch (error) { traducirError(error); }
  }

  private async ejecutarEnTransaccion<T>(fn: (cliente: PoolClient) => Promise<T>): Promise<T> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const res = await fn(cliente);
      await cliente.query('COMMIT');
      return res;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      cliente.release();
    }
  }

  private async verificarPadreAreaVigente(cliente: PoolClient, padreId: string): Promise<void> {
    const { rows } = await cliente.query<{ vigente: boolean }>(
      'SELECT vigente FROM sigd_org.area WHERE area_id = $1',
      [padreId],
    );
    if (!rows[0]) {
      throw new AppError({ status: 422, code: 'REFERENCIA_MAESTRA_INVALIDA', message: 'El área padre seleccionada no existe.' });
    }
    if (!rows[0].vigente) {
      throw new AppError({ status: 422, code: 'AREA_PADRE_INACTIVA', message: 'El área padre seleccionada está inactiva.' });
    }
  }

  private async registrarAuditoriaTx(
    cliente: PoolClient,
    clave: ClaveCatalogo,
    operacion: 'INSERT' | 'UPDATE',
    datosAntes: unknown,
    datosDespues: Record<string, unknown>,
  ): Promise<void> {
    const [esquema, tabla] = tableName(clave).split('.');
    await registrarMutacion(cliente, {
      esquema,
      tabla,
      operacion,
      datos_antes: datosAntes,
      datos_despues: { evento: 'CORRECTO', catalogo: clave, ...datosDespues },
    });
  }

  public async cambiarVigencia(clave: ClaveCatalogo, id: string, vigente: boolean): Promise<void> {
    const filtroEnUso: Record<ClaveCatalogo, string> = {
      areas: `(
        EXISTS (SELECT 1 FROM sigd_org.area WHERE area_padre_id = $1 AND vigente = TRUE)
        OR EXISTS (
          SELECT 1 FROM sigd_org.asignacion_personal
           WHERE area_id = $1 AND vigente_desde <= now()
             AND (vigente_hasta IS NULL OR vigente_hasta > now())
        )
      )`,
      cargos: `EXISTS (
        SELECT 1 FROM sigd_org.asignacion_personal
         WHERE cargo_id = $1 AND vigente_desde <= now()
           AND (vigente_hasta IS NULL OR vigente_hasta > now())
      )`,
      roles: `(
        EXISTS (SELECT 1 FROM sigd_org.rol_sistema WHERE rol_id = $1 AND codigo = 'ADMINISTRADOR')
        OR EXISTS (
          SELECT 1 FROM sigd_org.usuario_rol
           WHERE rol_id = $1 AND vigente_desde <= now()
             AND (vigente_hasta IS NULL OR vigente_hasta > now())
        )
      )`,
      tipos_documentales: 'FALSE',
    };
    const sqlVigencia = `WITH objetivo AS (
         SELECT ${idColumn(clave)} AS id FROM ${tableName(clave)} WHERE ${idColumn(clave)} = $1
       ),
       en_uso AS (
         SELECT ${filtroEnUso[clave]} AS activo
       ),
       actualizado AS (
         UPDATE ${tableName(clave)}
            SET vigente = $2
          WHERE ${idColumn(clave)} = $1
            AND ($2 = TRUE OR NOT (SELECT activo FROM en_uso))
         RETURNING ${idColumn(clave)}
       )
       SELECT EXISTS (SELECT 1 FROM objetivo) AS existe,
              (SELECT activo FROM en_uso) AS en_uso,
              EXISTS (SELECT 1 FROM actualizado) AS actualizado`;

    const verificarEstado = (resultado: { rows: Array<{ existe: boolean; en_uso: boolean; actualizado: boolean }>; rowCount: number | null }) => {
      const estado = resultado.rows[0];
      if (estado) {
        if (!estado.existe) throw new NotFoundError({ message: 'El registro maestro indicado no existe.' });
        if (!vigente && estado.en_uso) {
          throw new ConflictError({
            code: 'REGISTRO_CON_RELACIONES_ACTIVAS',
            message: 'No se puede inactivar este registro porque tiene relaciones institucionales activas o está protegido.',
          });
        }
      } else if (!resultado.rowCount) {
        throw new NotFoundError({ message: 'El registro maestro indicado no existe.' });
      }
    };

    if (typeof this.pool.connect === 'function') {
      await this.ejecutarEnTransaccion(async (cliente) => {
        const resultado = await cliente.query<{ existe: boolean; en_uso: boolean; actualizado: boolean }>(
          sqlVigencia,
          [id, vigente],
        );
        verificarEstado(resultado);
        await this.registrarAuditoriaTx(cliente, clave, 'UPDATE', { id, vigente: !vigente }, { id, vigente });
      });
    } else {
      const resultado = await this.pool.query<{ existe: boolean; en_uso: boolean; actualizado: boolean }>(
        sqlVigencia,
        [id, vigente],
      );
      verificarEstado(resultado);
      await this.registrarAuditoria(clave, 'UPDATE', { id, vigente: !vigente }, { id, vigente });
    }
    this.invalidarCache();
  }

  private async registrarAuditoria(
    clave: ClaveCatalogo,
    operacion: 'INSERT' | 'UPDATE',
    datosAntes: unknown,
    datosDespues: Record<string, unknown>,
  ): Promise<void> {
    if (typeof this.pool.connect !== 'function') return;
    const [esquema, tabla] = tableName(clave).split('.');
    const contexto = getRequestContext();
    await this.pool.query(
      `INSERT INTO sigd_audit.bitacora_auditoria
         (correlation_id, usuario_id, ip_origen, user_agent, esquema, tabla, operacion, datos_antes, datos_despues)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)`,
      [
        contexto?.correlation_id ?? randomUUID(),
        contexto?.usuario_id ?? null,
        contexto?.ip_origen ?? null,
        contexto?.user_agent ?? null,
        esquema,
        tabla,
        operacion,
        JSON.stringify(datosAntes),
        JSON.stringify({ evento: 'CORRECTO', catalogo: clave, ...datosDespues }),
      ],
    );
  }

  public invalidarCache(): void { this.cache.invalidar(); }
}

export function crearTablasMaestrasService(pool: Pool, opciones: TablasMaestrasServiceOpciones = {}): TablasMaestrasService {
  return new TablasMaestrasService(pool, opciones);
}
