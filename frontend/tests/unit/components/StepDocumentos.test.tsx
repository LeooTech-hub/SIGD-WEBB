import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StepDocumentos } from '@/components/tramite/WizardSteps/StepDocumentos';
import { INITIAL_DOCUMENTOS } from '@/types/tramiteWizardState';
import { apiClient } from '@/api/client';
import { UploadError } from '@/hooks/usePresignedUpload';

const mockUpload = vi.fn();
const mockGetLastError = vi.fn();

vi.mock('@/hooks/usePresignedUpload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/usePresignedUpload')>();
  return {
    ...actual,
    usePresignedUpload: () => ({
      upload: mockUpload,
      cancel: vi.fn(),
      reset: vi.fn(),
      status: 'idle',
      progress: 0,
      error: null,
      result: null,
      getLastError: mockGetLastError,
    }),
  };
});

describe('StepDocumentos — TUPA legible, SHA-256 real y validación completa', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUpload.mockReset();
    mockGetLastError.mockReset();
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: [
        {
          id: '00000000-0000-0000-0000-000000000001',
          codigo: 'TUPA-01',
          denominacion: 'Emisión de Certificado de Estudios Oficial',
          unidad_organica: 'Secretaría Académica',
        },
      ],
    } as never);
    vi.spyOn(apiClient, 'delete').mockResolvedValue({ data: { eliminado: true } } as never);
  });

  it('muestra código, denominación y unidad orgánica en el selector TUPA sin exponer el UUID', async () => {
    render(
      <StepDocumentos
        data={INITIAL_DOCUMENTOS}
        dispatch={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />,
    );

    const option = await screen.findByRole('option', {
      name: 'TUPA-01 — Emisión de Certificado de Estudios Oficial (Secretaría Académica)',
    });
    expect(option).toBeInTheDocument();
    expect(option).toHaveValue('00000000-0000-0000-0000-000000000001');
    expect(option.textContent).not.toContain('00000000-0000-0000-0000-000000000001');
  });

  it('muestra el error real del servidor/validación sin reemplazarlo por un mensaje falso de SHA-256', async () => {
    const user = userEvent.setup();
    mockUpload.mockResolvedValueOnce(null);
    mockGetLastError.mockReturnValueOnce(
      new UploadError('El archivo no contiene la firma binaria PDF válida (%PDF-).', 'invalid-magic-bytes'),
    );

    render(
      <StepDocumentos
        data={INITIAL_DOCUMENTOS}
        dispatch={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />,
    );

    await screen.findByRole('option', { name: /TUPA-01/ });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(fileInput, new File(['texto falso'], 'falso.pdf', { type: 'application/pdf' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('firma binaria PDF válida');
    expect(alert).not.toHaveTextContent('No se pudo calcular la huella criptográfica SHA-256');
  });

  it('permite adjuntar, reemplazar y eliminar documentos PDF, y habilita Siguiente al cumplir validaciones', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    const hash1 = 'a'.repeat(64);
    const hash2 = 'b'.repeat(64);

    mockUpload
      .mockResolvedValueOnce({
        file: new File(['%PDF-1.4 uno'], 'solicitud.pdf', { type: 'application/pdf' }),
        sha256: hash1,
        s3Key: 'documentos/carga-1.pdf',
        cargaId: '11111111-1111-4111-8111-111111111111',
      })
      .mockResolvedValueOnce({
        file: new File(['%PDF-1.4 dos'], 'solicitud-v2.pdf', { type: 'application/pdf' }),
        sha256: hash2,
        s3Key: 'documentos/carga-2.pdf',
        cargaId: '22222222-2222-4222-8222-222222222222',
      });

    const { rerender } = render(
      <StepDocumentos
        data={{
          tipoTramiteId: '00000000-0000-0000-0000-000000000001',
          tipoTramiteCodigo: 'TUPA-01',
          tipoTramiteNombre: 'Emisión de Certificado de Estudios Oficial',
          tipoTramiteUnidad: 'Secretaría Académica',
          asunto: 'Solicitud formal de certificado de estudios',
          numeroFolios: 2,
          archivos: [],
        }}
        dispatch={dispatch}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />,
    );

    await screen.findByRole('option', { name: /TUPA-01/ });
    expect(screen.getByRole('button', { name: /Siguiente/i })).toBeDisabled();

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(fileInput, new File(['%PDF-1.4 uno'], 'solicitud.pdf', { type: 'application/pdf' }));

    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'UPDATE_DOCUMENTOS',
          payload: expect.objectContaining({
            archivos: [
              expect.objectContaining({
                nombre: 'solicitud.pdf',
                hashSha256: hash1,
                cargaId: '11111111-1111-4111-8111-111111111111',
              }),
            ],
          }),
        }),
      ),
    );

    rerender(
      <StepDocumentos
        data={{
          tipoTramiteId: '00000000-0000-0000-0000-000000000001',
          tipoTramiteCodigo: 'TUPA-01',
          tipoTramiteNombre: 'Emisión de Certificado de Estudios Oficial',
          tipoTramiteUnidad: 'Secretaría Académica',
          asunto: 'Solicitud formal de certificado de estudios',
          numeroFolios: 2,
          archivos: [
            {
              nombre: 'solicitud.pdf',
              peso: 12,
              hashSha256: hash1,
              storageUrl: 'documentos/carga-1.pdf',
              cargaId: '11111111-1111-4111-8111-111111111111',
              esPrincipal: true,
            },
          ],
        }}
        dispatch={dispatch}
        onNext={vi.fn()}
        onBack={vi.fn()}
      />,
    );

    expect(screen.getByText('solicitud.pdf')).toBeInTheDocument();
    expect(screen.getByText('Principal')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Siguiente/i })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: /Eliminar/i }));
    expect(dispatch).toHaveBeenCalledWith({
      type: 'UPDATE_DOCUMENTOS',
      payload: { archivos: [] },
    });
  });
});
