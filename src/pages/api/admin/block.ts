import { z } from 'zod';
import { db, getSettings } from '../../../lib/supabase';
import { adminPost } from '../../../lib/admin-api';
import { json, fail, dbError } from '../../../lib/http';
import { dateSchema, slotSchema } from '../../../lib/validation';
import { allSlots, isDateStr } from '../../../lib/time';

const schema = z.object({ date: dateSchema, time: slotSchema.optional(), all_day: z.boolean().optional() });

/** Bloquea un horario (o el día entero). Usa el mismo índice único: no pisa citas existentes. */
export const POST = adminPost(schema, async ({ date, time, all_day }) => {
  if (!isDateStr(date)) return fail('VALIDATION', 'Fecha inválida.', 422);
  const s = await getSettings();
  const slots = all_day ? allSlots(s) : time ? [time] : [];
  if (!slots.length) return fail('VALIDATION', 'Indica una hora o "todo el día".', 422);

  const supa = db();
  await supa.rpc('release_expired_appointments');
  let blocked = 0, skipped = 0;
  for (const slot of slots) {
    const { error } = await supa
      .from('appointments')
      .insert({ appointment_date: date, time_slot: slot, kind: 'block', status: 'confirmed' });
    if (!error) blocked++;
    else if (error.code === '23505') skipped++; // ya ocupado: no se toca la cita de nadie
    else if (error.code === 'BR003') skipped++;
    else return dbError(error)!;
  }
  if (!blocked && !all_day) return fail('SLOT_TAKEN', 'Ese horario ya está ocupado.', 409);
  return json({ ok: true, blocked, skipped });
});
