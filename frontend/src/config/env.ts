const API_BASE_URL_PRODUCCION = "https://sigd-webb-backend.vercel.app";
const API_BASE_URL_DESARROLLO = "http://localhost:3000/api";

export function resolveApiBaseUrl(
  configuredApiBaseUrl: string | undefined,
  isProduction: boolean,
): string {
  const apiBaseUrlConfigurado = configuredApiBaseUrl ||
    (isProduction ? API_BASE_URL_PRODUCCION : API_BASE_URL_DESARROLLO);
  let apiBaseUrlCrudo = apiBaseUrlConfigurado;

  if (isProduction) {
    try {
      const hostname = new URL(apiBaseUrlConfigurado).hostname.toLowerCase();
      if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]") {
        apiBaseUrlCrudo = API_BASE_URL_PRODUCCION;
      }
    } catch {
      // Mantiene la configuración recibida para que el cliente refleje el error de URL.
    }
  }

  return apiBaseUrlCrudo
    .replace(/\/api(\/v\d+)?\/?$/i, "")
    .replace(/\/+$/, "");
}

/**
 * Prefijo canónico de la API (contrato REST v1 del backend).
 * Todos los call sites usan rutas absolutas con este prefijo:
 *   apiClient.get("/api/v1/expedientes")
 */
export const API_PREFIX = "/api/v1";

/**
 * Se normaliza VITE_API_BASE_URL a un origen puro porque las rutas ya incluyen
 * el prefijo canónico. Así se toleran las tres convenciones que conviven en el
 * repositorio (`http://host`, `http://host/api`, `http://host/api/v1`) sin
 * producir `/api/v1/v1` ni `/api/v1/api/v1`.
 */
const apiBaseUrl = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL, import.meta.env.PROD);

export const env = {
  apiBaseUrl,
  apiPrefix: API_PREFIX,
  isDevelopment: import.meta.env.DEV,
  enableMocks: import.meta.env.VITE_ENABLE_MOCKS === "true",
} as const;

