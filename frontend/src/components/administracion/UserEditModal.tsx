import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useForm } from "react-hook-form";
import { ShieldCheck, UserCog, X } from "lucide-react";

import { extraerInvalidParams } from "../../services/adminUsuariosService";
import type { ApiHttpError } from "../../types/api";
import type {
  AlcancePermiso,
  CatalogosInstitucionalesUsuario,
  EstadoUsuario,
  OpcionCatalogo,
  Usuario,
} from "../../types/usuarioAdmin";
import {
  DESCRIPCION_ALCANCE,
  agruparPermisosPorModulo,
  obtenerAlcancesParaCargoRol,
  obtenerCargosParaArea,
  obtenerRolesParaCargo,
} from "./usuarioCatalogoHelpers";

interface Props {
  usuario: Usuario;
  areas: OpcionCatalogo[];
  cargos: OpcionCatalogo[];
  roles: OpcionCatalogo[];
  catalogosInstitucionales?: CatalogosInstitucionalesUsuario;
  onClose: () => void;
  onSave: (usuario: Usuario) => Promise<unknown> | unknown;
  onServerError?: (error: ApiHttpError) => void;
}

interface Formulario {
  nombres: string;
  apellidos: string;
  telefonoContacto: string;
  correo: string;
  areaId: string;
  cargoId: string;
  rolIds: string[];
  alcance: AlcancePermiso;
  estado: EstadoUsuario;
}

const DOMINIO = "iestpsuiza.edu.pe";

export default function UserEditModal({
  usuario,
  areas,
  cargos,
  roles,
  catalogosInstitucionales,
  onClose,
  onSave,
  onServerError,
}: Props) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Formulario>({
    defaultValues: {
      nombres: usuario.nombres ?? "",
      apellidos: usuario.apellidos ?? "",
      telefonoContacto: usuario.telefono ?? "",
      correo: usuario.correo,
      areaId: usuario.areaId ?? "",
      cargoId: usuario.cargoId ?? "",
      rolIds: usuario.rolIds,
      alcance: usuario.alcance ?? "AREA",
      estado: usuario.estado,
    },
  });

  const areaId = watch("areaId");
  const cargoId = watch("cargoId");
  const rolIds = watch("rolIds");
  const alcance = watch("alcance");

  const cargosDisponibles = useMemo(() => {
    if (!catalogosInstitucionales) return cargos;
    const filtrados = obtenerCargosParaArea(catalogosInstitucionales, areaId);
    return filtrados.length > 0 ? filtrados : cargos;
  }, [catalogosInstitucionales, areaId, cargos]);

  const cargoActual = useMemo(
    () => catalogosInstitucionales?.cargos.find((cargo) => cargo.id === cargoId) ?? null,
    [catalogosInstitucionales, cargoId],
  );

  const rolesDisponibles = useMemo(() => {
    if (!catalogosInstitucionales) return roles;
    const filtrados = obtenerRolesParaCargo(catalogosInstitucionales, cargoId);
    return filtrados.length > 0
      ? filtrados
      : catalogosInstitucionales.roles.filter(
          (r) => catalogosInstitucionales.actorEsSuperAdmin || !r.restringidoSuperAdmin || usuario.rolIds.includes(r.id),
        );
  }, [catalogosInstitucionales, cargoId, roles, usuario.rolIds]);

  const alcancesConfig = useMemo(() => {
    if (!catalogosInstitucionales) {
      return { permitidos: ["AREA", "SUBAREAS", "GLOBAL"] as AlcancePermiso[], predeterminado: "AREA" as AlcancePermiso };
    }
    return obtenerAlcancesParaCargoRol(catalogosInstitucionales, cargoId, rolIds[0] ?? "");
  }, [catalogosInstitucionales, cargoId, rolIds]);

  const rolesActualesDetallados = useMemo(() => {
    if (!catalogosInstitucionales) return [];
    return catalogosInstitucionales.roles.filter((r) => rolIds.includes(r.id));
  }, [catalogosInstitucionales, rolIds]);

  const permisosAgrupados = useMemo(
    () => agruparPermisosPorModulo(rolesActualesDetallados),
    [rolesActualesDetallados],
  );

  useEffect(() => {
    if (!catalogosInstitucionales || !areaId || catalogosInstitucionales.matrizAreaCargo.length === 0) return;
    const validos = obtenerCargosParaArea(catalogosInstitucionales, areaId);
    if (validos.length > 0 && cargoId && !validos.some((c) => c.id === cargoId)) {
      setValue("cargoId", "", { shouldValidate: true });
    }
  }, [areaId, cargoId, catalogosInstitucionales, setValue]);

  useEffect(() => {
    if (!catalogosInstitucionales || !cargoId || catalogosInstitucionales.matrizCargoRol.length === 0) return;
    const validos = obtenerRolesParaCargo(catalogosInstitucionales, cargoId);
    if (validos.length > 0) {
      const filtrados = rolIds.filter((id) => validos.some((r) => r.id === id));
      if (filtrados.length === 0) {
        const pred = catalogosInstitucionales.matrizCargoRol.find(
          (rel) => rel.cargoId === cargoId && rel.esPredeterminado && validos.some((r) => r.id === rel.rolId),
        );
        setValue("rolIds", pred ? [pred.rolId] : [validos[0].id], { shouldValidate: true });
      }
    }
  }, [cargoId, rolIds, catalogosInstitucionales, setValue]);

  useEffect(() => {
    if (rolIds.length > 0 && !alcancesConfig.permitidos.includes(alcance)) {
      setValue("alcance", alcancesConfig.predeterminado, { shouldValidate: false });
    }
  }, [rolIds, alcancesConfig, alcance, setValue]);

  async function enviar(valores: Formulario) {
    const nombre = (opciones: OpcionCatalogo[], id: string) => opciones.find((item) => item.id === id)?.nombre ?? "—";
    try {
      await onSave({
        ...usuario,
        ...(valores.nombres.trim() ? { nombres: valores.nombres.trim() } : {}),
        ...(valores.apellidos.trim() ? { apellidos: valores.apellidos.trim() } : {}),
        telefono: valores.telefonoContacto.trim() || null,
        correo: valores.correo.trim().toLowerCase(),
        areaId: valores.areaId,
        area: nombre(areas, valores.areaId),
        cargoId: valores.cargoId,
        cargo: nombre(cargos, valores.cargoId),
        rolId: valores.rolIds[0] ?? null,
        rol: valores.rolIds.map((id) => nombre(roles, id)).join(", "),
        rolIds: valores.rolIds,
        roles: roles.filter((rol) => valores.rolIds.includes(rol.id)),
        alcance: valores.alcance,
        estado: valores.estado,
      });
    } catch (error) {
      const invalidos = extraerInvalidParams(error);
      if (invalidos.length) {
        invalidos.forEach(({ name, reason }) => {
          const destino = name === "telefono" ? "telefonoContacto" : name;
          setError(destino as keyof Formulario, { type: "server", message: reason });
        });
      } else onServerError?.(error as ApiHttpError);
    }
  }

  const selector = (name: "areaId" | "cargoId", label: string, opciones: OpcionCatalogo[]) => (
    <div>
      <label htmlFor={`usuario-${name}`} className="mb-1.5 block text-sm font-semibold">{label}</label>
      <select
        id={`usuario-${name}`}
        {...register(name, { required: `${label} es obligatorio.` })}
        className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
      >
        <option value="">Seleccione</option>
        {opciones.map((item) => <option key={item.id} value={item.id}>{item.nombre}</option>)}
      </select>
      {errors[name] && <p className="mt-1 text-xs text-red-700">{errors[name]?.message}</p>}
    </div>
  );

  const contenido = (
    <div
      className="sigd-admin-page fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Administrar cuenta de ${usuario.nombre}`}
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white">
              <UserCog size={18} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-bold text-slate-900 sm:text-xl">Administrar usuario</h2>
              <p className="text-xs text-slate-600 sm:text-sm">{usuario.nombre} · Doc. {usuario.documento}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit(enviar)} autoComplete="off" className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="usuario-nombres" className="mb-1.5 block text-sm font-semibold">Nombres</label>
                <input id="usuario-nombres" autoComplete="off" {...register("nombres")} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label htmlFor="usuario-apellidos" className="mb-1.5 block text-sm font-semibold">Apellidos</label>
                <input id="usuario-apellidos" autoComplete="off" {...register("apellidos")} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
              </div>
              {selector("areaId", "Área", areas)}
              {selector("cargoId", "Cargo", cargosDisponibles)}
              <div>
                <label htmlFor="usuario-rol-institucional" className="mb-1.5 block text-sm font-semibold">Rol institucional</label>
                <input
                  id="usuario-rol-institucional"
                  readOnly
                  value={cargoActual?.rolInstitucional ?? ""}
                  placeholder="Se define según el cargo"
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-700"
                />
              </div>
            </div>

            <fieldset className="rounded-lg border border-slate-200 p-3.5">
              <legend className="px-1 text-sm font-semibold">Roles de acceso al sistema</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {rolesDisponibles.map((rol) => (
                  <label key={rol.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      value={rol.id}
                      {...register("rolIds", {
                        validate: (seleccionados) => seleccionados.length > 0 || "Seleccione al menos un rol.",
                      })}
                    />
                    {rol.nombre}
                  </label>
                ))}
              </div>
              {errors.rolIds && <p className="mt-1 text-xs text-red-700">{errors.rolIds.message}</p>}
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="usuario-alcance" className="mb-1.5 block text-sm font-semibold">Alcance</label>
                <select
                  id="usuario-alcance"
                  {...register("alcance")}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                >
                  {alcancesConfig.permitidos.map((item) => (
                    <option key={item} value={item}>
                      {DESCRIPCION_ALCANCE[item].titulo}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="usuario-estado" className="mb-1.5 block text-sm font-semibold">Estado</label>
                <select
                  id="usuario-estado"
                  {...register("estado", { required: true })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                >
                  <option value="Activo">Activo</option>
                  <option value="Inactivo">Inactivo</option>
                  <option value="Bloqueado">Bloqueado</option>
                </select>
              </div>
              <div>
                <label htmlFor="usuario-telefono" className="mb-1.5 block text-sm font-semibold">Teléfono</label>
                <input
                  id="usuario-telefono"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  {...register("telefonoContacto", {
                    validate: (v) => {
                      const limpio = v.trim();
                      if (!limpio) return true;
                      if (limpio.includes("@")) return "Este campo corresponde a un teléfono, no a un correo.";
                      return /^[0-9+\-\s()]{6,20}$/.test(limpio) || "Teléfono inválido.";
                    },
                  })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
                {errors.telefonoContacto && <p className="mt-1 text-xs text-red-700">{errors.telefonoContacto.message}</p>}
              </div>
            </div>

            <div>
              <label htmlFor="usuario-correo" className="mb-1.5 block text-sm font-semibold">Correo institucional</label>
              <input
                id="usuario-correo"
                type="email"
                autoComplete="off"
                aria-invalid={errors.correo ? "true" : "false"}
                {...register("correo", {
                  required: "El correo es obligatorio.",
                  pattern: { value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: "Formato de correo inválido." },
                  validate: (valor) =>
                    valor.trim().toLowerCase() === usuario.correo.trim().toLowerCase() ||
                    valor.toLowerCase().endsWith(`@${DOMINIO}`) ||
                    `El correo debe pertenecer al dominio @${DOMINIO}.`,
                })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
              {errors.correo && <p className="mt-1 text-xs text-red-700">{errors.correo.message}</p>}
            </div>

            {permisosAgrupados.length > 0 && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-blue-900">
                  <ShieldCheck size={14} aria-hidden="true" />
                  Permisos vigentes ({alcance})
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {permisosAgrupados.flatMap((g) => g.permisos).map((p) => (
                    <span key={p.codigo} className="rounded-md border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                      {p.nombre}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold">
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {isSubmitting ? "Guardando..." : "Guardar cambios"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(contenido, document.body) : contenido;
}
