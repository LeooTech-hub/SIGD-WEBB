import { describe, expect, it, vi } from "vitest";
import {
  computeFileSha256,
  computeSha256Hex,
  sha256FallbackHex,
} from "../../../src/utils/cryptoSha256";

// Vectores oficiales NIST FIPS 180-4
const VECTOR_VACIO = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const VECTOR_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

describe("cryptoSha256 (Web Crypto API + fallback FIPS 180-4)", () => {
  it("calcula vectores NIST SHA-256 con el motor primario y el fallback puro", async () => {
    const empty = new Uint8Array(0);
    const abc = new TextEncoder().encode("abc");

    expect(sha256FallbackHex(empty)).toBe(VECTOR_VACIO);
    expect(sha256FallbackHex(abc)).toBe(VECTOR_ABC);

    await expect(computeSha256Hex(empty)).resolves.toBe(VECTOR_VACIO);
    await expect(computeSha256Hex(abc)).resolves.toBe(VECTOR_ABC);
  });

  it("usa el fallback FIPS 180-4 cuando crypto.subtle no está disponible o falla", async () => {
    const originalCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", undefined);
    try {
      const pdfFile = new File(["%PDF-1.7\nabc\n%%EOF"], "prueba.pdf", {
        type: "application/pdf",
      });
      const expected = sha256FallbackHex(new TextEncoder().encode("%PDF-1.7\nabc\n%%EOF"));
      await expect(computeFileSha256(pdfFile)).resolves.toBe(expected);
    } finally {
      vi.stubGlobal("crypto", originalCrypto);
    }
  });
});
