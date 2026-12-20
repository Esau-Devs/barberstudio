import { db, getSettings } from '../../../lib/supabase';
import { adminGet } from '../../../lib/admin-api';
import { json, fail } from '../../../lib/http';
import { allSlots, hhmm, isDateStr, isoDow, todayIn } from '../../../lib/time';

export const GET = adminGet(async ({ url }) => {
  const s = await getSettings();
  const date = url.searchParams.get('date') ?? todayIn(s.timezone);
  if (!isDateStr(date)) return fail('VALIDATION', 'Fecha inválida.', 422);

  const supa = db();
  await supa.rpc('release_expired_appointments');
  const { data, error } = await supa
    .from('appointments')
    .select(
      'id,time_slot,status,kind,walkin_name,price_charged,used_free_cut,reschedule_count,clients(id,first_name,last_name,phone,client_code,no_show_count,account_status,free_cuts_available),services(name,price)',
    )
    .eq('appointment_date', date)
    .in('status', ['unverified', 'confirmed', 'completed', 'no_show'])
    .order('time_slot');
  if (error) return fail('SERVER_ERROR', 'No se pudo cargar la agenda.', 500);

  const items = (data ?? []).map((a) => ({ ...a, time_slot: hhmm(a.time_slot) }));
  const done = items.filter((i) => i.status === 'completed');
  // Horarios libres (incluye los ya iniciados: el barbero puede registrar un walk-in en el bloque en curso).
  const busy = new Set(items.filter((i) => ['unverified', 'confirmed'].includes(i.status)).map((i) => i.time_slot));
  const free_slots = s.open_days.includes(isoDow(date)) ? allSlots(s).filter((t) => !busy.has(t)) : [];
  return json({
    ok: true, date, today: todayIn(s.timezone), grace_minutes: s.no_show_grace_minutes, items, free_slots,
    kpis: {
      booked: items.filter((i) => i.kind !== 'block' && ['confirmed', 'unverified'].includes(i.status)).length,
      completed: done.length,
      no_shows: items.filter((i) => i.status === 'no_show').length,
      revenue: done.reduce((n, i) => n + Number(i.price_charged ?? 0), 0),
    },
  });
});
