import type { APIRoute } from 'astro';
import { db, getSettings } from '../../lib/supabase';
import { json, fail, clientIp } from '../../lib/http';
import { rateLimit } from '../../lib/security';
import { allSlots, hhmm, isDateStr, isoDow, slotLabel, slotProblem, todayIn, addDays } from '../../lib/time';

export const GET: APIRoute = async (ctx) => {
  if (!(await rateLimit(`avail:ip:${clientIp(ctx)}`, 60, 60))) return fail('RATE_LIMIT', 'Demasiadas consultas.', 429);
  const s = await getSettings();
  const date = ctx.url.searchParams.get('date');

  if (!date) {
    const today = todayIn(s.timezone);
    return json({
      ok: true, today, last_day: addDays(today, s.booking_horizon_days),
      open_days: s.open_days, open_time: hhmm(s.open_time), close_time: hhmm(s.close_time),
    });
  }
  if (!isDateStr(date)) return fail('VALIDATION', 'Fecha inválida.', 422);

  const supa = db();
  await supa.rpc('release_expired_appointments');
  const { data } = await supa
    .from('appointments')
    .select('time_slot')
    .eq('appointment_date', date)
    .in('status', ['confirmed', 'unverified']);
  const busy = new Set((data ?? []).map((r) => hhmm(r.time_slot)));
  const open = s.open_days.includes(isoDow(date));

  const slots = allSlots(s).map((time) => ({
    time,
    label: slotLabel(time),
    // "Ocupado" cubre reservas, bloqueos del barbero y horarios que ya pasaron.
    available: open && !busy.has(time) && slotProblem(s, date, time) === null,
  }));
  return json({ ok: true, date, open, slots });
};
