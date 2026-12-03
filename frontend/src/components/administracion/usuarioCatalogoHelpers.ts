import type {
  AlcancePermiso,
  CatalogosInstitucionalesUsuario,
  CargoCatalogo,
  PermisoCatalogo,
  RolCatalogo,
} from "../../types/usuarioAdmin";

export const DESCRIPCION_ALCANCE: Record<
  AlcancePermiso,
  { titulo: string; resumen: string; detalle: string }
> = {
  PERSONAL: {
    titulo: "PERSONAL (Solo expedientes propios)",
    resumen: "Limitado a los trámites presentados o atendidos por el propio usuario",
    detalle:
      "Solo accede a expedientes en los que es solicitante o responsable directo asignado.",
  },
  AREA: {
    titulo: "ÁREA (Unidad orgánica asignada)",
    resumen: "Limitado exclusivamente a su propia área",
    detalle:
      "Solo visualiza, recibe y tramita documentos asignados directamente a su unidad orgánica.",
  },
  SUBAREAS: {
    titulo: "SUBÁREAS (Área y dependencias)",
    resumen: "Incluye la unidad y sus subunidades dependientes",
    detalle:
      "Permite supervisar y atender expedientes de su unidad orgánica y de las áreas subordinadas en el organigrama.",
  },
  GLOBAL: {
    titulo: "GLOBAL (Alcance institucional)",
    resumen: "Cobertura transversal en todo el IESTP Suiza",
    detalle:
      "Acceso institucional autorizado según los permisos del rol (dirección, recepción general o administración).",
  },
};

export const ETIQUETAS_MODULO_PERMISO: Record<string, string> = {
  EXPEDIENTE: "Expedientes y Flujo Documental",
  expediente: "Expedientes y Flujo Documental",
  tramite: "Trámites y Ventanilla",
  FIRMA: "Firma Digital",
  tesoreria: "Tesorería y Tarifario TUPA",
  REPORTE: "Reportes MGD",
  reportes: "Reportes MGD",
  dashboard: "Panel Principal",
  tupa: "Procedimientos TUPA",
  configuracion: "Configuración del Sistema",
  admin: "Acceso Administrativo",
  usuarios: "Gestión de Usuarios",
  roles: "Roles y Permisos",
  auditoria: "Auditoría WORM",
  organigrama: "Organigrama",
  maestras: "Tablas Maestras",
  calendario: "Calendario Laboral",
  ADMIN: "Administración General",
};

const MODULO_PERMISO_DEFAULT: Record<string, { nombre: string; ambito: string }> = {
  "dashboard:leer": { nombre: "Visualizar dashboard institucional", ambito: "PERSONAL" },
  EXPEDIENTE_LEER: { nombre: "Visualizar expedientes", ambito: "GLOBAL" },
  "expediente:recibir": { nombre: "Recibir expedientes en bandeja", ambito: "AREA" },
  EXPEDIENTE_DERIVAR: { nombre: "Derivar expedientes", ambito: "AREA" },
  "expediente:evaluar": { nombre: "Evaluar técnicamente expedientes", ambito: "AREA" },
  "expediente:observar": { nombre: "Registrar observaciones documentales", ambito: "AREA" },
  "expediente:subsanar": { nombre: "Subsanar observaciones de expedientes", ambito: "PERSONAL" },
  EXPEDIENTE_RESOLVER: { nombre: "Aprobar o rechazar expedientes", ambito: "AREA" },
  "expediente:archivar": { nombre: "Archivar expedientes concluidos", ambito: "AREA" },
  "expediente:reabrir": { nombre: "Reabrir expedientes archivados", ambito: "GLOBAL" },
  "expediente:descargar": { nombre: "Descargar documentos adjuntos y resoluciones", ambito: "PERSONAL" },
  "expediente:adjuntar": { nombre: "Adjuntar documentos a expedientes", ambito: "PERSONAL" },
  "expediente:historial": { nombre: "Consultar historial documental", ambito: "PERSONAL" },
  "expediente:seguimiento": { nombre: "Realizar seguimiento de expedientes", ambito: "PERSONAL" },
  FIRMA_FIRMAR: { nombre: "Firmar resoluciones y documentos oficiales", ambito: "GLOBAL" },
  REPORTE_LEER: { nombre: "Consultar reportes e indicadores MGD", ambito: "GLOBAL" },
  "reportes:exportar": { nombre: "Exportar reportes institucionales", ambito: "GLOBAL" },
  ADMIN_USUARIOS: { nombre: "Administrar usuarios y roles", ambito: "GLOBAL" },
  "admin:acceso": { nombre: "Acceder al panel de administración", ambito: "GLOBAL" },
  "usuarios:leer": { nombre: "Consultar directorio de usuarios", ambito: "GLOBAL" },
  "usuarios:gestionar": { nombre: "Crear, editar y desactivar usuarios", ambito: "GLOBAL" },
  "usuarios:eliminar": { nombre: "Eliminar lógicamente usuarios sin historial perdido", ambito: "GLOBAL" },
  "roles:leer": { nombre: "Consultar matriz de roles y permisos", ambito: "GLOBAL" },
  "roles:gestionar": { nombre: "Gestionar roles y permisos", ambito: "GLOBAL" },
  "auditoria:leer": { nombre: "Consultar bitácora forense WORM", ambito: "GLOBAL" },
  "configuracion:gestionar": { nombre: "Administrar configuraciones y políticas de seguridad", ambito: "GLOBAL" },
  "tupa:gestionar": { nombre: "Gestionar procedimientos y requisitos del TUPA", ambito: "GLOBAL" },
  "organigrama:leer": { nombre: "Consultar organigrama institucional", ambito: "GLOBAL" },
  "organigrama:gestionar": { nombre: "Gestionar unidades orgánicas", ambito: "GLOBAL" },
  "maestras:leer": { nombre: "Consultar tablas maestras", ambito: "GLOBAL" },
  "maestras:gestionar": { nombre: "Gestionar tablas maestras", ambito: "GLOBAL" },
  "calendario:leer": { nombre: "Consultar calendario laboral", ambito: "GLOBAL" },
  "calendario:gestionar": { nombre: "Gestionar calendario laboral y feriados", ambito: "GLOBAL" },
  "tesoreria:leer": { nombre: "Consultar pagos y tarifario TUPA", ambito: "GLOBAL" },
  "tesoreria:registrar": { nombre: "Registrar comprobantes de pago", ambito: "GLOBAL" },
  "tesoreria:validar": { nombre: "Validar, rechazar o anular pagos", ambito: "GLOBAL" },
  "tesoreria:resultado": { nombre: "Consultar estado mínimo de pago por CUT", ambito: "GLOBAL" },
  "tesoreria:rutas:configurar": { nombre: "Configurar borradores de rutas TUPA", ambito: "GLOBAL" },
  "tesoreria:rutas:aprobar": { nombre: "Aprobar rutas TUPA oficiales", ambito: "GLOBAL" },
  "tramite:registrar": { nombre: "Registrar nuevos trámites", ambito: "GLOBAL" },
  "tramite:recibir": { nombre: "Recibir y validar documentos en ventanilla", ambito: "AREA" },
};

export function obtenerCargosParaArea(
  catalogos: CatalogosInstitucionalesUsuario,
  areaId: string,
): CargoCatalogo[] {
  if (!areaId) return [];
  const relaciones = catalogos.matrizAreaCargo.filter((rel) => rel.areaId === areaId);
  if (relaciones.length === 0) {
    return catalogos.cargos;
  }
  const ids = new Set(relaciones.map((rel) => rel.cargoId));
  return catalogos.cargos.filter((cargo) => ids.has(cargo.id));
}

export function obtenerRolesParaCargo(
  catalogos: CatalogosInstitucionalesUsuario,
  cargoId: string,
): RolCatalogo[] {
  const disponibles = catalogos.roles.filter(
    (rol) => catalogos.actorEsSuperAdmin || !rol.restringidoSuperAdmin,
  );
  if (!cargoId) return [];
  const relaciones = catalogos.matrizCargoRol.filter((rel) => rel.cargoId === cargoId);
  if (relaciones.length === 0) {
    return disponibles;
  }
  const ids = new Set(relaciones.map((rel) => rel.rolId));
  return disponibles.filter((rol) => ids.has(rol.id));
}

export function obtenerAlcancesParaCargoRol(
  catalogos: CatalogosInstitucionalesUsuario,
  cargoId: string,
  rolId: string,
): { permitidos: AlcancePermiso[]; predeterminado: AlcancePermiso } {
  const rol = catalogos.roles.find((item) => item.id === rolId);
  const regla = catalogos.matrizCargoRol.find(
    (item) => item.cargoId === cargoId && item.rolId === rolId,
  );
  if (regla && regla.alcancesPermitidos.length > 0) {
    return {
      permitidos: regla.alcancesPermitidos,
      predeterminado: regla.alcancePredeterminado,
    };
  }
  const max = rol?.alcanceMaximo ?? "GLOBAL";
  if (max === "PERSONAL") return { permitidos: ["PERSONAL"], predeterminado: "PERSONAL" };
  if (max === "AREA") return { permitidos: ["AREA"], predeterminado: "AREA" };
  if (max === "SUBAREAS") return { permitidos: ["AREA", "SUBAREAS"], predeterminado: "AREA" };
  const permitidos: AlcancePermiso[] =
    rol?.restringidoSuperAdmin && !catalogos.actorEsSuperAdmin
      ? ["AREA", "SUBAREAS"]
      : ["AREA", "SUBAREAS", "GLOBAL"];
  return { permitidos, predeterminado: rol?.codigo === "DIRECTOR" || rol?.codigo === "ADMINISTRADOR" ? "GLOBAL" : "AREA" };
}

export function agruparPermisosPorModulo(
  rolesSeleccionados: RolCatalogo[],
): Array<{ modulo: string; permisos: PermisoCatalogo[] }> {
  const vistos = new Map<string, PermisoCatalogo>();
  for (const rol of rolesSeleccionados) {
    for (const permiso of rol.permisos) {
      if (!vistos.has(permiso.codigo)) {
        const meta = MODULO_PERMISO_DEFAULT[permiso.codigo];
        vistos.set(permiso.codigo, {
          codigo: permiso.codigo,
          nombre: permiso.nombre || meta?.nombre || permiso.codigo,
          ambito: permiso.ambito || meta?.ambito || "AREA",
        });
      }
    }
  }

  const grupos = new Map<string, PermisoCatalogo[]>();
  for (const permiso of vistos.values()) {
    const prefijo = permiso.codigo.includes(":")
      ? permiso.codigo.split(":")[0]
      : permiso.codigo.split("_")[0];
    const modulo = ETIQUETAS_MODULO_PERMISO[prefijo] ?? "Operación General";
    const lista = grupos.get(modulo) ?? [];
    lista.push(permiso);
    grupos.set(modulo, lista);
  }

  return [...grupos.entries()].map(([modulo, permisos]) => ({ modulo, permisos }));
}

export function evaluarFortalezaPassword(password: string): {
  puntaje: number;
  etiqueta: string;
  cumpleLongitud: boolean;
  cumpleMayuscula: boolean;
  cumpleMinuscula: boolean;
  cumpleNumero: boolean;
} {
  const cumpleLongitud = password.length >= 8;
  const cumpleMayuscula = /[A-Z]/.test(password);
  const cumpleMinuscula = /[a-z]/.test(password);
  const cumpleNumero = /[0-9]/.test(password);
  const puntaje = [cumpleLongitud, cumpleMayuscula, cumpleMinuscula, cumpleNumero].filter(Boolean).length;
  const etiqueta =
    puntaje === 0 ? "Sin ingresar"
      : puntaje <= 2 ? "Débil"
        : puntaje === 3 ? "Media"
          : password.length >= 12 ? "Fuerte" : "Aceptable";
  return { puntaje, etiqueta, cumpleLongitud, cumpleMayuscula, cumpleMinuscula, cumpleNumero };
}

export function generarPasswordSegura(longitud = 14): string {
  const mayus = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const minus = "abcdefghijkmnopqrstuvwxyz";
  const nums = "23456789";
  const simbolos = "!@#$%&*_-";
  const todos = mayus + minus + nums + simbolos;
  const indiceAleatorio = (max: number) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % max;
  };
  const chars = [
    mayus[indiceAleatorio(mayus.length)],
    minus[indiceAleatorio(minus.length)],
    nums[indiceAleatorio(nums.length)],
    simbolos[indiceAleatorio(simbolos.length)],
  ];
  while (chars.length < longitud) {
    chars.push(todos[indiceAleatorio(todos.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = indiceAleatorio(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
