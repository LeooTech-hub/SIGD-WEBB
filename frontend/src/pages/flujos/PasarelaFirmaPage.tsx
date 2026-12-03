import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import FirmaPeruConnectorModal from '../../components/firma/FirmaPeruConnectorModal';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import { etiquetaRol } from '../../auth/roleLabels';
import { ApiHttpError } from '../../types/api';
import type {
  ColaFirmaPendientes,
  DocumentoPendienteFirma,
  EstadoFirmaPeru,
  EstadoResolucionFirmada,
} from '../../types/firmaDigital';

function etiquetaTipo(tipo: DocumentoPendienteFirma['tipoResolucion']): string {
  switch (tipo) {
    case 'DIRECTORAL_TITULACION': return 'Resolución de titulación';
    case 'DIRECTORAL_CONVALIDACION': return 'Resolución de convalidación';
    case 'DIRECTORAL_ADMINISTRATIVA': return 'Resolución administrativa';
  }
}

function fechaCorta(fecha: string): string {
  const date = new Date(fecha);
  return Number.isNaN(date.getTime())
    ? fecha
    : new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeZone: 'America/Lima' }).format(date);
}

function mensajeErrorBandeja(causa: unknown): string {
  if (!(causa instanceof ApiHttpError)) {
    return 'No se pudo conectar con la API para consultar las resoluciones pendientes.';
  }

  const codigo = causa.problemDetails.code;
  if (causa.status === 401) {
    return 'La API no aceptó la sesión del director. Cierra sesión e inicia sesión nuevamente.';
  }
  if (causa.status === 403) {
    return `La API denegó el acceso a la bandeja: ${causa.message} (${codigo}).`;
  }
  if (causa.status === 404) {
    return `El backend desplegado no encontró la ruta de la bandeja (${codigo}).`;
  }

  const referencia = causa.correlationId ? ` Referencia: ${causa.correlationId}.` : '';
  if (causa.status >= 500) {
    return `El backend no pudo consultar las resoluciones (HTTP ${causa.status}, ${codigo}).${referencia}`;
  }
  return `La consulta de resoluciones fue rechazada: ${causa.message} (${codigo}).`;
}

export default function PasarelaFirmaPage() {
  const usuario = useAuthStore((state) => state.usuario);
  const [cola, setCola] = useState<DocumentoPendienteFirma[]>([]);
  const [estadoFirma, setEstadoFirma] = useState<EstadoFirmaPeru | null>(null);
  const [documentoActivo, setDocumentoActivo] = useState<DocumentoPendienteFirma | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [errorBandeja, setErrorBandeja] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [versionBandeja, setVersionBandeja] = useState(0);

  useEffect(() => {
    let vigente = true;
    const cargar = async () => {
      const [colaResult, estadoResult] = await Promise.allSettled([
        apiClient.get<ColaFirmaPendientes>('/api/v1/firma/pendientes?pagina=1&porPagina=100'),
        apiClient.get<EstadoFirmaPeru>('/api/v1/firma/peru/estado'),
      ]);
      if (!vigente) return;
      if (colaResult.status === 'fulfilled') {
        setCola(colaResult.value.data.documentos);
        setErrorBandeja(false);
      } else {
        setCola([]);
        setErrorBandeja(true);
        setError(mensajeErrorBandeja(colaResult.reason));
      }
      if (estadoResult.status === 'fulfilled') setEstadoFirma(estadoResult.value.data);
      else if (colaResult.status === 'fulfilled') setError('No se pudo consultar la disponibilidad de Firma Perú.');
      setCargando(false);
    };
    void cargar();
    return () => { vigente = false; };
  }, [versionBandeja]);

  const cargarBandeja = useCallback(() => {
    setCargando(true);
    setError('');
    setErrorBandeja(false);
    setVersionBandeja((version) => version + 1);
  }, []);

  function manejarFirmaValidada(resultado: EstadoResolucionFirmada) {
    const avance = resultado.estadoExpediente === 'RESUELTO'
      ? ' El expediente pasó a RESUELTO.'
      : '';
    const notificacion = resultado.notificacionEncolada || resultado.estadoExpediente === 'RESUELTO'
      ? ' La notificación quedó en cola para Casilla y correo.'
      : '';
    setMensaje(`Firma digital validada. CVD ${resultado.cvd ?? 'registrado'}.${avance}${notificacion}`);
    setDocumentoActivo(null);
    void cargarBandeja();
  }

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-6 py-6">
          <Link to="/flujo-validez-legal" className="mb-4 inline-flex rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            ← Volver al módulo
          </Link>
          <p className="text-xs font-bold uppercase tracking-widest text-blue-700">
            Firma digital · Perfil activo: {usuario ? etiquetaRol(usuario.rol) : 'sesión institucional'}
          </p>
          <h1 className="mt-1 text-2xl font-bold">Bandeja de resoluciones listas para firma</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Cada resolución debe estar enviada a firma en el flujo del expediente. El SIGD la registra como firmada únicamente después de validar el PDF en Firma Perú.
          </p>
          {usuario && <p className="mt-3 text-sm font-semibold text-slate-800">Firmante: {usuario.nombreCompleto}</p>}
        </div>
      </header>

      <section className="mx-auto max-w-7xl space-y-5 px-6 py-8">
        <section aria-labelledby="firma-real-titulo" className="space-y-4 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-blue-800">Firma digital real · DNIe</p>
              <h2 id="firma-real-titulo" className="mt-1 text-xl font-bold text-slate-950">Firma del PDF oficial con Firma Perú</h2>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
                SIGD entrega el PDF original a Firma Perú en esta computadora. El director elige su certificado DNIe e ingresa el PIN en la ventana oficial; SIGD nunca solicita ni almacena ese PIN.
              </p>
            </div>
            <a
              href="https://apps.firmaperu.gob.pe/web/firmador.xhtml"
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center rounded-lg border border-blue-300 px-4 py-2 text-sm font-semibold text-blue-900 hover:bg-blue-50"
            >
              Abrir Firma Perú oficial
            </a>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">
            Conecta el Bit4id miniLector EVO v2, inserta el DNIe del director y usa Microsoft Edge en la PC que tiene instalado Firma Perú. El navegador no lee directamente el chip: la aplicación oficial usa el lector y solicita el PIN.
          </div>

          {estadoFirma ? (
            <div role={estadoFirma.listo ? 'status' : 'alert'} className={`rounded-xl border p-4 ${estadoFirma.listo ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
              <p className="font-bold">
                Servicios institucionales de firma: {estadoFirma.listo ? 'configurados' : 'pendientes'}
              </p>
              {estadoFirma.bloqueos.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                  {estadoFirma.bloqueos.map((bloqueo) => <li key={bloqueo}>{bloqueo}</li>)}
                </ul>
              )}
              {estadoFirma.listo && <p className="mt-2 text-sm">La disponibilidad del lector y del certificado se comprueba en Firma Perú cuando el director inicia la firma.</p>}
            </div>
          ) : !error && (
            <p role="status" className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              Consultando los servicios institucionales de firma…
            </p>
          )}
        </section>

        {mensaje && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{mensaje}</p>}
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}

        <div className="flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h2 className="text-lg font-bold">Resoluciones en etapa EN_FIRMA</h2>
            <p className="text-sm text-slate-600">Se muestran documentos oficiales cuyo tipo documental exige firma.</p>
          </div>
          <button type="button" onClick={() => void cargarBandeja()} disabled={cargando} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {cargando ? 'Actualizando…' : 'Actualizar bandeja'}
          </button>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {cargando ? (
            <p role="status" className="p-8 text-center text-sm text-slate-600">Consultando resoluciones pendientes…</p>
          ) : errorBandeja ? (
            <div className="p-8 text-center">
              <h3 className="font-semibold text-slate-800">No se pudo comprobar la bandeja</h3>
              <p className="mt-2 text-sm text-slate-600">La consulta falló; no se puede confirmar si hay resoluciones pendientes. Usa “Actualizar bandeja” para reintentar.</p>
            </div>
          ) : cola.length === 0 ? (
            <div className="p-8 text-center">
              <h3 className="font-semibold text-slate-800">No hay resoluciones listas para firmar</h3>
              <p className="mt-2 text-sm text-slate-600">Cuando el expediente tenga un borrador de resolución con PDF firmable y pase a EN_FIRMA, aparecerá aquí.</p>
              <Link to="/expedientes" className="mt-4 inline-flex font-semibold text-blue-700 underline">Volver a expedientes</Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-left">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Resolución / expediente</th>
                    <th className="px-4 py-3">Asunto</th>
                    <th className="px-4 py-3">Documento</th>
                    <th className="px-4 py-3">Fecha</th>
                    <th className="px-5 py-3 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cola.map((documento) => (
                    <tr key={documento.resolucionId}>
                      <td className="px-5 py-4">
                        <p className="font-semibold text-slate-900">{documento.numeroBorrador}</p>
                        <p className="mt-1 text-xs text-slate-500">{documento.cut} · {etiquetaTipo(documento.tipoResolucion)}</p>
                      </td>
                      <td className="max-w-md px-4 py-4 text-sm text-slate-700">{documento.asunto}</td>
                      <td className="px-4 py-4 text-sm text-slate-700">
                        {documento.nombreArchivo ?? 'PDF no disponible'}
                        {documento.hashSha256 && <p className="mt-1 font-mono text-[10px] text-slate-500">SHA-256 {documento.hashSha256.slice(0, 14)}…</p>}
                        {documento.s3PreviewUrl && <a className="mt-1 inline-block text-xs font-semibold text-blue-700 underline" href={documento.s3PreviewUrl} target="_blank" rel="noreferrer">Ver PDF</a>}
                      </td>
                      <td className="px-4 py-4 text-sm text-slate-600">{fechaCorta(documento.fechaProyeccion)}</td>
                      <td className="px-5 py-4 text-right">
                        <button
                          type="button"
                          disabled={!documento.puedeFirmar || !estadoFirma?.listo || !documento.documentoId || !documento.hashSha256}
                          onClick={() => { setMensaje(''); setDocumentoActivo(documento); }}
                          className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                          title={documento.motivoNoHabilitado ?? (!estadoFirma?.listo ? 'La configuración institucional de firma no está completa.' : undefined)}
                        >
                          Firmar resolución
                        </button>
                        {!documento.puedeFirmar && documento.motivoNoHabilitado && <p className="mt-1 max-w-48 text-xs text-red-700">{documento.motivoNoHabilitado}</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-600">
          El flujo exige una sesión vigente de director, facultad de despacho para el tipo de resolución, PDF institucional original y certificado digital cuyo DNI coincida con el perfil. Una cancelación, error, firma indeterminada o certificado distinto deja la resolución pendiente.
        </div>
      </section>

      <FirmaPeruConnectorModal
        abierto={Boolean(documentoActivo)}
        documento={documentoActivo}
        firmanteNombre={estadoFirma?.firmanteNombre ?? usuario?.nombreCompleto ?? ''}
        onCerrar={() => setDocumentoActivo(null)}
        onFirmado={manejarFirmaValidada}
      />
    </main>
  );
}
