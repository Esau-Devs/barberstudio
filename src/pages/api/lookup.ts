import type { APIRoute } from 'astro';
import { lookupSchema } from '../../lib/validation';
import { parseBody, fail, json, clientIp } from '../../lib/http';
import { rateLimit } from '../../lib/security';
import { clientByCodeAndEmail } from '../../lib/clients';

/** Autocompleta datos: exige código + correo, así el código solo no expone datos personales. */
export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, lookupSchema);
  if ('error' in parsed) return parsed.error;
  const { client_code, email } = parsed.data;

  if (!(await rateLimit(`lookup:ip:${clientIp(ctx)}`, 600, 15)) || !(await rateLimit(`lookup:code:${client_code}`, 3600, 10))) {
    return fail('RATE_LIMIT', 'Demasiados intentos. Espera unos minutos.', 429);
  }
  const c = await clientByCodeAndEmail(client_code, email);
  if (!c) return fail('BAD_CODE', 'Código o correo incorrectos.', 404);
  return json({
    ok: true, first_name: c.first_name, last_name: c.last_name, phone: c.phone,
    account_status: c.account_status, instant: c.completed_count >= 1,
  });
};
