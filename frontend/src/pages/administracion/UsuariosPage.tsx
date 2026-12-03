import { useState } from "react";
import { Trash2 } from "lucide-react";

import AdminPageHeader from "../../components/administracion/AdminPageHeader";
import UserEditModal from "../../components/administracion/UserEditModal";
import UserCreateModal from "../../components/administracion/UserCreateModal";
import UserDeleteModal from "../../components/administracion/UserDeleteModal";
import { PERMISOS, tienePermiso } from "../../auth/permissions";
import { useAuthStore } from "../../stores/authStore";
import { useUsuariosAdmin } from "../../hooks/useUsuariosAdmin";
import type { ApiHttpError } from "../../types/api";
import type { EliminarUsuarioDTO, EstadoUsuario, Usuario } from "../../types/usuarioAdmin";

function estiloEstado(estado: EstadoUsuario) {
  if (estado === "Activo") return "bg-emerald-100 text-emerald-700";
  if (estado === "Bloqueado") return "bg-amber-100 text-amber-800";
  return "bg-slate-200 text-slate-700";
}

export default function UsuariosPage() {
  const [mensaje, setMensaje] = useState("");
  const [errorServidor, setErrorServidor] = useState("");
  const [creando, setCreando] = useState(false);
  const [usuarioAEliminar, setUsuarioAEliminar] = useState<Usuario | null>(null);
  const usuarioAutenticado = useAuthStore((state) => state.usuario);
  const puedeGestionar = !usuarioAutenticado || tienePermiso(usuarioAutenticado.permisos, PERMISOS.USUARIOS_GESTIONAR);
  const puedeEliminar = !usuarioAutenticado || tienePermiso(usuarioAutenticado.permisos, PERMISOS.USUARIOS_ELIMINAR);

  const {
    usuarios,
    totalUsuarios,
    pagina,
    setPagina,
    totalPaginas,
    busqueda,
    setBusqueda,
    areaId,
    setAreaId,
    rolId,
    setRolId,
    estado,
    setEstado,
    usuarioEditando,
    setUsuarioEditando,
    actualizarUsuario,
    conmutarEstado,
    cambiarEstado,
    crearUsuario,
    eliminarUsuario,
    isLoading,
    isFetching,
    error,
    guardarPendiente,
    eliminarPendiente,
    catalogos,
    catalogosInstitucionales,
  } = useUsuariosAdmin();

  async function guardar(usuarioActualizado: Parameters<typeof actualizarUsuario>[0]) {
    setErrorServidor("");
    try {
      await actualizarUsuario(usuarioActualizado);
      setUsuarioEditando(null);
      setMensaje("Los cambios fueron registrados correctamente.");
    } catch (error) {
      // El error se propaga para que el modal mapee los `invalidParams` de
      // RFC 7807 al campo infractor; aquí solo se informa el fallo global.
      setMensaje("");
      setErrorServidor(
        "No se pudo guardar la modificación. Revise los campos marcados e intente nuevamente.",
      );
      throw error;
    }
  }

  async function alternarEstado(id: string) {
    setErrorServidor("");
    try {
      await conmutarEstado(id);
      setMensaje("El estado operativo fue actualizado.");
    } catch (causa) {
      setMensaje("");
      const detalle = (causa as ApiHttpError)?.problemDetails?.detail || (causa instanceof Error ? causa.message : "");
      setErrorServidor(detalle || "No se pudo conmutar el estado del usuario.");
    }
  }

  async function alternarBloqueo(id: string, estadoActual: EstadoUsuario) {
    setErrorServidor("");
    try {
      await cambiarEstado(id, estadoActual === "Bloqueado" ? "Activo" : "Bloqueado");
      setMensaje(estadoActual === "Bloqueado" ? "La cuenta fue desbloqueada." : "La cuenta fue bloqueada y sus sesiones fueron revocadas.");
    } catch (causa) {
      setMensaje("");
      const detalle = (causa as ApiHttpError)?.problemDetails?.detail || (causa instanceof Error ? causa.message : "");
      setErrorServidor(detalle || "No se pudo cambiar el bloqueo de la cuenta.");
    }
  }

  async function confirmarEliminacion(usuarioId: string, datos: EliminarUsuarioDTO) {
    setErrorServidor("");
    try {
      await eliminarUsuario(usuarioId, datos);
      setUsuarioAEliminar(null);
      setMensaje("La cuenta del usuario fue eliminada de forma lógica y sus accesos fueron revocados.");
    } catch (causa) {
      setMensaje("");
      const detalle =
        (causa as ApiHttpError)?.problemDetails?.detail ||
        (causa instanceof Error ? causa.message : "");
      setErrorServidor(detalle || "No se pudo eliminar la cuenta del usuario.");
      throw causa;
    }
  }

  return (
    <main className="sigd-admin-page min-h-screen bg-slate-100 text-slate-900">
      <AdminPageHeader
        title="Gestión de Usuarios"
        description="Administración de cuentas, áreas, cargos, roles y estados."
      />

      <section className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <p className="text-sm text-slate-600">
            Directorio institucional de {totalUsuarios} cuentas registradas.
            Búsqueda en tiempo real y filtro por estado operativo.
          </p>
          {puedeGestionar && (
            <button
              type="button"
              onClick={() => setCreando(true)}
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
            >
              Registrar usuario
            </button>
          )}
          {isFetching && !isLoading && (
            <span
              role="status"
              aria-live="polite"
              className="rounded-lg bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-700"
            >
              Consultando directorio institucional...
            </span>
          )}
        </div>

        {mensaje && (
          <div
            role="status"
            aria-live="polite"
            className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
          >
            {mensaje}
          </div>
        )}

        {errorServidor && (
          <div
            role="alert"
            aria-live="assertive"
            className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {errorServidor}
          </div>
        )}

        {error && (
          <div
            role="alert"
            aria-live="assertive"
            className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            No fue posible consultar el directorio institucional. Intente nuevamente.
          </div>
        )}

        <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="busqueda" className="mb-2 block text-sm font-semibold">
                Buscar usuario
              </label>
              <input
                id="busqueda"
                value={busqueda}
                onChange={(event) => setBusqueda(event.target.value)}
                placeholder="Nombre, DNI, correo o área"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="area" className="mb-2 block text-sm font-semibold">
                Unidad orgánica
              </label>
              <select
                id="area"
                value={areaId}
                onChange={(event) => setAreaId(event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              >
                <option value="">Todas</option>
                {catalogos.areas.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rol" className="mb-2 block text-sm font-semibold">
                Rol asignado
              </label>
              <select
                id="rol"
                value={rolId}
                onChange={(event) => setRolId(event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              >
                <option value="">Todos</option>
                {catalogos.roles.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="estado" className="mb-2 block text-sm font-semibold">
                Estado
              </label>
              <select
                id="estado"
                value={estado}
                onChange={(event) =>
                  setEstado(event.target.value as EstadoUsuario | "Todos")
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              >
                <option value="Todos">Todos</option>
                <option value="Activo">Activo</option>
                <option value="Inactivo">Inactivo</option>
                <option value="Bloqueado">Bloqueado</option>
              </select>
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-4">
            <h3 className="font-bold">Usuarios registrados</h3>
            <p className="mt-1 text-xs text-slate-500">
              {usuarios.length} resultado
              {usuarios.length === 1 ? "" : "s"}
            </p>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-2.5 py-3">Usuario</th>
                  <th className="px-2.5 py-3">DNI</th>
                  <th className="px-2.5 py-3">Área</th>
                  <th className="px-2.5 py-3">Cargo</th>
                  <th className="px-2.5 py-3">Rol</th>
                  <th className="px-2.5 py-3">Estado</th>
                  <th className="px-2.5 py-3">Último acceso</th>
                  <th className="sticky right-0 z-10 w-[215px] min-w-[205px] bg-slate-50 px-2.5 py-3 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.06)] lg:static lg:shadow-none">Acciones</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100" aria-busy={isLoading}>
                {isLoading && (
                  <tr>
                    <td colSpan={8} className="px-6 py-10 text-center">
                      <span className="sr-only">
                        Cargando directorio institucional de usuarios...
                      </span>
                      <div className="mx-auto w-full max-w-md space-y-2" aria-hidden="true">
                        {[0, 1, 2].map((fila) => (
                          <div
                            key={fila}
                            className="h-10 animate-pulse rounded-lg bg-slate-200"
                          />
                        ))}
                      </div>
                    </td>
                  </tr>
                )}

                {!isLoading && usuarios.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-6 py-10 text-center">
                      <div className="rounded-lg bg-blue-50 px-6 py-8 text-blue-600">
                        <p className="font-semibold">
                          No se registran usuarios institucionales
                        </p>
                        <p className="mt-1 text-sm">
                          Ajuste los filtros o consulte nuevamente para obtener
                          resultados.
                        </p>
                      </div>
                    </td>
                  </tr>
                )}

                {!isLoading &&
                  usuarios.map((usuario) => {
                    const esCuentaPropia = Boolean(
                      usuarioAutenticado?.id && usuarioAutenticado.id === usuario.id,
                    );
                    const eliminandoEstaCuenta =
                      eliminarPendiente && usuarioAEliminar?.id === usuario.id;

                    return (
                      <tr key={usuario.id} className="group hover:bg-slate-50">
                        <td className="max-w-[210px] px-2.5 py-3">
                          <p className="text-sm font-semibold leading-snug">{usuario.nombre}</p>
                          <p className="break-all text-xs text-slate-500">{usuario.correo}</p>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-xs font-medium sm:text-sm">
                          {usuario.documento}
                        </td>
                        <td className="max-w-[130px] px-2.5 py-3">
                          <p className="break-words text-xs font-medium sm:text-sm">{usuario.area}</p>
                        </td>
                        <td className="max-w-[140px] px-2.5 py-3 text-xs text-slate-600 sm:text-sm">
                          <span className="break-words">{usuario.cargo}</span>
                        </td>
                        <td className="max-w-[150px] px-2.5 py-3 text-xs sm:text-sm">
                          <span className="break-words">
                            {usuario.roles.map((rol) => rol.nombre).join(", ") || usuario.rol}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${estiloEstado(
                              usuario.estado,
                            )}`}
                          >
                            {usuario.estado}
                          </span>
                        </td>
                        <td className="max-w-[105px] px-2.5 py-3 text-xs text-slate-600">
                          {usuario.ultimoAcceso}
                        </td>
                        <td className="sticky right-0 z-10 w-[215px] min-w-[205px] bg-white/95 px-2.5 py-3 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] backdrop-blur-sm group-hover:bg-slate-50 lg:static lg:bg-transparent lg:shadow-none lg:backdrop-blur-none">
                          {puedeGestionar || puedeEliminar ? (
                            <div className="grid grid-cols-2 gap-1.5">
                              {puedeGestionar && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMensaje("");
                                      setErrorServidor("");
                                      setUsuarioEditando({ ...usuario });
                                    }}
                                    className="inline-flex items-center justify-center whitespace-nowrap rounded-lg border border-blue-300 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                                  >
                                    Administrar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void alternarEstado(usuario.id)}
                                    disabled={guardarPendiente || esCuentaPropia}
                                    className="inline-flex items-center justify-center whitespace-nowrap rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                                    title={
                                      esCuentaPropia
                                        ? "No puede desactivar su propia cuenta"
                                        : "Conmutar estado (Activo ↔ Inactivo)"
                                    }
                                  >
                                    Conmutar estado
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void alternarBloqueo(usuario.id, usuario.estado)
                                    }
                                    disabled={guardarPendiente || esCuentaPropia}
                                    className="inline-flex items-center justify-center whitespace-nowrap rounded-lg border border-amber-300 px-2 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50"
                                    title={
                                      esCuentaPropia
                                        ? "No puede bloquear su propia cuenta"
                                        : usuario.estado === "Bloqueado"
                                          ? "Desbloquear usuario"
                                          : "Bloquear usuario"
                                    }
                                  >
                                    {usuario.estado === "Bloqueado"
                                      ? "Desbloquear"
                                      : "Bloquear"}
                                  </button>
                                </>
                              )}
                              {puedeEliminar && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMensaje("");
                                    setErrorServidor("");
                                    setUsuarioAEliminar({ ...usuario });
                                  }}
                                  disabled={guardarPendiente || esCuentaPropia}
                                  aria-label={`Eliminar a ${usuario.nombre}`}
                                  title={
                                    esCuentaPropia
                                      ? "No puede eliminar su propia cuenta"
                                      : "Eliminar usuario del sistema"
                                  }
                                  className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-red-300 bg-red-50/70 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                  <span>
                                    {eliminandoEstaCuenta ? "Eliminando..." : "Eliminar"}
                                  </span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Solo lectura</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          {totalPaginas > 1 && (
            <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 text-sm">
              <span>{totalUsuarios} cuentas · Página {pagina} de {totalPaginas}</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={pagina <= 1 || isLoading}
                  onClick={() => setPagina((p) => Math.max(1, p - 1))}
                  className="rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={pagina >= totalPaginas || isLoading}
                  onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
                  className="rounded border border-slate-300 px-3 py-1 disabled:opacity-50"
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}
        </section>
      </section>

      {usuarioEditando && (
        <UserEditModal
          usuario={usuarioEditando}
          areas={catalogos.areas}
          cargos={catalogos.cargos}
          roles={catalogos.roles}
          catalogosInstitucionales={catalogosInstitucionales}
          onClose={() => {
            setMensaje("");
            setUsuarioEditando(null);
          }}
          onSave={guardar}
          onServerError={(err: ApiHttpError) => {
            if (err?.correlationId) {
              setErrorServidor(
                `Operación rechazada por el servidor. Código de correlación: ${err.correlationId}.`,
              );
            }
          }}
        />
      )}
      {creando && (
        <UserCreateModal
          areas={catalogos.areas}
          cargos={catalogos.cargos}
          roles={catalogos.roles}
          catalogosInstitucionales={catalogosInstitucionales}
          onClose={() => setCreando(false)}
          onSave={async (datos) => {
            setErrorServidor("");
            try {
              await crearUsuario(datos);
              setCreando(false);
              setMensaje("El usuario fue registrado correctamente y ya puede iniciar sesión.");
            } catch (error) {
              setMensaje("");
              const detalle = (error as ApiHttpError)?.problemDetails?.detail || (error instanceof Error ? error.message : "");
              setErrorServidor(detalle || "No se pudo registrar el usuario. Verifique duplicados y datos obligatorios.");
              throw error;
            }
          }}
        />
      )}
      {usuarioAEliminar && (
        <UserDeleteModal
          key={usuarioAEliminar.id}
          usuario={usuarioAEliminar}
          pendiente={eliminarPendiente}
          onClose={() => {
            if (!eliminarPendiente) {
              setUsuarioAEliminar(null);
            }
          }}
          onConfirm={confirmarEliminacion}
        />
      )}
    </main>
  );
}
