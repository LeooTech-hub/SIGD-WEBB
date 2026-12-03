import { Navigate } from "react-router-dom";

/** Compatibilidad de ruta: todas las verificaciones usan el Validador CVD real. */
export default function VisorCvdPage() {
  return <Navigate to="/validador-cvd" replace />;
}
