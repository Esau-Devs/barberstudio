import type { APIRoute } from 'astro';
import { db } from '../../lib/supabase';
import { cancelSchema } from '../../lib/validation';
import { parseBody, fail, json, dbError, clientIp } from '../../lib/http';
import { rateLimit } from '../../lib/security';
import { apptByToken } from '../../lib/clients';
import { sendChangeEmail } from '../../lib/email';

export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, cancelSchema);
  if ('error' in parsed) return parsed.error;
  const { manage_token, client_code } = parsed.data;

  if (!(await rateLimit(`cancel:ip:${clientIp(ctx)}`, 600, 20))) return fail('RATE_LIMIT', 'Demasiados intentos.', 429);

  const current = await apptByToken(manage_token);
  if (!current) return fail('NOT_FOUND', 'No encontramos esa cita.', 404);
  if (client_code && current.clients?.client_code !== client_code) return fail('NOT_FOUND', 'No encontramos esa cita.', 404);

  const { error } = await db().rpc('cancel_by_token', { p_token: manage_token });
  if (error) return dbError(error)!;

  if (current.clients) {
    try {
      await sendChangeEmail({ to: current.clients.email, name: current.clients.first_name, text: 'tu cita fue cancelada. Puedes reservar otra cuando quieras.', token: manage_token });
    } catch (e) {
      console.error('[email:cancel]', e);
    }
  }
  return json({ ok: true });
};
