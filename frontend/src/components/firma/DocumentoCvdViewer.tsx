import { Link } from "react-router-dom";
import CvdStampBadge from "./CvdStampBadge";
import type { EstampaCvdData } from "../../types/cvdVerificacion";

export interface DocumentoCvdViewerProps {
  tituloDocumento: string;
  numeroDocumento: string;
  estampa: EstampaCvdData;
  contenido: string[];
}

/** Representación imprimible basada únicamente en los datos de una resolución real. */
export default function DocumentoCvdViewer({
  tituloDocumento,
  numeroDocumento,
  estampa,
  contenido,
}: DocumentoCvdViewerProps) {
  function handleImprimir() {
    window.print();
  }

  return (
    <div className="space-y-6 print:space-y-0">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm print:hidden">
        <div>
          <h2 className="text-base font-bold text-slate-900">{tituloDocumento}</h2>
          <p className="text-xs text-slate-500">Resolución institucional registrada y consultable mediante su CVD.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to={`/validador-cvd?cvd=${encodeURIComponent(estampa.codigoCvd)}`}
            className="rounded-lg border border-blue-600 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
          >
            Verificar en Validador CVD ↗
          </Link>
          <button
            type="button"
            onClick={handleImprimir}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Imprimir representación
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-4xl overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-lg print:mx-0 print:max-w-none print:rounded-none print:border-0 print:shadow-none">
        <div className="flex min-h-[750px]">
          <article className="flex-1 space-y-6 p-8 font-serif text-xs leading-relaxed text-slate-900 sm:p-12">
            <header className="border-b-2 border-slate-800 pb-3 text-center">
              <p className="font-sans text-xs font-bold uppercase tracking-wide text-slate-700">
                Gobierno Regional de Ucayali · Dirección Regional de Educación
              </p>
              <h3 className="mt-1 font-sans text-sm font-extrabold uppercase tracking-wider text-slate-900">
                Instituto de Educación Superior Tecnológico Público “Suiza”
              </h3>
              <p className="font-sans text-[10px] text-slate-500">Pucallpa — Ucayali</p>
            </header>
            <h4 className="py-2 text-center text-sm font-bold underline tracking-wide">{numeroDocumento}</h4>
            <div className="space-y-3">
              {contenido.map((parrafo, indice) => (
                <p key={`${indice}-${parrafo.slice(0, 24)}`} className="text-justify indent-6">{parrafo}</p>
              ))}
            </div>
            <div className="pt-8 text-center">
              <p className="font-sans text-[10px] text-slate-500">
                Fecha de emisión: {new Date(estampa.fechaFirmaIso).toLocaleDateString("es-PE")}
              </p>
            </div>
          </article>
          <CvdStampBadge estampa={estampa} variante="lateral" />
        </div>
      </div>
    </div>
  );
}
