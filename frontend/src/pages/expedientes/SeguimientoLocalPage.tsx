import { useEffect, useState, type FormEvent } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Download, LoaderCircle } from 'lucide-react';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import { tienePermiso } from '../../auth/permissions';
import { ApiHttpError } from '../../types/api';

type Actuacion = {
  movimientoId: string;
  secuencia: string;
  fechaHora: string;
  evento: string;
  estadoAnterior: string;
  estadoNuevo: string;
};

type Documento = {
  id: string;
  nombreArchivo: string;
  tamanoBytes?: number;
  sha256?: string;
  downloadUrl: string;
};

type EstadoExpediente = {
  cut: string;
  asunto: string;
  estadoActual: string;
};

type AccionTramitacion = {
  ruta: string;
  estadoSiguiente: string;
  permisos: readonly string[];
  titulo: string;
  ayuda: string;
};

function mensajeDeError(error: unknown): string {
  if (error instanceof ApiHttpError) return error.problemDetails.detail || error.message;
  return error instanceof Error ? error.message : 'Ocurrió un error inesperado.';
}

function accionDisponible(estado: string | undefined): AccionTramitacion | null {
  switch (estado) {
    case 'RECEPCIONADO':
      return {
        ruta: 'iniciar-calificacion',
        estadoSiguiente: 'EN_CALIFICACION',
        permisos: ['EXPEDIENTE_RESOLVER', 'expediente:evaluar'],
        titulo: 'Iniciar calificación',
        ayuda: 'La unidad responsable inicia la revisión formal de requisitos.',
      };
    case 'EN_CALIFICACION':
    case 'SUBSANADO':
      return {
        ruta: 'iniciar-revision',
        estadoSiguiente: 'EN_REVISION',
        permisos: ['EXPEDIENTE_RESOLVER', 'expediente:evaluar'],
        titulo: 'Iniciar revisión',
        ayuda: 'Continúa el expediente a revisión por el área responsable.',
      };
    case 'DERIVADO':
      return {
        ruta: 'recibir-derivacion',
        estadoSiguiente: 'EN_REVISION',
        permisos: ['expediente:recibir', 'EXPEDIENTE_RESOLVER'],
        titulo: 'Recibir derivación',
        ayuda: 'Confirma la recepción en el área de destino para iniciar la revisión.',
      };
    case 'EN_REVISION':
      return {
        ruta: 'enviar-a-firma',
        estadoSiguiente: 'EN_FIRMA',
        permisos: ['EXPEDIENTE_RESOLVER', 'EXPEDIENTE_DERIVAR'],
        titulo: 'Enviar a firma',
        ayuda: 'Envía el expediente a la etapa institucional de firma.',
      };
    case 'EN_FIRMA':
      return {
        ruta: 'atender',
        estadoSiguiente: 'RESUELTO',
        permisos: ['FIRMA_FIRMAR'],
        titulo: 'Registrar resolución firmada',
        ayuda: 'Solo se completa si la pasarela ya registró una resolución firmada digitalmente.',
      };
    default:
      return null;
  }
}

function DescargarPdf({ documento }: { documento: Documento }) {
  const [abriendo, setAbriendo] = useState(false);

  useEffect(() => {
    const volver = () => setAbriendo(false);
    window.addEventListener('focus', volver);
    return () => window.removeEventListener('focus', volver);
  }, []);

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <p className="mb-1 break-words text-sm font-medium text-slate-700">{documento.nombreArchivo}</p>
      {(documento.tamanoBytes || documento.sha256) && (
        <p className="mb-3 break-all font-mono text-xs text-slate-500">
          {documento.tamanoBytes ? `${(documento.tamanoBytes / 1024).toFixed(1)} KB` : ''}
          {documento.tamanoBytes && documento.sha256 ? ' · ' : ''}
          {documento.sha256 ? `SHA-256: ${documento.sha256}` : ''}
        </p>
      )}
      <a
        href={documento.downloadUrl}
        target="_blank"
        rel="noreferrer"
        onClick={() => setAbriendo(true)}
        aria-describedby={`descarga-${documento.id}`}
        className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-lg bg-blue-700 px-6 py-3 text-base font-semibold text-white shadow-sm transition-colors hover:bg-blue-800 active:bg-blue-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-300 focus-visible:ring-offset-2 sm:w-auto"
      >
        {abriendo ? <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Download className="h-5 w-5" aria-hidden="true" />}
        Descargar PDF
      </a>
      <p id={`descarga-${documento.id}`} role="status" aria-live="polite" className="mt-2 text-sm text-slate-600">
        {abriendo ? 'Abriendo PDF en otra pestaña… El navegador gestiona la descarga.' : 'El PDF se abre en otra pestaña.'}
      </p>
    </li>
  );
}

export default function SeguimientoLocalPage() {
  const { id } = useParams();
  const usuario = useAuthStore((state) => state.usuario);
  const [items, setItems] = useState<Actuacion[]>([]);
  const [detalle, setDetalle] = useState<EstadoExpediente | null>(null);
  const [documentos, setDocumentos] = useState<Documento[]>([]);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [motivo, setMotivo] = useState('');
  const [actuando, setActuando] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let vigente = true;
    Promise.all([
      apiClient.get<{ actuaciones: Actuacion[] }>(`/api/v1/expedientes/${id}/trazabilidad`),
      apiClient.get<EstadoExpediente>(`/api/v1/expedientes/${id}`),
      apiClient.get<Documento[]>(`/api/v1/expedientes/${id}/documentos`),
    ])
      .then(([trazabilidad, expediente, adjuntos]) => {
        if (!vigente) return;
        setItems(trazabilidad.data.actuaciones);
        setDetalle(expediente.data);
        setDocumentos(adjuntos.data);
        setError('');
      })
      .catch((cause: unknown) => {
        if (vigente) setError(mensajeDeError(cause));
      });
    return () => { vigente = false; };
  }, [id, version]);

  const accion = accionDisponible(detalle?.estadoActual);
  const autorizada = accion
    ? accion.permisos.some((permiso) => tienePermiso(usuario?.permisos, permiso))
    : false;
  const puedeFirmar = tienePermiso(usuario?.permisos, 'FIRMA_FIRMAR');

  async function ejecutarTransicion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id || !accion || !autorizada || motivo.trim().length < 10 || actuando) return;

    setActuando(true);
    setError('');
    setMensaje('');
    try {
      const datos = accion.ruta === 'atender'
        ? { resultado_resumen: motivo.trim() }
        : { motivo: motivo.trim() };
      await apiClient.post(`/api/v1/expedientes/${id}/${accion.ruta}`, datos);
      setMotivo('');
      setDetalle((actual) => actual
        ? { ...actual, estadoActual: accion.estadoSiguiente }
        : actual);
      setMensaje('La actuación quedó registrada. Se actualizará el estado del expediente.');
      setVersion((actual) => actual + 1);
    } catch (cause) {
      setError(mensajeDeError(cause));
    } finally {
      setActuando(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-8">
      <h1 className="text-2xl font-bold">Trazabilidad del expediente</h1>
      {detalle && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-bold">{detalle.cut}</h2>
          <p className="mt-1">{detalle.asunto}</p>
          <p className="mt-2">Estado: <strong>{detalle.estadoActual}</strong></p>
        </section>
      )}

      {accion && autorizada && (
        <section className="rounded-xl border border-blue-200 bg-blue-50 p-5">
          <h2 className="font-bold text-blue-950">{accion.titulo}</h2>
          <p className="mt-1 text-sm text-blue-900">{accion.ayuda}</p>
          <form onSubmit={ejecutarTransicion} className="mt-4 space-y-3">
            <label className="block text-sm font-semibold text-slate-800">
              {accion.ruta === 'atender' ? 'Resumen de la resolución firmada' : 'Motivo de la actuación'}
              <textarea
                required
                minLength={10}
                maxLength={1000}
                value={motivo}
                onChange={(event) => setMotivo(event.target.value)}
                className="mt-1 block min-h-24 w-full rounded-lg border border-slate-300 bg-white p-3 font-normal"
              />
            </label>
            <button
              type="submit"
              disabled={actuando || motivo.trim().length < 10}
              className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {actuando ? 'Registrando actuación…' : accion.titulo}
            </button>
          </form>
        </section>
      )}

      {detalle?.estadoActual === 'EN_FIRMA' && puedeFirmar && (
        <section className="rounded-xl border border-violet-200 bg-violet-50 p-5">
          <h2 className="font-bold text-violet-950">Firma institucional pendiente</h2>
          <p className="mt-1 text-sm text-violet-900">
            La firma se realiza desde la pasarela institucional. El expediente sigue pendiente hasta que la firma y la resolución queden registradas.
          </p>
          <Link
            to="/flujo-validez-legal/firma"
            className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-800"
          >
            Abrir pasarela de firma
          </Link>
        </section>
      )}

      {mensaje && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{mensaje}</p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}

      <ul aria-label="Documentos adjuntos" className="space-y-3">
        {documentos.map((documento) => <DescargarPdf key={documento.id} documento={documento} />)}
      </ul>
      <ol aria-label="Historial de actuaciones" className="space-y-3">
        {items.map((actuacion) => (
          <li key={actuacion.movimientoId} className="my-4 border-l-2 border-blue-200 p-4">
            <strong>{actuacion.evento}</strong>
            <p>{actuacion.estadoAnterior} → {actuacion.estadoNuevo}</p>
            <p>{new Date(actuacion.fechaHora).toLocaleString()}</p>
            <p>Secuencia {actuacion.secuencia}</p>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-4 text-sm font-semibold text-blue-700">
        <Link to="/expedientes" className="hover:underline">← Volver a expedientes</Link>
        <Link to="/tramite" className="hover:underline">Volver a mesa de partes</Link>
      </div>
    </main>
  );
}
