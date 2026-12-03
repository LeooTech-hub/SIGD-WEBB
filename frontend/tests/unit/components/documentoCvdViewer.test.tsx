import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect } from "vitest";

import DocumentoCvdViewer from "../../../src/components/firma/DocumentoCvdViewer";
import CvdStampBadge from "../../../src/components/firma/CvdStampBadge";
import type { EstampaCvdData } from "../../../src/types/cvdVerificacion";

const estampaPrueba: EstampaCvdData = {
  codigoCvd: "CVD-2026-TIT-000412-89ABCDEF01234567",
  urlValidacion: "https://sigd-web-fronted.vercel.app/validador-cvd",
  numeroDocumento: "RD-2026-000412",
  fechaFirmaIso: "2026-09-05T11:42:15-05:00",
  firmanteNombre: "Lic. Julio César Mori Paredes",
  firmanteCargo: "Director General",
  entidadCertificadora: "RENIEC / IOFE INDECOPI",
  hashSha256: "9b73c93d7798ec3bf09bed4642f930f4e80fb5f9738c15258269d6b844f0430e",
};

describe("Suite de Pruebas de Visor de Representación Impresa con Estampa Lateral CVD y QR (ENT-M04-04)", () => {
  it("CvdStampBadge: renderiza el código CVD, leyenda legal oficial D.S. 070-2013-PCM y código QR", () => {
    render(
      <MemoryRouter>
        <CvdStampBadge estampa={estampaPrueba} variante="lateral" />
      </MemoryRouter>,
    );

    expect(screen.getByText("CVD-2026-TIT-000412-89ABCDEF01234567")).toBeInTheDocument();
    expect(screen.getByText(/Lic. Julio César Mori Paredes/i)).toBeInTheDocument();
    expect(screen.getByText(/RENIEC \/ IOFE INDECOPI/i)).toBeInTheDocument();
    expect(screen.getByText(/representación impresa cuya autenticidad e integridad/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /QR de validación digital/i })).toBeInTheDocument();
  });

  it("DocumentoCvdViewer: renderiza la hoja de documento con la estampa marginal integrada y enlace al validador", () => {
    render(
      <MemoryRouter>
        <DocumentoCvdViewer
          tituloDocumento="Resolución de titulación"
          numeroDocumento="RD-2026-000412"
          estampa={estampaPrueba}
          contenido={["Visto el expediente académico del solicitante.", "Se resuelve emitir el título correspondiente."]}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "Resolución de titulación" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Verificar en Validador CVD/i)).toBeInTheDocument();
    expect(screen.getByText(/Imprimir representación/i)).toBeInTheDocument();
    expect(screen.getByText(/Instituto de Educación Superior Tecnológico Público “Suiza”/i)).toBeInTheDocument();
    expect(screen.getByText("Se resuelve emitir el título correspondiente.")).toBeInTheDocument();
  });
});
