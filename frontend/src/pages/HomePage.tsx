import {
  ArrowUpRight,
  BarChart3,
  BellRing,
  Boxes,
  FileCheck2,
  FileInput,
  Fingerprint,
  Search,
  Receipt,
  ShieldCheck,
} from "lucide-react";
import { Link } from "react-router-dom";
import campusImg from "../assets/campus-iestp-suiza-login.png";
import { useAuthStore } from "../stores/authStore";
import { PERMISOS, tienePermiso } from "../auth/permissions";
import "../styles/home-moderno.css";

const secciones = [
  {
    titulo: "Flujo y Validez Legal",
    subtitulo: "Firma digital y validez",
    descripcion: "Proyección de resoluciones, flujo de expedientes y verificación pública de documentos.",
    ruta: "/flujo-validez-legal",
    icono: FileCheck2,
    destacado: true,
    acento: "violet",
    permisos: ["EXPEDIENTE_LEER", "FIRMA_FIRMAR"],
  },
  {
    titulo: "Bandeja de Firma del Director",
    subtitulo: "Firma Perú · Sesión institucional",
    descripcion: "Revisa y firma con certificado digital las resoluciones oficiales enviadas desde un expediente.",
    ruta: "/flujo-validez-legal/firma",
    icono: Fingerprint,
    destacado: true,
    acento: "violet",
    permisos: ["FIRMA_FIRMAR"],
  },
  {
    titulo: "Consulta de Trámites",
    subtitulo: "Sin cuenta · Código CUT",
    descripcion: "Consulta el estado de tu expediente con tu código CUT y revisa plazos TUPA, sin necesidad de cuenta.",
    ruta: "/consulta",
    icono: Search,
    destacado: true,
    acento: "emerald",
  },
  {
    titulo: "Tarifario TUPA",
    subtitulo: "Precios y conceptos",
    descripcion: "Consulta los importes del tarifario institucional vigente antes de realizar un pago.",
    ruta: "/tarifario-tupa",
    icono: Receipt,
    destacado: true,
    acento: "teal",
  },
  {
    titulo: "Tesorería",
    subtitulo: "Pagos institucionales",
    descripcion: "Consulta los movimientos TUPA, registra comprobantes y revisa la conciliación según tus permisos.",
    ruta: "/tesoreria",
    icono: Receipt,
    destacado: false,
    acento: "cyan",
    permisos: [PERMISOS.TESORERIA_LEER],
  },
  {
    titulo: "Validador CVD",
    subtitulo: "Verificación pública",
    descripcion: "Verifica la autenticidad e integridad de resoluciones, certificados y documentos firmados.",
    ruta: "/validador-cvd",
    icono: ShieldCheck,
    destacado: true,
    acento: "cyan",
  },
  {
    titulo: "Registro Ciudadano",
    subtitulo: "Crea tu cuenta",
    descripcion: "Crea tu cuenta estudiantil o ciudadana con tu DNI o RUC para presentar trámites y recibir notificaciones.",
    ruta: "/registro",
    icono: Fingerprint,
    destacado: true,
    acento: "teal",
  },
  {
    titulo: "Casilla Electrónica",
    subtitulo: "Notificaciones institucionales",
    descripcion: "Revisa tus notificaciones institucionales, detalles, acuses digitales y documentos disponibles.",
    ruta: "/casilla",
    icono: BellRing,
    destacado: true,
    acento: "cyan",
    requiereSesion: true,
  },
  {
    titulo: "Mesa de Partes Virtual",
    subtitulo: "Presenta una solicitud",
    descripcion: "Presentación y radicación formal de trámites digitales, requisitos TUPA y anexos PDF.",
    ruta: "/tramite",
    icono: FileInput,
    destacado: true,
    acento: "violet",
    requiereSesion: true,
  },
  {
    titulo: "Bandeja de Expedientes",
    subtitulo: "Gestión interna",
    descripcion: "Gestión de estados, trazabilidad, providencias y foliado de expedientes.",
    ruta: "/expedientes",
    icono: Boxes,
    destacado: false,
    acento: "cyan",
    permisos: ["EXPEDIENTE_LEER"],
  },
  {
    titulo: "Panel de Administración",
    subtitulo: "Administración",
    descripcion: "Usuarios, roles, permisos, auditoría, catálogos y calendario laboral.",
    ruta: "/administracion",
    icono: Boxes,
    destacado: false,
    acento: "violet",
    permisos: [PERMISOS.ADMIN_ACCESO],
  },
  {
    titulo: "Reportes y Tableros",
    subtitulo: "Control de gestión",
    descripcion: "Indicadores ejecutivos, tendencias, distribución y cuellos de botella.",
    ruta: "/reportes/dashboard",
    icono: BarChart3,
    destacado: false,
    acento: "teal",
    permisos: ["REPORTE_LEER"],
  },
] as const;

export default function HomePage() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const isSessionValidated = useAuthStore((state) => state.isSessionValidated);
  const rol = useAuthStore((state) => state.usuario?.rol);
  const permisosUsuario = useAuthStore((state) => state.usuario?.permisos) ?? [];
  const puedeFirmar = isAuthenticated && isSessionValidated && tienePermiso(permisosUsuario, "FIRMA_FIRMAR");

  const seccionesVisibles = secciones.filter((seccion) => {
    if (rol === "DIRECTOR" && seccion.ruta === "/administracion") return false;
    if (rol === "ESTUDIANTE" && ["/expedientes", "/reportes/dashboard", "/administracion"].includes(seccion.ruta)) {
      return false;
    }
    if ("requiereSesion" in seccion && seccion.requiereSesion && !isAuthenticated) {
      return false;
    }
    return !("permisos" in seccion) || seccion.permisos.some((permiso) => tienePermiso(permisosUsuario, permiso));
  });
  const rutasPrincipales = new Set(["/consulta", "/validador-cvd", "/registro"]);
  const serviciosPrincipales = seccionesVisibles.filter((seccion) => rutasPrincipales.has(seccion.ruta));
  const otrosModulos = seccionesVisibles.filter((seccion) => !rutasPrincipales.has(seccion.ruta));

  const renderTarjeta = ({ titulo, subtitulo, descripcion, ruta, icono: Icono, destacado, acento }: (typeof seccionesVisibles)[number]) => (
    <Link
      key={ruta}
      to={ruta}
      data-accent={acento}
      className={`sigd-module-card--modern${destacado ? " is-featured" : ""}${ruta === "/consulta" ? " is-primary" : ""}`}
    >
      <span className="sigd-module-icon"><Icono aria-hidden="true" size={23} /></span>
      <span className="sigd-module-code">{subtitulo}</span>
      <h3>{titulo}</h3>
      <p>{descripcion}</p>
      <span className="sigd-module-action">Abrir módulo <ArrowUpRight aria-hidden="true" size={16} /></span>
    </Link>
  );

  return (
    <main className="sigd-home-page sigd-home-page--portal">
      <section className="sigd-home-hero--portal" aria-labelledby="home-title">
        <div className="sigd-home-copy--portal">
          <div className="sigd-home-eyebrow-pill">
            <span className="sigd-home-eyebrow-dot" aria-hidden="true" />
            <span>IESTP “Suiza” · Pucallpa</span>
          </div>
          <h1 id="home-title">Gestión documental simple, segura y eficiente</h1>
          <span className="sigd-home-gold-rule" aria-hidden="true" />
          <p>Gestiona tus trámites, documentos y procedimientos institucionales en línea, con agilidad y plena seguridad.</p>
        </div>

        <figure className="sigd-home-campus-frame">
          <img src={campusImg} alt="Ingreso principal del IESTP Suiza en Pucallpa" />
        </figure>

        <div className="sigd-home-cta-row sigd-home-cta-row--portal" aria-label="Acciones principales">
          <Link to="/consulta" className="sigd-home-btn-primary">
            <Search aria-hidden="true" size={18} />
            <span>Consultar mi trámite</span>
            <ArrowUpRight aria-hidden="true" size={17} />
          </Link>
          <Link to="/validador-cvd" className="sigd-home-btn-secondary">
            <ShieldCheck aria-hidden="true" size={17} />
            <span>Verificar documento</span>
          </Link>
          {puedeFirmar && (
            <Link to="/flujo-validez-legal/firma" className="sigd-home-btn-secondary">
              <Fingerprint aria-hidden="true" size={17} />
              <span>Bandeja de firma digital</span>
            </Link>
          )}
        </div>
      </section>

      <section className="sigd-module-section sigd-home-services" aria-labelledby="modules-title">
        <div className="sigd-section-heading">
          <div>
            <span className="sigd-section-kicker">Servicios principales</span>
            <h2 id="modules-title">¿Qué necesitas hacer?</h2>
          </div>
          <p>Accede fácilmente a los servicios digitales del instituto.</p>
        </div>

        <div className="sigd-module-grid--balanced sigd-home-services-grid">
          {serviciosPrincipales.map(renderTarjeta)}
        </div>
      </section>

      {otrosModulos.length > 0 && (
        <section className="sigd-module-section sigd-home-services sigd-home-other-modules" aria-labelledby="other-modules-title">
          <div className="sigd-section-heading">
            <div>
              <span className="sigd-section-kicker">Plataforma institucional</span>
              <h2 id="other-modules-title">Más módulos SIGD</h2>
            </div>
            <p>Herramientas de atención y gestión disponibles para tu perfil.</p>
          </div>
          <div className="sigd-module-grid--balanced sigd-home-services-grid">
            {otrosModulos.map(renderTarjeta)}
          </div>
        </section>
      )}
    </main>
  );
}
