import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../api/client';
import { iniciarFirmaPeruWeb, limpiarCallbacksFirmaPeru } from '../components/firma/firmaPeruWebClient';
import type { EstadoResolucionFirmada, SesionFirmaPeruResponse } from '../types/firmaDigital';

export type EstadoProcesoFirma = 'INACTIVO' | 'PREPARANDO' | 'FIRMANDO' | 'VALIDANDO' | 'FIRMADO' | 'CANCELADO' | 'ERROR';

export function useFirmaPeruWeb(resolucionId: string | null, onFirmada?: (estado: EstadoResolucionFirmada) => void) {
  const [estado, setEstado] = useState<EstadoProcesoFirma>('INACTIVO');
  const [sesion, setSesion] = useState<SesionFirmaPeruResponse | null>(null);
  const [resultado, setResultado] = useState<EstadoResolucionFirmada | null>(null);
  const [mensaje, setMensaje] = useState('');
  const [firmaIniciada, setFirmaIniciada] = useState(false);
  const timerRef = useRef<number | null>(null);
  const montadoRef = useRef(true);
  const callbackRef = useRef(onFirmada);
  const venceEnRef = useRef(0);
  const consultaEnCursoRef = useRef(false);
  const notificadoRef = useRef(false);

  useEffect(() => {
    callbackRef.current = onFirmada;
  }, [onFirmada]);

  const detenerPolling = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const consultarEstado = useCallback(async function consultar(): Promise<void> {
    if (!resolucionId || !montadoRef.current) return;
    if (Date.now() >= venceEnRef.current) {
      detenerPolling();
      setEstado('ERROR');
      setMensaje('La sesión temporal de firma expiró. Inicie una nueva solicitud desde la bandeja.');
      return;
    }
    if (consultaEnCursoRef.current) return;
    consultaEnCursoRef.current = true;
    try {
      const { data } = await apiClient.get<EstadoResolucionFirmada>(
        `/api/v1/firma/peru/resoluciones/${resolucionId}/estado`,
      );
      if (!montadoRef.current) return;
      if (data.firmada) {
        detenerPolling();
        setResultado(data);
        setEstado('FIRMADO');
        setMensaje('La firma fue validada y la resolución quedó registrada en el expediente.');
        if (!notificadoRef.current) {
          notificadoRef.current = true;
          callbackRef.current?.(data);
        }
        return;
      }
      timerRef.current = window.setTimeout(() => void consultar(), 1800);
    } catch {
      if (!montadoRef.current) return;
      timerRef.current = window.setTimeout(() => void consultar(), 3000);
    } finally {
      consultaEnCursoRef.current = false;
    }
  }, [detenerPolling, resolucionId]);

  const iniciar = useCallback(async () => {
    if (!resolucionId || estado === 'PREPARANDO' || estado === 'FIRMANDO' || estado === 'VALIDANDO') return;
    detenerPolling();
    setEstado('PREPARANDO');
    setSesion(null);
    setResultado(null);
    setMensaje('Preparando la resolución y comprobando el servicio institucional de firma…');
    setFirmaIniciada(false);
    notificadoRef.current = false;
    venceEnRef.current = 0;
    try {
      const { data } = await apiClient.post<SesionFirmaPeruResponse>('/api/v1/firma/peru/iniciar', { resolucionId });
      if (!montadoRef.current) return;
      setSesion(data);
      venceEnRef.current = Date.parse(data.expiraEn);
      if (!Number.isFinite(venceEnRef.current) || venceEnRef.current <= Date.now()) {
        throw new Error('El servidor devolvió una sesión de firma expirada. Vuelva a intentarlo.');
      }
      setEstado('FIRMANDO');
      setMensaje('Autorice la firma en la ventana oficial de Firma Perú.');
      void consultarEstado();
      await iniciarFirmaPeruWeb(data.puertoFirmador, data.parametros, {
        alIniciar: () => {
          if (montadoRef.current) setMensaje('Firma Perú está solicitando el certificado digital del director.');
        },
        alFirmar: () => {
          if (!montadoRef.current) return;
          setFirmaIniciada(true);
          setEstado('VALIDANDO');
          setMensaje('El PDF llegó al SIGD. Estamos verificando el certificado, el DNI y el sello de tiempo.');
          void consultarEstado();
        },
        alCancelar: () => {
          if (!montadoRef.current) return;
          detenerPolling();
          setEstado('CANCELADO');
          setMensaje('La firma fue cancelada en Firma Perú. La resolución continúa pendiente.');
        },
      });
    } catch (error) {
      if (!montadoRef.current) return;
      detenerPolling();
      setEstado('ERROR');
      setMensaje(error instanceof Error ? error.message : 'No se pudo iniciar la firma digital.');
    }
  }, [consultarEstado, detenerPolling, estado, resolucionId]);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      detenerPolling();
      limpiarCallbacksFirmaPeru();
    };
  }, [detenerPolling]);

  return { estado, sesion, resultado, mensaje, firmaIniciada, iniciar };
}
