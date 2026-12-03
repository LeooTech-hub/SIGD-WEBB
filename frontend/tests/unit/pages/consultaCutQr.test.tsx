import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import jsQR from 'jsqr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { interpretarQrConsulta, leerQrImagen } from '../../../src/components/tramite/consultaCutQr';

const origen = 'https://sigd-web-fronted.vercel.app';
const cut = 'EXP-2026-000003';

afterEach(() => vi.restoreAllMocks());

describe('QR de consulta CUT', () => {
  it.each([
    cut,
    'exp-2026-000003',
    `${origen}/consulta/${cut}`,
    `https://sigd.iestp-suiza.edu.pe/api/v1/tramites/consulta-publica/${cut}`,
    `https://sigd.iestpsuiza.edu.pe/tramite?cut=${cut}`,
    `/consulta?cut=${cut}`,
  ])('reconoce el CUT en %s', (valor) => {
    expect(interpretarQrConsulta(valor, origen)).toEqual({ tipo: 'cut', cut });
  });

  it('reconoce la referencia que emite el Cargo de Recepción Digital', () => {
    expect(interpretarQrConsulta('SIGD://cargo/CARGO-ABCDEF12?h=0123456789abcdef', origen))
      .toEqual({ tipo: 'cargo', codigo: 'CARGO-ABCDEF12', huella: '0123456789abcdef' });
  });

  it.each([0, 9, 10, 13, 31, 127])('rechaza el carácter de control %i dentro de una referencia', (codigo) => {
    expect(interpretarQrConsulta(`${origen}/consulta/${cut.slice(0, 4)}${String.fromCharCode(codigo)}${cut.slice(4)}`, origen))
      .toBeNull();
  });

  it.each([
    `https://malicioso.test/consulta/${cut}`,
    `https://sigd-web-fronted.vercel.app.malicioso.test/consulta/${cut}`,
    `https://malicioso.test@sig d-web-fronted.vercel.app/consulta/${cut}`,
    `https://usuario:clave@sigd-web-fronted.vercel.app/consulta/${cut}`,
    `http://sigd.iestpsuiza.edu.pe/consulta/${cut}`,
    `javascript:alert('${cut}')`,
    `data:text/html,${cut}`,
    `${origen}/consulta/${cut}?redirect=https://malicioso.test`,
    `${origen}/consulta/${cut}#token`,
    `${origen}/consulta?cut=${cut}&cut=${cut}`,
    'SIGD://cargo/CARGO-ABCDEF12',
    'SIGD://cargo/CARGO-ABCDEF12?h=0123456789abcdef&h=0123456789abcdef',
    'SIGD://cargo/CARGO-ABCDEF12?h=no-es-hash',
    'SIGD://otro/CARGO-ABCDEF12?h=0123456789abcdef',
    'EXP-2026-1',
  ])('rechaza contenido no autorizado %s', (valor) => {
    expect(interpretarQrConsulta(valor, origen)).toBeNull();
  });

  it('decodifica un QR real generado por el componente existente del cargo', () => {
    const texto = 'SIGD://cargo/CARGO-ABCDEF12?h=0123456789abcdef';
    const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value: texto, marginSize: 4 }));
    const dimension = Number(/viewBox="0 0 (\d+)/.exec(svg)![1]);
    const patron = /<path fill="#000000" d="([^"]+)"/.exec(svg)![1];
    const escala = 6;
    const ancho = dimension * escala;
    const pixels = new Uint8ClampedArray(ancho * ancho * 4).fill(255);
    for (const run of patron.matchAll(/M(\d+)[ ,]+(\d+)\s*h(\d+)v1H\d+z/g)) {
      const [x, y, largo] = run.slice(1).map(Number);
      for (let fila = y * escala; fila < (y + 1) * escala; fila++) {
        for (let col = x * escala; col < (x + largo) * escala; col++) {
          const offset = (fila * ancho + col) * 4;
          pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
        }
      }
    }
    expect(jsQR(pixels, ancho, ancho)?.data).toBe(texto);
  });

  it('rechaza SVG y archivos demasiado grandes antes de abrirlos', async () => {
    await expect(leerQrImagen(new File(['<svg/>'], 'qr.svg', { type: 'image/svg+xml' }))).rejects.toThrow(/JPG, PNG/);
    const grande = new File(['x'], 'qr.png', { type: 'image/png' });
    Object.defineProperty(grande, 'size', { value: 11 * 1024 * 1024 });
    await expect(leerQrImagen(grande)).rejects.toThrow(/10 MB/);
  });
});
