import { describe, expect, it } from "vitest";
import {
  aplicarMascaraCvd,
  extraerCvdDeTexto,
  validarCvd,
} from "./cvdValidator";

describe("validador CVD de resoluciones firmadas", () => {
  const cvd = "CVD-2026-ADMIN-000001-89ABCDEF01234567";

  it("acepta el CVD institucional estampado antes de firmar el PDF", () => {
    expect(validarCvd(cvd)).toEqual({ valido: true, normalizado: cvd });
  });

  it("mantiene compatibilidad con códigos institucionales anteriores", () => {
    expect(validarCvd("CVD-2026-TIT-000123-A1B2").valido).toBe(true);
    expect(validarCvd("CVD-2026-89ABCDEF01234567").valido).toBe(true);
  });

  it("conserva todos los caracteres al aplicar la máscara del nuevo formato", () => {
    expect(aplicarMascaraCvd(cvd)).toBe(cvd);
  });

  it("extrae el código del enlace impreso en el QR", () => {
    expect(extraerCvdDeTexto(`https://sigd-web-fronted.vercel.app/validador-cvd?cvd=${cvd}`)).toBe(cvd);
  });

  it("rechaza un código con sufijo incompleto", () => {
    expect(validarCvd("CVD-2026-ADMIN-000001-89ABCDEF").valido).toBe(false);
  });
});
