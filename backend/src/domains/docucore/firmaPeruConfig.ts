export interface EntornoUrlPublicaFirmaPeru {
  FIRMA_PERU_PUBLIC_BASE_URL?: string;
  HOST_PUBLICO?: string;
  VERCEL_ENV?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
}

const DOMINIO_API_PRODUCCION = 'sigd-webb-backend.vercel.app';

export function resolverHostPublicoFirmaPeru(
  entorno: EntornoUrlPublicaFirmaPeru = process.env,
): string {
  const configurado = entorno.FIRMA_PERU_PUBLIC_BASE_URL?.trim() || entorno.HOST_PUBLICO?.trim();
  if (configurado) return configurado;
  if (entorno.VERCEL_ENV !== 'production') return '';

  const dominio = (entorno.VERCEL_PROJECT_PRODUCTION_URL || DOMINIO_API_PRODUCCION)
    .trim()
    .replace(/^https?:\/\//iu, '')
    .replace(/\/+$/u, '');
  return dominio ? `https://${dominio}` : '';
}
