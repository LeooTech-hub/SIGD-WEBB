import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import OrganigramaTreeView from '@/components/administracion/OrganigramaTreeView';
import type { AreaOrganica } from '@/types/tablasMaestras';

const AREAS_LTREE: AreaOrganica[] = [
  {
    id: '1',
    codigo: 'DIR',
    nombre: 'Dirección General',
    ruta: 'a.DIR',
    padreId: null,
    detalle: 'Unidad orgánica institucional',
    estado: 'Activo',
  },
  {
    id: '2',
    codigo: 'SEC_ACAD',
    nombre: 'Secretaría Académica',
    ruta: 'a.DIR.a.SEC_ACAD',
    padreId: '1',
    detalle: 'Unidad orgánica institucional',
    estado: 'Activo',
  },
  {
    id: '3',
    codigo: 'TI',
    nombre: 'Soporte TI',
    ruta: 'a.DIR.a.SEC_ACAD.a.TI',
    padreId: null,
    detalle: 'Unidad orgánica institucional',
    estado: 'Activo',
  },
];

describe('OrganigramaTreeView', () => {
  it('anida nodos ltree (a.DIR.a.SEC_ACAD) expandidos por defecto y permite contraer/expandir', () => {
    render(<OrganigramaTreeView areas={AREAS_LTREE} />);

    expect(screen.getByText('Dirección General')).toBeInTheDocument();
    expect(screen.getByText('Secretaría Académica')).toBeInTheDocument();
    expect(screen.getByText('Soporte TI')).toBeInTheDocument();

    const contraerSec = screen.getByRole('button', { name: 'Contraer Secretaría Académica' });
    fireEvent.click(contraerSec);
    expect(screen.queryByText('Soporte TI')).not.toBeInTheDocument();

    const expandirSec = screen.getByRole('button', { name: 'Expandir Secretaría Académica' });
    fireEvent.click(expandirSec);
    expect(screen.getByText('Soporte TI')).toBeInTheDocument();
  });
});
