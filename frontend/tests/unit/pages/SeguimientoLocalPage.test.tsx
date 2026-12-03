import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../../src/api/client';
import SeguimientoLocalPage from '../../../src/pages/expedientes/SeguimientoLocalPage';
import { useAuthStore } from '../../../src/stores/authStore';

const EXPEDIENTE_ID = '00000000-0000-4000-8000-000000000012';

function renderSeguimiento() {
  return render(
    <MemoryRouter initialEntries={[`/expedientes/${EXPEDIENTE_ID}`]}>
      <Routes>
        <Route path="/expedientes/:id" element={<SeguimientoLocalPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function configurarLecturas(estadoActual: string) {
  vi.spyOn(apiClient, 'get').mockImplementation((url) => {
    const ruta = String(url);
    const data = ruta.endsWith('/trazabilidad')
      ? { actuaciones: [] }
      : ruta.endsWith('/documentos')
        ? []
        : { cut: 'EXP-2026-000001', asunto: 'Solicitud de prueba', estadoActual };
    return Promise.resolve({ data } as never);
  });
}

function autenticar(permisos: string[], rol: 'DOCENTE' | 'ESTUDIANTE' = 'DOCENTE') {
  useAuthStore.setState({
    accessToken: 'token-prueba',
    isAuthenticated: true,
    usuario: {
      id: 'usuario-prueba',
      nombreCompleto: 'Usuario de prueba',
      correo: 'prueba@example.test',
      rol,
      permisos,
    },
  });
}

describe('SeguimientoLocalPage y actuaciones RutaDoc', () => {
  beforeEach(() => {
    useAuthStore.setState({ accessToken: null, usuario: null, isAuthenticated: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('permite iniciar calificación a personal autorizado y registra el motivo', async () => {
    autenticar(['EXPEDIENTE_RESOLVER']);
    configurarLecturas('RECEPCIONADO');
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { ok: true } } as never);

    renderSeguimiento();

    const textarea = await screen.findByLabelText('Motivo de la actuación');
    fireEvent.change(textarea, { target: { value: 'Inicio de evaluación de requisitos.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar calificación' }));

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(
      `/api/v1/expedientes/${EXPEDIENTE_ID}/iniciar-calificacion`,
      { motivo: 'Inicio de evaluación de requisitos.' },
    ));
  });

  it('muestra la recepción solo a personal con permiso y cuando el expediente está derivado', async () => {
    autenticar(['EXPEDIENTE_RESOLVER']);
    configurarLecturas('DERIVADO');

    renderSeguimiento();

    expect(await screen.findByRole('button', { name: 'Recibir derivación' })).toBeVisible();
  });

  it('permite al área responsable enviar a firma y al firmante abrir la pasarela institucional', async () => {
    autenticar(['EXPEDIENTE_RESOLVER']);
    configurarLecturas('EN_REVISION');
    const vistaRevision = renderSeguimiento();
    expect(await screen.findByRole('button', { name: 'Enviar a firma' })).toBeVisible();
    vistaRevision.unmount();

    autenticar(['FIRMA_FIRMAR']);
    configurarLecturas('EN_FIRMA');
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { ok: true } } as never);
    renderSeguimiento();
    expect(await screen.findByRole('link', { name: 'Abrir pasarela de firma' })).toHaveAttribute(
      'href',
      '/flujo-validez-legal/firma',
    );
    const resumen = screen.getByLabelText('Resumen de la resolución firmada');
    fireEvent.change(resumen, { target: { value: 'Resolución firmada y lista para notificar.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registrar resolución firmada' }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(
      `/api/v1/expedientes/${EXPEDIENTE_ID}/atender`,
      { resultado_resumen: 'Resolución firmada y lista para notificar.' },
    ));
  });

  it('no ofrece actuaciones internas a la cuenta del estudiante', async () => {
    autenticar([], 'ESTUDIANTE');
    configurarLecturas('RECEPCIONADO');

    renderSeguimiento();

    await screen.findByText('RECEPCIONADO');
    expect(screen.queryByRole('button', { name: 'Iniciar calificación' })).not.toBeInTheDocument();
  });
});
