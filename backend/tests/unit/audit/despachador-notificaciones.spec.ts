import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { crearDespachadorPorDefecto, DestinoCorreoTramites } from '../../../src/audit/despachador-notificaciones.js';
import type { BusSse } from '../../../src/modules/corelink/sseStream.service.js';
import type { EventoPendiente } from '../../../src/audit/outbox-worker.js';

const expedienteId = '00000000-0000-4000-8000-000000000001';
const movimientoId = '00000000-0000-4000-8000-000000000002';
const idEvento = '00000000-0000-4000-8000-000000000003';
const fila = {
  cut: 'EXP-2026-000001',
  correo: 'solicitante@example.test',
  nombre_solicitante: 'María Solicitante',
  asunto: 'Constancia de estudios',
  estado_anterior: 'EN_REVISION',
  estado_nuevo: 'ARCHIVADO',
  secuencia: '7',
  fecha_hora: new Date('2026-12-03T15:00:00.000Z'),
};

function crearEvento(tipo: string): EventoPendiente {
  return {
    id_evento: idEvento,
    correlation_id: null,
    agregado: 'Expediente',
    tipo_evento: tipo,
    payload: { identidad: { expediente_id: expedienteId, movimiento_id: movimientoId } },
    intentos: 0,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('DestinoCorreoTramites', () => {
  it('envía la confirmación al solicitante con CUT y enlace público', async () => {
    vi.stubEnv('FRONTEND_PUBLICO_URL', 'https://sigd.example.test');
    vi.stubEnv('NOTIFY_ING_EMAIL', 'ingeniero@example.test');
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [fila] }));
    const cliente = { query } as unknown as PoolClient;
    const mailer = { send: vi.fn(async () => true) };
    const destino = new DestinoCorreoTramites(mailer);

    await expect(destino.enviar(crearEvento('CorreoExpedienteRadicado'), cliente)).resolves.toBe(true);

    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[1]).toEqual([expedienteId, movimientoId]);
    expect(query.mock.calls[0]?.[0]).toContain('m.estado_nuevo, m.secuencia, m.fecha_hora');
    expect(mailer.send).toHaveBeenCalledWith(expect.objectContaining({
      to: 'solicitante@example.test',
      cc: 'ingeniero@example.test',
      subject: expect.stringContaining('EXP-2026-000001'),
      idempotencyKey: `evento/${idEvento}`,
      html: expect.stringContaining('https://sigd.example.test/consulta/EXP-2026-000001'),
      text: expect.stringContaining('Constancia de estudios'),
    }));
  });

  it('procesa el evento exclusivo de correo sin pasar por Casilla ni SSE', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [fila] }));
    const cliente = { query } as unknown as PoolClient;
    const mailer = { send: vi.fn(async () => true) };
    const bus = { emitirEvento: vi.fn() } as unknown as BusSse;
    const despachador = crearDespachadorPorDefecto(bus, null, mailer);

    const publicar = await despachador.despachar(crearEvento('CorreoExpedienteObservado'), cliente);
    await publicar?.();

    expect(mailer.send).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledOnce();
    expect(bus.emitirEvento).not.toHaveBeenCalled();
  });

  it('notifica el estado nuevo sin copia cuando NOTIFY_ING_EMAIL no está configurado', async () => {
    vi.stubEnv('NOTIFY_ING_EMAIL', '');
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [fila] }));
    const cliente = { query } as unknown as PoolClient;
    const mailer = { send: vi.fn(async () => true) };
    const destino = new DestinoCorreoTramites(mailer);

    await destino.enviar(crearEvento('CorreoExpedienteArchivado'), cliente);

    expect(mailer.send).toHaveBeenCalledWith(expect.objectContaining({
      to: 'solicitante@example.test',
      cc: undefined,
      subject: expect.stringContaining('ARCHIVADO'),
      text: expect.stringMatching(/ARCHIVADO[\s\S]*Movimiento 7/),
    }));
  });

  it('propaga el error del proveedor para que el outbox reprograme el evento', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [fila] }));
    const cliente = { query } as unknown as PoolClient;
    const mailer = { send: vi.fn(async () => { throw new Error('Resend respondió HTTP 503.'); }) };
    const destino = new DestinoCorreoTramites(mailer);

    await expect(destino.enviar(crearEvento('CorreoExpedienteArchivado'), cliente)).rejects.toThrow('HTTP 503');
  });

  it('usa un saludo genérico si el registro no tiene nombre de solicitante', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [{ ...fila, nombre_solicitante: null }] }));
    const cliente = { query } as unknown as PoolClient;
    const mailer = { send: vi.fn(async () => true) };

    await new DestinoCorreoTramites(mailer).enviar(crearEvento('CorreoExpedienteArchivado'), cliente);

    expect(mailer.send).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining('Hola solicitante,'),
      html: expect.stringContaining('Hola solicitante'),
    }));
  });
});
