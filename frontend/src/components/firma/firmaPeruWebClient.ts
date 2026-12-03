const JQUERY_URL = 'https://code.jquery.com/jquery-3.6.0.min.js';
const FIRMADOR_URL = 'https://apps.firmaperu.gob.pe/web/clientweb/firmaperu.min.js';

interface JQueryFirmaPeru {
  noConflict: () => unknown;
}

declare global {
  interface Window {
    jQuery?: JQueryFirmaPeru;
    jqFirmaPeru?: unknown;
    startSignature?: (port: number, parametros: string) => void;
    signatureInit?: () => void;
    signatureOk?: () => void;
    signatureCancel?: () => void;
  }
}

let jqueryCargado: Promise<void> | null = null;
let firmadorCargado: Promise<void> | null = null;

function cargarScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existente = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existente?.dataset['loaded'] === 'true') {
      resolve();
      return;
    }
    if (existente) {
      existente.addEventListener('load', () => resolve(), { once: true });
      existente.addEventListener('error', () => reject(new Error('No se pudo cargar el componente oficial de Firma Perú.')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      script.dataset['loaded'] = 'true';
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('No se pudo cargar el componente oficial de Firma Perú.'));
    };
    document.head.appendChild(script);
  });
}

async function cargarComponente(): Promise<void> {
  if (!window.jqFirmaPeru) {
    jqueryCargado ??= cargarScript(JQUERY_URL).catch((error: unknown) => {
      jqueryCargado = null;
      throw error;
    });
    await jqueryCargado;
    if (!window.jQuery) throw new Error('No se pudo iniciar jQuery para Firma Perú.');
    window.jqFirmaPeru = window.jQuery.noConflict();
  }
  if (!window.startSignature) {
    firmadorCargado ??= cargarScript(FIRMADOR_URL).catch((error: unknown) => {
      firmadorCargado = null;
      throw error;
    });
    await firmadorCargado;
  }
  if (!window.startSignature) throw new Error('El servicio de Firma Perú no respondió con el método de inicio de firma.');
}

export async function iniciarFirmaPeruWeb(
  puerto: number,
  parametros: string,
  callbacks: { alIniciar: () => void; alFirmar: () => void; alCancelar: () => void },
): Promise<void> {
  if (!document.getElementById('addComponent')) {
    const contenedor = document.createElement('div');
    contenedor.id = 'addComponent';
    contenedor.style.display = 'none';
    document.body.appendChild(contenedor);
  }

  window.signatureInit = callbacks.alIniciar;
  window.signatureOk = callbacks.alFirmar;
  window.signatureCancel = callbacks.alCancelar;
  await cargarComponente();
  window.startSignature?.(puerto, parametros);
}

export function limpiarCallbacksFirmaPeru(): void {
  window.signatureInit = undefined;
  window.signatureOk = undefined;
  window.signatureCancel = undefined;
}
