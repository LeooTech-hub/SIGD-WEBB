import { ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import {
  ESTADOS_POR_PESTANA,
  type ActorRutaDoc,
  type AlcanceFiltroRutaDoc,
  type ContadoresRutaDoc,
  type FiltrosRutaDoc,
  type ResultadoBandeja,
} from './rutadoc.types.js';
import { codificarCursor, decodificarCursor } from './rutadoc.cursor.js';
import type { RepositorioRutaDoc } from './rutadoc.repository.js';

const ROLES_BANDEJA = new Set([
  'DOCENTE',
  'DIRECTOR',
  'MESA_PARTES',
  'SUPER_ADMIN',
  'TESORERO',
  'ASISTENTE_OPERATIVO',
  'CAJERO_TESORERIA',
  'ADMIN_PLATAFORMA',
]);

const CONTADORES_VACIOS: ContadoresRutaDoc = {
  PENDIENTES: 0,
  EN_TRAMITE: 0,
  DERIVADOS: 0,
  POR_FIRMAR: 0,
  ATENDIDOS: 0,
  ARCHIVADOS: 0,
};

function resolverAlcanceFiltro(actor: ActorRutaDoc): AlcanceFiltroRutaDoc | undefined {
  if (actor.alcance === undefined && actor.permisos === undefined) {
    return undefined;
  }
  if (actor.alcance === 'GLOBAL' || (actor.alcance === undefined && actor.roles.includes('SUPER_ADMIN'))) {
    return { tipo: 'GLOBAL' };
  }
  if (actor.alcance === 'SUBAREAS') {
    if (actor.areaPath) return { tipo: 'SUBAREAS', areaPath: actor.areaPath };
    if (actor.unidadOrganicaId) return { tipo: 'AREA', areaId: actor.unidadOrganicaId };
    return { tipo: 'NINGUNO' };
  }
  if (actor.alcance === 'PERSONAL') {
    return actor.personaId ? { tipo: 'PERSONAL', personaId: actor.personaId } : { tipo: 'NINGUNO' };
  }
  if (actor.unidadOrganicaId) {
    return { tipo: 'AREA', areaId: actor.unidadOrganicaId };
  }
  return actor.alcance === undefined ? { tipo: 'GLOBAL' } : { tipo: 'NINGUNO' };
}

export class ServicioRutaDoc {
  constructor(private readonly repositorio: RepositorioRutaDoc) {}

  async listar(filtros: FiltrosRutaDoc, actor: ActorRutaDoc): Promise<ResultadoBandeja> {
    const autorizado = Array.isArray(actor.permisos)
      ? actor.roles.includes('SUPER_ADMIN') || actor.permisos.includes('EXPEDIENTE_LEER')
      : actor.roles.some((rol) => ROLES_BANDEJA.has(rol));
    if (!autorizado) throw new ForbiddenError();

    const posicion = filtros.cursor ? decodificarCursor(filtros.cursor, filtros) : null;
    const alcanceFiltro = resolverAlcanceFiltro(actor);
    if (alcanceFiltro?.tipo === 'NINGUNO') {
      return { elementos: [], siguienteCursor: null, tieneMas: false, contadores: { ...CONTADORES_VACIOS } };
    }

    const resultado = alcanceFiltro
      ? await this.repositorio.listar(filtros, ESTADOS_POR_PESTANA[filtros.pestana], posicion, alcanceFiltro)
      : await this.repositorio.listar(filtros, ESTADOS_POR_PESTANA[filtros.pestana], posicion);
    const tieneMas = resultado.elementos.length > filtros.limite;
    const elementos = resultado.elementos.slice(0, filtros.limite);
    const ultimo = elementos.at(-1);
    const contadores = resultado.porPestana ?? Object.fromEntries(Object.entries(ESTADOS_POR_PESTANA).map(
      ([pestana, estados]) => [pestana, estados.reduce(
        (total, estado) => total + (resultado.porEstado[estado] ?? 0), 0)],
    )) as ContadoresRutaDoc;
    return {
      elementos,
      siguienteCursor: tieneMas && ultimo ? codificarCursor({
        fechaRadicacion: ultimo.fechaRadicacion,
        idExpediente: ultimo.idExpediente,
      }, filtros) : null,
      tieneMas,
      contadores,
    };
  }

  async obtener(idExpediente: string, actor: ActorRutaDoc) {
    if (!actor.puedeVerExpediente || !await actor.puedeVerExpediente(idExpediente)) {
      throw new ForbiddenError();
    }
    const expediente = await this.repositorio.obtener(idExpediente);
    if (!expediente) throw new NotFoundError({ detail: 'El expediente no existe.' });
    return expediente;
  }
}
