import type { RolInstitucional } from "../stores/authStore";

const ETIQUETAS_ROL: Record<RolInstitucional, string> = {
  SUPER_ADMIN: "Superadministrador",
  ADMIN_PLATAFORMA: "Administrador de plataforma",
  DIRECTOR: "Director",
  DOCENTE: "Docente",
  MESA_PARTES: "Mesa de Partes",
  ASISTENTE_OPERATIVO: "Asistente Operativo",
  ESTUDIANTE: "Estudiante",
  TESORERO: "Tesorería",
  CAJERO_TESORERIA: "Cajero de Tesorería",
};

export function etiquetaRol(rol: RolInstitucional): string {
  return ETIQUETAS_ROL[rol] ?? rol;
}
