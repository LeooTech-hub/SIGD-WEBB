import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ConsultaCutQrReader from '../../../src/components/tramite/ConsultaCutQrReader';
import ConsultaExpedientePublico from '../../../src/components/tramite/ConsultaExpedientePublico';
import ConsultaPublicaPage from '../../../src/pages/tramite/ConsultaPublicaPage';
import { apiClient } from '../../../src/api/client';
import { useAuthStore } from '../../../src/stores/authStore';
import { leerQrFuente, leerQrImagen } from '../../../src/components/tramite/consultaCutQr';

vi.mock('../../../src/components/tramite/consultaCutQr', async (original) => ({
  ...await original<typeof import('../../../src/components/tramite/consultaCutQr')>(),
  leerQrFuente: vi.fn(), leerQrImagen: vi.fn(),
}));

const cut = 'EXP-2026-000003';
const stop = vi.fn();
const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
const getUserMedia = vi.fn();
const imagen = new File(['imagen de prueba'], 'cargo.png', { type: 'image/png' });
const cargarImagen = () => fireEvent.change(screen.getByLabelText('Seleccionar imagen QR'), { target: { files: [imagen] } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', Object.create(navigator, { mediaDevices: { value: { getUserMedia } } }));
  getUserMedia.mockResolvedValue(stream);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480);
  vi.mocked(leerQrFuente).mockResolvedValue(null);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Cámara e imágenes en consulta CUT', () => {
  it('libera la cámara antes de entregar un QR y lo entrega una sola vez', async () => {
    vi.mocked(leerQrFuente).mockResolvedValue(cut);
    const onLeer = vi.fn();
    render(<ConsultaCutQrReader disabled={false} onLeer={onLeer} />);
    await userEvent.click(screen.getByRole('button', { name: 'Escanear QR' }));
    await waitFor(() => expect(onLeer).toHaveBeenCalledTimes(1));
    expect(stop).toHaveBeenCalled();
    expect(stop.mock.invocationCallOrder[0]).toBeLessThan(onLeer.mock.invocationCallOrder[0]);
    expect(screen.queryByLabelText('Vista de la cámara para escanear QR')).not.toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
  });

  it('libera la cámara al cerrar el lector', async () => {
    render(<ConsultaCutQrReader disabled={false} onLeer={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Escanear QR' }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar lector' }));
    expect(stop).toHaveBeenCalled();
  });

  it('libera un permiso de cámara que llega después de desmontar la pantalla', async () => {
    let autorizar!: (stream: MediaStream) => void;
    getUserMedia.mockReturnValue(new Promise<MediaStream>((resolve) => { autorizar = resolve; }));
    const onLeer = vi.fn();
    const { unmount } = render(<ConsultaCutQrReader disabled={false} onLeer={onLeer} />);
    await userEvent.click(screen.getByRole('button', { name: 'Escanear QR' }));
    unmount();
    await act(async () => autorizar(stream));
    expect(stop).toHaveBeenCalled();
    expect(onLeer).not.toHaveBeenCalled();
  });

  it('muestra permiso denegado y mantiene la alternativa de imagen', async () => {
    getUserMedia.mockRejectedValue(new DOMException('denegado', 'NotAllowedError'));
    render(<ConsultaCutQrReader disabled={false} onLeer={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Escanear QR' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Permite el acceso');
    expect(screen.getByRole('button', { name: 'Cargar imagen QR' })).toBeEnabled();
  });

  it('informa una cámara no disponible y un QR inválido sin entregar referencias', async () => {
    vi.stubGlobal('isSecureContext', false);
    const onLeer = vi.fn();
    render(<ConsultaCutQrReader disabled={false} onLeer={onLeer} />);
    await userEvent.click(screen.getByRole('button', { name: 'Escanear QR' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('HTTPS');
    vi.mocked(leerQrImagen).mockResolvedValue('https://malicioso.test/consulta/' + cut);
    cargarImagen();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('QR válido'));
    expect(onLeer).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('ignora una imagen que termina de leerse después de salir de la pantalla', async () => {
    let leer!: (valor: string) => void;
    vi.mocked(leerQrImagen).mockReturnValue(new Promise<string>((resolve) => { leer = resolve; }));
    const onLeer = vi.fn();
    const { unmount } = render(<ConsultaCutQrReader disabled={false} onLeer={onLeer} />);
    cargarImagen();
    unmount();
    await act(async () => leer(cut));
    expect(onLeer).not.toHaveBeenCalled();
  });
});

describe('Integración de la consulta pública sin sesión', () => {
  function prepararPagina() {
    localStorage.clear(); sessionStorage.clear();
    useAuthStore.setState({ isAuthenticated: false, usuario: null, accessToken: null, refreshToken: null });
    const get = vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (String(url).includes('/CARGO-')) return { data: { cut } };
      if (String(url).includes('/tesoreria/')) return { data: { pagos: [] } };
      return { data: {
        cut, estadoTramite: 'RECEPCIONADO', asunto: 'Expediente ficticio QR', anioFiscal: 2026,
        fechaEnvioReal: '2026-12-03T12:00:00Z', fechaRadicacionLegal: '2026-12-03T12:00:00Z',
        fueraDeHorario: false, canalRecepcion: 'MESA_VIRTUAL', totalFolios: 1,
        administrado: { nombreEnmascarado: 'A*** B***', documentoEnmascarado: '12***678' },
        documentos: [], proveidos: [], mensajeLegal: 'Datos públicos enmascarados.',
      } };
    });
    render(<MemoryRouter initialEntries={['/consulta']}><Routes>
      <Route path="/consulta" element={<ConsultaPublicaPage />} />
      <Route path="/consulta/:cut" element={<ConsultaPublicaPage />} />
    </Routes></MemoryRouter>);
    return get;
  }

  it('resuelve el QR del cargo, completa el CUT y consulta una sola vez cada endpoint público', async () => {
    const get = prepararPagina();
    vi.mocked(leerQrImagen).mockResolvedValue('SIGD://cargo/CARGO-ABCDEF12?h=0123456789abcdef');
    cargarImagen();
    expect(await screen.findByText('Expediente ficticio QR')).toBeInTheDocument();
    expect(screen.getByLabelText(/Código Único de Trámite/)).toHaveValue(cut);
    expect(get).toHaveBeenCalledWith('/api/v1/tramites/consulta-publica/CARGO-ABCDEF12', { params: { h: '0123456789abcdef' } });
    const consultas = get.mock.calls.filter(([url]) => String(url).includes('/tramites/consulta-publica/'));
    expect(consultas.map(([url]) => url)).toEqual([
      '/api/v1/tramites/consulta-publica/CARGO-ABCDEF12', '/api/v1/tramites/consulta-publica/' + cut,
    ]);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('consulta un CUT directo del QR sin resolver cargos', async () => {
    const get = prepararPagina();
    vi.mocked(leerQrImagen).mockResolvedValue(cut);
    cargarImagen();
    expect(await screen.findByText('Expediente ficticio QR')).toBeInTheDocument();
    expect(get.mock.calls.filter(([url]) => String(url).includes('/tramites/consulta-publica/'))).toHaveLength(1);
  });

  it('no incorpora botones QR en los otros consumidores del componente compartido', () => {
    render(<MemoryRouter><ConsultaExpedientePublico /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Escanear QR' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cargar imagen QR' })).not.toBeInTheDocument();
  });
});
