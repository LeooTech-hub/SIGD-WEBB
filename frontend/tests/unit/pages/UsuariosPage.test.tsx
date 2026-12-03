import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import UsuariosPage from "@/pages/administracion/UsuariosPage";
import { PERMISOS } from "@/auth/permissions";
import { useAuthStore } from "@/stores/authStore";
import { ApiHttpError } from "@/types/api";
import { DEBOUNCE_BUSQUEDA_MS, type Usuario } from "@/types/usuarioAdmin";

const get = vi.fn();
const put = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const del = vi.fn();
const AREA_ID = "11111111-1111-4111-8111-111111111111";
const CARGO_ID = "22222222-2222-4222-8222-222222222222";
const CARGO_2_ID = "33333333-3333-4333-8333-333333333333";
const ROL_ID = "44444444-4444-4444-8444-444444444444";

vi.mock("@/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    put: (...args: unknown[]) => put(...args),
    post: (...args: unknown[]) => post(...args),
    patch: (...args: unknown[]) => patch(...args),
    delete: (...args: unknown[]) => del(...args),
  },
}));

const USUARIOS: Usuario[] = [
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    idPersona: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    nombre: "Juan Carlos Pérez",
    documento: "71234567",
    correo: "jperez@iestpsuiza.edu.pe",
    areaId: AREA_ID,
    area: "Mesa de Partes",
    cargoId: CARGO_ID,
    cargo: "Asistente Administrativo",
    rolInstitucional: "Operador de Mesa de Partes",
    rolId: ROL_ID,
    rol: "Operador",
    rolIds: [ROL_ID],
    roles: [{ id: ROL_ID, nombre: "Operador" }],
    estado: "Activo",
    ultimoAcceso: "29/08/2026 09:42",
  },
  {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    idPersona: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    nombre: "María Fernanda López",
    documento: "74561238",
    correo: "mlopez@iestpsuiza.edu.pe",
    areaId: AREA_ID,
    area: "Secretaría Académica",
    cargoId: CARGO_ID,
    cargo: "Secretaria Académica",
    rolId: ROL_ID,
    rol: "Responsable de Área",
    rolIds: [ROL_ID],
    roles: [{ id: ROL_ID, nombre: "Responsable de Área" }],
    estado: "Inactivo",
    ultimoAcceso: "29/08/2026 08:35",
  },
];

function montarConProvider() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <UsuariosPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function problemaDuplicado(campo: string, motivo: string) {
  return new ApiHttpError({
    type: "https://sigd.iestpsuiza.edu.pe/errors/conflict",
    title: "Conflicto de unicidad institucional",
    status: 409,
    detail: "Ya existe un usuario registrado con el mismo valor.",
    instance: "/api/v1/admin/usuarios/1",
    code: "ERR_USUARIO_DUPLICADO",
    category: "Conflict",
    correlationId: "9f1c3a52-0d8e-4c1a-9c3b-7d2e5a6b8c40",
    invalidParams: [{ name: campo, reason: motivo }],
    retryable: false,
  });
}

describe("UsuariosPage — ENT-M05-02 / T-FE-ADM-04 (filtrado y edición de usuarios)", () => {
  beforeEach(() => {
    get.mockImplementation((url: string) => url.includes("tablas-maestras")
      ? Promise.resolve({ data: { catalogos: [
        { clave: "areas", items: [{ id: AREA_ID, nombre: "Mesa de Partes" }] },
        { clave: "cargos", items: [
          { id: CARGO_ID, nombre: "Asistente Administrativo" },
          { id: CARGO_2_ID, nombre: "Jefe de Mesa de Partes" },
        ] },
        { clave: "roles", items: [{ id: ROL_ID, nombre: "Operador" }] },
      ] } })
      : Promise.resolve({ data: { datos: USUARIOS } }));
    put.mockResolvedValue({ data: USUARIOS[0] });
    post.mockResolvedValue({ data: USUARIOS[0] });
    patch.mockResolvedValue({ data: { ...USUARIOS[0], estado: "Inactivo" } });
    del.mockResolvedValue({
      data: {
        usuarioId: USUARIOS[0].id,
        eliminado: true,
        eliminadoEn: "2026-12-03T20:00:00.000Z",
        eliminadoPor: "99999999-9999-4999-8999-999999999999",
        motivo: "Cese de funciones administrativas en unidad",
        reasignadoAId: null,
        sesionesRevocadas: 1,
      },
    });
  });

  afterEach(() => {
    // Se restauran los temporizadores reales aunque un caso falle, para no
    // arrastrar la falsificación de timers a los casos siguientes.
    useAuthStore.setState({ usuario: null });
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("renderiza los usuarios devueltos por GET /api/v1/usuarios", async () => {
    montarConProvider();

    expect(
      await screen.findByText("Juan Carlos Pérez"),
    ).toBeInTheDocument();
    expect(screen.getByText("María Fernanda López")).toBeInTheDocument();
    const tabla = screen.getByRole("table");
    expect(within(tabla).getByRole("columnheader", { name: "Rol" })).toBeInTheDocument();
    expect(within(tabla).queryByRole("columnheader", { name: /Rol institucional/i })).not.toBeInTheDocument();
    expect(within(tabla).queryByRole("columnheader", { name: /Rol de acceso al sistema/i })).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(
      "/api/v1/admin/usuarios",
      expect.objectContaining({ params: expect.any(Object) }),
    );
  });

  it("expone los filtros de servidor por unidad orgánica, rol y estado", async () => {
    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    expect(screen.getByLabelText("Unidad orgánica")).toBeInTheDocument();
    expect(screen.getByLabelText("Rol asignado")).toBeInTheDocument();
    expect(screen.getByLabelText("Estado")).toBeInTheDocument();
  });

  it("aplica el filtro de estado sin volver a escribir código de filtrado local", async () => {
    const usuario = userEvent.setup();
    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    await usuario.selectOptions(screen.getByLabelText("Estado"), "Inactivo");

    await waitFor(() => {
      const ultimaLlamada = get.mock.calls.at(-1)?.[1] as {
        params: Record<string, unknown>;
      };
      expect(ultimaLlamada.params.estado).toBe("INACTIVO");
    });
  });

  it("aplaza la consulta del buscador mediante debounce de 300 ms", async () => {
    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    // Los temporizadores falsos se activan solo tras el primer render para
    // que la resolución de la consulta inicial no quede congelada.
    vi.useFakeTimers();

    const llamadasIniciales = get.mock.calls.length;
    fireEvent.change(screen.getByLabelText("Buscar usuario"), {
      target: { value: "Pérez" },
    });

    // La pulsación no debe disparar peticiones de forma inmediata.
    expect(get.mock.calls.length).toBe(llamadasIniciales);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEBOUNCE_BUSQUEDA_MS);
    });

    const ultimaLlamada = get.mock.calls.at(-1)?.[1] as {
      params: Record<string, unknown>;
    };
    expect(ultimaLlamada.params.busqueda).toBe("Pérez");
  });

  it("abre el modal de administración con los datos del usuario seleccionado", async () => {
    const usuario = userEvent.setup();
    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    const fila = screen.getByText("Juan Carlos Pérez").closest("tr");
    expect(fila).not.toBeNull();
    await usuario.click(within(fila as HTMLElement).getByRole("button", { name: "Administrar" }));

    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByLabelText("Correo institucional")).toHaveValue(
      "jperez@iestpsuiza.edu.pe",
    );
    expect(within(dialogo).getByLabelText("Cargo")).toHaveValue(CARGO_ID);
  });

  it("persiste la edición con PUT /api/v1/usuarios/:id y refresca la tabla sin F5", async () => {
    const usuario = userEvent.setup();
    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    const fila = screen.getByText("Juan Carlos Pérez").closest("tr");
    await usuario.click(within(fila as HTMLElement).getByRole("button", { name: "Administrar" }));

    const dialogo = await screen.findByRole("dialog");
    await usuario.selectOptions(within(dialogo).getByLabelText("Cargo"), CARGO_2_ID);
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }));

    await waitFor(() => {
      expect(put).toHaveBeenCalledWith(
        "/api/v1/admin/usuarios/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        expect.objectContaining({ cargoId: CARGO_2_ID }),
      );
    });

    expect(
      await screen.findByText(
        "Los cambios fueron registrados correctamente.",
      ),
    ).toBeInTheDocument();
  });

  it("expone el error RFC 7807 en el campo infractor ante un 409 Conflict de correo duplicado", async () => {
    put.mockRejectedValueOnce(
      problemaDuplicado(
        "correo",
        "Ya existe una cuenta institucional registrada con este correo.",
      ),
    );

    const usuario = userEvent.setup();
    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    const fila = screen.getByText("Juan Carlos Pérez").closest("tr");
    await usuario.click(within(fila as HTMLElement).getByRole("button", { name: "Administrar" }));

    const dialogo = await screen.findByRole("dialog");
    const campoCorreo = within(dialogo).getByLabelText("Correo institucional");
    // Correo del dominio institucional: la validación de cliente lo acepta y
    // el conflicto de duplicidad lo devuelve el servidor como 409.
    await usuario.clear(campoCorreo);
    await usuario.type(campoCorreo, "jperez@iestpsuiza.edu.pe");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }));

    expect(
      await within(dialogo).findByText(
        "Ya existe una cuenta institucional registrada con este correo.",
      ),
    ).toBeInTheDocument();
    expect(campoCorreo).toHaveAttribute("aria-invalid", "true");
  });

  it("rechaza en cliente un correo fuera del dominio institucional y no llama a la API", async () => {
    const usuario = userEvent.setup();
    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    const fila = screen.getByText("Juan Carlos Pérez").closest("tr");
    await usuario.click(within(fila as HTMLElement).getByRole("button", { name: "Administrar" }));

    const dialogo = await screen.findByRole("dialog");
    const campoCorreo = within(dialogo).getByLabelText("Correo institucional");
    await usuario.clear(campoCorreo);
    await usuario.type(campoCorreo, "jperez@gmail.com");
    await usuario.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }));

    expect(
      await within(dialogo).findByText(
        "El correo debe pertenecer al dominio @iestpsuiza.edu.pe.",
      ),
    ).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
  });

  it("permite seleccionar rol institucional al registrar un nuevo usuario y lo envía en POST /api/v1/admin/usuarios", async () => {
    const usuario = userEvent.setup();
    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    await usuario.click(screen.getByRole("button", { name: "Registrar usuario" }));
    const dialogo = await screen.findByRole("dialog");

    await usuario.type(within(dialogo).getByLabelText("Documento"), "78901234");
    await usuario.type(within(dialogo).getByLabelText("Nombres"), "Carlos");
    await usuario.type(within(dialogo).getByLabelText("Apellidos"), "Mendoza Ruiz");
    await usuario.type(within(dialogo).getByLabelText("Correo institucional"), "cmendoza@iestpsuiza.edu.pe");
    await usuario.type(within(dialogo).getByLabelText("Contraseña inicial"), "ClaveSegura2026!");
    await usuario.type(within(dialogo).getByLabelText("Confirmación de contraseña"), "ClaveSegura2026!");
    await usuario.selectOptions(within(dialogo).getByLabelText("Área"), AREA_ID);
    await usuario.selectOptions(within(dialogo).getByLabelText("Cargo"), CARGO_ID);
    await usuario.selectOptions(within(dialogo).getByLabelText("Rol"), ROL_ID);

    await usuario.click(within(dialogo).getByRole("button", { name: "Registrar usuario" }));

    await waitFor(() => {
      expect(post).toHaveBeenCalledWith(
        "/api/v1/admin/usuarios",
        expect.objectContaining({
          numeroDocumento: "78901234",
          correo: "cmendoza@iestpsuiza.edu.pe",
          rolId: ROL_ID,
        }),
      );
    });
    expect(
      await screen.findByText("El usuario fue registrado correctamente y ya puede iniciar sesión."),
    ).toBeInTheDocument();
  });

  it("navega páginas del servidor con Siguiente y reinicia a página 1 al filtrar", async () => {
    const usuario = userEvent.setup();
    get.mockImplementation((url: string) => url.includes("tablas-maestras")
      ? Promise.resolve({ data: { catalogos: [
        { clave: "areas", items: [{ id: AREA_ID, nombre: "Mesa de Partes" }] },
        { clave: "cargos", items: [{ id: CARGO_ID, nombre: "Asistente Administrativo" }] },
        { clave: "roles", items: [{ id: ROL_ID, nombre: "Operador" }] },
      ] } })
      : Promise.resolve({
        data: {
          datos: USUARIOS,
          paginacion: { pagina: 1, limite: 10, total: 22, totalPaginas: 3 },
        },
      }));

    montarConProvider();
    await screen.findByText("22 cuentas · Página 1 de 3");

    await usuario.click(screen.getByRole("button", { name: "Siguiente" }));
    await waitFor(() => {
      const params = get.mock.calls.at(-1)?.[1]?.params as Record<string, unknown>;
      expect(params.pagina).toBe(2);
    });

    await usuario.selectOptions(screen.getByLabelText("Estado"), "Activo");
    await waitFor(() => {
      const params = get.mock.calls.at(-1)?.[1]?.params as Record<string, unknown>;
      expect(params.estado).toBe("ACTIVO");
      expect(params.pagina).toBe(1);
    });
  });

  it("renderiza los cuatro botones de acción incluyendo Eliminar y ejecuta baja lógica tras confirmación", async () => {
    const usuario = userEvent.setup();
    get.mockImplementation((url: string) => {
      if (url.includes("/dependencias")) {
        return Promise.resolve({
          data: {
            usuarioId: USUARIOS[0].id,
            expedientesPendientes: 0,
            encargaturasActivas: 0,
            facultadesActivas: 0,
            pagosPendientes: 0,
            requiereReasignacion: false,
            candidatosReasignacion: [],
          },
        });
      }
      if (url.includes("tablas-maestras")) {
        return Promise.resolve({
          data: {
            catalogos: [
              { clave: "areas", items: [{ id: AREA_ID, nombre: "Mesa de Partes" }] },
              { clave: "cargos", items: [{ id: CARGO_ID, nombre: "Asistente Administrativo" }] },
              { clave: "roles", items: [{ id: ROL_ID, nombre: "Operador" }] },
            ],
          },
        });
      }
      return Promise.resolve({ data: { datos: USUARIOS } });
    });

    useAuthStore.setState({
      usuario: {
        id: USUARIOS[1].id,
        nombreCompleto: USUARIOS[1].nombre,
        correo: USUARIOS[1].correo,
        rol: "SUPER_ADMIN",
        areaId: AREA_ID,
        permisos: [PERMISOS.USUARIOS_LEER, PERMISOS.USUARIOS_GESTIONAR, PERMISOS.USUARIOS_ELIMINAR],
      },
    });

    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    const filaObjetivo = screen.getByText("Juan Carlos Pérez").closest("tr") as HTMLElement;
    const filaPropia = screen.getByText("María Fernanda López").closest("tr") as HTMLElement;

    expect(within(filaObjetivo).getByRole("button", { name: "Administrar" })).toBeInTheDocument();
    expect(within(filaObjetivo).getByRole("button", { name: "Conmutar estado" })).toBeInTheDocument();
    expect(within(filaObjetivo).getByRole("button", { name: "Bloquear" })).toBeInTheDocument();
    const btnEliminar = within(filaObjetivo).getByRole("button", { name: /Eliminar/i });
    expect(btnEliminar).not.toBeDisabled();

    // Auto-eliminación bloqueada visualmente en cuenta propia
    expect(within(filaPropia).getByRole("button", { name: /Eliminar/i })).toBeDisabled();

    await usuario.click(btnEliminar);
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText("Confirmar eliminación de usuario")).toBeInTheDocument();

    await usuario.type(
      within(dialogo).getByLabelText(/Motivo de eliminación/i),
      "Cese de contrato de personal de ventanilla",
    );
    await usuario.click(within(dialogo).getByRole("button", { name: /Confirmar eliminación/i }));

    await waitFor(() => {
      expect(del).toHaveBeenCalledWith(
        `/api/v1/admin/usuarios/${USUARIOS[0].id}`,
        { data: { motivo: "Cese de contrato de personal de ventanilla" } },
      );
    });
    expect(
      await screen.findByText(/La cuenta del usuario fue eliminada de forma lógica/i),
    ).toBeInTheDocument();
  });

  it("oculta el botón Eliminar si el usuario no posee el permiso usuarios:eliminar", async () => {
    useAuthStore.setState({
      usuario: {
        id: "99999999-9999-4999-8999-999999999999",
        nombreCompleto: "Admin Operativo",
        correo: "aoperativo@iestpsuiza.edu.pe",
        rol: "DIRECTOR",
        areaId: AREA_ID,
        permisos: [PERMISOS.USUARIOS_LEER, PERMISOS.USUARIOS_GESTIONAR],
      },
    });

    montarConProvider();
    await screen.findByText("Juan Carlos Pérez");

    const fila = screen.getByText("Juan Carlos Pérez").closest("tr") as HTMLElement;
    expect(within(fila).getByRole("button", { name: "Administrar" })).toBeInTheDocument();
    expect(within(fila).queryByRole("button", { name: /Eliminar/i })).not.toBeInTheDocument();
  });
});
