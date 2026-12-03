import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResendMailer, validarConfiguracionResend } from '../../../src/audit/resend-mailer.js';

const email = {
  to: 'solicitante@example.test',
  cc: 'ingeniero@example.test',
  subject: 'Trámite recibido EXP-2026-000001',
  html: '<p>Trámite recibido</p>',
  text: 'Trámite recibido',
  idempotencyKey: 'evento/00000000-0000-4000-8000-000000000001',
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ResendMailer', () => {
  it('rechaza el arranque sin configuración completa de Resend ni SMTP', () => {
    expect(() => validarConfiguracionResend({})).toThrow('RESEND_API_KEY + RESEND_FROM o SMTP_HOST + SMTP_USER + SMTP_PASS');
    expect(validarConfiguracionResend({ RESEND_API_KEY: 're_test', RESEND_FROM: 'tramites@example.test' }))
      .toBeUndefined();
    expect(validarConfiguracionResend({ SMTP_HOST: 'smtp.example.test', SMTP_USER: 'tramites@example.test', SMTP_PASS: 'test-only' }))
      .toBeUndefined();
  });

  it.each([
    { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'tramites@example.test' },
    { SMTP_HOST: 'smtp.example.test', SMTP_PASS: 'test-only' },
    { SMTP_USER: 'tramites@example.test', SMTP_PASS: 'test-only' },
  ])('rechaza configuración SMTP incompleta: %j', (env) => {
    expect(() => validarConfiguracionResend(env)).toThrow('SMTP_HOST + SMTP_USER + SMTP_PASS');
  });

  it('envía el correo con remitente, destinatarios e idempotency key', async () => {
    const response = new Response('{}', { status: 200 });
    const cancelarRespuesta = vi.spyOn(response.body!, 'cancel');
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(response);
    const mailer = new ResendMailer({ apiKey: 're_test', from: 'tramites@example.test', fetchFn });

    await expect(mailer.send(email)).resolves.toBe(true);

    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, request] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(request?.headers).toMatchObject({
      Authorization: 'Bearer re_test',
      'Content-Type': 'application/json',
      'Idempotency-Key': email.idempotencyKey,
    });
    expect(JSON.parse(String(request?.body))).toEqual({
      from: 'tramites@example.test',
      to: [email.to],
      cc: [email.cc],
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
    expect(cancelarRespuesta).toHaveBeenCalledOnce();
  });

  it('omite el CC cuando no se configura', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }));
    const mailer = new ResendMailer({ apiKey: 're_test', from: 'tramites@example.test', fetchFn });

    await mailer.send({ ...email, cc: undefined });

    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).not.toHaveProperty('cc');
  });

  it('no duplica al solicitante en CC cuando coincide con el destinatario', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }));
    const mailer = new ResendMailer({ apiKey: 're_test', from: 'tramites@example.test', fetchFn });

    await mailer.send({ ...email, cc: 'SOLICITANTE@example.test' });

    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).not.toHaveProperty('cc');
  });

  it('falla de forma reintentable si falta configuración sin enviar la solicitud', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const mailer = new ResendMailer({ apiKey: '', from: '', fetchFn });

    await expect(mailer.send(email)).rejects.toThrow('Falta RESEND_API_KEY/RESEND_FROM o configuración SMTP_*');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('propaga el fallo HTTP para que el outbox reintente', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('secret detail', { status: 503 }));
    const mailer = new ResendMailer({ apiKey: 're_test', from: 'tramites@example.test', fetchFn });

    await expect(mailer.send(email)).rejects.toThrow('Resend respondió HTTP 503');
    await expect(mailer.send(email)).rejects.not.toThrow('secret detail');
    expect(fetchFn.mock.calls[0]?.[1]?.headers).toMatchObject({ 'Idempotency-Key': email.idempotencyKey });
  });

  it('sanitiza errores de transporte que podrían contener la API key', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Authorization: Bearer re_private_marker'));
    const mailer = new ResendMailer({ apiKey: 're_private_marker', from: 'tramites@example.test', fetchFn });

    await expect(mailer.send(email)).rejects.toThrow('No se pudo conectar con Resend');
    await expect(mailer.send(email)).rejects.not.toThrow('re_private_marker');
  });

  it('cancela la petición cuando Resend excede el tiempo límite', async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const mailer = new ResendMailer({
      apiKey: 're_test', from: 'tramites@example.test', fetchFn, timeoutMs: 10,
    });
    const pending = mailer.send(email);
    const assertion = expect(pending).rejects.toThrow('tiempo límite');

    await vi.advanceTimersByTimeAsync(10);
    await assertion;
  });
});
