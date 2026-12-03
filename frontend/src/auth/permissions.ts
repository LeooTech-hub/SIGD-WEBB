export const PERMISOS = {
  ADMIN_ACCESO: "admin:acceso",
  DASHBOARD_LEER: "dashboard:leer",
  USUARIOS_LEER: "usuarios:leer",
  USUARIOS_GESTIONAR: "usuarios:gestionar",
  USUARIOS_ELIMINAR: "usuarios:eliminar",
  ROLES_LEER: "roles:leer",
  ROLES_GESTIONAR: "roles:gestionar",
  AUDITORIA_LEER: "auditoria:leer",
  CONFIGURACION_GESTIONAR: "configuracion:gestionar",
  ORGANIGRAMA_LEER: "organigrama:leer",
  ORGANIGRAMA_GESTIONAR: "organigrama:gestionar",
  MAESTRAS_LEER: "maestras:leer",
  MAESTRAS_GESTIONAR: "maestras:gestionar",
  CALENDARIO_LEER: "calendario:leer",
  CALENDARIO_GESTIONAR: "calendario:gestionar",
  TUPA_GESTIONAR: "tupa:gestionar",
  REPORTE_LEER: "REPORTE_LEER",
  REPORTES_EXPORTAR: "reportes:exportar",
  TESORERIA_LEER: "tesoreria:leer",
  TESORERIA_REGISTRAR: "tesoreria:registrar",
  TESORERIA_VALIDAR: "tesoreria:validar",
  TESORERIA_RESULTADO: "tesoreria:resultado",
  TESORERIA_RUTAS_CONFIGURAR: "tesoreria:rutas:configurar",
  TESORERIA_RUTAS_APROBAR: "tesoreria:rutas:aprobar",
  TRAMITE_REGISTRAR: "tramite:registrar",
  TRAMITE_RECIBIR: "tramite:recibir",
  EXPEDIENTE_LEER: "EXPEDIENTE_LEER",
  EXPEDIENTE_RECIBIR: "expediente:recibir",
  EXPEDIENTE_DERIVAR: "EXPEDIENTE_DERIVAR",
  EXPEDIENTE_EVALUAR: "expediente:evaluar",
  EXPEDIENTE_OBSERVAR: "expediente:observar",
  EXPEDIENTE_SUBSANAR: "expediente:subsanar",
  EXPEDIENTE_RESOLVER: "EXPEDIENTE_RESOLVER",
  EXPEDIENTE_ARCHIVAR: "expediente:archivar",
  EXPEDIENTE_REABRIR: "expediente:reabrir",
  EXPEDIENTE_DESCARGAR: "expediente:descargar",
  EXPEDIENTE_ADJUNTAR: "expediente:adjuntar",
  EXPEDIENTE_HISTORIAL: "expediente:historial",
  EXPEDIENTE_SEGUIMIENTO: "expediente:seguimiento",
  FIRMA_FIRMAR: "FIRMA_FIRMAR",
} as const;

export type PermisoCanonico = (typeof PERMISOS)[keyof typeof PERMISOS];

export function tienePermiso(
  permisos: readonly string[] | null | undefined,
  requerido: string,
): boolean {
  return permisos?.includes(requerido) ?? false;
}

export function esSuperAdmin(rol: string | null | undefined): boolean {
  return rol === "SUPER_ADMIN";
}
