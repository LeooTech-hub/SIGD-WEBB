import type { Pool, QueryResultRow } from 'pg';

import { registrarMutacion } from '../../audit/bitacora-auditoria.repository.js';
import { AppError, ConflictError, DomainError, NotFoundError } from '../../shared/domain/errors/index.js';

export interface AreaOrganica extends QueryResultRow {
  id: string;
  codigo: string;
  nombre: string;
  padreId: string | null;
  path: string;
  nivel: number;
  vigente: boolean;
}

export interface AreaOrganicaAnidada extends AreaOrganica {
  children: AreaOrganicaAnidada[];
}

export interface CrearUnidadDTO { codigo: string; nombre: string; padreId: string | null }
export interface ActualizarUnidadDTO { nombre?: string; padreId?: string | null; vigente?: boolean }

const PROYECCION = `area_id AS id, codigo, nombre, area_padre_id AS "padreId",
  path::text AS path, nivel, vigente`;

function traducirError(error: unknown): never {
  const postgres = error as { code?: string; constraint?: string };
  if (postgres.code === '23505') {
    const porNombre = String(postgres.constraint ?? '').includes('nombre');
    throw new ConflictError({
      message: porNombre
        ? 'Ya existe un área activa con el mismo nombre.'
        : 'Ya existe un área con el mismo código.',
    });
  }
  if (postgres.code === '23503') {
    throw new DomainError({ code: 'AREA_PADRE_INVALIDA', message: 'El área padre indicada no existe.' });
  }
  throw error;
}

export interface OrganigramaServiceOpciones {
  onMutacion?: () => void;
}

export class OrganigramaService {
  constructor(
    private readonly pool: Pool,
    private readonly opciones: OrganigramaServiceOpciones = {},
  ) {}

  async obtenerOrganigrama(): Promise<AreaOrganicaAnidada[]> {
    const { rows } = await this.pool.query<AreaOrganica>(
      `SELECT ${PROYECCION} FROM sigd_org.area ORDER BY path ASC`,
    );
    const mapa = new Map<string, AreaOrganicaAnidada>();
    const raices: AreaOrganicaAnidada[] = [];
    for (const area of rows) mapa.set(area.id, { ...area, children: [] });
    for (const area of rows) {
      const nodo = mapa.get(area.id)!;
      const padre = area.padreId ? mapa.get(area.padreId) : undefined;
      if (padre) padre.children.push(nodo);
      else raices.push(nodo);
    }
    return raices;
  }

  async crearUnidad(dto: CrearUnidadDTO): Promise<AreaOrganica> {
    const codigo = dto.codigo.trim().toUpperCase();
    const nombre = dto.nombre.trim();
    if (typeof this.pool.connect !== 'function') {
      try {
        const { rows } = await this.pool.query<AreaOrganica>(
          `INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path)
           VALUES ($1, $2, $3, 'temporal'::ltree)
           RETURNING ${PROYECCION}`,
          [codigo, nombre, dto.padreId],
        );
        this.opciones.onMutacion?.();
        return rows[0];
      } catch (error) {
        return traducirError(error);
      }
    }

    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      if (dto.padreId) {
        const padre = await cliente.query<{ vigente: boolean }>(
          'SELECT vigente FROM sigd_org.area WHERE area_id = $1',
          [dto.padreId],
        );
        if (!padre.rows[0]) {
          throw new DomainError({ code: 'AREA_PADRE_INVALIDA', message: 'El área padre indicada no existe.' });
        }
        if (!padre.rows[0].vigente) {
          throw new AppError({ status: 422, code: 'AREA_PADRE_INACTIVA', message: 'No se puede crear una subunidad bajo un área inactiva.' });
        }
      }
      const { rows } = await cliente.query<AreaOrganica>(
        `INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, path)
         VALUES ($1, $2, $3, 'temporal'::ltree)
         RETURNING ${PROYECCION}`,
        [codigo, nombre, dto.padreId],
      );
      const creada = rows[0];
      await cliente.query(
        `INSERT INTO sigd_org.area_cargo (area_id, cargo_id, es_titular, vigente)
         SELECT $1, cargo_id, FALSE, TRUE
           FROM sigd_org.cargo
          WHERE codigo = 'ESPECIALISTA' AND vigente = TRUE
         ON CONFLICT (area_id, cargo_id) DO NOTHING`,
        [creada.id],
      );
      await registrarMutacion(cliente, {
        esquema: 'sigd_org',
        tabla: 'area',
        operacion: 'INSERT',
        datos_antes: null,
        datos_despues: { evento: 'CORRECTO', ...creada },
      });
      await cliente.query('COMMIT');
      this.opciones.onMutacion?.();
      return creada;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      return traducirError(error);
    } finally {
      cliente.release();
    }
  }

  async actualizarUnidad(id: string, dto: ActualizarUnidadDTO): Promise<AreaOrganica> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const actual = await cliente.query<{ path: string }>(
        'SELECT path::text AS path FROM sigd_org.area WHERE area_id = $1 FOR UPDATE', [id],
      );
      if (!actual.rows[0]) throw new NotFoundError({ message: 'El área indicada no existe.' });
      if (dto.padreId === id) {
        throw new DomainError({ code: 'JERARQUIA_CICLO_INVALIDO', message: 'Un área no puede depender de sí misma.' });
      }
      if (dto.padreId) {
        const ciclo = await cliente.query(
          'SELECT 1 FROM sigd_org.area WHERE area_id = $1 AND path <@ $2::ltree',
          [dto.padreId, actual.rows[0].path],
        );
        if (ciclo.rowCount) {
          throw new DomainError({
            code: 'JERARQUIA_CICLO_INVALIDO',
            message: 'Un área no puede depender de uno de sus descendientes.',
          });
        }
        const padre = await cliente.query<{ vigente: boolean }>(
          'SELECT vigente FROM sigd_org.area WHERE area_id = $1',
          [dto.padreId],
        );
        if (!padre.rows[0]) {
          throw new DomainError({ code: 'AREA_PADRE_INVALIDA', message: 'El área padre indicada no existe.' });
        }
        if (!padre.rows[0].vigente) {
          throw new AppError({ status: 422, code: 'AREA_PADRE_INACTIVA', message: 'El área padre seleccionada está inactiva.' });
        }
      }

      if (dto.vigente === false) {
        const hijos = await cliente.query<{ total: number }>(
          'SELECT COUNT(*)::int AS total FROM sigd_org.area WHERE area_padre_id = $1 AND vigente = TRUE',
          [id],
        );
        if ((hijos.rows[0]?.total ?? 0) > 0) {
          throw new ConflictError({
            code: 'AREA_CON_SUBUNIDADES_ACTIVAS',
            message: 'No se puede inactivar un área con subunidades activas.',
          });
        }
        const personal = await cliente.query<{ total: number }>(
          `SELECT COUNT(*)::int AS total FROM sigd_org.asignacion_personal
            WHERE area_id = $1 AND vigente_desde <= now() AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
          [id],
        );
        if ((personal.rows[0]?.total ?? 0) > 0) {
          throw new ConflictError({
            code: 'AREA_CON_PERSONAL_ACTIVO',
            message: 'No se puede inactivar un área con personal asignado activo.',
          });
        }
      }

      const valores: unknown[] = [];
      const cambios: string[] = [];
      const agregar = (valor: unknown): string => { valores.push(valor); return `$${valores.length}`; };
      if (dto.nombre !== undefined) cambios.push(`nombre = ${agregar(dto.nombre.trim())}`);
      if (dto.padreId !== undefined) cambios.push(`area_padre_id = ${agregar(dto.padreId)}`);
      if (dto.vigente !== undefined) cambios.push(`vigente = ${agregar(dto.vigente)}`);
      if (!cambios.length) {
        throw new DomainError({ code: 'DATOS_REQUERIDOS', message: 'No hay cambios para guardar.' });
      }

      valores.push(id);
      const actualizado = await cliente.query<AreaOrganica>(
        `UPDATE sigd_org.area SET ${cambios.join(', ')} WHERE area_id = $${valores.length}
         RETURNING ${PROYECCION}`,
        valores,
      );
      const area = actualizado.rows[0];
      if (!area) throw new NotFoundError({ message: 'El área indicada no existe.' });
      if (dto.padreId !== undefined && area.path !== actual.rows[0].path) {
        await cliente.query(
          `UPDATE sigd_org.area
           SET path = $2::ltree || subpath(path, nlevel($1::ltree)),
               nivel = (nlevel($2::ltree || subpath(path, nlevel($1::ltree))) / 2)::smallint
           WHERE path <@ $1::ltree AND area_id <> $3`,
          [actual.rows[0].path, area.path, id],
        );
      }
      await registrarMutacion(cliente, {
        esquema: 'sigd_org',
        tabla: 'area',
        operacion: 'UPDATE',
        datos_antes: { id, path: actual.rows[0].path },
        datos_despues: { evento: 'CORRECTO', ...area },
      });
      await cliente.query('COMMIT');
      this.opciones.onMutacion?.();
      return area;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      return traducirError(error);
    } finally {
      cliente.release();
    }
  }
}
