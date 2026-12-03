import { ForbiddenError, NotFoundError } from '../../shared/domain/errors/index.js';
import { ESTADOS_POR_PESTANA, type ActorRutaDoc, type ContadoresRutaDoc, type FiltrosRutaDoc, type ResultadoBandeja } from './rutadoc.types.js';
import { codificarCursor, decodificarCursor } from './rutadoc.cursor.js';
import type { RepositorioRutaDoc } from './rutadoc.repository.js';

export class ServicioRutaDoc {
  constructor(private readonly repositorio: RepositorioRutaDoc) {}

  async listar(filtros: FiltrosRutaDoc, actor: ActorRutaDoc): Promise<ResultadoBandeja> {
    if (!actor.permisos?.includes('EXPEDIENTE_LEER')) throw new ForbiddenError();
    const alcance = actor.alcance ?? 'AREA';
    if (actor.roles.includes('TESORERO') && actor.unidadOrganicaCodigo !== 'TESORERIA') {
      throw new ForbiddenError({ detail: 'El perfil de Tesorería requiere una asignación vigente al área de Tesorería.' });
    }
    if (alcance === 'AREA' && !actor.unidadOrganicaId) throw new ForbiddenError();
    if (alcance === 'SUBAREAS' && !actor.unidadOrganicaPath) throw new ForbiddenError();

    if (alcance === 'AREA' && filtros.areaId && filtros.areaId !== actor.unidadOrganicaId) {
      throw new ForbiddenError({ detail: 'El área solicitada está fuera del alcance de su perfil activo.' });
    }
    if (alcance === 'SUBAREAS' && filtros.areaId &&
        !await this.repositorio.areaDentroDeAlcance(filtros.areaId, actor.unidadOrganicaPath!)) {
      throw new ForbiddenError({ detail: 'El área solicitada está fuera del alcance de su perfil activo.' });
    }
    const filtrosAutorizados: FiltrosRutaDoc = {
      ...filtros,
      ...(alcance === 'AREA' ? { areaId: actor.unidadOrganicaId! } : {}),
      alcanceActor: alcance,
      areaActorId: actor.unidadOrganicaId,
      areaActorPath: actor.unidadOrganicaPath,
    };
    const posicion = filtros.cursor ? decodificarCursor(filtros.cursor, filtrosAutorizados) : null;
    const resultado = await this.repositorio.listar(filtrosAutorizados, ESTADOS_POR_PESTANA[filtros.pestana], posicion);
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
      }, filtrosAutorizados) : null,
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
