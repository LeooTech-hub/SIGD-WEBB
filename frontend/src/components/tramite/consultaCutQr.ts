export type ReferenciaConsultaQr =
  | { tipo: 'cut'; cut: string }
  | { tipo: 'cargo'; codigo: string; huella: string };

const CUT = /^EXP-\d{4}-\d{6}$/;
const ORIGENES_SIGD = new Set([
  'https://sigd-web-fronted.vercel.app',
  'https://sigd-webb-backend.vercel.app',
  'https://sigd.iestp-suiza.edu.pe',
  'https://sigd.iestpsuiza.edu.pe',
]);

/** Solo extrae referencias. Nunca navega a una URL recibida del QR. */
export function interpretarQrConsulta(texto: string, origen: string): ReferenciaConsultaQr | null {
  const valor = texto.trim();
  if (valor.length > 512 || [...valor].some((caracter) => {
    const codigo = caracter.charCodeAt(0);
    return codigo < 32 || codigo === 127;
  })) return null;
  if (CUT.test(valor.toUpperCase())) return { tipo: 'cut', cut: valor.toUpperCase() };
  try {
    const url = new URL(valor, origen);
    if (url.username || url.password || url.hash) return null;
    if (url.protocol === 'sigd:') {
      const codigo = url.pathname.slice(1).toUpperCase();
      const huella = url.searchParams.get('h') ?? '';
      if (url.hostname.toLowerCase() !== 'cargo' || url.port
        || !/^CARGO-[A-F0-9]{8}$/.test(codigo) || !/^[a-f0-9]{16}$/i.test(huella)
        || [...url.searchParams.keys()].join(',') !== 'h') return null;
      return { tipo: 'cargo', codigo, huella: huella.toLowerCase() };
    }
    if (url.origin !== origen && !ORIGENES_SIGD.has(url.origin)) return null;
    if (url.protocol !== 'https:' && url.origin !== origen) return null;
    const ruta = decodeURIComponent(url.pathname);
    const coincidencia = /^\/(?:consulta|api\/v1\/tramites\/consulta-publica)\/(EXP-\d{4}-\d{6})\/?$/i.exec(ruta);
    if (coincidencia && !url.search) return { tipo: 'cut', cut: coincidencia[1].toUpperCase() };
    const cut = url.searchParams.get('cut')?.toUpperCase() ?? '';
    if (['/consulta', '/tramite'].includes(ruta) && CUT.test(cut)
      && [...url.searchParams.keys()].join(',') === 'cut') return { tipo: 'cut', cut };
  } catch {
    return null;
  }
  return null;
}

export async function leerQrFuente(fuente: CanvasImageSource, ancho: number, alto: number): Promise<string | null> {
  const { default: jsQR } = await import('jsqr');
  if (!ancho || !alto) return null;
  const escala = Math.min(1, 1600 / Math.max(ancho, alto));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(ancho * escala));
  canvas.height = Math.max(1, Math.round(alto * escala));
  const contexto = canvas.getContext('2d', { willReadFrequently: true });
  if (!contexto) throw new Error('Este navegador no permite leer imágenes. Prueba con otro navegador.');
  contexto.drawImage(fuente, 0, 0, canvas.width, canvas.height);
  const imagen = contexto.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(imagen.data, imagen.width, imagen.height)?.data ?? null;
}

export async function leerQrImagen(archivo: File): Promise<string | null> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(archivo.type)) {
    throw new Error('Selecciona una imagen JPG, PNG o WebP con el QR del cargo.');
  }
  if (archivo.size > 10 * 1024 * 1024) throw new Error('La imagen debe pesar como máximo 10 MB.');
  const url = URL.createObjectURL(archivo);
  try {
    const imagen = new Image();
    await new Promise<void>((resolve, reject) => {
      imagen.onload = () => resolve();
      imagen.onerror = () => reject(new Error('No se pudo abrir la imagen. Selecciona otra fotografía o captura.'));
      imagen.src = url;
    });
    if (imagen.naturalWidth * imagen.naturalHeight > 24_000_000) {
      throw new Error('La imagen es demasiado grande. Recorta el área del QR y vuelve a cargarla.');
    }
    return await leerQrFuente(imagen, imagen.naturalWidth, imagen.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}
