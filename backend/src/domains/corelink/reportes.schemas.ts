/**
 * SIGD · IESTP "Suiza" (Pucallpa) — Núcleo 00 CoreLink
 * Motor Analítico MGD-PCM/SEGDI · Esquemas Zod de los filtros de reporte.
 *
 * Validación de entrada de los endpoints #50, #51 y #52. Se usa `.strict()` para
 * que un parámetro desconocido sea un 400 explícito y no un campo ignorado en
 * silencio: si el frontend envía `?diasLimite=5&diaslimite=6`, aceptarlo y leer uno
 * de los dos es la forma más discreta de publicar un KPI mal calculado.
 */

import { z } from 'zod';

/** Período mensual `YYYY-MM`, el formato del `periodo` de las vistas materializadas. */
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, {
  message: 'El período debe tener formato YYYY-MM.',
});

/**
 * Rango de años admitidos.
 *
 * El cota superior sigue al calendario institucional (2026-2); el inferior permite
 * consultar los años anteriores en los que el sistema ya tiene histórico, sin
 * abrir la puerta a `make_date` con un año de cinco dígitos.
 */
const anio = z.coerce.number().int().min(2000).max(2100);

/**
 * `diasLimite` es el umbral de estancamiento EN DÍAS HÁBILES.
 *
 * Se acota a 365 porque el valor se alinea al borde de un tramo de la vista
 * materializada y por encima del último borde todos los expedientes cuentan como
 * estancados; aceptar un número arbitrariamente grande sólo produciría un
 * `Infinity` silencioso.
 */
const diasLimite = z.coerce.number().int().min(0).max(365).default(5);
const unidadOrganicaId = z.string().trim().min(1).max(64);

/** Máximo de meses de un rango: diez años bastan para cualquier informe. */
export const MESES_MAXIMOS_RANGO = 120;

/**
 * Filtro temporal del tablero. Exactamente una de las tres formas:
 *   - `periodo=YYYY-MM`            → un mes;
 *   - `anio=YYYY`                  → los doce meses del año;
 *   - `desde=YYYY-MM&hasta=YYYY-MM`→ rango inclusivo de meses.
 * Sin ninguna se consolida todo el histórico (comportamiento previo).
 *
 * Existe para que el frontend pida un año en UNA llamada. Antes pedía un
 * `resumen` y un `cuellos-botella` por cada mes (24 peticiones por carga), lo
 * que agotaba el pool de conexiones de la base de datos y devolvía 500.
 */
const camposTemporales = {
  periodo: periodo.optional(),
  anio: anio.optional(),
  desde: periodo.optional(),
  hasta: periodo.optional(),
};

interface CamposTemporales {
  periodo?: string;
  anio?: number;
  desde?: string;
  hasta?: string;
}

function mesesEntre(desde: string, hasta: string): number {
  const [a1, m1] = desde.split('-').map(Number);
  const [a2, m2] = hasta.split('-').map(Number);
  return (a2 - a1) * 12 + (m2 - m1) + 1;
}

function validarTemporal(valor: CamposTemporales, ctx: z.RefinementCtx, permitirAnioConPeriodo = false): void {
  const tieneRango = valor.desde !== undefined || valor.hasta !== undefined;
  const formas = permitirAnioConPeriodo
    ? [valor.periodo !== undefined || valor.anio !== undefined, tieneRango].filter(Boolean).length
    : [valor.periodo !== undefined, valor.anio !== undefined, tieneRango].filter(Boolean).length;
  if (formas > 1) {
    ctx.addIssue({ code: 'custom', path: ['periodo'], message: 'Use solo uno de: periodo, anio o desde/hasta.' });
    return;
  }
  if ((valor.desde === undefined) !== (valor.hasta === undefined)) {
    ctx.addIssue({ code: 'custom', path: [valor.desde === undefined ? 'desde' : 'hasta'], message: 'El rango requiere desde y hasta.' });
    return;
  }
  if (valor.desde !== undefined && valor.hasta !== undefined) {
    if (valor.desde > valor.hasta) {
      ctx.addIssue({ code: 'custom', path: ['hasta'], message: 'Hasta debe ser igual o posterior a Desde.' });
    } else if (mesesEntre(valor.desde, valor.hasta) > MESES_MAXIMOS_RANGO) {
      ctx.addIssue({ code: 'custom', path: ['hasta'], message: `El rango no puede superar ${MESES_MAXIMOS_RANGO} meses.` });
    }
  }
}

function validarTemporalEstricto(valor: CamposTemporales, ctx: z.RefinementCtx): void {
  validarTemporal(valor, ctx, false);
}

function validarTemporalExportacion(valor: CamposTemporales, ctx: z.RefinementCtx): void {
  validarTemporal(valor, ctx, true);
}

/** Rango inclusivo de meses `YYYY-MM`. */
export interface RangoPeriodo {
  desde: string;
  hasta: string;
}

/**
 * Normaliza los filtros temporales a un rango. `null` = todo el histórico.
 * Un `periodo` aislado se representa como rango de un mes para que el
 * repositorio tenga una sola ruta de consulta.
 */
export function resolverRangoPeriodo(valor: CamposTemporales): RangoPeriodo | null {
  if (valor.periodo) return { desde: valor.periodo, hasta: valor.periodo };
  if (valor.desde && valor.hasta) return { desde: valor.desde, hasta: valor.hasta };
  if (valor.anio !== undefined) return { desde: `${valor.anio}-01`, hasta: `${valor.anio}-12` };
  return null;
}

/** Etiqueta legible del filtro temporal para exportaciones y cachés. */
export function etiquetaRango(rango: RangoPeriodo | null): string {
  if (!rango) return 'todo';
  if (rango.desde === rango.hasta) return rango.desde;
  if (rango.desde.endsWith('-01') && rango.hasta.endsWith('-12') && rango.desde.slice(0, 4) === rango.hasta.slice(0, 4)) {
    return rango.desde.slice(0, 4);
  }
  return `${rango.desde}_${rango.hasta}`;
}

/** Filtros del tablero consolidado (#50). */
export const filtrosResumenSchema = z.object({
  ...camposTemporales,
  unidadOrganicaId: unidadOrganicaId.optional(),
}).strict().superRefine(validarTemporalEstricto);

/** Filtros del ranking de cuellos de botella (#51). */
export const filtrosCuellosBotellaSchema = z.object({
  ...camposTemporales,
  diasLimite,
  unidadOrganicaId: unidadOrganicaId.optional(),
}).strict().superRefine(validarTemporalEstricto);

/** Filtros de la serie mensual de tendencias (#52). */
export const filtrosTendenciasSchema = z.object({
  anio: anio.optional(),
  unidadOrganicaId: unidadOrganicaId.optional(),
}).strict();

/** Filtros de exportación oficial (#53 / #54). */
export const filtrosExportacionSchema = z.object({
  ...camposTemporales,
  unidadOrganicaId: unidadOrganicaId.optional(),
  diasLimite,
}).strict().superRefine(validarTemporalExportacion);

export type FiltrosResumen = z.infer<typeof filtrosResumenSchema>;
export type FiltrosCuellosBotella = z.infer<typeof filtrosCuellosBotellaSchema>;
export type FiltrosTendencias = z.infer<typeof filtrosTendenciasSchema>;
export type FiltrosExportacion = z.infer<typeof filtrosExportacionSchema>;

/**
 * Año consultable por defecto: el año en curso según `America/Lima`.
 *
 * Se calcula en Lima y no en la zona del host. El plan de estudios es 2026-2 y el
 * servidor podría estar desplegado en UTC: tomar el año local de la máquina
 * devolvería 2027 un 31 de diciembre por la tarde en Lima, y el tablero ejecutivo
 * pediría un año sin datos.
 */
export function anioEnLima(ahora: Date = new Date()): number {
  const enLima = new Date(ahora.getTime());
  // `en-CA` rinde YYYY-MM-DD en la zona pedida; se recorta el año sin parsear.
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
  }).formatToParts(enLima);
  const anioParte = partes.find((parte) => parte.type === 'year')?.value;
  const valor = Number(anioParte);
  return Number.isFinite(valor) ? valor : ahora.getUTCFullYear();
}
