import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import { registrarActuacion, derivarExpediente, atenderExpediente } from '../../../../src/domains/rutadoc/derivaciones.service.js';
import { crearContexto, runWithContext } from '../../../../src/shared/request-context/request-context.js';
const id = '00000000-0000-4000-8000-000000000001';
const area = '00000000-0000-4000-8000-000000000002';
const codigoExpediente = 'QA-RUTADOC-001';
const query = vi.fn();
const cliente = { query } as unknown as PoolClient;
const contexto = crearContexto({ usuario_id: id, unidad_organica_id: area });

function simularExpediente(estado: string, areaId = area, destinatario: string | null = null) {
  query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
    rows: [{ estado, area_id: areaId, codigo_expediente: codigoExpediente, destinatario_usuario_id: destinatario }],
  });
}

function simularEscritura(movimientoId = id) {
  query.mockResolvedValueOnce({ rows: [{ id_movimiento: movimientoId }] })
    .mockResolvedValueOnce({ rows: [{ id_evento: id }] });
}

beforeEach(() => query.mockReset());
describe('Actuaciones RutaDoc sobre el contrato 06', () => {
  it('exige identidad autenticada antes de escribir', async () => {
    await expect(registrarActuacion(cliente, id, 'CIERRE', {}, 'Archivo')).rejects.toMatchObject({status:401});
    expect(query).not.toHaveBeenCalled();
  });
  it('rechaza IDs numericos de expediente', async () => {
    await expect(runWithContext(contexto, () => registrarActuacion(cliente, '123', 'CIERRE', {}, 'Archivo'))).rejects.toMatchObject({status:400});
    expect(query).not.toHaveBeenCalled();
  });
  it('no archiva un expediente que no esta resuelto', async () => {
    simularExpediente('EN_REVISION');
    query.mockResolvedValueOnce({ rows: [] });
    await expect(runWithContext(contexto, () => registrarActuacion(cliente, id, 'CIERRE', {}, 'Archivo'))).rejects.toMatchObject({status:422});
  });
  it('deniega atencion sin tenencia de area', async () => {
    simularExpediente('EN_FIRMA', id);
    await expect(runWithContext(contexto, () => registrarActuacion(cliente, id, 'FIRMA', {}, 'Atencion',true))).rejects.toMatchObject({status:403});
  });
  it('bloquea el avance si Tesorería devuelve un pago pendiente del expediente', async () => {
    simularExpediente('EN_FIRMA');
    query.mockResolvedValueOnce({ rows: [{ codigo_concepto: 'TUPA-001', estado: 'PENDIENTE_VALIDACION' }] });

    await expect(runWithContext(contexto, () => atenderExpediente(cliente, id, { resultado_resumen: 'Atendido' })))
      .rejects.toMatchObject({ status: 409, code: 'PAGO_TESORERIA_PENDIENTE', message: expect.stringContaining('TUPA-001') });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining('FROM sigd_tesoreria.pago p'), [codigoExpediente]);
    expect(query.mock.calls.some(([sql]) => /INSERT INTO/.test(sql))).toBe(false);
  });
  it('permite que el callback de una firma ya validada resuelva sin revalidar la tenencia del área', async () => {
    const contextoSinTenencia = crearContexto({ usuario_id: id, unidad_organica_id: '00000000-0000-4000-8000-000000000099' });
    simularExpediente('EN_FIRMA', area);
    query.mockResolvedValueOnce({ rows: [] });
    simularEscritura(area);

    await runWithContext(contextoSinTenencia, () => atenderExpediente(
      cliente,
      id,
      { resultado_resumen: 'Resolución firmada digitalmente y validada' },
      { exigirArea: false },
    ));

    const evento = query.mock.calls.find(([, params]) => params?.[2] === 'ExpedienteAtendido');
    expect(evento?.[0]).toContain('evento_outbox');
    expect(JSON.parse(String(evento?.[1][3])).datos_especificos.resultado_resumen)
      .toBe('Resolución firmada digitalmente y validada');
  });
  it('conserva metadata de archivo y emite outbox sin modificar historial', async () => {
    simularExpediente('RESUELTO');
    query.mockResolvedValueOnce({ rows: [] });
    simularEscritura();
    await runWithContext(contexto, () => registrarActuacion(cliente,id,'CIERRE',{caja:'A'},'Archivo'));
    expect(query.mock.calls[3][1][3]).toBe('ARCHIVADO');
    expect(JSON.parse(query.mock.calls[3][1][7])).toEqual({areaId:area,caja:'A'});
    expect(query.mock.calls.some(([sql]) => /UPDATE|DELETE/.test(sql))).toBe(false);
    expect(query.mock.lastCall?.[0]).toContain('evento_outbox');
  });
  it('dirige el evento al dueño del expediente y nunca al actor por inferencia', async () => {
    const destinatario = '00000000-0000-4000-8000-000000000099';
    simularExpediente('RESUELTO', area, destinatario);
    query.mockResolvedValueOnce({ rows: [] });
    simularEscritura();
    await runWithContext(contexto, () => registrarActuacion(cliente,id,'CIERRE',{},'ExpedienteArchivado'));
    const payload = JSON.parse(String(query.mock.lastCall?.[1][3]));
    expect(payload.destinatario_usuario_id).toBe(destinatario);
    expect(payload.destinatario_usuario_id).not.toBe(contexto.usuario_id);
  });
  it('no agrega destinatario si el expediente no tiene cuenta única activa', async () => {
    simularExpediente('RESUELTO');
    query.mockResolvedValueOnce({ rows: [] });
    simularEscritura();
    await runWithContext(contexto, () => registrarActuacion(cliente,id,'CIERRE',{},'ExpedienteArchivado'));
    const payload = JSON.parse(String(query.mock.lastCall?.[1][3]));
    expect(payload.destinatario_usuario_id).toBeUndefined();
  });
  it.each([
    ['ExpedienteObservado', 'EN_REVISION', { motivo: 'Falta un requisito' }],
    ['ExpedienteAtendido', 'EN_FIRMA', { resultado_resumen: 'Solicitud atendida' }],
  ] as const)('encola %s con el destinatario y los datos de la actuación', async (tipo, estado, datos) => {
    const destinatario = '00000000-0000-4000-8000-000000000099';
    simularExpediente(estado, area, destinatario);
    if (tipo === 'ExpedienteAtendido') query.mockResolvedValueOnce({ rows: [] });
    simularEscritura(area);
    await runWithContext(contexto, () => 'motivo' in datos
      ? registrarActuacion(cliente, id, 'OBSERVACION', datos, tipo)
      : atenderExpediente(cliente, id, datos));

    const eventoOriginal = query.mock.calls.find(([, params]) => params?.[2] === tipo);
    const eventoCorreo = query.mock.calls.find(([, params]) => params?.[2] === `Correo${tipo}`);
    expect(eventoOriginal?.[0]).toContain('evento_outbox');
    expect(eventoCorreo?.[0]).toContain('evento_outbox');
    const params = eventoOriginal?.[1];
    expect(params[2]).toBe(tipo);
    expect(JSON.parse(params[3])).toEqual({
      destinatario_usuario_id: destinatario,
      identidad: { expediente_id: id, movimiento_id: area },
      contexto: { usuario_actor_id: id, area_origen_id: area },
      datos_especificos: datos,
    });
  });
  it('rechaza derivaciones ambiguas sin un principal unico', async () => {
    await expect(derivarExpediente(cliente,id,{destinos:[{area_destino_id:area,es_copia:true}],proveido:'Pase'})).rejects.toMatchObject({status:400});
  });
});
