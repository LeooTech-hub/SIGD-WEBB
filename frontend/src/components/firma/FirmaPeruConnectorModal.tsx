import { useEffect } from 'react';
import { useFirmaPeruWeb } from '../../hooks/useFirmaPeruWeb';
import type { DocumentoPendienteFirma, EstadoResolucionFirmada } from '../../types/firmaDigital';

interface FirmaPeruConnectorModalProps {
  abierto: boolean;
  documento: DocumentoPendienteFirma | null;
  firmanteNombre: string;
  onCerrar: () => void;
  onFirmado: (resultado: EstadoResolucionFirmada) => void;
}

const ESTADOS_EN_PROCESO = new Set(['PREPARANDO', 'FIRMANDO', 'VALIDANDO']);

export default function FirmaPeruConnectorModal({
  abierto,
  documento,
  firmanteNombre,
  onCerrar,
  onFirmado,
}: FirmaPeruConnectorModalProps) {
  const resolucionId = abierto ? documento?.resolucionId ?? null : null;
  const { estado, sesion, resultado, mensaje, iniciar } = useFirmaPeruWeb(resolucionId, onFirmado);
  const enProceso = ESTADOS_EN_PROCESO.has(estado);

  useEffect(() => {
    if (!abierto) return;
    const cerrarConEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !enProceso) onCerrar();
    };
    window.addEventListener('keydown', cerrarConEscape);
    return () => window.removeEventListener('keydown', cerrarConEscape);
  }, [abierto, enProceso, onCerrar]);

  if (!abierto || !documento) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="firma-peru-titulo">
      <section className="w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl">
        <header className="border-b border-slate-200 bg-slate-50 p-5">
          <p className="text-xs font-bold uppercase tracking-widest text-red-700">Firma Perú · Firma digital</p>
          <h2 id="firma-peru-titulo" className="mt-1 text-xl font-bold text-slate-900">Firmar resolución oficial</h2>
          <p className="mt-1 text-sm text-slate-600">La sesión autenticada pertenece a {firmanteNombre || 'el director autorizado'}.</p>
        </header>

        <div className="space-y-4 p-5">
          <div className="rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Expediente {documento.cut}</p>
            <p className="mt-1 font-semibold text-slate-900">{documento.numeroBorrador}</p>
            <p className="mt-1 text-sm text-slate-600">{documento.asunto}</p>
            <p className="mt-3 break-all font-mono text-xs text-slate-500">PDF: {documento.nombreArchivo ?? 'sin nombre'}</p>
            <p className="mt-1 break-all font-mono text-xs text-slate-500">SHA-256 original: {documento.hashSha256 ?? 'no disponible'}</p>
            {documento.s3PreviewUrl && (
              <a href={documento.s3PreviewUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-sm font-semibold text-blue-700 underline">
                Revisar el PDF antes de firmar
              </a>
            )}
          </div>

          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm leading-5 text-blue-950">
            Conecta el Bit4id miniLector EVO v2 e inserta el DNI electrónico del director. Al iniciar, Firma Perú se abrirá en esta computadora y solicitará el PIN en su ventana oficial; no lo ingreses en SIGD. El sistema valida que el certificado corresponda al director, que el PDF conserve su integridad y que la firma con sello de tiempo sea válida.
          </div>

          <p className="text-xs leading-5 text-slate-600">
            Si elige la ubicación del sello visible en el PDF, colóquelo fuera de la franja derecha, donde están el CVD y su código QR.
          </p>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-600">
            Requiere DNIe con certificado digital vigente, cliente local Firma Perú y el lector reconocido por Windows. En Windows, usa Microsoft Edge para abrir SIGD; la guía oficial de Firma Perú recomienda este navegador para iniciar el componente local.
          </div>

          {mensaje && (
            <p role={estado === 'ERROR' ? 'alert' : 'status'} aria-live="polite" className={`rounded-lg p-3 text-sm ${estado === 'ERROR' ? 'border border-red-200 bg-red-50 text-red-900' : estado === 'FIRMADO' ? 'border border-emerald-200 bg-emerald-50 text-emerald-900' : 'border border-amber-200 bg-amber-50 text-amber-950'}`}>
              {mensaje}
            </p>
          )}

          {resultado?.cvd && <p className="rounded-md bg-emerald-50 px-3 py-2 font-mono text-sm font-bold text-emerald-800">CVD: {resultado.cvd}</p>}
          {sesion && <p className="text-xs text-slate-500">Sesión temporal hasta {new Date(sesion.expiraEn).toLocaleTimeString('es-PE')}.</p>}

          <footer className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" onClick={onCerrar} disabled={enProceso} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50">
              Cerrar
            </button>
            <button
              type="button"
              onClick={() => void iniciar()}
              disabled={!documento.puedeFirmar || enProceso || estado === 'FIRMADO' || !documento.documentoId || !documento.hashSha256}
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {estado === 'FIRMADO' ? 'Firma validada' : enProceso ? 'Firma en proceso…' : estado === 'ERROR' || estado === 'CANCELADO' ? 'Intentar nuevamente' : 'Iniciar firma digital'}
            </button>
          </footer>
        </div>
      </section>
    </div>
  );
}
