import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { apiClient } from '../../api/client';

type TipoResolucion = 'DIRECTORAL_TITULACION' | 'DIRECTORAL_CONVALIDACION' | 'DIRECTORAL_ADMINISTRATIVA';

interface ExpedienteRutaDoc {
  idExpediente: string;
  cut: string;
  asunto: string;
  estadoActual: string;
}

interface RespuestaBandeja {
  elementos: ExpedienteRutaDoc[];
  siguienteCursor: string | null;
  tieneMas: boolean;
}

interface ResultadoBorrador {
  resolucionId: string;
  numeroBorrador: string;
}

const TIPOS: Array<{ value: TipoResolucion; label: string }> = [
  { value: 'DIRECTORAL_TITULACION', label: 'Titulación' },
  { value: 'DIRECTORAL_CONVALIDACION', label: 'Convalidación' },
  { value: 'DIRECTORAL_ADMINISTRATIVA', label: 'Administrativa' },
];

function textoDeError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const response = (error as { response?: { data?: { detail?: string; message?: string } } }).response;
    return response?.data?.detail ?? response?.data?.message ?? 'No se pudo completar la operación.';
  }
  return error instanceof Error ? error.message : 'No se pudo completar la operación.';
}

export default function ProyectorResolucionesPage() {
  const [expedientes, setExpedientes] = useState<ExpedienteRutaDoc[]>([]);
  const [expedienteId, setExpedienteId] = useState('');
  const [tipoResolucion, setTipoResolucion] = useState<TipoResolucion>('DIRECTORAL_TITULACION');
  const [asunto, setAsunto] = useState('');
  const [visto, setVisto] = useState('');
  const [considerandos, setConsiderandos] = useState('');
  const [articulos, setArticulos] = useState('');
  const [motivoEnvio, setMotivoEnvio] = useState('Resolución proyectada y revisada para continuar el trámite.');
  const [borrador, setBorrador] = useState<ResultadoBorrador | null>(null);
  const [enviado, setEnviado] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let vigente = true;
    apiClient.get<RespuestaBandeja>('/api/v1/expedientes', {
      params: { pestana: 'EN_TRAMITE', limite: 100 },
    }).then(({ data }) => {
      if (!vigente) return;
      const disponibles = data.elementos.filter((item) => item.estadoActual === 'EN_REVISION');
      setExpedientes(disponibles);
      setExpedienteId(disponibles[0]?.idExpediente ?? '');
      setAsunto(disponibles[0]?.asunto ?? '');
    }).catch((cause: unknown) => {
      if (vigente) setError(textoDeError(cause));
    }).finally(() => {
      if (vigente) setCargando(false);
    });
    return () => { vigente = false; };
  }, []);

  const expedienteSeleccionado = useMemo(
    () => expedientes.find((item) => item.idExpediente === expedienteId) ?? null,
    [expedientes, expedienteId],
  );

  async function enviarABandeja() {
    if (!expedienteSeleccionado) return;
    setGuardando(true);
    setError('');
    try {
      await apiClient.post(`/api/v1/expedientes/${expedienteSeleccionado.idExpediente}/enviar-a-firma`, {
        motivo: motivoEnvio.trim(),
      });
      setEnviado(true);
    } catch (cause) {
      setError(textoDeError(cause));
    } finally {
      setGuardando(false);
    }
  }

  async function proyectar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!expedienteSeleccionado || guardando) return;
    setGuardando(true);
    setError('');
    try {
      let resolucion = borrador;
      if (!resolucion) {
        const parrafos = considerandos.split('\n').map((item) => item.trim()).filter(Boolean);
        const partesResolutivas = articulos.split('\n').map((item) => item.trim()).filter(Boolean);
        const { data } = await apiClient.post<ResultadoBorrador>('/api/v1/resoluciones/proyectar', {
          expedienteId,
          tipoResolucion,
          asunto: asunto.trim(),
          visto: visto.trim(),
          considerandos: parrafos,
          articulos: partesResolutivas.map((texto, index) => ({ numero: index + 1, texto })),
        });
        resolucion = data;
        setBorrador(data);
      }
      await enviarABandeja();
    } catch (cause) {
      setError(textoDeError(cause));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-5 py-6">
          <nav className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-500">
            <Link to="/" className="hover:text-blue-700">Inicio</Link><span>/</span>
            <Link to="/flujo-validez-legal" className="hover:text-blue-700">Validez legal</Link><span>/</span>
            <span className="text-slate-800">Resolución oficial</span>
          </nav>
          <p className="text-xs font-bold uppercase tracking-widest text-blue-700">DocuCore · Resoluciones</p>
          <h1 className="mt-1 text-2xl font-bold">Proyectar y enviar resolución a firma</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            Selecciona un expediente en revisión, completa el texto oficial y el SIGD generará un PDF inmutable asociado al trámite. El director lo firma desde su sesión institucional.
          </p>
        </div>
      </header>

      <section className="mx-auto max-w-5xl space-y-5 px-5 py-7">
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}

        {borrador && (
          <div className={`rounded-xl border p-4 ${enviado ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
            <p className="font-bold">{borrador.numeroBorrador} · {enviado ? 'Enviado a la bandeja del director' : 'PDF creado; falta enviar el expediente a firma'}</p>
            <p className="mt-1 text-sm">El borrador y su PDF ya están vinculados al expediente. No vuelvas a proyectarlo; puedes reintentar el envío.</p>
          </div>
        )}

        {!borrador && (
          <form onSubmit={proyectar} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <label className="block text-sm font-semibold">
              Expediente en revisión
              <select required value={expedienteId} onChange={(event) => {
                const seleccionado = expedientes.find((item) => item.idExpediente === event.target.value);
                setExpedienteId(event.target.value);
                if (!borrador) setAsunto(seleccionado?.asunto ?? '');
              }} disabled={cargando || expedientes.length === 0} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-3 font-normal">
                {cargando && <option value="">Cargando expedientes…</option>}
                {!cargando && expedientes.length === 0 && <option value="">No hay expedientes en revisión</option>}
                {expedientes.map((item) => <option key={item.idExpediente} value={item.idExpediente}>{item.cut} · {item.asunto}</option>)}
              </select>
              <span className="mt-1 block text-xs font-normal text-slate-500">Solo aparecen expedientes que RutaDoc mantiene en EN_REVISION.</span>
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold">Tipo de resolución
                <select value={tipoResolucion} onChange={(event) => setTipoResolucion(event.target.value as TipoResolucion)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-3 font-normal">
                  {TIPOS.map((tipo) => <option key={tipo.value} value={tipo.value}>{tipo.label}</option>)}
                </select>
              </label>
              <label className="block text-sm font-semibold">Asunto
                <input required minLength={10} maxLength={500} value={asunto} onChange={(event) => setAsunto(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 p-3 font-normal" />
              </label>
            </div>

            <label className="block text-sm font-semibold">Visto
              <textarea required minLength={10} maxLength={10_000} rows={3} value={visto} onChange={(event) => setVisto(event.target.value)} placeholder="Indica los documentos y antecedentes reales que sustentan esta resolución." className="mt-1 block w-full rounded-lg border border-slate-300 p-3 font-normal" />
            </label>
            <label className="block text-sm font-semibold">Considerandos
              <textarea required minLength={10} maxLength={20_000} rows={6} value={considerandos} onChange={(event) => setConsiderandos(event.target.value)} placeholder="Escribe un considerando por línea. Incluye solo fundamentos revisados para este trámite." className="mt-1 block w-full rounded-lg border border-slate-300 p-3 font-normal" />
            </label>
            <label className="block text-sm font-semibold">Parte resolutiva
              <textarea required minLength={10} maxLength={20_000} rows={5} value={articulos} onChange={(event) => setArticulos(event.target.value)} placeholder="Escribe un artículo por línea. El número se asigna automáticamente." className="mt-1 block w-full rounded-lg border border-slate-300 p-3 font-normal" />
            </label>
            <label className="block text-sm font-semibold">Motivo para enviar a firma
              <textarea required minLength={10} maxLength={1000} rows={2} value={motivoEnvio} onChange={(event) => setMotivoEnvio(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 p-3 font-normal" />
            </label>

            <button type="submit" disabled={guardando || cargando || !expedienteSeleccionado} className="rounded-lg bg-blue-700 px-5 py-3 text-sm font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">
              {guardando ? 'Generando PDF y enviando…' : 'Generar PDF y enviar a firma'}
            </button>
          </form>
        )}

        {borrador && !enviado && (
          <button type="button" onClick={() => void enviarABandeja()} disabled={guardando} className="rounded-lg bg-blue-700 px-5 py-3 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50">
            {guardando ? 'Enviando expediente…' : 'Reintentar envío a firma'}
          </button>
        )}
        {enviado && (
          <div className="flex flex-wrap gap-3">
            <Link to={`/expedientes/${expedienteId}`} className="inline-flex rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-800 hover:bg-slate-100">Ver trazabilidad del expediente</Link>
            <Link to="/flujo-validez-legal/firma" className="inline-flex rounded-lg bg-emerald-700 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-800">Ir a bandeja de firma</Link>
          </div>
        )}
      </section>
    </main>
  );
}
