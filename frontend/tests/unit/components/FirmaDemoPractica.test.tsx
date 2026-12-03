import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import FirmaDemoPractica from '../../../src/components/firma/FirmaDemoPractica';

describe('Práctica guiada de firma digital', () => {
  it('completa el recorrido ficticio y mantiene visible que no tiene validez legal', () => {
    render(<FirmaDemoPractica />);

    expect(screen.getByText(/SIMULACIÓN · SIN VALIDEZ LEGAL/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Comenzar práctica' }));
    expect(screen.getByText('RD-DEMO-2026-0001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con la práctica' }));
    expect(screen.getByText(/No se generará firma criptográfica/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Simular firma de práctica' }));

    expect(screen.getByRole('heading', { name: /La práctica de firma terminó correctamente/i })).toBeInTheDocument();
    expect(screen.getAllByText(/SIN VALIDEZ LEGAL/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/No se firmó ni guardó ningún documento/i)).toBeInTheDocument();
  });

  it('permite reiniciar la demostración sin cambiar registros', () => {
    render(<FirmaDemoPractica />);
    fireEvent.click(screen.getByRole('button', { name: 'Comenzar práctica' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con la práctica' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simular firma de práctica' }));
    fireEvent.click(screen.getByRole('button', { name: 'Repetir práctica' }));

    expect(screen.getByRole('button', { name: 'Comenzar práctica' })).toBeInTheDocument();
    expect(screen.queryByText(/Demostración completada/i)).not.toBeInTheDocument();
  });
});
