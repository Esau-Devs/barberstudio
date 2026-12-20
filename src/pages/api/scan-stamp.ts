import type { APIRoute } from 'astro';
import { z } from 'zod';
import { db } from '../../lib/supabase';
import { parseBody, fail, json, dbError, clientIp } from '../../lib/http';
import { rateLimit } from '../../lib/security';
import { sessionClient } from '../../lib/session';

const schema = z.object({ qr: z.string().min(8).max(300) });

/** Acepta el token suelto o la URL completa del QR (…?t=TOKEN). */
function extractToken(raw: string): string {
  try {
    const t = new URL(raw).searchParams.get('t');
    if (t) return t;
  } catch {
    /* no era una URL */
  }
  return raw.trim();
}

export const POST: APIRoute = async (ctx) => {
  const parsed = await parseBody(ctx.request, schema);
  if ('error' in parsed) return parsed.error;

  const c = await sessionClient(ctx.cookies);
  if (!c) return fail('NO_SESSION', 'Ingresa tu número para continuar.', 401);
  if (c.account_status === 'banned') return fail('CLIENT_RESTRICTED', 'Cuenta no habilitada para sellos.', 403);

  if (!(await rateLimit(`scan:ip:${clientIp(ctx)}`, 600, 15)) || !(await rateLimit(`scan:client:${c.id}`, 3600, 15))) {
    return fail('RATE_LIMIT', 'Demasiados intentos.', 429);
  }

  // El QR debe ser el vigente Y el cliente debe tener un corte `completed` hoy: ambas reglas viven en scan_stamp().
  const { data, error } = await db().rpc('scan_stamp', { p_client_id: c.id, p_qr: extractToken(parsed.data.qr) });
  if (error) {
    if (error.code === '23505') return fail('ALREADY_STAMPED', 'Ya recibiste el sello de tu corte de hoy.', 409);
    return dbError(error)!;
  }
  return json({ ok: true, ...(data as object) });
};
