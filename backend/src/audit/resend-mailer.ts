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

export function validarConfiguracionResend(env: Readonly<Record<string, string | undefined>> = process.env): void {
  if (!env.RESEND_API_KEY?.trim() || !env.RESEND_FROM?.trim()) {
    throw new Error('El worker de correo requiere RESEND_API_KEY y RESEND_FROM.');
  }
}

const URL_API_RESEND = 'https://api.resend.com/emails';
const TIMEOUT_RESEND_MS = 10_000;

/** Cliente pequeño del endpoint transaccional de Resend. */
export class ResendMailer {
  private readonly apiKey: string;
  private readonly from: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: ConfiguracionResendMailer = {}) {
    this.apiKey = (config.apiKey ?? process.env.RESEND_API_KEY ?? '').trim();
    this.from = (config.from ?? process.env.RESEND_FROM ?? '').trim();
    this.fetchFn = config.fetchFn ?? fetch;
    this.timeoutMs = Number.isFinite(config.timeoutMs) && (config.timeoutMs ?? 0) > 0
      ? config.timeoutMs!
      : TIMEOUT_RESEND_MS;
  }

  async send(correo: CorreoResend): Promise<boolean> {
    // El error deja el evento pendiente para reintento en vez de perderlo.
    if (!this.apiKey || !this.from) {
      throw new Error('Falta RESEND_API_KEY o RESEND_FROM para enviar correo.');
    }

    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), this.timeoutMs);
    temporizador.unref?.();
    let respuesta: Response | undefined;

    const cc = correo.cc?.trim();
    const destinatarios = cc && cc.toLowerCase() !== correo.to.trim().toLowerCase()
      ? [cc]
      : undefined;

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
          ...(destinatarios ? { cc: destinatarios } : {}),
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
