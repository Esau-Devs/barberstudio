import type { APIRoute } from 'astro';
import { db, getSettings } from '../../lib/supabase';
import { rescheduleSchema } from '../../lib/validation';
import { parseBody, fail, json, dbError, clientIp } from '../../lib/http';
import { rateLimit } from '../../lib/security';
import { slotProblem, dateLabel, slotLabel, hhmm } from '../../lib/time';
import { apptByToken } from '../../lib/clients';
import { sendChangeEmail } from '../../lib/email';

export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, rescheduleSchema);
  if ('error' in parsed) return parsed.error;
  const { manage_token, client_code, date, time } = parsed.data;

  if (!(await rateLimit(`resched:ip:${clientIp(ctx)}`, 600, 20)) || !(await rateLimit(`resched:tok:${manage_token}`, 3600, 10))) {
    return fail('RATE_LIMIT', 'Demasiados intentos. Espera unos minutos.', 429);
  }

  const current = await apptByToken(manage_token);
  if (!current) return fail('NOT_FOUND', 'No encontramos esa cita.', 404);
  if (client_code && current.clients?.client_code !== client_code) return fail('NOT_FOUND', 'No encontramos esa cita.', 404);

  const problem = slotProblem(await getSettings(), date, time);
  if (problem) return fail('SLOT_INVALID', problem, 422);

  // La regla de 2 h, el límite de reagendas y el zero-overbooking se aplican dentro de Postgres.
  const supa = db();
  await supa.rpc('release_expired_appointments');
  const { data, error } = await supa.rpc('reschedule_by_token', { p_token: manage_token, p_date: date, p_slot: time });
  if (error) return dbError(error)!;

  const s = await getSettings();
  const when = `${dateLabel(date)} · ${slotLabel(time)}`;
  if (current.clients) {
    try {
      await sendChangeEmail({ to: current.clients.email, name: current.clients.first_name, text: `tu cita fue reagendada para el ${when}.`, token: manage_token });
    } catch (e) {
      console.error('[email:reschedule]', e);
    }
  }
  return json({
    ok: true, when, date, time: hhmm(data.time_slot),
    reschedule_count: data.reschedule_count,
    reschedules_left: Math.max(0, s.max_reschedules - data.reschedule_count),
  });
};
