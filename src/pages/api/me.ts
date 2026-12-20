import type { APIRoute } from 'astro';
import { db, getSettings } from '../../lib/supabase';
import { sessionClient } from '../../lib/session';
import { json, fail } from '../../lib/http';
import { hhmm, slotStartMs, todayIn } from '../../lib/time';

/** Todo lo que necesita el inicio del cliente: perfil, próxima cita y tarjeta de sellos. */
export const GET: APIRoute = async ({ cookies }) => {
  const c = await sessionClient(cookies);
  if (!c) return fail('NO_SESSION', 'Ingresa tu número para continuar.', 401);

  const s = await getSettings();
  const today = todayIn(s.timezone);
  const supa = db();

  const { data: ap } = await supa
    .from('appointments')
    .select('appointment_date,time_slot,manage_token,reschedule_count,services(name,price)')
    .eq('client_id', c.id)
    .eq('kind', 'online')
    .eq('status', 'confirmed')
    .gte('appointment_date', today)
    .order('appointment_date')
    .order('time_slot')
    .limit(1)
    .maybeSingle();

  let appointment: Record<string, unknown> | null = null;
  if (ap) {
    const time = hhmm(ap.time_slot);
    const hoursLeft = (slotStartMs(ap.appointment_date, time, s.timezone) - Date.now()) / 3_600_000;
    const svc = ap.services as unknown as { name: string; price: number } | null;
    appointment = {
      manage_token: ap.manage_token,
      date: ap.appointment_date,
      time,
      service: svc?.name ?? 'Servicio',
      price: Number(svc?.price ?? 0),
      reschedules_left: Math.max(0, s.max_reschedules - ap.reschedule_count),
      can_change: hoursLeft >= s.min_reschedule_hours,
    };
  }

  // ¿Puede sellar hoy? Necesita un corte `completed` de hoy que aún no tenga sello.
  let canStamp = false;
  const { data: doneToday } = await supa
    .from('appointments')
    .select('id')
    .eq('client_id', c.id)
    .eq('status', 'completed')
    .eq('used_free_cut', false)
    .eq('appointment_date', today);
  if (doneToday?.length) {
    const { data: stamped } = await supa
      .from('loyalty_logs')
      .select('appointment_id')
      .eq('action', 'stamp_added')
      .in('appointment_id', doneToday.map((a) => a.id));
    canStamp = (stamped?.length ?? 0) < doneToday.length;
  }

  return json({
    ok: true,
    client: {
      first_name: c.first_name,
      last_name: c.last_name,
      phone: c.phone,
      completed_count: c.completed_count,
      account_status: c.account_status,
    },
    appointment,
    loyalty: {
      stamps_count: c.stamps_count,
      free_cuts_available: c.free_cuts_available,
      stamps_per_card: s.stamps_per_card,
      can_stamp_today: canStamp,
    },
    settings: { min_reschedule_hours: s.min_reschedule_hours, max_reschedules: s.max_reschedules },
  });
};
