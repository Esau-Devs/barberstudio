import type { APIRoute } from 'astro';
import { z } from 'zod';
import { db } from '../../lib/supabase';
import { phoneSchema } from '../../lib/validation';
import { parseBody, fail, json, clientIp } from '../../lib/http';
import { rateLimit, verifyTurnstile } from '../../lib/security';
import { setClientSession } from '../../lib/session';

const schema = z.object({ phone: phoneSchema, turnstile_token: z.string().min(1).max(4096) });

/** El teléfono es el código del cliente: si existe se inicia sesión; si no, el front pide el registro. */
export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, schema);
  if ('error' in parsed) return parsed.error;
  const { phone, turnstile_token } = parsed.data;
  const ip = clientIp(ctx);

  if (!(await rateLimit(`identify:ip:${ip}`, 600, 15)) || !(await rateLimit(`identify:phone:${phone}`, 3600, 20))) {
    return fail('RATE_LIMIT', 'Demasiados intentos. Espera unos minutos.', 429);
  }
  if (!(await verifyTurnstile(turnstile_token, ip))) {
    return fail('CAPTCHA', 'No pudimos verificar que eres una persona. Recarga la página.', 403);
  }

  const { data } = await db().from('clients').select('id').eq('phone', phone).maybeSingle();
  if (!data) return json({ ok: true, registered: false, phone });

  setClientSession(ctx.cookies, data.id);
  return json({ ok: true, registered: true });
};
