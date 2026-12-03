export const MAX_PDF_SIZE_BYTES = 25 * 1024 * 1024;
export const MAX_TRAMITE_PDF_SIZE_BYTES = 20 * 1024 * 1024;

export type FileValidationResult =
  | { valid: true }
  | { valid: false; reason: string };

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;
const ALLOWED_PDF_MIMES = new Set([
  "application/pdf",
  "application/x-pdf",
  "application/octet-stream",
]);

export async function validatePdfMagicBytes(file: File): Promise<boolean> {
  if (file.size < PDF_SIGNATURE.length) {
    return false;
  }
  const slice = file.slice(0, PDF_SIGNATURE.length);
  const buffer = await slice.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  return PDF_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

export async function validatePdfFile(
  file: File,
  maxSizeBytes: number = MAX_PDF_SIZE_BYTES,
): Promise<FileValidationResult> {
  if (file.size <= 0) {
    return {
      valid: false,
      reason: "El archivo PDF está vacío (0 bytes). Seleccione un documento válido.",
    };
  }

  if (file.size > maxSizeBytes) {
    const maxMb = Math.round(maxSizeBytes / (1024 * 1024));
    return {
      valid: false,
      reason: `El archivo supera el tamaño máximo permitido de ${maxMb} MB.`,
    };
  }

  if (!file.name.toLowerCase().endsWith(".pdf")) {
    return {
      valid: false,
      reason: "El archivo debe tener la extensión .pdf.",
    };
  }

  if (file.type && !ALLOWED_PDF_MIMES.has(file.type.toLowerCase())) {
    return {
      valid: false,
      reason: `Tipo de archivo no permitido (${file.type}). Solo se aceptan documentos PDF.`,
    };
  }

  return (await validatePdfMagicBytes(file))
    ? { valid: true }
    : {
        valid: false,
        reason: "El archivo no contiene la firma binaria PDF válida (%PDF-).",
      };
}
