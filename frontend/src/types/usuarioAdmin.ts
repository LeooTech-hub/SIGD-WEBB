export type EstadoUsuario = "Activo" | "Inactivo" | "Bloqueado";

export interface OpcionCatalogo { id: string; nombre: string }

export interface Usuario {
  id: string;
  idPersona: string;
  nombre: string;
  nombres?: string;
  apellidos?: string;
  telefono?: string | null;
  documento: string;
  correo: string;
  areaId: string | null;
  area: string;
  cargoId: string | null;
  cargo: string;
  rolId: string | null;
  rol: string;
  rolIds: string[];
  roles: OpcionCatalogo[];
  estado: EstadoUsuario;
  ultimoAcceso: string;
}

export interface UpdateUsuarioDTO {
  nombres?: string;
  apellidos?: string;
  telefono?: string | null;
  correo?: string;
  areaId?: string;
  cargoId?: string;
  rolId?: string;
  rolesAgregar?: string[];
  rolesQuitar?: string[];
  estado?: "ACTIVO" | "INACTIVO" | "BLOQUEADO";
}

export interface CrearUsuarioDTO {
  tipo?: "NATURAL";
  numeroDocumento: string;
  nombres: string;
  apellidos: string;
  telefono?: string | null;
  correo: string;
  passwordInicial: string;
  areaId: string;
  cargoId: string;
  rolId?: string;
  rolIds?: string[];
}

export interface UpdateEstadoDTO { estado: EstadoUsuario }
export type UsuarioDetailDTO = Usuario;

export interface FiltrosUsuarios {
  busqueda: string;
  areaId: string;
  rolId: string;
  estado: EstadoUsuario | "Todos";
  pagina?: number;
  limite?: number;
}

export interface PaginacionUsuarios {
  pagina: number;
  limite: number;
  total: number;
  totalPaginas: number;
}

export const FILTROS_USUARIOS_INICIALES: FiltrosUsuarios = {
  busqueda: "", areaId: "", rolId: "", estado: "Todos", pagina: 1, limite: 20,
};

export const DEBOUNCE_BUSQUEDA_MS = 300;
