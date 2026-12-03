import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../../src/api/client';
import DashboardEjecutivoPage from '../../../src/pages/DashboardEjecutivoPage';

vi.mock('@/api/client', () => ({ apiClient: { get: vi.fn() } }));

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<MemoryRouter><QueryClientProvider client={client}><DashboardEjecutivoPage /></QueryClientProvider></MemoryRouter>);
}

function respond() {
  vi.mocked(apiClient.get).mockImplementation(async (url, config) => {
    const params = (config?.params as { periodo?: string; anio?: number; desde?: string; hasta?: string } | undefined);
    if (String(url).includes('/tendencias')) {
      return { data: [{ mes: 1, radicados: 120, atendidos: 90 }, { mes: 2, radicados: 80, atendidos: 0 }, { mes: 3, radicados: 0, atendidos: 0 }] } as never;
    }
    if (String(url).includes('/cuellos-botella')) {
      return { data: [{ areaId: 'UA-1', areaNombre: 'Mesa de Partes', expedienteCount: 4, expedientes: 4, expedientesEstancados: 2, diasRetencion: 6, riesgo: 'alto', estado: 'EN_TRAMITE' }] } as never;
    }
    if (params?.periodo === '2026-01') {
      return { data: { contadores: { nRadicados: 120, nAtendidos: 90, nArchivados: 0, nResueltos: 90, nEnTramite: 30, nObservados: 3, nResueltosDentroPlazo: 81, horasHabilesSuma: 90 } } } as never;
    }
    if (params?.periodo === '2026-02') {
      return { data: { contadores: { nRadicados: 80, nAtendidos: 0, nArchivados: 0, nResueltos: 0, nEnTramite: 80, nObservados: 8, nResueltosDentroPlazo: 0, horasHabilesSuma: 0 } } } as never;
    }
    if (params?.periodo === '2026-03' || params?.desde === '2026-03') {
      return { data: { contadores: { nRadicados: 0, nAtendidos: 0, nArchivados: 0, nResueltos: 0, nEnTramite: 0, nObservados: 0, nResueltosDentroPlazo: 0, horasHabilesSuma: 0 } } } as never;
    }
    // Modo anual consolidado (`anio=2026`): 120 + 80 = 200 radicados, 90 atendidos (VTEP = 45%)
    return { data: { contadores: { nRadicados: 200, nAtendidos: 90, nArchivados: 0, nResueltos: 90, nEnTramite: 110, nObservados: 11, nResueltosDentroPlazo: 81, horasHabilesSuma: 90 } } } as never;
  });
}

afterEach(() => vi.clearAllMocks());

describe('Dashboard con contrato consolidado y mensual real', () => {
  it('consulta el año completo en una sola llamada consolidada sin fan-out de 24 peticiones', async () => {
    respond();
    renderDashboard();
    await screen.findByText('Expedientes registrados');
    const summaries = vi.mocked(apiClient.get).mock.calls.filter(([url]) => url === '/api/v1/reportes/dashboard/resumen');
    const bottlenecks = vi.mocked(apiClient.get).mock.calls.filter(([url]) => url === '/api/v1/reportes/dashboard/cuellos-botella');
    expect(summaries).toHaveLength(1);
    expect(summaries[0][1]?.params).toEqual({ anio: 2026 });
    expect(bottlenecks).toHaveLength(1);
    expect(bottlenecks[0][1]?.params).toEqual({ anio: 2026, diasLimite: 5 });
  });

  it('consolida numeradores antes de dividir porcentajes', async () => {
    respond();
    renderDashboard();
    await screen.findByText('Expedientes registrados');
    expect(screen.getByText('200')).toBeInTheDocument();
    const card = screen.getByText('VTEP').closest('article') ?? screen.getByText('VTEP').parentElement!;
    expect(card.textContent).toContain('45');
  });

  it('no presenta como resultados observados la conformidad ni el crecimiento sin denominador', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (String(url).includes('/tendencias')) {
        return { data: [{ mes: 1, radicados: 0, atendidos: 0 }, { mes: 2, radicados: 2, atendidos: 0 }] } as never;
      }
      if (String(url).includes('/cuellos-botella') || String(url).includes('/unidades')) {
        return { data: [] } as never;
      }
      return {
        data: {
          contadores: {
            nRadicados: 2,
            nAtendidos: 0,
            nArchivados: 0,
            nResueltos: 0,
            nEnTramite: 2,
            nObservados: 0,
            nResueltosDentroPlazo: 0,
            horasHabilesSuma: 0,
          },
        },
      } as never;
    });

    renderDashboard();
    await screen.findByText('Expedientes registrados');

    expect(screen.getByText('Sin resoluciones')).toBeInTheDocument();
    expect(screen.getByText('Sin base comparativa')).toBeInTheDocument();
    expect(screen.getByText(/el 100 % es un valor neutro metodológico/i)).toBeInTheDocument();
  });

  it('consulta un solo mes al seleccionar periodo mensual', async () => {
    respond();
    const user = userEvent.setup();
    renderDashboard();
    await screen.findByText('Expedientes registrados');
    vi.mocked(apiClient.get).mockClear();
    await user.selectOptions(screen.getByLabelText('Periodo'), 'month');
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/api/v1/reportes/dashboard/resumen', { params: { periodo: '2026-01' } }));
  });

  it('cambia el filtro de febrero sin fechas inventadas', async () => {
    respond();
    const user = userEvent.setup();
    renderDashboard();
    await screen.findByText('Expedientes registrados');
    await user.selectOptions(screen.getByLabelText('Periodo'), 'month');
    await user.selectOptions(await screen.findByLabelText('Mes'), '02');
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/api/v1/reportes/dashboard/resumen', { params: { periodo: '2026-02' } }));
    await screen.findByText('80');
  });

  it('selecciona un rango de meses completos (un mes -> periodo, varios meses -> desde/hasta)', async () => {
    respond();
    const user = userEvent.setup();
    renderDashboard();
    await screen.findByText('Expedientes registrados');
    await user.selectOptions(screen.getByLabelText('Periodo'), 'custom');
    const from = await screen.findByLabelText('Desde');
    const to = screen.getByLabelText('Hasta');
    expect(from).toHaveAttribute('type', 'month');
    fireEvent.change(from, { target: { value: '2026-03' } });
    fireEvent.change(to, { target: { value: '2026-03' } });
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/api/v1/reportes/dashboard/resumen', { params: { periodo: '2026-03' } }));

    fireEvent.change(to, { target: { value: '2026-05' } });
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/api/v1/reportes/dashboard/resumen', { params: { desde: '2026-03', hasta: '2026-05' } }));
  });

  it('no ofrece unidades ficticias', async () => {
    respond();
    renderDashboard();
    await screen.findByText('Expedientes registrados');
    expect(within(screen.getByLabelText(/Unidad org/)).getAllByRole('option')).toHaveLength(1);
  });

  it('filtra la tendencia al mes seleccionado', async () => {
    respond();
    const user = userEvent.setup();
    const { container } = renderDashboard();
    await screen.findByText('Expedientes registrados');
    await user.selectOptions(screen.getByLabelText('Periodo'), 'month');
    await user.selectOptions(await screen.findByLabelText('Mes'), '03');
    await waitFor(() => expect(container.querySelectorAll('svg[role="img"] circle')).toHaveLength(2));
  });

  it('muestra el mapa de calor de retención con riesgo comprensible por teclado y lector de pantalla', async () => {
    respond();
    renderDashboard();
    const table = await screen.findByRole('table', { name: /mapa de calor de cuellos de botella/i });
    expect(table).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /mesa de partes/i })).toHaveAttribute('tabindex', '0');
    expect(screen.getByLabelText(/mesa de partes días: 6 crítico/i)).toBeInTheDocument();
  });

  it('anuncia la carga pendiente sin mostrar ceros como datos', () => {
    vi.mocked(apiClient.get).mockReturnValue(new Promise(() => {}) as never);
    renderDashboard();
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Cargando tablero ejecutivo.')).toBeInTheDocument();
  });

  it('permite reintentar una consulta fallida y muestra el tablero al recuperarse', async () => {
    let calls = 0;
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      calls += 1;
      if (calls <= 8) throw new Error('API temporalmente no disponible');
      if (String(url).includes('/unidades')) return { data: [] } as never;
      if (String(url).includes('/tendencias')) return { data: [] } as never;
      if (String(url).includes('/cuellos-botella')) return { data: [] } as never;
      return { data: { contadores: { nRadicados: 5, nAtendidos: 0, nArchivados: 0, nResueltos: 0, nEnTramite: 5, nObservados: 0, nResueltosDentroPlazo: 0, horasHabilesSuma: 0 } } } as never;
    });
    renderDashboard();
    expect(await screen.findByRole('heading', { name: 'No se pudo cargar el tablero ejecutivo' }, { timeout: 5000 })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('5', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('carga unidades orgánicas reales y envía unidadOrganicaId al filtrar', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url, config) => {
      const params = (config?.params as { anio?: number; periodo?: string; unidadOrganicaId?: string } | undefined);
      if (String(url).includes('/unidades')) return { data: [{ id: 'UA-DIR', nombre: 'Dirección General', sigla: 'DIR' }] } as never;
      if (String(url).includes('/tendencias')) return { data: [{ mes: 1, radicados: params?.unidadOrganicaId === 'UA-DIR' ? 12 : 120, atendidos: params?.unidadOrganicaId === 'UA-DIR' ? 9 : 90 }] } as never;
      if (String(url).includes('/cuellos-botella')) return { data: [] } as never;
      const n = params?.unidadOrganicaId === 'UA-DIR' ? 12 : 120;
      return { data: { contadores: { nRadicados: n, nAtendidos: n, nArchivados: 0, nResueltos: n, nEnTramite: 0, nObservados: 0, nResueltosDentroPlazo: n, horasHabilesSuma: n } } } as never;
    });
    const user = userEvent.setup();
    renderDashboard();
    await screen.findByText('120');
    const selectUnidad = screen.getByLabelText(/Unidad org/);
    expect(within(selectUnidad).getAllByRole('option')).toHaveLength(2);
    await user.selectOptions(selectUnidad, 'UA-DIR');
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith('/api/v1/reportes/dashboard/resumen', { params: { anio: 2026, unidadOrganicaId: 'UA-DIR' } }));
    expect(await screen.findByText('12')).toBeInTheDocument();
  });
});
