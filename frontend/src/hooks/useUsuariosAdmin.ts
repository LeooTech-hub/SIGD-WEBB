import { useEffect, useMemo, useState } from "react";

import { apiClient } from "../api/client";
import {
  useActualizarUsuarioMutation,
  useConmutarEstadoMutation,
  useCrearUsuarioMutation,
  useUsuariosQuery,
} from "../services/adminUsuariosService";
import {
  DEBOUNCE_BUSQUEDA_MS,
  FILTROS_USUARIOS_INICIALES,
  type EstadoUsuario,
  type FiltrosUsuarios,
  type OpcionCatalogo,
  type Usuario,
} from "../types/usuarioAdmin";

interface CatalogosUsuario { areas: OpcionCatalogo[]; cargos: OpcionCatalogo[]; roles: OpcionCatalogo[] }
const VACIOS: CatalogosUsuario = { areas: [], cargos: [], roles: [] };

function siguienteEstado(estado: EstadoUsuario): EstadoUsuario {
  return estado === "Activo" ? "Inactivo" : "Activo";
}

export function useUsuariosAdmin() {
  const [busqueda, setBusqueda] = useState("");
  const [busquedaAplicada, setBusquedaAplicada] = useState("");
  const [areaId, setAreaIdState] = useState("");
  const [rolId, setRolIdState] = useState("");
  const [estado, setEstadoState] = useState<EstadoUsuario | "Todos">("Todos");
  const [pagina, setPagina] = useState(1);
  const limite = FILTROS_USUARIOS_INICIALES.limite ?? 20;
  const [usuarioEditando, setUsuarioEditando] = useState<Usuario | null>(null);
  const [catalogos, setCatalogos] = useState<CatalogosUsuario>(VACIOS);
  const [errorCatalogos, setErrorCatalogos] = useState<Error | null>(null);

  useEffect(() => {
    if (busqueda === busquedaAplicada) return;
    const temporizador = setTimeout(() => {
      setBusquedaAplicada(busqueda);
      setPagina(1);
    }, DEBOUNCE_BUSQUEDA_MS);
    return () => clearTimeout(temporizador);
  }, [busqueda, busquedaAplicada]);

  function setAreaId(valor: string) {
    setAreaIdState(valor);
    setPagina(1);
  }
  function setRolId(valor: string) {
    setRolIdState(valor);
    setPagina(1);
  }
  function setEstado(valor: EstadoUsuario | "Todos") {
    setEstadoState(valor);
    setPagina(1);
  }

  useEffect(() => {
    let activo = true;
    apiClient.get("/api/v1/admin/tablas-maestras", { params: { solo_activos: true } })
      .then(({ data }) => {
        if (!activo) return;
        const lista = (data as { catalogos?: Array<{ clave: string; items: OpcionCatalogo[] }> }).catalogos ?? [];
        const items = (clave: string) => lista.find((catalogo) => catalogo.clave === clave)?.items ?? [];
        setCatalogos({ areas: items("areas"), cargos: items("cargos"), roles: items("roles") });
        setErrorCatalogos(null);
      })
      .catch((error: Error) => { if (activo) setErrorCatalogos(error); });
    return () => { activo = false; };
  }, []);

  const filtros = useMemo<FiltrosUsuarios>(
    () => ({ ...FILTROS_USUARIOS_INICIALES, busqueda: busquedaAplicada, areaId, rolId, estado, pagina, limite }),
    [busquedaAplicada, areaId, rolId, estado, pagina, limite],
  );
  const consulta = useUsuariosQuery(filtros);
  const mutacionActualizacion = useActualizarUsuarioMutation();
  const mutacionEstado = useConmutarEstadoMutation();
  const mutacionCreacion = useCrearUsuarioMutation();
  const usuarios = useMemo(() => consulta.data?.datos ?? [], [consulta.data]);
  const totalUsuarios = consulta.data?.paginacion.total ?? usuarios.length;
  const totalPaginas = consulta.data?.paginacion.totalPaginas ?? (totalUsuarios > 0 ? Math.ceil(totalUsuarios / limite) : 0);

  function actualizarUsuario(usuario: Usuario) {
    if (!usuario.areaId || !usuario.cargoId || !usuario.rolIds.length) {
      return Promise.reject(new Error("Debe seleccionar área, cargo y al menos un rol."));
    }
    const anterior = usuarios.find((item) => item.id === usuario.id);
    const rolesPrevios = new Set(anterior?.rolIds ?? []);
    const rolesNuevos = new Set(usuario.rolIds);
    const correoCambio = !anterior || anterior.correo.toLowerCase() !== usuario.correo.toLowerCase();
    return mutacionActualizacion.mutateAsync({
      id: usuario.id,
      cambios: {
        ...(usuario.nombres ? { nombres: usuario.nombres } : {}),
        ...(usuario.apellidos ? { apellidos: usuario.apellidos } : {}),
        ...(usuario.telefono !== undefined ? { telefono: usuario.telefono } : {}),
        ...(correoCambio || usuario.correo.toLowerCase().endsWith("@iestpsuiza.edu.pe") ? { correo: usuario.correo } : {}),
        areaId: usuario.areaId,
        cargoId: usuario.cargoId,
        rolesAgregar: usuario.rolIds.filter((id) => !rolesPrevios.has(id)),
        rolesQuitar: [...rolesPrevios].filter((id) => !rolesNuevos.has(id)),
        estado: usuario.estado.toUpperCase() as "ACTIVO" | "INACTIVO" | "BLOQUEADO",
      },
    });
  }

  function conmutarEstado(id: string) {
    const usuario = usuarios.find((item) => item.id === id);
    if (!usuario) return undefined;
    return mutacionEstado.mutateAsync({ id, estado: siguienteEstado(usuario.estado) });
  }

  function cambiarEstado(id: string, nuevoEstado: EstadoUsuario) {
    return mutacionEstado.mutateAsync({ id, estado: nuevoEstado });
  }

  return {
    usuarios, totalUsuarios, pagina, setPagina, totalPaginas, limite,
    busqueda, setBusqueda, areaId, setAreaId, rolId, setRolId, estado, setEstado,
    usuarioEditando, setUsuarioEditando, actualizarUsuario, conmutarEstado, cambiarEstado,
    crearUsuario: mutacionCreacion.mutateAsync,
    catalogos,
    isLoading: consulta.isLoading, isFetching: consulta.isFetching,
    error: consulta.error ?? errorCatalogos,
    guardarPendiente: mutacionActualizacion.isPending || mutacionEstado.isPending || mutacionCreacion.isPending,
    estadoPendiente: mutacionEstado.isPending,
    crearPendiente: mutacionCreacion.isPending,
  };
}
