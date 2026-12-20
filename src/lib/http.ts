import type { APIContext } from 'astro';
import type { ZodType } from 'zod';

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

export const fail = (code: string, message: string, status = 400) => json({ ok: false, code, message }, status);

/** Protección CSRF para endpoints JSON: el Origin debe coincidir con el host. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export function clientIp(ctx: Pick<APIContext, 'clientAddress' | 'request'>): string {
  try {
    if (ctx.clientAddress) return ctx.clientAddress;
  } catch {
    /* sin adapter de IP */
  }
  return ctx.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

/** Lee y valida un cuerpo JSON (máx. 8 KB). Devuelve datos o una Response de error. */
export async function parseBody<T>(request: Request, schema: ZodType<T>): Promise<{ data: T } | { error: Response }> {
  if (!sameOrigin(request)) return { error: fail('BAD_ORIGIN', 'Origen no permitido.', 403) };
  const type = request.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return { error: fail('BAD_CONTENT_TYPE', 'Se esperaba JSON.', 415) };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { error: fail('BAD_BODY', 'Cuerpo inválido.') };
  }
  if (text.length > 8192) return { error: fail('TOO_LARGE', 'Solicitud demasiado grande.', 413) };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: fail('BAD_JSON', 'JSON inválido.') };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? 'Datos inválidos.';
    return { error: fail('VALIDATION', msg, 422) };
  }
  return { data: parsed.data };
}

/** Traduce los errores personalizados de Postgres (SQLSTATE BRxxx) a respuestas HTTP. */
const DB_ERRORS: Record<string, [number, string, string]> = {
  BR001: [409, 'MAX_ACTIVE_BOOKINGS', 'Ya tienes una cita activa. Cancélala o espera a que se complete para reservar otra.'],
  BR002: [422, 'SLOT_IN_PAST', 'Ese horario ya pasó.'],
  BR003: [422, 'SHOP_CLOSED', 'El local está cerrado en ese horario.'],
  BR004: [422, 'BEYOND_HORIZON', 'Todavía no se puede reservar tan adelante.'],
  BR005: [403, 'TOO_LATE', 'Solo puedes reagendar o cancelar con al menos 2 horas de anticipación. Contacta al local.'],
  BR006: [403, 'RESCHEDULE_LIMIT', 'Alcanzaste el límite de reagendaciones online. Contacta al local.'],
  BR007: [404, 'NOT_FOUND', 'No encontramos esa cita.'],
  BR008: [409, 'BAD_STATE', 'La cita no está en un estado que permita esa acción.'],
  BR009: [422, 'SAME_SLOT', 'Elige un horario distinto al actual.'],
  BR010: [403, 'QR_INVALID', 'Código QR inválido o vencido. Escanea el QR actual del mostrador.'],
  BR011: [409, 'NO_COMPLETED_TODAY', 'Aún no tienes un corte completado hoy. Pide al barbero que lo registre.'],
  BR012: [409, 'ALREADY_STAMPED', 'Ya recibiste el sello de tu corte de hoy.'],
  BR013: [403, 'CLIENT_RESTRICTED', 'Tu cuenta tiene la reserva online restringida. Contacta al local o realiza un anticipo.'],
  BR016: [409, 'TOO_EARLY', 'Aún no pasa el tiempo de tolerancia para marcar la ausencia.'],
  BR017: [409, 'NO_FREE_CUT', 'El cliente no tiene cortes gratis disponibles.'],
};

export function dbError(err: { code?: string; message?: string; details?: string } | null | undefined): Response | null {
  if (!err) return null;
  const mapped = err.code ? DB_ERRORS[err.code] : undefined;
  if (mapped) return fail(mapped[1], mapped[2], mapped[0]);
  if (err.code === '23505' && /appointments_slot_unique|appointments_slot/.test(`${err.message} ${err.details}`)) {
    return fail('SLOT_TAKEN', 'Ese horario acaba de ser tomado. Elige otro.', 409);
  }
  console.error('[db]', err.code, err.message);
  return fail('SERVER_ERROR', 'Ocurrió un error. Inténtalo de nuevo.', 500);
}
