import { Resend } from 'resend';
import { RESEND_API_KEY, FROM_EMAIL, SITE_URL } from 'astro:env/server';

const resend = RESEND_API_KEY && FROM_EMAIL ? new Resend(RESEND_API_KEY) : null;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const shell = (title: string, body: string) => `<!doctype html><html><body style="margin:0;background:#05080F;font-family:Arial,Helvetica,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#05080F;padding:24px 12px;"><tr><td align="center">
<table width="100%" style="max-width:480px;background:#0B1120;border:1px solid #1c2740;border-radius:16px;padding:28px;color:#e2e8f0;">
<tr><td><p style="margin:0 0 4px;font-size:12px;letter-spacing:.12em;color:#2563EB;font-weight:700;">BARBERÍA</p>
<h1 style="margin:0 0 16px;font-size:20px;color:#fff;">${esc(title)}</h1>${body}
<p style="margin:24px 0 0;font-size:12px;color:#8a97b2;">Si no hiciste esta solicitud, ignora este correo.</p></td></tr></table></td></tr></table></body></html>`;

const btn = (href: string, label: string) =>
  `<p style="margin:20px 0;"><a href="${esc(href)}" style="background:#2563EB;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;display:inline-block;">${esc(label)}</a></p>`;

async function send(to: string, subject: string, html: string) {
  if (!resend || !FROM_EMAIL) return; // correo desactivado: no bloquea nada
  const { error } = await resend.emails.send({ from: FROM_EMAIL, to, subject, html });
  if (error) throw new Error(`Resend: ${error.message}`);
}

export const manageUrl = (token: string) => `${SITE_URL.replace(/\/$/, '')}/cita/${token}`;

export function sendOtpEmail(p: { to: string; name: string; otp: string; when: string; ttlMinutes: number }) {
  return send(
    p.to,
    `Tu código de verificación: ${p.otp}`,
    shell(
      'Confirma tu cita',
      `<p style="margin:0 0 12px;">Hola ${esc(p.name)}, para confirmar tu cita del <b>${esc(p.when)}</b> ingresa este código:</p>
       <p style="margin:16px 0;font-size:34px;letter-spacing:.35em;font-weight:800;color:#fff;background:#05080F;border:1px solid #1c2740;border-radius:12px;padding:14px;text-align:center;">${esc(p.otp)}</p>
       <p style="margin:0;color:#8a97b2;font-size:13px;">Vence en ${p.ttlMinutes} minutos. Pasado ese tiempo el horario se libera automáticamente.</p>`,
    ),
  );
}

export function sendConfirmationEmail(p: { to: string; name: string; when: string; token: string; clientCode: string }) {
  return send(
    p.to,
    'Cita confirmada ✔',
    shell(
      '¡Tu cita está confirmada!',
      `<p style="margin:0 0 8px;">Hola ${esc(p.name)}, te esperamos el <b>${esc(p.when)}</b>.</p>
       <p style="margin:0 0 8px;">Tu código de cliente: <b style="color:#fff;letter-spacing:.08em;">${esc(p.clientCode)}</b></p>
       <p style="margin:0;color:#8a97b2;font-size:13px;">Puedes reagendar (máx. 2 veces) o cancelar hasta 2 horas antes. Guarda este enlace privado, no lo compartas:</p>
       ${btn(manageUrl(p.token), 'Gestionar mi cita')}`,
    ),
  );
}

export function sendChangeEmail(p: { to: string; name: string; text: string; token: string }) {
  return send(
    p.to,
    'Actualización de tu cita',
    shell('Actualización de tu cita', `<p style="margin:0 0 8px;">Hola ${esc(p.name)}, ${esc(p.text)}</p>${btn(manageUrl(p.token), 'Ver mi cita')}`),
  );
}

export function sendCodeRecoveryEmail(p: { to: string; name: string; clientCode: string }) {
  return send(
    p.to,
    'Tu código de cliente',
    shell(
      'Tu código de cliente',
      `<p style="margin:0 0 12px;">Hola ${esc(p.name)}, tu código es:</p>
       <p style="margin:16px 0;font-size:28px;font-weight:800;color:#fff;letter-spacing:.1em;">${esc(p.clientCode)}</p>`,
    ),
  );
}
