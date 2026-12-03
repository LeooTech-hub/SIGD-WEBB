import type { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { construirApp } from '../../../../src/create-app.js';
import type { ActorRutaDoc } from '../../../../src/domains/rutadoc/rutadoc.types.js';

const EXP_ID = '00000000-0000-4000-8000-000000000012';
const AREA_ID = 'a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1';

function buildApp(actor: ActorRutaDoc | null) {
  const pool = {
    query: async () => ({ rows: [], rowCount: 0 }),
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => undefined,
    }),
  } as unknown as Pool;
  return construirApp(pool, { actorProviderRutaDoc: { obtenerActor: () => actor } });
}

describe('Seguridad RBAC/ABAC en actuaciones RutaDoc', () => {
  const estudiante: ActorRutaDoc = {
    id: '00000000-0000-4000-8000-000000000099',
    roles: ['ESTUDIANTE'],
    permisos: [],
    puedeVerExpediente: async () => false,
  };

  it.each([
    [`/api/v1/expedientes/${EXP_ID}/derivar`, { destinos: [{ area_destino_id: AREA_ID }], proveido: 'Derivar' }],
    [`/api/v1/expedientes/${EXP_ID}/movimientos/derivar`, { destinos: [{ area_destino_id: AREA_ID }], proveido: 'Derivar' }],
    [`/api/v1/expedientes/${EXP_ID}/iniciar-calificacion`, { motivo: 'Iniciar la calificación' }],
    [`/api/v1/expedientes/${EXP_ID}/iniciar-revision`, { motivo: 'Iniciar la revisión' }],
    [`/api/v1/expedientes/${EXP_ID}/recibir-derivacion`, { motivo: 'Recepción por el área' }],
    [`/api/v1/expedientes/${EXP_ID}/enviar-a-firma`, { motivo: 'Enviar a firma oficial' }],
    [`/api/v1/expedientes/${EXP_ID}/atender`, { resultado_resumen: 'Atendido' }],
    [`/api/v1/expedientes/${EXP_ID}/archivar`, { estante: 'A', balda: '1', caja: '1' }],
    [`/api/v1/expedientes/${EXP_ID}/observar`, { motivo: 'Falta firma' }],
    [`/api/v1/expedientes/${EXP_ID}/acumular`, { expedienteAccesorioId: '00000000-0000-4000-8000-000000000013' }],
    [`/api/v1/expedientes/${EXP_ID}/subsanar`, { motivo: 'Subsanado sin acceso' }],
  ])('rechaza con 403 a usuario sin permisos (%s)', async (path, body) => {
    const res = await request(buildApp(estudiante)).post(path).send(body);
    expect(res.status).toBe(403);
  });

  it('impide a MESA_PARTES resolver/archivar sin permiso EXPEDIENTE_RESOLVER', async () => {
    const mesaPartes: ActorRutaDoc = {
      id: '00000000-0000-4000-8000-000000000050',
      roles: ['MESA_PARTES'],
      permisos: ['EXPEDIENTE_LEER', 'EXPEDIENTE_DERIVAR'],
    };
    const resAtender = await request(buildApp(mesaPartes))
      .post(`/api/v1/expedientes/${EXP_ID}/atender`)
      .send({ resultado_resumen: 'Atendido' });
    expect(resAtender.status).toBe(403);

    const resArchivar = await request(buildApp(mesaPartes))
      .post(`/api/v1/expedientes/${EXP_ID}/archivar`)
      .send({ estante: 'A', balda: '1', caja: '1' });
    expect(resArchivar.status).toBe(403);
  });

  it('exige permiso de firma institucional para registrar la atención resolutiva', async () => {
    const revisor: ActorRutaDoc = {
      id: '00000000-0000-4000-8000-000000000052',
      roles: ['DOCENTE'],
      permisos: ['EXPEDIENTE_RESOLVER'],
      unidadOrganicaId: AREA_ID,
    };
    const res = await request(buildApp(revisor))
      .post(`/api/v1/expedientes/${EXP_ID}/atender`)
      .send({ resultado_resumen: 'Resolución lista para notificar' });

    expect(res.status).toBe(403);
  });

  it.each([
    [`/api/v1/expedientes/${EXP_ID}/iniciar-calificacion`, 'EXPEDIENTE_RESOLVER'],
    [`/api/v1/expedientes/${EXP_ID}/iniciar-revision`, 'EXPEDIENTE_RESOLVER'],
    [`/api/v1/expedientes/${EXP_ID}/recibir-derivacion`, 'EXPEDIENTE_RESOLVER'],
    [`/api/v1/expedientes/${EXP_ID}/enviar-a-firma`, 'EXPEDIENTE_RESOLVER'],
    [`/api/v1/expedientes/${EXP_ID}/atender`, 'FIRMA_FIRMAR'],
  ])('acepta el permiso institucional requerido para %s y aplica validación de expediente/firma', async (path, permiso) => {
    const actorAutorizado: ActorRutaDoc = {
      id: '00000000-0000-4000-8000-000000000051',
      roles: ['DOCENTE'],
      permisos: [permiso],
      unidadOrganicaId: AREA_ID,
    };
    const body = path.endsWith('/atender')
      ? { resultado_resumen: 'Resolución lista para notificar' }
      : { motivo: 'Actuación operativa de prueba' };
    const res = await request(buildApp(actorAutorizado)).post(path).send(body);

    // El pool simulado no contiene expediente ni resolución firmada: el RBAC
    // debe permitir llegar a la validación de dominio, nunca responder 403.
    expect(res.status).toBe(path.endsWith('/atender') ? 409 : 404);
  });

  it('permite al solicitante dueño del expediente invocar subsanar (llegando a verificación en BD -> 404 si no existe)', async () => {
    const propietario: ActorRutaDoc = {
      id: '00000000-0000-4000-8000-000000000099',
      roles: ['ESTUDIANTE'],
      permisos: [],
      puedeVerExpediente: async () => true,
    };
    const res = await request(buildApp(propietario))
      .post(`/api/v1/expedientes/${EXP_ID}/subsanar`)
      .send({ motivo: 'Adjunto corregido' });
    expect(res.status).toBe(404);
  });
});
