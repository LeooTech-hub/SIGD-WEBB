/**
 * Contratos de datos para la representación impresa con estampa lateral CVD y QR (ENT-M04-04).
 * Conforme al D.S. N.° 070-2013-PCM y Ley N.° 27269 de Firmas y Certificados Digitales.
 */

export interface EstampaCvdData {
  codigoCvd: string; // Ej: "CVD-2026-TIT-000412-A1B2C3D4E5F60718"
  urlValidacion: string; // URL pública del SIGD
  numeroDocumento: string; // Ej: "RD-2026-000412"
  fechaFirmaIso: string;
  firmanteNombre: string;
  firmanteCargo: string;
  entidadCertificadora: string; // Autoridad certificadora reportada por Firma Perú
  hashSha256: string;
  posicionEstampa?: "LATERAL_DERECHA" | "LATERAL_IZQUIERDA" | "PIE_DE_PAGINA";
}

export interface DocumentoImpresoConCvd {
  id: string;
  titulo: string;
  numeroDocumento: string;
  estampa: EstampaCvdData;
  contenidoHtmlOTexto: string;
  totalPaginas: number;
}
