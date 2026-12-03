import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import FileUploadDropzone from '../../components/common/FileUploadDropzone';
import type { UploadedFile } from '../../hooks/usePresignedUpload';
import { ApiHttpError } from '../../types/api';

interface TipoTramiteCatalogo {
  id: string;
  codigo?: string;
  denominacion: string;
  unidad_organica?: string;
}

export default function RadicacionLocalPage() {
  const usuario = useAuthStore((s) => s.usuario);
  const [tipos, setTipos] = useState<TipoTramiteCatalogo[]>([]);
  const [tipo, setTipo] = useState('');
  const [asunto, setAsunto] = useState('');
  const [folios, setFolios] = useState(1);
  const [archivo, setArchivo] = useState<UploadedFile | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const [resultado, setResultado] = useState<{ cut: string; expedienteId: string; mensajeLegal: string } | null>(null);

  useEffect(() => {
    apiClient
      .get<TipoTramiteCatalogo[]>('/api/v1/tramites/tupa')
      .then((r) => setTipos(Array.isArray(r.data) ? r.data : []))
      .catch((e: unknown) =>
        setError(
          e instanceof ApiHttpError
            ? e.problemDetails.detail
            : e instanceof Error
              ? e.message
              : 'Error al cargar catálogo.',
        ),
      );
  }, []);

  async function registrar(e: FormEvent) {
    e.preventDefault();
    if (!archivo || !usuario?.idPersona || busy || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError('');
    try {
      const { data } = await apiClient.post('/api/v1/tramites/radicacion-virtual', {
        idPersona: usuario.idPersona,
        idTipoTramiteTupa: tipo,
        nombreSolicitante: usuario.nombreCompleto,
        correo: usuario.correo,
        asunto,
        totalFolios: folios,
        documentos: [
          {
            nombreArchivo: archivo.file.name,
            contentType: 'application/pdf',
            tamanoBytes: archivo.file.size,
            hashSha256: archivo.sha256,
            storagePath: archivo.s3Key,
          },
        ],
      });
      setResultado(data);
    } catch (e: unknown) {
      submittingRef.current = false;
      setError(
        e instanceof ApiHttpError
          ? e.problemDetails.invalidParams?.[0]?.reason ||
              e.problemDetails.detail ||
              e.problemDetails.title
          : e instanceof Error
            ? e.message
            : 'No se pudo registrar el expediente.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (!usuario?.idPersona) {
    return (
      <main className="p-8">
        <h1>Mesa de partes virtual</h1>
        <Link to="/login">Iniciar sesión</Link>
      </main>
    );
  }

  return (
    <main className="max-w-3xl mx-auto p-8 space-y-4">
      <h1 className="text-2xl font-bold">Mesa de partes virtual</h1>
      <p>Solicitante: {usuario.nombreCompleto}</p>
      {error && <p role="alert" className="text-red-700 font-medium">{error}</p>}
      {resultado ? (
        <section className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
          <h2 className="text-lg font-bold">Expediente registrado: {resultado.cut}</h2>
          <p>{resultado.mensajeLegal}</p>
          <p><Link className="text-blue-700 underline" to={`/consulta/${resultado.cut}`}>Consultar expediente</Link></p>
          <p><Link className="text-blue-700 underline" to={`/expedientes/${resultado.expedienteId}/seguimiento`}>Ver trazabilidad</Link></p>
        </section>
      ) : (
        <form onSubmit={registrar} className="space-y-4">
          <label className="block">
            Tipo de trámite
            <select required value={tipo} onChange={(e) => setTipo(e.target.value)} className="block border p-2 w-full">
              <option value="">Seleccione un trámite</option>
              {tipos.map((t) => (
                <option key={t.id} value={t.id}>
                  {`${t.codigo ? `${t.codigo} — ` : ''}${t.denominacion}${t.unidad_organica ? ` (${t.unidad_organica})` : ''}`}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Asunto
            <textarea required minLength={10} maxLength={500} value={asunto} onChange={(e) => setAsunto(e.target.value)} className="block border p-2 w-full" />
          </label>
          <label className="block">
            Total de folios
            <input type="number" min={1} max={5000} required value={folios} onChange={(e) => setFolios(Number(e.target.value))} className="block border p-2" />
          </label>
          <FileUploadDropzone maxSizeMb={20} onUploaded={setArchivo} onStatusChange={(status) => { if (status !== 'success') setArchivo(null); }} />
          <button disabled={busy || !archivo} className="bg-blue-700 text-white p-3 rounded disabled:opacity-50">
            {busy ? 'Registrando…' : 'Registrar expediente'}
          </button>
        </form>
      )}
    </main>
  );
}
