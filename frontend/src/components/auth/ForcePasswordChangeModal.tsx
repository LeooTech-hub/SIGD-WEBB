import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff, KeyRound, ShieldAlert } from "lucide-react";

import { apiClient } from "../../api/client";
import { useAuthStore } from "../../stores/authStore";
import { ApiHttpError } from "../../types/api";

export default function ForcePasswordChangeModal() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const usuario = useAuthStore((state) => state.usuario);
  const completarCambioPassword = useAuthStore((state) => state.completarCambioPassword);
  const logout = useAuthStore((state) => state.logout);

  const [passwordActual, setPasswordActual] = useState("");
  const [passwordNueva, setPasswordNueva] = useState("");
  const [confirmarPassword, setConfirmarPassword] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);

  if (!isAuthenticated || !usuario?.requiereCambioPassword) {
    return null;
  }

  async function manejarSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (passwordNueva.length < 8 || !/[A-Z]/.test(passwordNueva) || !/[a-z]/.test(passwordNueva) || !/[0-9]/.test(passwordNueva)) {
      setError("La nueva contraseña debe tener al menos 8 caracteres, incluyendo mayúscula, minúscula y número.");
      return;
    }
    if (passwordNueva !== confirmarPassword) {
      setError("La confirmación de contraseña no coincide.");
      return;
    }
    if (passwordActual === passwordNueva) {
      setError("La nueva contraseña debe ser diferente a la contraseña inicial.");
      return;
    }

    setEnviando(true);
    try {
      await apiClient.post("/api/v1/auth/cambiar-password", {
        passwordActual,
        passwordNueva,
      });
      completarCambioPassword();
    } catch (causa) {
      const detalle =
        causa instanceof ApiHttpError
          ? causa.problemDetails?.detail || causa.message
          : causa instanceof Error
            ? causa.message
            : "";
      setError(detalle || "No fue posible actualizar la contraseña.");
    } finally {
      setEnviando(false);
    }
  }

  const contenido = (
    <div
      className="sigd-admin-page fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="force-pwd-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
            <ShieldAlert size={20} aria-hidden="true" />
          </span>
          <div>
            <h2 id="force-pwd-title" className="text-lg font-bold text-slate-900">
              Cambio obligatorio de contraseña
            </h2>
            <p className="text-xs text-slate-600">
              Por seguridad institucional, debe actualizar su contraseña inicial antes de operar en el SIGD.
            </p>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={manejarSubmit} autoComplete="off" className="space-y-3.5">
          <div>
            <label htmlFor="force-pwd-actual" className="mb-1 block text-xs font-semibold text-slate-800">
              Contraseña actual / inicial
            </label>
            <input
              id="force-pwd-actual"
              type={mostrar ? "text" : "password"}
              autoComplete="current-password"
              required
              value={passwordActual}
              onChange={(e) => setPasswordActual(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="force-pwd-nueva" className="mb-1 block text-xs font-semibold text-slate-800">
              Nueva contraseña personal
            </label>
            <div className="relative">
              <input
                id="force-pwd-nueva"
                type={mostrar ? "text" : "password"}
                autoComplete="new-password"
                required
                value={passwordNueva}
                onChange={(e) => setPasswordNueva(e.target.value)}
                className="w-full rounded-lg border border-slate-300 py-2 pl-3 pr-9 text-sm"
              />
              <button
                type="button"
                onClick={() => setMostrar((v) => !v)}
                aria-label={mostrar ? "Ocultar contraseñas" : "Mostrar contraseñas"}
                className="absolute inset-y-0 right-2 flex items-center text-slate-500"
              >
                {mostrar ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="force-pwd-confirmar" className="mb-1 block text-xs font-semibold text-slate-800">
              Confirmar nueva contraseña
            </label>
            <input
              id="force-pwd-confirmar"
              type={mostrar ? "text" : "password"}
              autoComplete="new-password"
              required
              value={confirmarPassword}
              onChange={(e) => setConfirmarPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={logout}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Cerrar sesión
            </button>
            <button
              type="submit"
              disabled={enviando}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              <KeyRound size={15} aria-hidden="true" />
              {enviando ? "Actualizando..." : "Guardar nueva contraseña"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(contenido, document.body) : contenido;
}
