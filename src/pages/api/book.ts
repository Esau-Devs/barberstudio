import type { APIRoute } from 'astro';
import { z } from 'zod';
import { db, getSettings } from '../../lib/supabase';
import { dateSchema, slotSchema, uuidSchema } from '../../lib/validation';
import { parseBody, fail, json, dbError, clientIp } from '../../lib/http';
import { rateLimit } from '../../lib/security';
import { slotProblem, todayIn, dateLabel, slotLabel } from '../../lib/time';
import { sendConfirmationEmail, manageUrl } from '../../lib/email';
import { sessionClient } from '../../lib/session';

const schema = z.object({ service_id: uuidSchema, date: dateSchema, time: slotSchema });

/** Reserva para el cliente identificado por su teléfono (sesión). La cita se confirma al instante. */
export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, schema);
  if ('error' in parsed) return parsed.error;
  const b = parsed.data;

  const client = await sessionClient(ctx.cookies);
  if (!client) return fail('NO_SESSION', 'Ingresa tu número para continuar.', 401);

  if (!(await rateLimit(`book:ip:${clientIp(ctx)}`, 600, 15)) || !(await rateLimit(`book:client:${client.id}`, 3600, 10))) {
    return fail('RATE_LIMIT', 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', 429);
  }

  if (client.account_status !== 'active') {
    const msg =
      client.account_status === 'banned'
        ? 'No es posible reservar online con esta cuenta. Contacta al local.'
        : 'Tu reserva online está restringida por ausencias previas. Contacta al local o realiza un anticipo para agendar.';
    return fail('CLIENT_RESTRICTED', msg, 403);
  }

  const supa = db();
  await supa.rpc('release_expired_appointments');

  const settings = await getSettings();
  const problem = slotProblem(settings, b.date, b.time);
  if (problem) return fail('SLOT_INVALID', problem, 422);

  const { data: service } = await supa.from('services').select('id,name').eq('id', b.service_id).eq('active', true).maybeSingle();
  if (!service) return fail('SERVICE', 'Ese servicio no está disponible.', 422);

  // Cita única activa por cliente.
  const { data: active } = await supa
    .from('appointments')
    .select('id')
    .eq('client_id', client.id)
    .eq('status', 'confirmed')
    .eq('kind', 'online')
    .gte('appointment_date', todayIn(settings.timezone));
  if ((active?.length ?? 0) >= settings.max_active_bookings) {
    return fail('MAX_ACTIVE_BOOKINGS', 'Ya tienes una cita activa. Cancélala o espera a que se complete para reservar otra.', 409);
  }

  const token = crypto.randomUUID();
  const { error } = await supa.from('appointments').insert({
    client_id: client.id,
    service_id: service.id,
    appointment_date: b.date,
    time_slot: b.time,
    kind: 'online',
    status: 'confirmed',
    manage_token: token,
  });
  if (error) return dbError(error)!;

  const when = `${dateLabel(b.date)} · ${slotLabel(b.time)}`;
  sendConfirmationEmail({ to: client.email, name: client.first_name, when, token, clientCode: client.phone }).catch((e) =>
    console.error('[email:confirm]', e),
  );
  return json({ ok: true, manage_token: token, manage_url: manageUrl(token), when });
};
