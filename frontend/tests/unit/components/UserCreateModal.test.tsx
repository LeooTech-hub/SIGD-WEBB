import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import UserCreateModal from "@/components/administracion/UserCreateModal";
import type { CatalogosInstitucionalesUsuario } from "@/types/usuarioAdmin";

const AREA_DIR = "11111111-1111-4111-8111-111111111111";
const AREA_TES = "22222222-2222-4222-8222-222222222222";
const CARGO_DIR = "33333333-3333-4333-8333-333333333333";
const CARGO_ADMIN = "44444444-4444-4444-8444-444444444444";
const CARGO_TES = "55555555-5555-4555-8555-555555555555";
const ROL_DIR = "66666666-6666-4666-8666-666666666666";
const ROL_ADMIN = "77777777-7777-4777-8777-777777777777";
const ROL_TES = "88888888-8888-4888-8888-888888888888";

function crearCatalogos(actorEsSuperAdmin = true): CatalogosInstitucionalesUsuario {
  return {
    tiposDocumento: [
      { codigo: "DNI", descripcion: "Documento Nacional de Identidad", largo: 8, requiereRuc: false },
      { codigo: "CE", descripcion: "Carné de Extranjería", largo: 12, requiereRuc: false },
      { codigo: "PASAPORTE", descripcion: "Pasaporte", largo: 12, requiereRuc: false },
    ],
    areas: [
      { id: AREA_DIR, codigo: "DIR", nombre: "Dirección General", padreId: null, path: "a.DIR", nivel: 1 },
      { id: AREA_TES, codigo: "TESORERIA", nombre: "Tesorería", padreId: AREA_DIR, path: "a.DIR.a.TESORERIA", nivel: 2 },
    ],
    cargos: [
      { id: CARGO_DIR, codigo: "DIRECTOR_GENERAL", nombre: "Director General", descripcion: "Titular de Dirección.", rolInstitucional: "Director" },
      { id: CARGO_ADMIN, codigo: "ADMINISTRADOR_SISTEMA", nombre: "Administrador de Plataforma SIGD", descripcion: "Soporte técnico.", rolInstitucional: null },
      { id: CARGO_TES, codigo: "TESORERO", nombre: "Tesorero", descripcion: "Gestión financiera de pagos TUPA.", rolInstitucional: "Responsable de Tesorería" },
    ],
    roles: [
      {
        id: ROL_DIR,
        codigo: "DIRECTOR",
        nombre: "Autoridad Resolutiva",
        descripcion: "Emisión de resoluciones y firma digital.",
        alcanceMaximo: "GLOBAL",
        restringidoSuperAdmin: false,
        permisos: [{ codigo: "FIRMA_FIRMAR", nombre: "Firmar documentos oficiales", ambito: "GLOBAL" }],
      },
      {
        id: ROL_ADMIN,
        codigo: "ADMINISTRADOR",
        nombre: "Superadministrador del Sistema",
        descripcion: "Control total de la plataforma.",
        alcanceMaximo: "GLOBAL",
        restringidoSuperAdmin: true,
        permisos: [{ codigo: "usuarios:gestionar", nombre: "Crear, editar y desactivar usuarios", ambito: "GLOBAL" }],
      },
      {
        id: ROL_TES,
        codigo: "TESORERO",
        nombre: "Operador de Tesorería",
        descripcion: "Registro y validación de pagos TUPA 2026.",
        alcanceMaximo: "AREA",
        restringidoSuperAdmin: false,
        permisos: [{ codigo: "tesoreria:validar", nombre: "Verificar, rechazar o anular pagos", ambito: "GLOBAL" }],
      },
    ],
    matrizAreaCargo: [
      { areaId: AREA_DIR, cargoId: CARGO_DIR, esTitular: true },
      { areaId: AREA_DIR, cargoId: CARGO_ADMIN, esTitular: false },
      { areaId: AREA_TES, cargoId: CARGO_TES, esTitular: true },
    ],
    matrizCargoRol: [
      { cargoId: CARGO_DIR, rolId: ROL_DIR, esPredeterminado: true, alcancesPermitidos: ["GLOBAL", "SUBAREAS"], alcancePredeterminado: "GLOBAL" },
      { cargoId: CARGO_ADMIN, rolId: ROL_ADMIN, esPredeterminado: true, alcancesPermitidos: ["GLOBAL"], alcancePredeterminado: "GLOBAL" },
      { cargoId: CARGO_TES, rolId: ROL_TES, esPredeterminado: true, alcancesPermitidos: ["AREA"], alcancePredeterminado: "AREA" },
    ],
    actorEsSuperAdmin,
  };
}

describe("UserCreateModal — Formulario estructurado y selectores dependientes", () => {
  it("renderiza las 3 secciones con z-index superior al navbar y campos anti-autocompletado", () => {
    const catalogos = crearCatalogos();
    render(
      <UserCreateModal
        areas={catalogos.areas}
        cargos={catalogos.cargos}
        roles={catalogos.roles}
        catalogosInstitucionales={catalogos}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("z-[110]");
    expect(screen.getByText(/Información personal/i)).toBeInTheDocument();
    expect(screen.getByText(/Información institucional y competencias/i)).toBeInTheDocument();
    expect(screen.getByText(/Credenciales de acceso/i)).toBeInTheDocument();

    expect(screen.getByLabelText("Teléfono")).toHaveAttribute("type", "tel");
    expect(screen.getByLabelText("Teléfono")).toHaveAttribute("autocomplete", "off");
    expect(screen.getByLabelText("Contraseña inicial")).toHaveAttribute("autocomplete", "new-password");
  });

  it("filtra cargos por área, preselecciona rol compatible, muestra vista previa y resetea al cambiar área", async () => {
    const user = userEvent.setup();
    const catalogos = crearCatalogos();
    render(
      <UserCreateModal
        areas={catalogos.areas}
        cargos={catalogos.cargos}
        roles={catalogos.roles}
        catalogosInstitucionales={catalogos}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );

    const selectArea = screen.getByLabelText("Área");
    const selectCargo = screen.getByLabelText("Cargo") as HTMLSelectElement;
    const selectRol = screen.getByLabelText("Rol") as HTMLSelectElement;

    expect(screen.queryByLabelText(/Alcance/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Rol institucional/i)).not.toBeInTheDocument();

    expect(selectCargo).toBeDisabled();
    await user.selectOptions(selectArea, AREA_DIR);
    expect(selectCargo).not.toBeDisabled();
    expect(Array.from(selectCargo.options).map((o) => o.textContent)).toContain("Director General");
    expect(Array.from(selectCargo.options).map((o) => o.textContent)).not.toContain("Tesorero");

    await user.selectOptions(selectCargo, CARGO_DIR);
    await waitFor(() => expect(selectRol.value).toBe(ROL_DIR));
    expect(screen.getByText("Firmar documentos oficiales")).toBeInTheDocument();

    // Cambiar de área debe limpiar las selecciones previas incompatibles
    await user.selectOptions(selectArea, AREA_TES);
    await waitFor(() => expect(selectCargo.value).toBe(""));
    expect(Array.from(selectCargo.options).map((o) => o.textContent)).toContain("Tesorero");
    expect(Array.from(selectCargo.options).map((o) => o.textContent)).not.toContain("Director General");
  });

  it("oculta el rol Superadministrador cuando el actor no es SUPER_ADMIN y valida teléfono sin correos", async () => {
    const user = userEvent.setup();
    const catalogos = crearCatalogos(false);
    const onSave = vi.fn();
    render(
      <UserCreateModal
        areas={catalogos.areas}
        cargos={catalogos.cargos}
        roles={catalogos.roles}
        catalogosInstitucionales={catalogos}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );

    await user.selectOptions(screen.getByLabelText("Área"), AREA_DIR);
    await user.selectOptions(screen.getByLabelText("Cargo"), CARGO_ADMIN);
    const selectRol = screen.getByLabelText("Rol") as HTMLSelectElement;
    expect(Array.from(selectRol.options).map((o) => o.textContent)).not.toContain("Superadministrador del Sistema");

    await user.type(screen.getByLabelText("Teléfono"), "intruso@iestpsuiza.edu.pe");
    expect(await screen.findByText(/corresponde a un teléfono, no a un correo/i)).toBeInTheDocument();
  });

  it("genera contraseña segura que coincide con confirmación y envía payload completo", async () => {
    const user = userEvent.setup();
    const catalogos = crearCatalogos(true);
    const onSave = vi.fn().mockResolvedValue({});
    render(
      <UserCreateModal
        areas={catalogos.areas}
        cargos={catalogos.cargos}
        roles={catalogos.roles}
        catalogosInstitucionales={catalogos}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    );

    await user.type(screen.getByLabelText("Documento"), "74851299");
    await user.type(screen.getByLabelText("Nombres"), "María");
    await user.type(screen.getByLabelText("Apellidos"), "Rojas Pérez");
    await user.type(screen.getByLabelText("Correo institucional"), "mrojas@iestpsuiza.edu.pe");
    await user.type(screen.getByLabelText("Teléfono"), "961888777");
    await user.selectOptions(screen.getByLabelText("Área"), AREA_TES);
    await user.selectOptions(screen.getByLabelText("Cargo"), CARGO_TES);
    await user.click(screen.getByRole("button", { name: /Generar contraseña segura/i }));
    await user.click(screen.getByRole("button", { name: "Registrar usuario" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        tipoDocumento: "DNI",
        numeroDocumento: "74851299",
        correo: "mrojas@iestpsuiza.edu.pe",
        telefono: "961888777",
        areaId: AREA_TES,
        cargoId: CARGO_TES,
        rolId: ROL_TES,
      }),
    );
    expect(onSave.mock.calls[0][0].alcance).toBeUndefined();
  });
});
