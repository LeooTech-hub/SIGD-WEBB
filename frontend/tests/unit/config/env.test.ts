import { describe, expect, it } from "vitest";
import { resolveApiBaseUrl } from "../../../src/config/env";

describe("resolveApiBaseUrl", () => {
  it("usa el backend de producción si VITE_API_BASE_URL no está definido", () => {
    expect(resolveApiBaseUrl(undefined, true)).toBe("https://sigd-webb-backend.vercel.app");
  });

  it("conserva localhost como fallback en desarrollo", () => {
    expect(resolveApiBaseUrl(undefined, false)).toBe("http://localhost:3000");
  });

  it("descarta una URL localhost configurada en un build de producción", () => {
    expect(resolveApiBaseUrl("http://localhost:3000/api/v1", true)).toBe(
      "https://sigd-webb-backend.vercel.app",
    );
  });

  it("normaliza un prefijo /api/v1 configurado explícitamente", () => {
    expect(resolveApiBaseUrl("https://api.example.com/api/v1", true)).toBe("https://api.example.com");
  });
});
