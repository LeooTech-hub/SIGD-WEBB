import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ImageUp, X } from 'lucide-react';
import { interpretarQrConsulta, leerQrFuente, leerQrImagen, type ReferenciaConsultaQr } from './consultaCutQr';
import './consultaCutQr.css';

interface Props {
  disabled: boolean;
  onLeer: (referencia: ReferenciaConsultaQr) => void;
}

export default function ConsultaCutQrReader({ disabled, onLeer }: Props) {
  const [camara, setCamara] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const archivoRef = useRef<HTMLInputElement>(null);
  const activo = useRef(true);
  const procesando = useRef(false);
  const onLeerRef = useRef(onLeer);
  useEffect(() => { onLeerRef.current = onLeer; }, [onLeer]);

  useEffect(() => {
    activo.current = true;
    return () => { activo.current = false; };
  }, []);

  const aceptar = useCallback((texto: string | null) => {
    if (!activo.current) return;
    const referencia = texto ? interpretarQrConsulta(texto, window.location.origin) : null;
    if (!referencia) {
      setError('No se encontró un QR válido de consulta SIGD. Usa el QR del cargo o recorta la imagen alrededor del código.');
      return;
    }
    setError('');
    onLeerRef.current(referencia);
  }, []);

  useEffect(() => {
    if (!camara) return;
    let cancelado = false;
    let stream: MediaStream | undefined;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const video = videoRef.current;
    const detener = () => {
      cancelado = true;
      clearTimeout(temporizador);
      stream?.getTracks().forEach((track) => track.stop());
      if (video) video.srcObject = null;
    };
    const cerrarAlOcultar = () => {
      if (document.hidden) { detener(); setCamara(false); }
    };
    const cerrar = () => { detener(); setCamara(false); };
    document.addEventListener('visibilitychange', cerrarAlOcultar);
    window.addEventListener('pagehide', cerrar);
    async function escanear() {
      if (cancelado || !video) return;
      try {
        const texto = video.readyState >= 2
          ? await leerQrFuente(video, video.videoWidth, video.videoHeight) : null;
        if (cancelado) return;
        if (texto) {
          detener();
          setCamara(false);
          aceptar(texto);
          return;
        }
        temporizador = setTimeout(() => void escanear(), 250);
      } catch {
        if (cancelado) return;
        detener();
        setCamara(false);
        setError('No se pudo leer la cámara. Puedes cargar una imagen QR o escribir el CUT.');
      }
    }
    async function abrir() {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('CAMARA_NO_DISPONIBLE');
        }
        const recibido = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (cancelado) { recibido.getTracks().forEach((track) => track.stop()); return; }
        stream = recibido;
        if (!video) { detener(); return; }
        video.srcObject = stream;
        await video.play();
        if (!cancelado) void escanear();
      } catch (causa) {
        if (cancelado) return;
        detener();
        setCamara(false);
        const denegado = causa instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(causa.name);
        setError(denegado
          ? 'Permite el acceso a la cámara en tu navegador o utiliza Cargar imagen QR.'
          : 'La cámara no está disponible. Abre SIGD con HTTPS, comprueba que no esté en uso o carga una imagen QR.');
      }
    }
    void abrir();
    return () => {
      detener();
      document.removeEventListener('visibilitychange', cerrarAlOcultar);
      window.removeEventListener('pagehide', cerrar);
    };
  }, [camara, aceptar]);

  async function cargar(archivo?: File) {
    if (!archivo || procesando.current || disabled) return;
    procesando.current = true;
    setCamara(false);
    setError('');
    setLeyendo(true);
    try { aceptar(await leerQrImagen(archivo)); }
    catch (causa) { if (activo.current) setError(causa instanceof Error ? causa.message : 'No se pudo leer la imagen QR.'); }
    finally {
      procesando.current = false;
      if (activo.current) setLeyendo(false);
    }
  }

  return (
    <div className="sigd-cut-qr">
      <div className="sigd-cut-qr-actions">
        <button type="button" className="sigd-public-btn-secondary" disabled={disabled || leyendo || camara}
          onClick={() => { setError(''); setCamara(true); }}>
          <Camera size={17} aria-hidden="true" /> Escanear QR
        </button>
        <button type="button" className="sigd-public-btn-secondary" disabled={disabled || leyendo}
          onClick={() => { setCamara(false); archivoRef.current?.click(); }}>
          <ImageUp size={17} aria-hidden="true" /> Cargar imagen QR
        </button>
        <input ref={archivoRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only"
          tabIndex={-1} aria-label="Seleccionar imagen QR"
          onChange={(event) => { void cargar(event.target.files?.[0]); event.target.value = ''; }} />
      </div>
      {camara && <section className="sigd-cut-qr-camera" aria-label="Lector QR de consulta CUT">
        <video ref={videoRef} autoPlay playsInline muted aria-label="Vista de la cámara para escanear QR" />
        <p>Apunta al QR del cargo de recepción.</p>
        <button type="button" className="sigd-public-btn-secondary" onClick={() => setCamara(false)}>
          <X size={16} aria-hidden="true" /> Cerrar lector
        </button>
      </section>}
      {leyendo && <p role="status">Leyendo imagen QR…</p>}
      {error && <p role="alert" className="sigd-tracker-error">{error}</p>}
    </div>
  );
}
