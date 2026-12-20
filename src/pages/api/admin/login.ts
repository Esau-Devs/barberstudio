import type { APIRoute } from 'astro';
import { z } from 'zod';
import { authClient, db } from '../../../lib/supabase';
import { emailSchema } from '../../../lib/validation';
import { parseBody, fail, json, clientIp } from '../../../lib/http';
import { rateLimit, verifyTurnstile } from '../../../lib/security';
import { setSession } from '../../../lib/admin-auth';

const schema = z.object({ email: emailSchema, password: z.string().min(1).max(200), turnstile_token: z.string().min(1).max(4096) });

export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, schema);
  if ('error' in parsed) return parsed.error;
  const { email, password, turnstile_token } = parsed.data;
  const ip = clientIp(ctx);

  if (!(await rateLimit(`login:ip:${ip}`, 900, 8)) || !(await rateLimit(`login:email:${email}`, 900, 6))) {
    return fail('RATE_LIMIT', 'Demasiados intentos. Espera 15 minutos.', 429);
  }
  if (!(await verifyTurnstile(turnstile_token, ip))) return fail('CAPTCHA', 'Verificación fallida.', 403);

  const bad = () => fail('BAD_CREDENTIALS', 'Credenciales inválidas.', 401);
  const { data, error } = await authClient().auth.signInWithPassword({ email, password });
  if (error || !data.session || !data.user) return bad();

  const { data: adm } = await db().from('admin_users').select('user_id').eq('user_id', data.user.id).maybeSingle();
  if (!adm) return bad(); // existe en Auth pero no está autorizado como admin

  setSession(ctx.cookies, data.session);
  return json({ ok: true });
};
