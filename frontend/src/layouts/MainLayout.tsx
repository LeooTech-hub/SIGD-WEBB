import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import HeaderInstitucional from "../components/HeaderInstitucional";
import AsistenteVirtualWidget from "../components/asistente/AsistenteVirtualWidget";
import ForcePasswordChangeModal from "../components/auth/ForcePasswordChangeModal";

interface MainLayoutProps {
  children: ReactNode;
}

export default function MainLayout({ children }: MainLayoutProps) {
  const { pathname } = useLocation();

  if (pathname === "/login") {
    return (
      <div className="min-h-screen bg-[#06132F]">
        {children}
        <AsistenteVirtualWidget />
      </div>
    );
  }

  return (
    <div className="sigd-app-frame">
      <div className="sigd-app-shell sigd-app-redesign">
        <HeaderInstitucional />
        <div className="sigd-app-content">{children}</div>
        <footer className="sigd-app-footer print:hidden">
          <div>
            <span>IESTP “Suiza” · Sistema Integral de Gestión Documentaria</span>
            <span>Plataforma institucional segura · © {new Date().getFullYear()}</span>
          </div>
        </footer>
      </div>
      <AsistenteVirtualWidget />
      <ForcePasswordChangeModal />
    </div>
  );
}
