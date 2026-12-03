import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useForm } from "react-hook-form";
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";

import { extraerInvalidParams } from "../../services/adminUsuariosService";
import type {
  AlcancePermiso,
  CatalogosInstitucionalesUsuario,
  CrearUsuarioDTO,
  OpcionCatalogo,
  TipoDocumentoIdentidad,
} from "../../types/usuarioAdmin";
import {
  DESCRIPCION_ALCANCE,
  agruparPermisosPorModulo,
  evaluarFortalezaPassword,
  generarPasswordSegura,
  obtenerAlcancesParaCargoRol,
  obtenerCargosParaArea,
  obtenerRolesParaCargo,
} from "./usuarioCatalogoHelpers";

interface Props {
  areas: OpcionCatalogo[];
  cargos: OpcionCatalogo[];
  roles: OpcionCatalogo[];
  catalogosInstitucionales?: CatalogosInstitucionalesUsuario;
  onClose: () => void;
  onSave: (datos: CrearUsuarioDTO) => Promise<unknown>;
}

interface FormularioRegistro {
  tipoDocumento: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombres: string;
  apellidos: string;
  correo: string;
  telefonoContacto: string;
  areaId: string;
  cargoId: string;
  rolId: string;
  alcance: AlcancePermiso;
  passwordInicial: string;
  confirmarPassword: string;
  requiereCambioPassword: boolean;
}

function construirCatalogosLocales(
  areas: OpcionCatalogo[],
  cargos: OpcionCatalogo[],
  roles: OpcionCatalogo[],
): CatalogosInstitucionalesUsuario {
  return {
    tiposDocumento: [
      { codigo: "DNI", descripcion: "Documento Nacional de Identidad", largo: 8, requiereRuc: false },
      { codigo: "CE", descripcion: "Carné de Extranjería", largo: 12, requiereRuc: false },
      { codigo: "PASAPORTE", descripcion: "Pasaporte", largo: 12, requiereRuc: false },
    ],
    areas: areas.map((a) => ({
      id: a.id,
      codigo: a.codigo ?? a.id,
      nombre: a.nombre,
      padreId: null,
      path: a.codigo ?? a.id,
      nivel: 1,
    })),
    cargos: cargos.map((c) => ({
      id: c.id,
      codigo: c.codigo ?? c.id,
      nombre: c.nombre,
      descripcion: c.descripcion ?? null,
      rolInstitucional: null,
    })),
    roles: roles.map((r) => ({
      id: r.id,
      codigo: r.codigo ?? r.id,
      nombre: r.nombre,
      descripcion: r.descripcion ?? null,
      alcanceMaximo: "GLOBAL",
      restringidoSuperAdmin: r.codigo === "ADMINISTRADOR" || /superadmin|administrador del sistema/i.test(r.nombre),
      permisos: [],
    })),
    matrizAreaCargo: [],
    matrizCargoRol: [],
    actorEsSuperAdmin: true,
  };
}

export default function UserCreateModal({
  areas,
  cargos,
  roles,
  catalogosInstitucionales,
  onClose,
  onSave,
}: Props) {
  const [mostrarPassword, setMostrarPassword] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [errorGeneral, setErrorGeneral] = useState("");

  const catalogos = useMemo(
    () => catalogosInstitucionales ?? construirCatalogosLocales(areas, cargos, roles),
    [catalogosInstitucionales, areas, cargos, roles],
  );

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<FormularioRegistro>({
    mode: "onChange",
    defaultValues: {
      tipoDocumento: "DNI",
      numeroDocumento: "",
      nombres: "",
      apellidos: "",
      correo: "",
      telefonoContacto: "",
      areaId: "",
      cargoId: "",
      rolId: "",
      alcance: "AREA",
      passwordInicial: "",
      confirmarPassword: "",
      requiereCambioPassword: true,
    },
  });

  const tipoDocumento = watch("tipoDocumento");
  const areaId = watch("areaId");
  const cargoId = watch("cargoId");
  const rolId = watch("rolId");
  const alcance = watch("alcance");
  const passwordInicial = watch("passwordInicial");

  const cargosDisponibles = useMemo(
    () => obtenerCargosParaArea(catalogos, areaId),
    [catalogos, areaId],
  );

  const rolesDisponibles = useMemo(
    () => obtenerRolesParaCargo(catalogos, cargoId),
    [catalogos, cargoId],
  );

  const alcancesConfig = useMemo(
    () => obtenerAlcancesParaCargoRol(catalogos, cargoId, rolId),
    [catalogos, cargoId, rolId],
  );

  const cargoActual = useMemo(
    () => catalogos.cargos.find((item) => item.id === cargoId) ?? null,
    [catalogos.cargos, cargoId],
  );

  const rolActual = useMemo(
    () => catalogos.roles.find((item) => item.id === rolId) ?? null,
    [catalogos.roles, rolId],
  );

  const permisosAgrupados = useMemo(
    () => agruparPermisosPorModulo(rolActual ? [rolActual] : []),
    [rolActual],
  );

  const fortaleza = useMemo(
    () => evaluarFortalezaPassword(passwordInicial ?? ""),
    [passwordInicial],
  );

  // Reinicio automático de selecciones incompatibles cuando cambia el área
  useEffect(() => {
    if (!areaId) {
      if (cargoId) setValue("cargoId", "", { shouldValidate: false });
      if (rolId) setValue("rolId", "", { shouldValidate: false });
      return;
    }
    const cargoValido = cargosDisponibles.some((c) => c.id === cargoId);
    if (!cargoValido) {
      setValue("cargoId", "", { shouldValidate: false });
      setValue("rolId", "", { shouldValidate: false });
      setValue("alcance", "AREA", { shouldValidate: false });
    }
  }, [areaId, cargosDisponibles, cargoId, rolId, setValue]);

  // Reinicio o preselección automática del rol compatible cuando cambia el cargo
  useEffect(() => {
    if (!cargoId) {
      if (rolId) setValue("rolId", "", { shouldValidate: false });
      return;
    }
    const rolValido = rolesDisponibles.some((r) => r.id === rolId);
    if (!rolValido) {
      const predeterminado = catalogos.matrizCargoRol.find(
        (rel) => rel.cargoId === cargoId && rel.esPredeterminado && rolesDisponibles.some((r) => r.id === rel.rolId),
      );
      if (predeterminado) {
        setValue("rolId", predeterminado.rolId, { shouldValidate: true });
      } else if (rolesDisponibles.length === 1) {
        setValue("rolId", rolesDisponibles[0].id, { shouldValidate: true });
      } else {
        setValue("rolId", "", { shouldValidate: false });
      }
    }
  }, [cargoId, rolesDisponibles, rolId, catalogos.matrizCargoRol, setValue]);

  // Sincronización del alcance permitido para la combinación cargo + rol
  useEffect(() => {
    if (!rolId) return;
    if (!alcancesConfig.permitidos.includes(alcance)) {
      setValue("alcance", alcancesConfig.predeterminado, { shouldValidate: true });
    }
  }, [rolId, alcancesConfig, alcance, setValue]);

  useEffect(() => {
    const manejarEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", manejarEscape);
    return () => window.removeEventListener("keydown", manejarEscape);
  }, [onClose]);

  function handleGenerarPassword() {
    const generada = generarPasswordSegura(14);
    setValue("passwordInicial", generada, { shouldValidate: true, shouldDirty: true });
    setValue("confirmarPassword", generada, { shouldValidate: true, shouldDirty: true });
    setMostrarPassword(true);
    clearErrors(["passwordInicial", "confirmarPassword"]);
  }

  async function handleCopiarPassword() {
    if (!passwordInicial) return;
    try {
      await navigator.clipboard.writeText(passwordInicial);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      // Silencioso en entornos sin portapapeles
    }
  }

  async function enviar(valores: FormularioRegistro) {
    setErrorGeneral("");
    try {
      await onSave({
        tipo: "NATURAL",
        tipoDocumento: valores.tipoDocumento,
        numeroDocumento: valores.numeroDocumento.trim().toUpperCase(),
        nombres: valores.nombres.trim(),
        apellidos: valores.apellidos.trim(),
        correo: valores.correo.trim().toLowerCase(),
        telefono: valores.telefonoContacto.trim() || null,
        areaId: valores.areaId,
        cargoId: valores.cargoId,
        rolId: valores.rolId,
        alcance: valores.alcance,
        passwordInicial: valores.passwordInicial,
        requiereCambioPassword: valores.requiereCambioPassword,
      });
    } catch (error) {
      const invalidos = extraerInvalidParams(error);
      if (invalidos.length > 0) {
        for (const { name, reason } of invalidos) {
          const campoDestino = name === "telefono" ? "telefonoContacto" : name;
          setError(campoDestino as keyof FormularioRegistro, { type: "server", message: reason });
        }
      } else {
        const mensaje = error instanceof Error ? error.message : "No se pudo completar el registro.";
        setErrorGeneral(mensaje);
      }
    }
  }

  const contenido = (
    <div
      className="sigd-admin-page fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-registrar-usuario-titulo"
    >
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white">
              <UserPlus size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 id="modal-registrar-usuario-titulo" className="text-lg font-bold text-slate-900 sm:text-xl">
                Registrar usuario institucional
              </h2>
              <p className="text-xs text-slate-600 sm:text-sm">
                Alta jerárquica validada según estructura orgánica y competencias TUPA 2026 del IESTP “Suiza”.
              </p>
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

        <form onSubmit={handleSubmit(enviar)} autoComplete="off" noValidate className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
            {errorGeneral && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {errorGeneral}
              </div>
            )}

            {/* SECCIÓN A: INFORMACIÓN PERSONAL */}
            <section aria-labelledby="sec-info-personal" className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
              <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-2.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800">
                  A
                </span>
                <h3 id="sec-info-personal" className="text-sm font-bold uppercase tracking-wide text-slate-800">
                  Información personal
                </h3>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="reg-tipo-doc" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Tipo de documento
                  </label>
                  <select
                    id="reg-tipo-doc"
                    {...register("tipoDocumento", { required: true })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  >
                    {catalogos.tiposDocumento.map((td) => (
                      <option key={td.codigo} value={td.codigo}>
                        {td.codigo} — {td.descripcion}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="reg-num-doc" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Documento
                  </label>
                  <input
                    id="reg-num-doc"
                    type="text"
                    inputMode={tipoDocumento === "DNI" ? "numeric" : "text"}
                    autoComplete="off"
                    placeholder={tipoDocumento === "DNI" ? "Ej. 74851201 (8 dígitos)" : "Ingrese número de documento"}
                    aria-invalid={errors.numeroDocumento ? "true" : "false"}
                    {...register("numeroDocumento", {
                      required: "El número de documento es obligatorio.",
                      validate: (valor) => {
                        const v = valor.trim();
                        if (tipoDocumento === "DNI") return /^[0-9]{8}$/.test(v) || "El DNI debe tener exactamente 8 dígitos.";
                        if (tipoDocumento === "CE") return /^[A-Za-z0-9]{9,12}$/.test(v) || "El CE debe tener de 9 a 12 caracteres alfanuméricos.";
                        return /^[A-Za-z0-9]{6,12}$/.test(v) || "El Pasaporte debe tener de 6 a 12 caracteres alfanuméricos.";
                      },
                    })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  {errors.numeroDocumento && (
                    <p className="mt-1 text-xs text-red-700" role="alert">{errors.numeroDocumento.message}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="reg-nombres" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Nombres
                  </label>
                  <input
                    id="reg-nombres"
                    type="text"
                    autoComplete="off"
                    placeholder="Nombres completos"
                    aria-invalid={errors.nombres ? "true" : "false"}
                    {...register("nombres", {
                      required: "Los nombres son obligatorios.",
                      minLength: { value: 2, message: "Mínimo 2 caracteres." },
                    })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  {errors.nombres && <p className="mt-1 text-xs text-red-700" role="alert">{errors.nombres.message}</p>}
                </div>

                <div>
                  <label htmlFor="reg-apellidos" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Apellidos
                  </label>
                  <input
                    id="reg-apellidos"
                    type="text"
                    autoComplete="off"
                    placeholder="Apellidos completos"
                    aria-invalid={errors.apellidos ? "true" : "false"}
                    {...register("apellidos", {
                      required: "Los apellidos son obligatorios.",
                      minLength: { value: 2, message: "Mínimo 2 caracteres." },
                    })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  {errors.apellidos && <p className="mt-1 text-xs text-red-700" role="alert">{errors.apellidos.message}</p>}
                </div>

                <div>
                  <label htmlFor="reg-correo" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Correo institucional
                  </label>
                  <input
                    id="reg-correo"
                    type="email"
                    autoComplete="off"
                    placeholder="usuario@iestpsuiza.edu.pe"
                    aria-invalid={errors.correo ? "true" : "false"}
                    {...register("correo", {
                      required: "El correo institucional es obligatorio.",
                      pattern: { value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: "Formato de correo inválido." },
                      validate: (v) =>
                        v.trim().toLowerCase().endsWith("@iestpsuiza.edu.pe") ||
                        "Use el dominio @iestpsuiza.edu.pe.",
                    })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  {errors.correo && <p className="mt-1 text-xs text-red-700" role="alert">{errors.correo.message}</p>}
                </div>

                <div>
                  <label htmlFor="reg-telefono" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Teléfono
                  </label>
                  <input
                    id="reg-telefono"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    placeholder="Ej. 961123456 (opcional)"
                    aria-invalid={errors.telefonoContacto ? "true" : "false"}
                    {...register("telefonoContacto", {
                      validate: (v) => {
                        const limpio = v.trim();
                        if (!limpio) return true;
                        if (limpio.includes("@")) return "Este campo corresponde a un teléfono, no a un correo.";
                        return /^[0-9+\-\s()]{6,20}$/.test(limpio) || "Ingrese entre 6 y 20 dígitos o signos telefónicos.";
                      },
                    })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  {errors.telefonoContacto && (
                    <p className="mt-1 text-xs text-red-700" role="alert">{errors.telefonoContacto.message}</p>
                  )}
                </div>
              </div>
            </section>

            {/* SECCIÓN B: INFORMACIÓN INSTITUCIONAL */}
            <section aria-labelledby="sec-info-institucional" className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
              <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-2.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800">
                  B
                </span>
                <h3 id="sec-info-institucional" className="text-sm font-bold uppercase tracking-wide text-slate-800">
                  Información institucional y competencias
                </h3>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="reg-area" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Área
                  </label>
                  <select
                    id="reg-area"
                    aria-invalid={errors.areaId ? "true" : "false"}
                    {...register("areaId", { required: "Seleccione una unidad orgánica." })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  >
                    <option value="">Seleccione unidad orgánica</option>
                    {catalogos.areas.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.nivel > 1 ? `${"— ".repeat(item.nivel - 1)}${item.nombre}` : item.nombre}
                      </option>
                    ))}
                  </select>
                  {errors.areaId && <p className="mt-1 text-xs text-red-700" role="alert">{errors.areaId.message}</p>}
                </div>

                <div>
                  <label htmlFor="reg-cargo" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Cargo
                  </label>
                  <select
                    id="reg-cargo"
                    disabled={!areaId}
                    aria-invalid={errors.cargoId ? "true" : "false"}
                    {...register("cargoId", { required: "Seleccione un cargo institucional." })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  >
                    <option value="">{areaId ? "Seleccione cargo válido" : "Primero seleccione un área"}</option>
                    {cargosDisponibles.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.nombre}
                      </option>
                    ))}
                  </select>
                  {cargoActual?.descripcion && (
                    <p className="mt-1 text-xs text-slate-600">{cargoActual.descripcion}</p>
                  )}
                  {errors.cargoId && <p className="mt-1 text-xs text-red-700" role="alert">{errors.cargoId.message}</p>}
                </div>

                <div>
                  <label htmlFor="reg-rol-institucional" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Rol institucional
                  </label>
                  <input
                    id="reg-rol-institucional"
                    readOnly
                    value={cargoActual?.rolInstitucional ?? ""}
                    placeholder="Se define según el cargo"
                    className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-700"
                  />
                </div>

                <div>
                  <label htmlFor="reg-rol" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Rol de acceso al sistema
                  </label>
                  <select
                    id="reg-rol"
                    disabled={!cargoId}
                    aria-invalid={errors.rolId ? "true" : "false"}
                    {...register("rolId", { required: "Seleccione un rol del sistema." })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  >
                    <option value="">{cargoId ? "Seleccione rol compatible" : "Primero seleccione un cargo"}</option>
                    {rolesDisponibles.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.nombre}
                      </option>
                    ))}
                  </select>
                  {rolActual?.descripcion && (
                    <p className="mt-1 text-xs text-slate-600">{rolActual.descripcion}</p>
                  )}
                  {errors.rolId && <p className="mt-1 text-xs text-red-700" role="alert">{errors.rolId.message}</p>}
                </div>

                <div>
                  <label htmlFor="reg-alcance" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Alcance de permisos
                  </label>
                  <select
                    id="reg-alcance"
                    disabled={!rolId}
                    aria-invalid={errors.alcance ? "true" : "false"}
                    {...register("alcance", { required: "Seleccione el alcance organizacional." })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  >
                    {alcancesConfig.permitidos.map((item) => (
                      <option key={item} value={item}>
                        {DESCRIPCION_ALCANCE[item].titulo}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-slate-600">
                    {DESCRIPCION_ALCANCE[alcance]?.detalle}
                  </p>
                  {errors.alcance && <p className="mt-1 text-xs text-red-700" role="alert">{errors.alcance.message}</p>}
                </div>
              </div>

              {/* Vista previa de permisos */}
              <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={16} className="text-blue-700" aria-hidden="true" />
                    <span className="text-xs font-bold uppercase tracking-wide text-blue-900">
                      Vista previa de permisos autorizados
                    </span>
                  </div>
                  {rolActual && (
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-blue-800">
                      Alcance: {alcance}
                    </span>
                  )}
                </div>

                {!rolActual ? (
                  <p className="mt-2 text-xs text-slate-600">
                    Seleccione un área, cargo y rol del sistema para revisar exactamente qué acciones está autorizando.
                  </p>
                ) : permisosAgrupados.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-600">
                    {rolActual.descripcion || "El rol seleccionado no tiene permisos granulares adicionales configurados."}
                  </p>
                ) : (
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    {permisosAgrupados.map((grupo) => (
                      <div key={grupo.modulo} className="rounded-lg border border-blue-100 bg-white p-2.5">
                        <p className="text-xs font-bold text-slate-800">{grupo.modulo}</p>
                        <ul className="mt-1 space-y-1">
                          {grupo.permisos.map((permiso) => (
                            <li key={permiso.codigo} className="flex items-start gap-1.5 text-[11px] text-slate-600">
                              <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />
                              <span>{permiso.nombre}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* SECCIÓN C: CREDENCIALES DE ACCESO */}
            <section aria-labelledby="sec-credenciales" className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800">
                    C
                  </span>
                  <h3 id="sec-credenciales" className="text-sm font-bold uppercase tracking-wide text-slate-800">
                    Credenciales de acceso
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleGenerarPassword}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    Generar contraseña segura
                  </button>
                  {passwordInicial && (
                    <button
                      type="button"
                      onClick={() => void handleCopiarPassword()}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Copy size={13} aria-hidden="true" />
                      {copiado ? "Copiada" : "Copiar"}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="reg-password" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Contraseña inicial
                  </label>
                  <div className="relative">
                    <input
                      id="reg-password"
                      type={mostrarPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="Mín. 8 caracteres (Mayús, minús, número)"
                      aria-invalid={errors.passwordInicial ? "true" : "false"}
                      {...register("passwordInicial", {
                        required: "La contraseña inicial es obligatoria.",
                        minLength: { value: 8, message: "Mínimo 8 caracteres." },
                        validate: (v) =>
                          (/[A-Z]/.test(v) && /[a-z]/.test(v) && /[0-9]/.test(v)) ||
                          "Incluya al menos una mayúscula, una minúscula y un número.",
                      })}
                      className="w-full rounded-lg border border-slate-300 py-2.5 pl-3 pr-10 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setMostrarPassword((v) => !v)}
                      aria-label={mostrarPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                      className="absolute inset-y-0 right-2 flex items-center text-slate-500 hover:text-slate-800"
                    >
                      {mostrarPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {errors.passwordInicial && (
                    <p className="mt-1 text-xs text-red-700" role="alert">{errors.passwordInicial.message}</p>
                  )}
                  <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-600">
                    <KeyRound size={12} aria-hidden="true" />
                    <span>Fortaleza: <strong>{fortaleza.etiqueta}</strong></span>
                  </div>
                </div>

                <div>
                  <label htmlFor="reg-confirm-password" className="mb-1.5 block text-sm font-semibold text-slate-800">
                    Confirmación de contraseña
                  </label>
                  <input
                    id="reg-confirm-password"
                    type={mostrarPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Repita la contraseña inicial"
                    aria-invalid={errors.confirmarPassword ? "true" : "false"}
                    {...register("confirmarPassword", {
                      required: "Confirme la contraseña inicial.",
                      validate: (v) => v === passwordInicial || "Las contraseñas no coinciden.",
                    })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  {errors.confirmarPassword && (
                    <p className="mt-1 text-xs text-red-700" role="alert">{errors.confirmarPassword.message}</p>
                  )}
                </div>
              </div>

              <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  {...register("requiereCambioPassword")}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300"
                />
                <span>
                  <strong className="block text-slate-900">
                    Exigir cambio de contraseña en el primer inicio de sesión
                  </strong>
                  Recomendado por seguridad institucional: el usuario deberá definir una clave personal al ingresar por primera vez.
                </span>
              </label>
            </section>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
            <p className="text-xs text-slate-600">
              Acceso habilitado con número de documento o correo <code>@iestpsuiza.edu.pe</code>.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {isSubmitting ? "Guardando..." : "Registrar usuario"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(contenido, document.body) : contenido;
}
