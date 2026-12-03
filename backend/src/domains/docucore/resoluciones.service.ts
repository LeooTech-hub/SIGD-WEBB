export const TIPOS_RESOLUCION = [
  'DIRECTORAL_TITULACION',
  'DIRECTORAL_CONVALIDACION',
  'DIRECTORAL_ADMINISTRATIVA',
] as const;

export type TipoResolucion = (typeof TIPOS_RESOLUCION)[number];

export interface ArticuloResolutivo {
  numero: number;
  texto: string;
}

function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ETIQUETA_TIPO: Record<TipoResolucion, string> = {
  DIRECTORAL_TITULACION: 'RESOLUCIÓN DIRECTORAL DE TITULACIÓN',
  DIRECTORAL_CONVALIDACION: 'RESOLUCIÓN DIRECTORAL DE CONVALIDACIÓN',
  DIRECTORAL_ADMINISTRATIVA: 'RESOLUCIÓN DIRECTORAL ADMINISTRATIVA',
};

export function renderizarResolucionHTML(proyecto: {
  numero: string;
  tipoResolucion: TipoResolucion;
  asunto: string;
  visto: string;
  considerandos: string[];
  articulos: ArticuloResolutivo[];
  distribucion: string[];
}): string {
  const fecha = new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'long',
    timeZone: 'America/Lima',
  }).format(new Date());
  const considerandos = proyecto.considerandos
    .map((texto) => `<p class="texto">${escaparHtml(texto)}</p>`)
    .join('\n');
  const articulos = proyecto.articulos
    .map((articulo) => `<p class="texto"><strong>ARTÍCULO ${articulo.numero}°.-</strong> ${escaparHtml(articulo.texto)}</p>`)
    .join('\n');
  const distribucion = proyecto.distribucion.length
    ? `<h2>DISTRIBUCIÓN</h2><ul>${proyecto.distribucion.map((item) => `<li>${escaparHtml(item)}</li>`).join('')}</ul>`
    : '';

  return `<!doctype html>
<html lang="es-PE"><head><meta charset="utf-8"><title>${escaparHtml(proyecto.numero)}</title>
<style>body{max-width:760px;margin:40px auto;padding:24px;color:#111;font:12pt/1.6 "Times New Roman",serif}header{text-align:center;border-bottom:2px solid;padding-bottom:12px}h1,h2{text-align:center;font-size:12pt}h1{font-size:14pt}.texto{text-align:justify;text-indent:2em}footer{margin-top:44px;text-align:center;font:10pt Arial,sans-serif}@media print{body{margin:20mm auto}}</style>
</head><body><header><strong>INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO “SUIZA”</strong><br>Pucallpa — Ucayali</header>
<h1>${ETIQUETA_TIPO[proyecto.tipoResolucion]}<br>${escaparHtml(proyecto.numero)}</h1>
<p style="text-align:right">Pucallpa, ${escaparHtml(fecha)}</p>
<h2>ASUNTO</h2><p class="texto">${escaparHtml(proyecto.asunto)}</p>
<h2>VISTO</h2><p class="texto">${escaparHtml(proyecto.visto)}</p>
<h2>CONSIDERANDO</h2>${considerandos}
<h2>SE RESUELVE</h2>${articulos}${distribucion}
<footer>Documento pendiente de firma digital. La firma será aplicada por el director mediante certificado digital.</footer>
</body></html>`;
}
