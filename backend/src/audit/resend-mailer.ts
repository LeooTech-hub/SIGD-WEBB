import nodemailer, { type Transporter } from 'nodemailer';

export interface CorreoResend {
  to: string;
  cc?: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}

export interface ConfiguracionResendMailer {
  apiKey?: string;
  from?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function tieneConfiguracionSmtp(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return Boolean(env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && env.SMTP_PASS?.trim());
}

export function validarConfiguracionResend(env: Readonly<Record<string, string | undefined>> = process.env): void {
  const tieneResend = Boolean(env.RESEND_API_KEY?.trim() && env.RESEND_FROM?.trim());
  if (!tieneResend && !tieneConfiguracionSmtp(env)) {
    throw new Error('El worker de correo requiere RESEND_API_KEY + RESEND_FROM o SMTP_HOST + SMTP_USER + SMTP_PASS.');
  }
}

const URL_API_RESEND = 'https://api.resend.com/emails';
const TIMEOUT_RESEND_MS = 10_000;

/** Cliente de correo transaccional: soporta Resend API y SMTP (nodemailer). */
export class ResendMailer {
  private readonly apiKey: string;
  private readonly from: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly forzarResend: boolean;
  private smtpTransporter: Transporter | null = null;

  constructor(config: ConfiguracionResendMailer = {}) {
    this.apiKey = (config.apiKey ?? process.env.RESEND_API_KEY ?? '').trim();
    this.from = (config.from ?? process.env.RESEND_FROM ?? '').trim();
    this.fetchFn = config.fetchFn ?? fetch;
    this.forzarResend = Boolean(config.apiKey || config.fetchFn);
    this.timeoutMs = Number.isFinite(config.timeoutMs) && (config.timeoutMs ?? 0) > 0
      ? config.timeoutMs!
      : TIMEOUT_RESEND_MS;
  }

  private obtenerTransporterSmtp(): Transporter | null {
    if (this.smtpTransporter) return this.smtpTransporter;
    if (!tieneConfiguracionSmtp()) return null;

    const host = process.env.SMTP_HOST!.trim();
    const user = process.env.SMTP_USER!.trim();
    const pass = process.env.SMTP_PASS!.trim();
    const port = Number(process.env.SMTP_PORT || 465);
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;

    this.smtpTransporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });
    return this.smtpTransporter;
  }

  async send(correo: CorreoResend): Promise<boolean> {
    const cc = correo.cc?.trim();
    const destinatariosCc = cc && cc.toLowerCase() !== correo.to.trim().toLowerCase()
      ? [cc]
      : undefined;

    // Si hay configuración SMTP y no se forzó Resend por constructor/env, usar nodemailer (Gmail/SMTP).
    if (!this.forzarResend && (!this.apiKey || !this.from) && tieneConfiguracionSmtp()) {
      const transporter = this.obtenerTransporterSmtp();
      if (transporter) {
        const fromSmtp = process.env.SMTP_FROM?.trim() || `SIGD IESTP Suiza <${process.env.SMTP_USER!.trim()}>`;
        await transporter.sendMail({
          from: fromSmtp,
          to: correo.to,
          ...(destinatariosCc ? { cc: destinatariosCc.join(', ') } : {}),
          subject: correo.subject,
          text: correo.text,
          html: correo.html,
        });
        return true;
      }
    }

    // El error deja el evento pendiente para reintento en vez de perderlo.
    if (!this.apiKey || !this.from) {
      throw new Error('Falta RESEND_API_KEY/RESEND_FROM o configuración SMTP_* para enviar correo.');
    }

    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), this.timeoutMs);
    temporizador.unref?.();
    let respuesta: Response | undefined;

    try {
      respuesta = await this.fetchFn(URL_API_RESEND, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': correo.idempotencyKey,
        },
        body: JSON.stringify({
          from: this.from,
          to: [correo.to],
          ...(destinatariosCc ? { cc: destinatariosCc } : {}),
          subject: correo.subject,
          html: correo.html,
          text: correo.text,
        }),
        signal: controlador.signal,
      });

      if (!respuesta.ok) throw new Error(`Resend respondió HTTP ${respuesta.status}.`);
      return true;
    } catch (error) {
      if (controlador.signal.aborted) {
        throw new Error(`Resend superó el tiempo límite de ${this.timeoutMs} ms.`);
      }
      if (error instanceof Error && /^Resend respondió HTTP \d+\.$/.test(error.message)) throw error;
      // Node puede incluir el encabezado Authorization completo en errores de
      // validación. No propagar la excepción del transporte evita filtrar la clave.
      throw new Error('No se pudo conectar con Resend; el correo se reintentará.');
    } finally {
      clearTimeout(temporizador);
      if (respuesta?.body) await respuesta.body.cancel().catch(() => undefined);
    }
  }
}
