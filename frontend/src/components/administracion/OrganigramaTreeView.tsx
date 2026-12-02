// Organigrama jerárquico Materialized Path (ENT-M05-05)
import { useMemo, useState } from "react";

import type { AreaOrganica } from "../../types/tablasMaestras";

interface NodoArbol extends AreaOrganica {
  children: NodoArbol[];
}

function obtenerRutaPadre(ruta: string): string {
  const partes = ruta.split(".");
  if (partes.length >= 4 && partes[partes.length - 2] === "a") {
    return partes.slice(0, -2).join(".");
  }
  return partes.slice(0, -1).join(".");
}

function construirArbol(areas: AreaOrganica[]): NodoArbol[] {
  const ordenado = [...areas].sort((a, b) =>
    a.ruta.localeCompare(b.ruta, undefined, { numeric: true }),
  );

  const mapaRuta = new Map<string, NodoArbol>();
  const mapaId = new Map<string, NodoArbol>();
  ordenado.forEach((area) => {
    const nodo: NodoArbol = { ...area, children: [] };
    mapaRuta.set(area.ruta, nodo);
    if (area.id) mapaId.set(area.id, nodo);
  });

  const raices: NodoArbol[] = [];
  ordenado.forEach((area) => {
    const nodo = mapaRuta.get(area.ruta);
    if (!nodo) return;
    const padrePorId = area.padreId ? mapaId.get(area.padreId) : undefined;
    const rutaPadre = obtenerRutaPadre(area.ruta);
    const padre = padrePorId ?? (rutaPadre ? mapaRuta.get(rutaPadre) : undefined);
    if (padre && padre !== nodo) padre.children.push(nodo);
    else raices.push(nodo);
  });

  return raices;
}

interface OrganigramaTreeViewProps {
  areas: AreaOrganica[];
}

interface RamasProps {
  nodos: NodoArbol[];
  contraidos: Set<string>;
  onAlternar: (ruta: string) => void;
}

function Ramas({ nodos, contraidos, onAlternar }: RamasProps) {
  return (
    <ul className="space-y-2">
      {nodos.map((nodo) => {
        const tieneHijos = nodo.children.length > 0;
        const expandido = !contraidos.has(nodo.ruta);

        return (
          <li key={nodo.ruta}>
            <div
              className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 ${
                expandido ? "border-blue-200 bg-blue-50/50" : "border-slate-200 bg-white"
              }`}
            >
              {tieneHijos ? (
                <button
                  type="button"
                  onClick={() => onAlternar(nodo.ruta)}
                  aria-label={
                    expandido
                      ? `Contraer ${nodo.nombre}`
                      : `Expandir ${nodo.nombre}`
                  }
                  className="flex h-6 w-6 items-center justify-center rounded text-sm font-bold text-slate-500 hover:bg-slate-200"
                >
                  {expandido ? "−" : "+"}
                </button>
              ) : (
                <span className="h-6 w-6" aria-hidden="true" />
              )}

              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-600">
                {nodo.ruta}
              </span>
              <span className="rounded bg-blue-100 px-2 py-0.5 font-mono text-xs font-semibold text-blue-700">
                {nodo.codigo}
              </span>
              <span className="text-sm font-semibold">{nodo.nombre}</span>
              <span className="text-xs text-slate-500">{nodo.detalle}</span>

              <span
                className={`ml-auto rounded-full px-2 py-0.5 text-xs font-semibold ${
                  nodo.estado === "Activo"
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                {nodo.estado}
              </span>
            </div>

            {tieneHijos && expandido && (
              <div className="ml-6 mt-2 border-l-2 border-slate-200 pl-4">
                <Ramas
                  nodos={nodo.children}
                  contraidos={contraidos}
                  onAlternar={onAlternar}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function OrganigramaTreeView({ areas }: OrganigramaTreeViewProps) {
  const arbol = useMemo(() => construirArbol(areas), [areas]);

  const [contraidos, setContraidos] = useState<Set<string>>(() => new Set());

  function alternarRuta(ruta: string) {
    setContraidos((actuales) => {
      const nuevo = new Set(actuales);
      if (nuevo.has(ruta)) nuevo.delete(ruta);
      else nuevo.add(ruta);
      return nuevo;
    });
  }

  return <Ramas nodos={arbol} contraidos={contraidos} onAlternar={alternarRuta} />;
}