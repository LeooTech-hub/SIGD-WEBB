import { useCallback, useRef, useState } from "react";

import axios, { type AxiosRequestConfig } from "axios";

import { apiClient } from "../api/client";
import { calculateFileSha256 } from "../services/storageService";
import { ApiHttpError } from "../types/api";
import {
  MAX_TRAMITE_PDF_SIZE_BYTES,
  validatePdfFile,
} from "../utils/fileValidation";

export interface PresignedUrlRequest {
  nombreArchivo: string;
  mimeType: string;
  tamanoBytes: number;
  checksumSha256: string;
  sha256Hash?: string;
  categoria: string;
}

export interface PresignedUrlResponse {
  uploadMode?: "presigned" | "chunked";
  cargaId?: string;
  uploadUrl: string;
  s3Key: string;
  chunkSizeBytes?: number;
  expiresIn?: number;
  expiraEnSegundos?: number;
  requiredHeaders?: Record<string, string>;
}

export interface UploadedFile {
  file: File;
  sha256: string;
  s3Key: string;
  cargaId?: string;
}

export type UploadStatus =
  | "idle"
  | "validating"
  | "hashing"
  | "requesting-url"
  | "uploading"
  | "confirming"
  | "success"
  | "cancelled"
  | "error";

export class UploadError extends Error {
  constructor(
    message: string,
    public readonly kind:
      | "invalid-file"
      | "invalid-magic-bytes"
      | "hash"
      | "presigned-url"
      | "upload"
      | "cancelled",
  ) {
    super(message);
    this.name = "UploadError";
  }
}

interface UsePresignedUploadOptions {
  categoria?: string;
  demoMode?: boolean;
  maxSizeBytes?: number;
}

interface UploadResult {
  file: File;
  sha256: string;
  s3Key: string;
  cargaId?: string;
}

function extraerMensajeError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiHttpError) {
    const firstParam = cause.problemDetails.invalidParams?.[0]?.reason;
    return firstParam || cause.problemDetails.detail || cause.problemDetails.title || fallback;
  }
  if (cause instanceof Error && cause.message) {
    return cause.message;
  }
  return fallback;
}

export async function uploadToPresignedUrl(
  url: string,
  file: File,
  headers: Record<string, string>,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
): Promise<void> {
  const config: AxiosRequestConfig<Blob> = {
    headers,
    signal,
    onUploadProgress: (event) => {
      if (event.total) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    },
  };

  await axios.put(url, file, config);
}

async function uploadInChunks(
  baseChunkUrl: string,
  file: File,
  chunkSizeBytes: number,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
): Promise<void> {
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSizeBytes));
  for (let indice = 0; indice < totalChunks; indice++) {
    if (signal.aborted) {
      throw new UploadError("La carga fue cancelada.", "cancelled");
    }
    const start = indice * chunkSizeBytes;
    const end = Math.min(file.size, start + chunkSizeBytes);
    const slice = file.slice(start, end, "application/octet-stream");

    await apiClient.put(`${baseChunkUrl}/${indice}`, slice, {
      headers: { "Content-Type": "application/octet-stream" },
      signal,
      timeout: 60000,
      onUploadProgress: (event) => {
        const chunkLoaded = event.loaded ?? 0;
        const chunkTotal = event.total || slice.size || 1;
        const overall = (start + Math.min(slice.size, (chunkLoaded / chunkTotal) * slice.size)) / file.size;
        onProgress(Math.min(95, Math.max(1, Math.round(overall * 95))));
      },
    });
    onProgress(Math.min(95, Math.round(((indice + 1) / totalChunks) * 95)));
  }
}

export function usePresignedUpload(
  options: UsePresignedUploadOptions = {},
) {
  const controllerRef = useRef<AbortController | null>(null);
  const lastErrorRef = useRef<UploadError | null>(null);
  const [status, setStatus] = useState<UploadStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<UploadError | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);

  const maxSizeBytes = options.maxSizeBytes ?? MAX_TRAMITE_PDF_SIZE_BYTES;

  const cancel = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.abort();
    }
  }, []);

  const reset = useCallback(() => {
    lastErrorRef.current = null;
    setStatus("idle");
    setProgress(0);
    setError(null);
    setResult(null);
  }, []);

  const upload = useCallback(
    async (file: File): Promise<UploadResult | null> => {
      const controller = new AbortController();
      controllerRef.current = controller;
      lastErrorRef.current = null;
      setStatus("validating");
      setProgress(0);
      setError(null);
      setResult(null);

      try {
        if (file.size === 0) {
          throw new UploadError(
            "Seleccione un archivo PDF no vacío.",
            "invalid-file",
          );
        }

        const validation = await validatePdfFile(file, maxSizeBytes);
        if (!validation.valid) {
          throw new UploadError(
            validation.reason,
            validation.reason.includes("firma binaria") ? "invalid-magic-bytes" : "invalid-file",
          );
        }

        if (controller.signal.aborted) {
          throw new UploadError("La carga fue cancelada.", "cancelled");
        }

        setStatus("hashing");
        let sha256: string;
        try {
          sha256 = await calculateFileSha256(file);
        } catch (cause) {
          throw new UploadError(
            extraerMensajeError(cause, "No fue posible calcular la huella SHA-256 del archivo."),
            "hash",
          );
        }

        if (controller.signal.aborted) {
          throw new UploadError("La carga fue cancelada.", "cancelled");
        }

        setStatus("requesting-url");
        let presigned: PresignedUrlResponse;
        if (options.demoMode) {
          await new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(resolve, 350);
            controller.signal.addEventListener(
              "abort",
              () => {
                window.clearTimeout(timeout);
                reject(new UploadError("La carga fue cancelada.", "cancelled"));
              },
              { once: true },
            );
          });
          presigned = {
            uploadMode: "presigned",
            uploadUrl: "demo://minio/presigned-upload",
            s3Key: `demo/${file.name}`,
            expiresIn: 900,
            requiredHeaders: { "Content-Type": "application/pdf" },
          };
        } else {
          try {
            const response = await apiClient.post<PresignedUrlResponse>(
              "/api/v1/storage/presigned-url",
              {
                nombreArchivo: file.name,
                mimeType: "application/pdf",
                tamanoBytes: file.size,
                checksumSha256: sha256,
                sha256Hash: sha256,
                categoria: options.categoria ?? "EXPEDIENTE_INGRESO",
              } satisfies PresignedUrlRequest,
              { signal: controller.signal },
            );
            presigned = response.data;
          } catch (cause) {
            if (controller.signal.aborted) {
              throw new UploadError("La carga fue cancelada.", "cancelled");
            }
            throw new UploadError(
              extraerMensajeError(cause, "No fue posible iniciar la carga del documento en el servidor."),
              "presigned-url",
            );
          }
        }

        setStatus("uploading");
        try {
          if (options.demoMode) {
            await new Promise<void>((resolve, reject) => {
              let currentProgress = 0;
              const interval = window.setInterval(() => {
                if (controller.signal.aborted) {
                  window.clearInterval(interval);
                  reject(new UploadError("La carga fue cancelada.", "cancelled"));
                  return;
                }
                currentProgress += 10;
                setProgress(currentProgress);
                if (currentProgress >= 100) {
                  window.clearInterval(interval);
                  resolve();
                }
              }, 80);
            });
          } else if (presigned.uploadMode === "chunked") {
            const chunkSize = presigned.chunkSizeBytes ?? 2 * 1024 * 1024;
            await uploadInChunks(
              presigned.uploadUrl,
              file,
              chunkSize,
              controller.signal,
              setProgress,
            );
          } else {
            await uploadToPresignedUrl(
              presigned.uploadUrl,
              file,
              {
                "Content-Type": "application/pdf",
                ...presigned.requiredHeaders,
              },
              controller.signal,
              setProgress,
            );
          }
        } catch (cause) {
          if (controller.signal.aborted) {
            throw new UploadError("La carga fue cancelada.", "cancelled");
          }
          if (cause instanceof UploadError) throw cause;
          throw new UploadError(
            extraerMensajeError(cause, "No se pudo transferir el documento PDF al almacenamiento del servidor."),
            "upload",
          );
        }

        let cargaId = presigned.cargaId;
        if (!options.demoMode) {
          setStatus("confirming");
          try {
            const confirmed = await apiClient.post<{
              idDocumentoAdjunto?: string;
              s3Key: string;
              sha256?: string;
              confirmado?: boolean;
            }>(
              "/api/v1/storage/confirmar-carga",
              { s3Key: presigned.s3Key, sha256Hash: sha256 },
              { signal: controller.signal, timeout: 60000 },
            );
            if (confirmed.data.sha256 && confirmed.data.sha256.toLowerCase() !== sha256.toLowerCase()) {
              throw new UploadError(
                "Discrepancia de integridad: el SHA-256 verificado por el servidor no coincide con el del archivo.",
                "hash",
              );
            }
            presigned.s3Key = confirmed.data.s3Key;
            cargaId = confirmed.data.idDocumentoAdjunto ?? cargaId;
          } catch (cause) {
            if (controller.signal.aborted) {
              throw new UploadError("La carga fue cancelada.", "cancelled");
            }
            if (cause instanceof UploadError) throw cause;
            throw new UploadError(
              extraerMensajeError(cause, "El servidor no pudo verificar la integridad del PDF cargado."),
              "upload",
            );
          }
        }

        const uploaded: UploadResult = { file, sha256, s3Key: presigned.s3Key, cargaId };
        setProgress(100);
        setResult(uploaded);
        setStatus("success");
        return uploaded;
      } catch (cause) {
        const uploadError =
          cause instanceof UploadError
            ? cause
            : new UploadError(extraerMensajeError(cause, "La operación de carga falló."), "upload");
        lastErrorRef.current = uploadError;
        setError(uploadError);
        setStatus(uploadError.kind === "cancelled" ? "cancelled" : "error");
        return null;
      } finally {
        controllerRef.current = null;
      }
    },
    [maxSizeBytes, options.categoria, options.demoMode],
  );

  const getLastError = useCallback(() => lastErrorRef.current, []);

  return { upload, cancel, reset, status, progress, error, result, getLastError };
}
