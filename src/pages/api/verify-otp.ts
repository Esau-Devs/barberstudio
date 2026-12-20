import type { APIRoute } from 'astro';
import { db } from '../../lib/supabase';
import { verifyOtpSchema } from '../../lib/validation';
import { parseBody, fail, json, dbError, clientIp } from '../../lib/http';
import { rateLimit, hashOtp } from '../../lib/security';
import { dateLabel, slotLabel, hhmm } from '../../lib/time';
import { sendConfirmationEmail, manageUrl } from '../../lib/email';

export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, verifyOtpSchema);
  if ('error' in parsed) return parsed.error;
  const { manage_token, otp } = parsed.data;

  if (!(await rateLimit(`otp:ip:${clientIp(ctx)}`, 600, 20)) || !(await rateLimit(`otp:tok:${manage_token}`, 3600, 15))) {
    return fail('RATE_LIMIT', 'Demasiados intentos. Espera unos minutos.', 429);
  }

  const supa = db();
  const { data: result, error } = await supa.rpc('verify_otp', {
    p_token: manage_token,
    p_otp_hash: hashOtp(manage_token, otp),
  });
  if (error) return dbError(error)!;

  switch (result) {
    case 'invalid':
      return fail('INVALID_OTP', 'Código incorrecto. Revísalo e inténtalo de nuevo.', 422);
    case 'expired':
      return fail('EXPIRED', 'Tu reserva expiró y el horario fue liberado. Vuelve a reservar.', 410);
    case 'locked':
      return fail('LOCKED', 'Demasiados intentos fallidos. La reserva fue cancelada; vuelve a reservar.', 429);
    case 'ok':
    case 'already_confirmed':
      break;
    default:
      return fail('NOT_FOUND', 'No encontramos esa reserva.', 404);
  }

  const { data: appt } = await supa
    .from('appointments')
    .select('appointment_date,time_slot,clients(first_name,email,client_code)')
    .eq('manage_token', manage_token)
    .single();
  const c = (appt as any)?.clients;
  if (!appt || !c) return fail('NOT_FOUND', 'No encontramos esa reserva.', 404);

  const when = `${dateLabel(appt.appointment_date)} · ${slotLabel(hhmm(appt.time_slot))}`;
  if (result === 'ok') {
    try {
      await sendConfirmationEmail({ to: c.email, name: c.first_name, when, token: manage_token, clientCode: c.client_code });
    } catch (e) {
      console.error('[email:confirm]', e);
    }
  }
  return json({ ok: true, status: 'confirmed', manage_url: manageUrl(manage_token), client_code: c.client_code, when });
};
