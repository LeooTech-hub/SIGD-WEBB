import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import * as QRCode from 'qrcode';

/**
 * Debe ejecutarse antes de enviar el PDF al componente Firma Perú.
 * Modificar el archivo después de firmarlo invalida la firma PAdES.
 */
export class CvdStampService {
  constructor(private readonly portalPublico: string) {}

  async estampar(pdfOriginal: Buffer, cvd: string): Promise<Buffer> {
    if (!/^CVD-[A-Z0-9-]{6,36}$/i.test(cvd)) {
      throw new Error('CVD inválido.');
    }

    const pdf = await PDFDocument.load(pdfOriginal, {
      ignoreEncryption: false,
    });

    const fuente = await pdf.embedFont(StandardFonts.Helvetica);

    const urlPortal = this.portalPublico.replace(/\/$/, '');
    const urlValidacion = new URL('/validador-cvd', urlPortal);
    urlValidacion.searchParams.set('cvd', cvd);

    const qrDataUrl = await QRCode.toDataURL(urlValidacion.toString(), {
      errorCorrectionLevel: 'H',
      width: 600,
      margin: 1,
    });

    const qrBase64 = qrDataUrl.split(',')[1];

    if (!qrBase64) {
      throw new Error('No se pudo generar el código QR.');
    }

    const qr = await pdf.embedPng(Buffer.from(qrBase64, 'base64'));

    for (const pagina of pdf.getPages()) {
      const { width, height } = pagina.getSize();
      const margenDerecho = 76;

      pagina.drawRectangle({
        x: width - margenDerecho,
        y: 12,
        width: margenDerecho - 6,
        height: height - 24,
        color: rgb(1, 1, 1),
        opacity: 0.92,
      });

      pagina.drawText(`CODIGO DE VERIFICACION DIGITAL | CVD: ${cvd}`, {
        x: width - 22,
        y: 20,
        size: 6.5,
        font: fuente,
        color: rgb(0, 0, 0),
        rotate: degrees(90),
      });

      pagina.drawImage(qr, {
        x: width - margenDerecho + 6,
        y: height - 70,
        width: 58,
        height: 58,
      });
    }

    return Buffer.from(await pdf.save());
  }
}
