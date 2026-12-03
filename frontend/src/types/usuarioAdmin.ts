export type EstadoUsuario = "Activo" | "Inactivo" | "Bloqueado";
export type TipoDocumentoIdentidad = "DNI" | "CE" | "PASAPORTE";
export type AlcancePermiso = "PERSONAL" | "AREA" | "SUBAREAS" | "GLOBAL";

export interface OpcionCatalogo {
  id: string;
  codigo?: string;
  nombre: string;
  descripcion?: string | null;
}

export interface TipoDocumentoCatalogo {
  codigo: TipoDocumentoIdentidad | string;
  descripcion: string;
  largo: number;
  requiereRuc: boolean;
}

export interface AreaCatalogo extends OpcionCatalogo {
  codigo: string;
  padreId: string | null;
  path: string;
  nivel: number;
}

export interface CargoCatalogo extends OpcionCatalogo {
  codigo: string;
  descripcion: string | null;
  rolInstitucional: string | null;
}

export interface PermisoCatalogo {
  codigo: string;
  nombre: string;
  ambito: string;
}

export interface RolCatalogo extends OpcionCatalogo {
  codigo: string;
  descripcion: string | null;
  alcanceMaximo: AlcancePermiso;
  restringidoSuperAdmin: boolean;
  permisos: PermisoCatalogo[];
}

export interface RelacionAreaCargo {
  areaId: string;
  cargoId: string;
  esTitular: boolean;
}

export interface RelacionCargoRol {
  cargoId: string;
  rolId: string;
  esPredeterminado: boolean;
  alcancesPermitidos: AlcancePermiso[];
  alcancePredeterminado: AlcancePermiso;
}

export interface CatalogosInstitucionalesUsuario {
  tiposDocumento: TipoDocumentoCatalogo[];
  areas: AreaCatalogo[];
  cargos: CargoCatalogo[];
  roles: RolCatalogo[];
  matrizAreaCargo: RelacionAreaCargo[];
  matrizCargoRol: RelacionCargoRol[];
  actorEsSuperAdmin: boolean;
}

export interface Usuario {
  id: string;
  idPersona: string;
  nombre: string;
  nombres?: string;
  apellidos?: string;
  telefono?: string | null;
  tipoDocumento?: TipoDocumentoIdentidad | string;
  documento: string;
  correo: string;
  areaId: string | null;
  area: string;
  cargoId: string | null;
  cargo: string;
  rolInstitucional?: string | null;
  rolId: string | null;
  rol: string;
  rolIds: string[];
  roles: OpcionCatalogo[];
  alcance?: AlcancePermiso;
  permisos?: string[];
  requiereCambioPassword?: boolean;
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
  alcance?: AlcancePermiso;
  requiereCambioPassword?: boolean;
  estado?: "ACTIVO" | "INACTIVO" | "BLOQUEADO";
}

export interface CrearUsuarioDTO {
  tipo?: "NATURAL";
  tipoDocumento?: TipoDocumentoIdentidad;
  numeroDocumento: string;
  nombres: string;
  apellidos: string;
  telefono?: string | null;
  correo: string;
  passwordInicial: string;
  requiereCambioPassword?: boolean;
  areaId: string;
  cargoId: string;
  rolId?: string;
  rolIds?: string[];
  alcance?: AlcancePermiso;
}

export interface UpdateEstadoDTO { estado: EstadoUsuario }
export type UsuarioDetailDTO = Usuario;

export interface CandidatoReasignacion {
  id: string;
  nombre: string;
  correo: string;
  area: string | null;
  rol: string | null;
}

export interface DependenciasUsuarioEliminacion {
  usuarioId: string;
  expedientesPendientes: number;
  encargaturasActivas: number;
  facultadesActivas: number;
  pagosPendientes: number;
  requiereReasignacion: boolean;
  candidatosReasignacion: CandidatoReasignacion[];
}

export interface EliminarUsuarioDTO {
  motivo: string;
  reasignarAId?: string;
}

export interface ResultadoEliminacionUsuario {
  usuarioId: string;
  eliminado: boolean;
  eliminadoEn: string;
  eliminadoPor: string | null;
  motivo: string;
  reasignadoAId: string | null;
  sesionesRevocadas: number;
}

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
