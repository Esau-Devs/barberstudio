import type { APIRoute } from 'astro';
import { z } from 'zod';
import { db } from '../../lib/supabase';
import { emailSchema } from '../../lib/validation';
import { parseBody, fail, json, clientIp } from '../../lib/http';
import { rateLimit, verifyTurnstile } from '../../lib/security';
import { sendCodeRecoveryEmail } from '../../lib/email';

const schema = z.object({ email: emailSchema, turnstile_token: z.string().min(1).max(4096) });

/** Reenvía el código al correo registrado. Respuesta siempre igual para no revelar qué correos existen. */
export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, schema);
  if ('error' in parsed) return parsed.error;
  const { email, turnstile_token } = parsed.data;
  const ip = clientIp(ctx);

  if (!(await rateLimit(`recover:ip:${ip}`, 600, 5)) || !(await rateLimit(`recover:email:${email}`, 3600, 3))) {
    return fail('RATE_LIMIT', 'Demasiados intentos. Espera un rato.', 429);
  }
  if (!(await verifyTurnstile(turnstile_token, ip))) return fail('CAPTCHA', 'Verificación fallida.', 403);

  const { data } = await db().from('clients').select('first_name,client_code').eq('email', email).maybeSingle();
  if (data) {
    try {
      await sendCodeRecoveryEmail({ to: email, name: data.first_name, clientCode: data.client_code });
    } catch (e) {
      console.error('[email:recover]', e);
    }
  }
  return json({ ok: true, message: 'Si el correo está registrado, te enviamos tu código.' });
};
