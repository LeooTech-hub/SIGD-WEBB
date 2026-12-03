import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { crearVerificadorCvd } from '../../../../src/domains/docucore/validadorCvd.controller.js';

const HASH = 'a'.repeat(64);
const CVD = 'CVD-2026-TIT-000123-A1B2C3D4E5F60718';

function fila() {
  return {
    cvd: CVD,
    sha256_firmado: HASH,
    firmante: 'DIRECTOR 44627780',
    fecha_sello_tsa: new Date('2026-08-21T16:56:25.000Z'),
    estado: 'FIRMADO_DIGITALMENTE',
    s3_bucket: 'sigd-documentos',
    s3_key: 'firmados/expediente/resolucion.pdf',
    numero_borrador: 'RD-2026-000123',
    tipo_resolucion: 'DIRECTORAL_TITULACION',
    asunto: 'Emisión de título profesional técnico',
    firmado_en: new Date('2026-08-21T16:56:25.000Z'),
  };
}

function crearRespuesta() {
  const respuesta = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
  return { respuesta, res: respuesta as unknown as Response };
}

describe('verificador público CVD', () => {
  it('confirma el CVD solo si los bytes del PDF coinciden con el SHA-256 firmado', async () => {
    const pool = { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [fila()] }) } as unknown as Pool;
    const storage = {
      obtenerSha256: vi.fn().mockResolvedValue(HASH),
      generarUrlDescarga: vi.fn().mockResolvedValue('https://storage.example/signed.pdf'),
    };
    const { respuesta, res } = crearRespuesta();

    await crearVerificadorCvd(pool, storage as never)(
      { params: { cvd: CVD } } as unknown as Request,
      res,
    );

    expect(storage.obtenerSha256).toHaveBeenCalledWith('sigd-documentos', 'firmados/expediente/resolucion.pdf');
    expect(storage.generarUrlDescarga).toHaveBeenCalledOnce();
    expect(respuesta.json).toHaveBeenCalledWith(expect.objectContaining({
      valido: true,
      hashIntegridadVerificado: true,
      descarga_copia_certificada: 'https://storage.example/signed.pdf',
    }));
  });

  it('rechaza y no ofrece descarga si los bytes almacenados fueron alterados', async () => {
    const pool = { query: vi.fn().mockResolvedValue({ rowCount: 1, rows: [fila()] }) } as unknown as Pool;
    const storage = {
      obtenerSha256: vi.fn().mockResolvedValue('b'.repeat(64)),
      generarUrlDescarga: vi.fn(),
    };
    const { respuesta, res } = crearRespuesta();

    await crearVerificadorCvd(pool, storage as never)(
      { params: { cvd: CVD } } as unknown as Request,
      res,
    );

    expect(storage.generarUrlDescarga).not.toHaveBeenCalled();
    expect(respuesta.json).toHaveBeenCalledWith(expect.objectContaining({
      valido: false,
      hashIntegridadVerificado: false,
      descarga_copia_certificada: null,
      mensajeSeguridad: expect.stringMatching(/no coincide/),
    }));
  });
});
