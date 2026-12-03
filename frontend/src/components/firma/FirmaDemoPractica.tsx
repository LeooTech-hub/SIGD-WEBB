import { useState } from 'react';

type PasoPractica = 'inicio' | 'revision' | 'confirmacion' | 'completada';

const PASOS = [
  { id: 'revision', texto: 'Revisar resolución' },
  { id: 'confirmacion', texto: 'Confirmar práctica' },
  { id: 'completada', texto: 'Ver resultado' },
] as const;

const RESOLUCION_DEMO = {
  numero: 'RD-DEMO-2026-0001',
  tramite: 'Trámite de titulación (caso ficticio)',
  solicitante: 'Estudiante de demostración',
  asunto: 'Resolución de práctica para demostración del flujo',
};

export default function FirmaDemoPractica() {
  const [paso, setPaso] = useState<PasoPractica>('inicio');

  function reiniciar() {
    setPaso('inicio');
  }

  const pasoActual = PASOS.findIndex(({ id }) => id === paso);

  return (
    <section aria-labelledby="firma-demo-titulo" className="overflow-hidden rounded-2xl border border-amber-300 bg-white shadow-sm">
      <header className="border-b border-amber-200 bg-amber-50 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-amber-800">Entorno de aprendizaje</p>
            <h2 id="firma-demo-titulo" className="mt-1 text-xl font-bold text-slate-950">Práctica guiada: firma del director</h2>
          </div>
          <span className="rounded-full border border-amber-400 bg-white px-3 py-1 text-xs font-extrabold tracking-wide text-amber-900">
            SIMULACIÓN · SIN VALIDEZ LEGAL
          </span>
        </div>
        <p className="mt-3 max-w-4xl text-sm leading-6 text-amber-950">
          Recorre los pasos con una resolución ficticia. Esta práctica no necesita credenciales institucionales ni certificado digital y no modifica trámites reales.
        </p>
      </header>

      <div className="space-y-5 p-5 sm:p-6">
        {paso !== 'inicio' && (
          <ol aria-label="Pasos de la práctica" className="grid gap-2 sm:grid-cols-3">
            {PASOS.map(({ id, texto }, index) => {
              const activo = id === paso;
              const completado = pasoActual > index;
              return (
                <li
                  key={id}
                  aria-current={activo ? 'step' : undefined}
                  className={`rounded-lg border px-3 py-2 text-sm font-semibold ${activo ? 'border-blue-700 bg-blue-50 text-blue-900' : completado ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-slate-50 text-slate-500'}`}
                >
                  <span className="mr-2">{completado ? '✓' : `${index + 1}.`}</span>{texto}
                </li>
              );
            })}
          </ol>
        )}

        {paso === 'inicio' && (
          <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div>
              <h3 className="font-bold text-slate-900">Ensaya el recorrido antes de una firma oficial</h3>
              <p className="mt-1 text-sm leading-6 text-slate-600">
                Verás un borrador de ejemplo, confirmarás la acción de práctica y obtendrás una pantalla final marcada como simulada.
              </p>
            </div>
            <button type="button" onClick={() => setPaso('revision')} className="rounded-lg bg-amber-700 px-5 py-3 text-sm font-bold text-white hover:bg-amber-800 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2">
              Comenzar práctica
            </button>
          </div>
        )}

        {paso === 'revision' && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_250px]">
            <article className="rounded-xl border border-slate-200 bg-slate-50 p-5" aria-label="Borrador ficticio de resolución">
              <div className="border-b border-slate-200 pb-3 text-center">
                <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Instituto de demostración · documento ficticio</p>
                <h3 className="mt-2 font-bold text-slate-900">RESOLUCIÓN DIRECTORAL</h3>
                <p className="mt-1 font-mono text-sm font-semibold text-slate-700">{RESOLUCION_DEMO.numero}</p>
              </div>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="font-semibold text-slate-500">Trámite</dt><dd className="mt-1 text-slate-900">{RESOLUCION_DEMO.tramite}</dd></div>
                <div><dt className="font-semibold text-slate-500">Solicitante</dt><dd className="mt-1 text-slate-900">{RESOLUCION_DEMO.solicitante}</dd></div>
                <div className="sm:col-span-2"><dt className="font-semibold text-slate-500">Asunto</dt><dd className="mt-1 text-slate-900">{RESOLUCION_DEMO.asunto}</dd></div>
              </dl>
              <div className="mt-5 rounded-lg border border-dashed border-amber-400 bg-amber-50 p-4 text-sm leading-6 text-slate-700">
                <p><strong>VISTO:</strong> el expediente ficticio preparado para esta demostración.</p>
                <p className="mt-2"><strong>SE RESUELVE:</strong> mostrar cómo el director revisaría y confirmaría un borrador dentro de un ejercicio de práctica.</p>
              </div>
              <p className="mt-3 text-center text-xs font-extrabold tracking-wide text-amber-800">BORRADOR DE PRÁCTICA · NO ES DOCUMENTO OFICIAL</p>
            </article>

            <aside className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950">
              <h4 className="font-bold">Antes de continuar</h4>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Comprueba el número y el asunto ficticios.</li>
                <li>En producción, el director revisaría el PDF oficial.</li>
                <li>Esta pantalla no carga ni envía archivos.</li>
              </ul>
              <button type="button" onClick={() => setPaso('confirmacion')} className="mt-5 w-full rounded-lg bg-blue-700 px-4 py-2.5 font-bold text-white hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2">
                Continuar con la práctica
              </button>
              <button type="button" onClick={reiniciar} className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                Cancelar práctica
              </button>
            </aside>
          </div>
        )}

        {paso === 'confirmacion' && (
          <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 p-5 sm:p-6">
            <p className="text-xs font-extrabold uppercase tracking-widest text-blue-700">Paso de demostración</p>
            <h3 className="mt-1 text-lg font-bold text-slate-950">Simular la confirmación del director</h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              En el flujo real se solicitaría el certificado digital del director y se validaría la firma sobre el PDF. Para esta práctica solo mostraremos el resultado visual.
            </p>
            <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" role="note">
              No se solicitará contraseña, DNI ni certificado. No se generará firma criptográfica, PDF firmado, CVD ni registro en el expediente.
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setPaso('revision')} className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50">Volver al borrador</button>
              <button type="button" onClick={() => setPaso('completada')} className="rounded-lg bg-amber-700 px-5 py-2.5 font-bold text-white hover:bg-amber-800 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2">Simular firma de práctica</button>
            </div>
          </div>
        )}

        {paso === 'completada' && (
          <div role="status" className="mx-auto max-w-2xl rounded-xl border border-amber-300 bg-amber-50 p-5 text-center sm:p-7">
            <div aria-hidden="true" className="mx-auto grid size-16 place-items-center rounded-full border-2 border-amber-600 bg-white text-3xl font-bold text-amber-700">✓</div>
            <p className="mt-4 text-xs font-extrabold uppercase tracking-widest text-amber-800">Demostración completada</p>
            <h3 className="mt-1 text-xl font-bold text-slate-950">La práctica de firma terminó correctamente</h3>
            <p className="mt-2 text-sm text-slate-700">Resolución ficticia: <span className="font-mono font-semibold">{RESOLUCION_DEMO.numero}</span></p>
            <div className="mx-auto mt-5 inline-block rotate-[-3deg] border-2 border-amber-700 bg-white px-5 py-3 text-amber-900">
              <p className="text-xs font-black tracking-[0.2em]">SIMULACIÓN</p>
              <p className="mt-1 text-[10px] font-bold tracking-wide">SIN VALIDEZ LEGAL</p>
            </div>
            <p className="mx-auto mt-5 max-w-xl text-sm leading-6 text-slate-700">
              Solo se mostró un sello visual de práctica en esta pantalla. No se firmó ni guardó ningún documento y ningún expediente cambió de estado.
            </p>
            <button type="button" onClick={reiniciar} className="mt-5 rounded-lg border border-amber-700 bg-white px-4 py-2.5 font-bold text-amber-900 hover:bg-amber-100">Repetir práctica</button>
          </div>
        )}

        <p className="border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">
          La práctica funciona solo en esta sesión del navegador. No llama a Firma Perú ni interactúa con la bandeja oficial.
        </p>
      </div>
    </section>
  );
}
