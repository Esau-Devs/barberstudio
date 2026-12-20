import type { APIRoute } from 'astro';
import { db, getSettings } from '../../lib/supabase';
import { lookupSchema } from '../../lib/validation';
import { parseBody, fail, json, clientIp } from '../../lib/http';
import { rateLimit } from '../../lib/security';
import { clientByCodeAndEmail } from '../../lib/clients';
import { todayIn } from '../../lib/time';

/** Estado de la tarjeta de fidelidad (código + correo). */
export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, lookupSchema);
  if ('error' in parsed) return parsed.error;
  const { client_code, email } = parsed.data;

  if (!(await rateLimit(`loyalty:ip:${clientIp(ctx)}`, 600, 30)) || !(await rateLimit(`loyalty:code:${client_code}`, 3600, 30))) {
    return fail('RATE_LIMIT', 'Demasiados intentos.', 429);
  }
  const c = await clientByCodeAndEmail(client_code, email);
  if (!c) return fail('BAD_CODE', 'Código o correo incorrectos.', 404);

  const s = await getSettings();
  const supa = db();
  const { data: today } = await supa
    .from('appointments')
    .select('id')
    .eq('client_id', c.id).eq('status', 'completed').eq('used_free_cut', false)
    .eq('appointment_date', todayIn(s.timezone));
  let canStamp = false;
  if (today?.length) {
    const { data: stamped } = await supa
      .from('loyalty_logs').select('appointment_id').eq('action', 'stamp_added').in('appointment_id', today.map((a) => a.id));
    canStamp = (stamped?.length ?? 0) < today.length;
  }
  return json({
    ok: true, first_name: c.first_name, stamps_count: c.stamps_count, free_cuts_available: c.free_cuts_available,
    stamps_per_card: s.stamps_per_card, can_stamp_today: canStamp,
  });
};
