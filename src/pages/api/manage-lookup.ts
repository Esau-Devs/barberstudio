import type { APIRoute } from 'astro';
import { z } from 'zod';
import { codeSchema, uuidSchema } from '../../lib/validation';
import { parseBody, fail, json, clientIp } from '../../lib/http';
import { rateLimit } from '../../lib/security';
import { apptByToken } from '../../lib/clients';

const schema = z.object({ client_code: codeSchema, manage_token: uuidSchema });

/** Acceso manual a la gestión: código de cliente + token privado deben coincidir. */
export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, schema);
  if ('error' in parsed) return parsed.error;
  if (!(await rateLimit(`manage:ip:${clientIp(ctx)}`, 600, 15))) return fail('RATE_LIMIT', 'Demasiados intentos.', 429);

  const a = await apptByToken(parsed.data.manage_token);
  if (!a || a.clients?.client_code !== parsed.data.client_code) {
    return fail('NOT_FOUND', 'Código o token incorrectos.', 404);
  }
  return json({ ok: true, url: `/cita/${a.manage_token}` });
};
