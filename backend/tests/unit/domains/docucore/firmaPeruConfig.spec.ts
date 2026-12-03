import { describe, expect, it } from 'vitest';
import { resolverHostPublicoFirmaPeru } from '../../../../src/domains/docucore/firmaPeruConfig.js';

describe('origen público de callbacks Firma Perú', () => {
  it('prioriza la URL específica y no deja que una variable vacía oculte HOST_PUBLICO', () => {
    expect(resolverHostPublicoFirmaPeru({
      FIRMA_PERU_PUBLIC_BASE_URL: ' ',
      HOST_PUBLICO: 'https://api.instituto.edu.pe/',
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'api.vercel.app',
    })).toBe('https://api.instituto.edu.pe/');
  });

  it('usa el dominio de producción de Vercel cuando no hay URL configurada', () => {
    expect(resolverHostPublicoFirmaPeru({
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'api.instituto.edu.pe',
    })).toBe('https://api.instituto.edu.pe');
  });

  it('usa el dominio de backend vigente si Vercel no entrega el dominio del proyecto', () => {
    expect(resolverHostPublicoFirmaPeru({ VERCEL_ENV: 'production' }))
      .toBe('https://sigd-webb-backend.vercel.app');
  });

  it('no apunta callbacks de preview o desarrollo a producción', () => {
    expect(resolverHostPublicoFirmaPeru({
      VERCEL_ENV: 'preview',
      VERCEL_PROJECT_PRODUCTION_URL: 'api.instituto.edu.pe',
    })).toBe('');
  });
});
