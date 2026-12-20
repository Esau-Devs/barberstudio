import { z } from 'zod';
import { db } from '../../../lib/supabase';
import { adminPost } from '../../../lib/admin-api';
import { json, fail, dbError } from '../../../lib/http';
import { codeSchema, dateSchema, slotSchema, uuidSchema } from '../../../lib/validation';

const schema = z.object({
  date: dateSchema, time: slotSchema, service_id: uuidSchema,
  client_code: codeSchema.optional(), name: z.string().trim().min(1).max(60).optional(),
});

/** Cita walk-in: confirmada de inmediato (el cliente está presente). Con client_code acumula historial y sellos. */
export const POST = adminPost(schema, async (b) => {
  const supa = db();
  let clientId: string | null = null;
  if (b.client_code) {
    const { data } = await supa.from('clients').select('id,account_status').eq('client_code', b.client_code).maybeSingle();
    if (!data) return fail('NOT_FOUND', 'Código de cliente no encontrado.', 404);
    clientId = data.id;
  } else if (!b.name) {
    return fail('VALIDATION', 'Indica el nombre o el código del cliente.', 422);
  }
  await supa.rpc('release_expired_appointments');
  const { error } = await supa.from('appointments').insert({
    client_id: clientId, service_id: b.service_id, appointment_date: b.date, time_slot: b.time,
    kind: 'walkin', status: 'confirmed', walkin_name: b.name ?? null,
  });
  if (error) return dbError(error)!;
  return json({ ok: true });
});
