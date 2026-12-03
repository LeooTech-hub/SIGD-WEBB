import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import axios from "axios";

import { apiClient } from "../api/client";
import type { ApiProblemDetails } from "../types/api";
import type { ErrorValidacionCvd, ValidacionCVDResult } from "../types/validadorCvd";
import { normalizarCvd, validarCvd } from "../utils/cvdValidator";

export class CvdError extends Error implements ErrorValidacionCvd {
  readonly titulo: string;
  readonly detalle: string;
  readonly codigoEstado: number;

  constructor(titulo: string, detalle: string, codigoEstado: number) {
    super(detalle);
    this.name = "CvdError";
    this.titulo = titulo;
    this.detalle = detalle;
    this.codigoEstado = codigoEstado;
  }
}

function convertirError(origen: unknown): CvdError {
  if (origen instanceof CvdError) return origen;

  if (axios.isAxiosError<ApiProblemDetails>(origen)) {
    const problema = origen.response?.data;
    return new CvdError(
      problema?.title ?? "Error de validación",
      problema?.detail ?? origen.message,
      origen.response?.status ?? 500,
    );
  }

  return new CvdError(
    "Error inesperado",
    "Ocurrió un error al consultar el validador público de CVD.",
    500,
  );
}

interface CvdApiResponse {
  esValido?: boolean;
  valido?: boolean;
  cvd?: string;
  documento?: ValidacionCVDResult["documento"];
  selloTiempoTsa?: string | null;
  fecha_sello_tsa?: string | null;
  firmante?: string | null;
  sha256_firmado?: string | null;
  descarga_copia_certificada?: string | null;
  mensajeSeguridad?: string;
}

async function consultarApi(codigoCvd: string): Promise<ValidacionCVDResult> {
  const normalizado = normalizarCvd(codigoCvd);
  const { data } = await apiClient.get<CvdApiResponse>(
    `/api/v1/validador/cvd/${encodeURIComponent(normalizado)}`,
  );
  const esValido = Boolean(data.esValido ?? data.valido);
  const selloTiempoTsa =
    data.selloTiempoTsa ??
    (data.fecha_sello_tsa ? new Date(data.fecha_sello_tsa).toISOString() : null);

  const documento = data.documento ?? null;
  if (esValido && !documento) {
    throw new CvdError('Respuesta incompleta', 'El servidor marcó el CVD como válido sin devolver los metadatos oficiales de la resolución.', 502);
  }

  return {
    esValido,
    cvd: data.cvd ?? normalizado,
    documento,
    selloTiempoTsa,
    mensajeSeguridad:
      data.mensajeSeguridad ??
      (esValido
        ? "Documento íntegro y verificado conforme al marco legal D.S. N° 070-2013-PCM."
        : "El documento ingresado no coincide con ningún registro institucional legítimo o su contenido ha sido alterado tras la emisión."),
  };
}

async function consultarCvd(codigoCvd: string): Promise<ValidacionCVDResult> {
  // T-FE-DOC-05: rechazo temprano en cliente de códigos con formato apócrifo,
  // sin siquiera disparar la petición HTTP.
  const chequeo = validarCvd(codigoCvd);
  if (!chequeo.valido) {
    throw new CvdError(
      "Código CVD inválido",
      chequeo.motivo ?? "El código ingresado no tiene un formato CVD válido.",
      400,
    );
  }
  const normalizado = chequeo.normalizado;
  try {
    return await consultarApi(normalizado);
  } catch (origen) {
    throw convertirError(origen);
  }
}

export interface UseCvdPublicVerificationResultado {
  resultado: ValidacionCVDResult | null;
  error: CvdError | null;
  isValidando: boolean;
  verificar: (codigoCvd: string) => void;
  limpiar: () => void;
}

export function useCvdPublicVerification(): UseCvdPublicVerificationResultado {
  const mutation = useMutation<ValidacionCVDResult, CvdError, string>({
    mutationFn: consultarCvd,
  });

  const verificar = useCallback(
    (codigoCvd: string) => {
      mutation.reset();
      mutation.mutate(codigoCvd);
    },
    [mutation],
  );

  return {
    resultado: mutation.data ?? null,
    error: mutation.error,
    isValidando: mutation.isPending,
    verificar,
    limpiar: mutation.reset,
  };
}
