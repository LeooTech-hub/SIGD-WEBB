import type { PoolClient } from 'pg';
import { getRequestContext } from '../shared/request-context/request-context.js';

export interface InsertarEventoParams {
  agregado: string;
  tipo_evento: string;
  payload: Record<string, unknown>;
  correlationId?: string;
}

export async function insertarEvento(
  cliente: PoolClient,
  params: InsertarEventoParams,
): Promise<string> {
  const contexto = getRequestContext();

  const resultado = await cliente.query<{ id_evento: string }>(
    `INSERT INTO sigd_audit.evento_outbox
       (correlation_id, agregado, tipo_evento, payload, estado)
     VALUES ($1, $2, $3, $4, 'PENDIENTE')
     RETURNING id_evento`,
    [
      params.correlationId ?? contexto?.correlation_id ?? null,
      params.agregado,
      params.tipo_evento,
      JSON.stringify(params.payload),
    ],
  );

  // Mantén cada canal con su propio ciclo de reintentos. Un fallo de correo
  // no debe revertir el depósito de Casilla ni la publicación del evento original.
  if (params.agregado === 'Expediente' && params.tipo_evento.startsWith('Expediente')) {
    await cliente.query(
      `INSERT INTO sigd_audit.evento_outbox
         (correlation_id, agregado, tipo_evento, payload, estado)
       VALUES ($1, $2, $3, $4, 'PENDIENTE')`,
      [
        params.correlationId ?? contexto?.correlation_id ?? null,
        params.agregado,
        `Correo${params.tipo_evento}`,
        JSON.stringify(params.payload),
      ],
    );
  }

  return resultado.rows[0].id_evento;
}
