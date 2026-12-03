export type TipoResolucion =
  | 'DIRECTORAL_TITULACION'
  | 'DIRECTORAL_CONVALIDACION'
  | 'DIRECTORAL_ADMINISTRATIVA';

export interface DocumentoPendienteFirma {
  resolucionId: string;
  expedienteId: string;
  cut: string;
  numeroBorrador: string;
  tipoResolucion: TipoResolucion;
  asunto: string;
  solicitanteNombre: string;
  fechaProyeccion: string;
  foliosTotal: number;
  documentoId: string | null;
  nombreArchivo: string | null;
  hashSha256: string | null;
  s3PreviewUrl: string;
  puedeFirmar: boolean;
  motivoNoHabilitado?: string;
  diasHabilesRestantes: number;
  prioridad: 'CRITICA' | 'ALTA' | 'MEDIA' | 'BAJA';
}

export interface ColaFirmaPendientes {
  total: number;
  pagina: number;
  porPagina: number;
  documentos: DocumentoPendienteFirma[];
}

export interface EstadoFirmaPeru {
  proveedor: 'FIRMA_PERU_WEB';
  listo: boolean;
  firmadorDisponible: boolean;
  validadorDisponible: boolean;
  firmanteNombre: string | null;
  bloqueos: string[];
  urlFirmador: string;
}

export interface SesionFirmaPeruResponse {
  sesionId: string;
  parametros: string;
  puertoFirmador: number;
  urlFirmador: string;
  numeroBorrador: string;
  cut: string;
  asunto: string;
  firmanteNombre: string;
  expiraEn: string;
  estadoResolucion: string;
}

export interface EstadoResolucionFirmada {
  resolucionId: string;
  estado: string;
  estadoExpediente?: string;
  notificacionEncolada?: boolean;
  firmada: boolean;
  cvd: string | null;
  firmante: string | null;
  fechaSelloTsa: string | null;
}
