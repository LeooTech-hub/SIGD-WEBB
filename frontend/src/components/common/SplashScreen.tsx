import { useEffect, useState } from "react";
import sigdLogo from "../../assets/LOGO 3.png";

const DURACION_MS = 950;

export default function SplashScreen() {
  const [visible, setVisible] = useState(true);
  const [saliendo, setSaliendo] = useState(false);

  useEffect(() => {
    const t1 = window.setTimeout(() => setSaliendo(true), DURACION_MS - 220);
    const t2 = window.setTimeout(() => setVisible(false), DURACION_MS);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-label="Cargando SIGD"
      className={`sigd-splash fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden transition-opacity duration-200 ${
        saliendo ? "opacity-0" : "opacity-100"
      }`}
    >
      <div className="sigd-splash-card">
        <img src={sigdLogo} alt="" className="sigd-splash-logo" />
        <p className="sigd-splash-institution">IESTP “Suiza” · Pucallpa</p>
        <h1>SIGD SUIZA</h1>
        <p className="sigd-splash-description">Sistema Integral de Gestión Documentaria</p>
        <span className="sigd-splash-progress" aria-hidden="true"><span /></span>
        <p className="sigd-splash-status">Preparando tu espacio de trabajo</p>
      </div>
    </div>
  );
}
