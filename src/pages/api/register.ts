import type { APIRoute } from 'astro';
import { z } from 'zod';
import { db } from '../../lib/supabase';
import { emailSchema, nameSchema, phoneSchema } from '../../lib/validation';
import { parseBody, fail, json, clientIp } from '../../lib/http';
import { rateLimit, verifyTurnstile } from '../../lib/security';
import { setClientSession } from '../../lib/session';

const schema = z.object({
  phone: phoneSchema,
  first_name: nameSchema,
  last_name: nameSchema,
  email: emailSchema,
  turnstile_token: z.string().min(1).max(4096),
});

export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, schema);
  if ('error' in parsed) return parsed.error;
  const { turnstile_token, ...b } = parsed.data;
  const ip = clientIp(ctx);

  if (!(await rateLimit(`register:ip:${ip}`, 600, 8)) || !(await rateLimit(`register:phone:${b.phone}`, 3600, 8))) {
    return fail('RATE_LIMIT', 'Demasiados intentos. Espera unos minutos.', 429);
  }
  if (!(await verifyTurnstile(turnstile_token, ip))) {
    return fail('CAPTCHA', 'No pudimos verificar que eres una persona. Recarga la página.', 403);
  }

  const supa = db();
  // Si el número ya existe no se sobrescribe nada: solo se inicia sesión.
  const existing = await supa.from('clients').select('id').eq('phone', b.phone).maybeSingle();
  if (existing.data) {
    setClientSession(ctx.cookies, existing.data.id);
    return json({ ok: true });
  }

  const { data, error } = await supa.from('clients').insert(b).select('id').single();
  if (error || !data) {
    if (error?.code === '23505') {
      return fail('EMAIL_TAKEN', 'Ese correo ya está registrado con otro número. Usa otro correo.', 409);
    }
    console.error('[register]', error?.message);
    return fail('SERVER_ERROR', 'No pudimos guardar tus datos. Inténtalo de nuevo.', 500);
  }
  setClientSession(ctx.cookies, data.id);
  return json({ ok: true });
};
