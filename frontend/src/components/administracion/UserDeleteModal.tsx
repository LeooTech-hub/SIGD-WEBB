import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";

import { obtenerDependenciasUsuario } from "../../services/adminUsuariosService";
import type { ApiHttpError } from "../../types/api";
import type {
  DependenciasUsuarioEliminacion,
  EliminarUsuarioDTO,
  Usuario,
} from "../../types/usuarioAdmin";

interface Props {
  usuario: Usuario;
  pendiente?: boolean;
  cargarDependencias?: (id: string) => Promise<DependenciasUsuarioEliminacion>;
  onClose: () => void;
  onConfirm: (usuarioId: string, datos: EliminarUsuarioDTO) => Promise<unknown>;
}

const LONGITUD_MINIMA_MOTIVO = 10;

export default function UserDeleteModal({
  usuario,
  pendiente = false,
  cargarDependencias = obtenerDependenciasUsuario,
  onClose,
  onConfirm,
}: Props) {
  const [motivo, setMotivo] = useState("");
  const [reasignarAId, setReasignarAId] = useState("");
  const [dependencias, setDependencias] = useState<DependenciasUsuarioEliminacion | null>(null);
  const [cargandoDependencias, setCargandoDependencias] = useState(true);
  const [errorModal, setErrorModal] = useState("");

  useEffect(() => {
    let activo = true;

    cargarDependencias(usuario.id)
      .then((res) => {
        if (!activo) return;
        setDependencias(res);
        setErrorModal("");
        if (res.candidatosReasignacion.length === 1) {
          setReasignarAId(res.candidatosReasignacion[0].id);
        }
      })
      .catch((error: unknown) => {
        if (!activo) return;
        const apiError = error as ApiHttpError;
        setErrorModal(
          apiError?.problemDetails?.detail ||
            (error instanceof Error ? error.message : "") ||
            "No se pudieron verificar las dependencias operativas del usuario.",
        );
      })
      .finally(() => {
        if (activo) setCargandoDependencias(false);
      });

    return () => {
      activo = false;
    };
  }, [usuario.id, cargarDependencias]);

  useEffect(() => {
    const manejarTecla = (evento: KeyboardEvent) => {
      if (evento.key === "Escape" && !pendiente) {
        onClose();
      }
    };
    window.addEventListener("keydown", manejarTecla);
    return () => window.removeEventListener("keydown", manejarTecla);
  }, [onClose, pendiente]);

  const motivoTrim = motivo.trim();
  const motivoValido = motivoTrim.length >= LONGITUD_MINIMA_MOTIVO;
  const requiereReasignacion = Boolean(dependencias?.requiereReasignacion);
  const reasignacionValida = !requiereReasignacion || reasignarAId.length > 0;
  const rolTexto = usuario.roles.map((rol) => rol.nombre).join(", ") || usuario.rol || "—";

  async function manejarSubmit(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setErrorModal("");

    if (!motivoValido) {
      setErrorModal(
        `Ingrese un motivo de eliminación de al menos ${LONGITUD_MINIMA_MOTIVO} caracteres.`,
      );
      return;
    }

    if (requiereReasignacion && !reasignarAId) {
      setErrorModal(
        "Debe seleccionar un responsable para reasignar las responsabilidades activas antes de eliminar la cuenta.",
      );
      return;
    }

    try {
      await onConfirm(usuario.id, {
        motivo: motivoTrim,
        ...(reasignarAId ? { reasignarAId } : {}),
      });
    } catch (error) {
      const apiError = error as ApiHttpError;
      setErrorModal(
        apiError?.problemDetails?.detail ||
          (error instanceof Error ? error.message : "") ||
          "No se pudo completar la eliminación del usuario.",
      );
    }
  }

  const contenido = (
    <div
      className="sigd-admin-page fixed inset-0 z-[115] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Confirmar eliminación de ${usuario.nombre}`}
    >
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-red-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-red-100 bg-red-50 px-6 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white">
              <Trash2 size={18} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-slate-900 sm:text-xl">
                Confirmar eliminación de usuario
              </h2>
              <p className="text-xs text-red-700 sm:text-sm">
                Esta acción ejecutará la baja lógica auditada e inhabilitará el acceso al sistema.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={pendiente}
            aria-label="Cerrar"
            className="rounded-lg border border-red-200 bg-white p-2 text-slate-600 hover:bg-red-100 disabled:opacity-50"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={manejarSubmit} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <dl className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Nombre
                </dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{usuario.nombre}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Correo electrónico
                </dt>
                <dd className="mt-0.5 break-all text-slate-700">{usuario.correo}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  DNI
                </dt>
                <dd className="mt-0.5 font-medium text-slate-800">{usuario.documento}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Área
                </dt>
                <dd className="mt-0.5 text-slate-800">{usuario.area || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Cargo
                </dt>
                <dd className="mt-0.5 text-slate-800">{usuario.cargo || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Rol
                </dt>
                <dd className="mt-0.5 text-slate-800">{rolTexto}</dd>
              </div>
            </dl>

            <div className="rounded-xl border border-red-200 bg-red-50/90 p-4 text-xs text-red-900 sm:text-sm">
              <div className="flex items-start gap-2.5">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-red-600" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-bold">Consecuencias de la eliminación:</p>
                  <p>
                    Se revocarán inmediatamente todas las sesiones activas, permisos y asignaciones
                    de rol, impidiendo nuevos inicios de sesión. Los expedientes, documentos,
                    resoluciones y registros de auditoría históricos se conservarán íntegramente
                    para garantizar la trazabilidad institucional.
                  </p>
                </div>
              </div>
            </div>

            {cargandoDependencias && (
              <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                <span>Verificando expedientes pendientes y encargaturas activas...</span>
              </div>
            )}

            {!cargandoDependencias && requiereReasignacion && (
              <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                <div>
                  <p className="font-bold">Reasignación obligatoria de responsabilidades</p>
                  <p className="mt-1 text-xs text-amber-900">
                    El usuario registra responsabilidades vigentes ({dependencias?.expedientesPendientes ?? 0}{" "}
                    expedientes pendientes en área sin otro operador, {dependencias?.encargaturasActivas ?? 0}{" "}
                    encargaturas y {dependencias?.facultadesActivas ?? 0} facultades de despacho).
                    Seleccione al usuario que asumirá la continuidad operativa:
                  </p>
                </div>
                <div>
                  <label
                    htmlFor="usuario-eliminar-reasignar"
                    className="mb-1 block text-xs font-semibold text-amber-950"
                  >
                    Reasignar responsabilidades a *
                  </label>
                  <select
                    id="usuario-eliminar-reasignar"
                    value={reasignarAId}
                    onChange={(e) => setReasignarAId(e.target.value)}
                    className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-slate-900"
                    required
                  >
                    <option value="">Seleccione un usuario activo...</option>
                    {dependencias?.candidatosReasignacion.map((candidato) => (
                      <option key={candidato.id} value={candidato.id}>
                        {candidato.nombre} · {candidato.area ?? "Sin área"} ({candidato.rol ?? "Sin rol"})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="usuario-eliminar-motivo"
                  className="text-sm font-semibold text-slate-800"
                >
                  Motivo de eliminación *
                </label>
                <span className="text-xs text-slate-500">
                  {motivoTrim.length}/{LONGITUD_MINIMA_MOTIVO} mín.
                </span>
              </div>
              <textarea
                id="usuario-eliminar-motivo"
                rows={3}
                maxLength={500}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Ej. Cese de contrato laboral o término de designación administrativa (mínimo 10 caracteres)."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-200"
                required
              />
              {motivo.length > 0 && !motivoValido && (
                <p className="mt-1 text-xs text-red-700">
                  El motivo debe tener al menos {LONGITUD_MINIMA_MOTIVO} caracteres.
                </p>
              )}
            </div>

            {errorModal && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
              >
                {errorModal}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              disabled={pendiente}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={pendiente || cargandoDependencias || !motivoValido || !reasignacionValida}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pendiente ? (
                <>
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  Eliminando...
                </>
              ) : (
                <>
                  <Trash2 size={16} aria-hidden="true" />
                  Confirmar eliminación
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  if (typeof document === "undefined") {
    return contenido;
  }

  return createPortal(contenido, document.body);
}
