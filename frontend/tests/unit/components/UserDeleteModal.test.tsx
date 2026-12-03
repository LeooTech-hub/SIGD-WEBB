import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import UserDeleteModal from "../../../src/components/administracion/UserDeleteModal";
import type {
  DependenciasUsuarioEliminacion,
  Usuario,
} from "../../../src/types/usuarioAdmin";

const USUARIO_PRUEBA: Usuario = {
  id: "22222222-2222-4222-8222-222222222222",
  idPersona: "33333333-3333-4333-8333-333333333333",
  nombre: "Lucía Paredes Rojas",
  nombres: "Lucía",
  apellidos: "Paredes Rojas",
  telefono: "987654321",
  tipoDocumento: "DNI",
  documento: "71234567",
  correo: "lparedes@iestpsuiza.edu.pe",
  areaId: "44444444-4444-4444-8444-444444444444",
  area: "Mesa de Partes",
  cargoId: "55555555-5555-4555-8555-555555555555",
  cargo: "Asistente de Mesa de Partes",
  rolId: "66666666-6666-4666-8666-666666666666",
  rol: "Mesa de Partes",
  rolIds: ["66666666-6666-4666-8666-666666666666"],
  roles: [{ id: "66666666-6666-4666-8666-666666666666", nombre: "Mesa de Partes" }],
  alcance: "AREA",
  estado: "Activo",
  ultimoAcceso: "03/12/2026",
};

const SIN_DEPENDENCIAS: DependenciasUsuarioEliminacion = {
  usuarioId: USUARIO_PRUEBA.id,
  expedientesPendientes: 0,
  encargaturasActivas: 0,
  facultadesActivas: 0,
  pagosPendientes: 0,
  requiereReasignacion: false,
  candidatosReasignacion: [],
};

describe("UserDeleteModal", () => {
  it("muestra todos los datos del usuario, advertencia y exige motivo mínimo de 10 caracteres", async () => {
    const user = userEvent.setup();
    const cargarDependencias = vi.fn().mockResolvedValue(SIN_DEPENDENCIAS);
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <UserDeleteModal
        usuario={USUARIO_PRUEBA}
        cargarDependencias={cargarDependencias}
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );

    expect(await screen.findByText("Lucía Paredes Rojas")).toBeInTheDocument();
    expect(screen.getByText("lparedes@iestpsuiza.edu.pe")).toBeInTheDocument();
    expect(screen.getByText("71234567")).toBeInTheDocument();
    expect(screen.getByText("Asistente de Mesa de Partes")).toBeInTheDocument();
    expect(screen.getByText(/Consecuencias de la eliminación:/i)).toBeInTheDocument();

    const btnConfirmar = screen.getByRole("button", { name: /Confirmar eliminación/i });
    await waitFor(() => expect(btnConfirmar).toBeDisabled());

    const inputMotivo = screen.getByLabelText(/Motivo de eliminación/i);
    await user.type(inputMotivo, "Corto");
    expect(btnConfirmar).toBeDisabled();
    expect(screen.getByText(/al menos 10 caracteres/i)).toBeInTheDocument();

    await user.clear(inputMotivo);
    await user.type(inputMotivo, "Cese definitivo de funciones por término de contrato");
    expect(btnConfirmar).not.toBeDisabled();

    await user.click(btnConfirmar);
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(USUARIO_PRUEBA.id, {
        motivo: "Cese definitivo de funciones por término de contrato",
      });
    });

    await user.click(screen.getByRole("button", { name: /Cancelar/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("solicita reasignación obligatoria cuando existen dependencias operativas activas", async () => {
    const user = userEvent.setup();
    const cargarDependencias = vi.fn().mockResolvedValue({
      usuarioId: USUARIO_PRUEBA.id,
      expedientesPendientes: 3,
      encargaturasActivas: 1,
      facultadesActivas: 0,
      pagosPendientes: 0,
      requiereReasignacion: true,
      candidatosReasignacion: [
        {
          id: "77777777-7777-4777-8777-777777777777",
          nombre: "Carlos Vega",
          correo: "cvega@iestpsuiza.edu.pe",
          area: "Mesa de Partes",
          rol: "Mesa de Partes",
        },
        {
          id: "88888888-8888-4888-8888-888888888888",
          nombre: "María Salas",
          correo: "msalas@iestpsuiza.edu.pe",
          area: "Secretaría Académica",
          rol: "Especialista",
        },
      ],
    } satisfies DependenciasUsuarioEliminacion);
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <UserDeleteModal
        usuario={USUARIO_PRUEBA}
        cargarDependencias={cargarDependencias}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const selectReasignar = await screen.findByLabelText(/Reasignar responsabilidades a/i);
    await user.type(
      screen.getByLabelText(/Motivo de eliminación/i),
      "Traslado administrativo con entrega de cargo",
    );

    const btnConfirmar = screen.getByRole("button", { name: /Confirmar eliminación/i });
    expect(btnConfirmar).toBeDisabled();

    await user.selectOptions(selectReasignar, "77777777-7777-4777-8777-777777777777");
    expect(btnConfirmar).not.toBeDisabled();

    await user.click(btnConfirmar);
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(USUARIO_PRUEBA.id, {
        motivo: "Traslado administrativo con entrega de cargo",
        reasignarAId: "77777777-7777-4777-8777-777777777777",
      });
    });
  });
});
