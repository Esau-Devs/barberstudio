import type { APIRoute } from 'astro';
import { clearSession } from '../../../lib/admin-auth';
import { json, fail, sameOrigin } from '../../../lib/http';

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!sameOrigin(request)) return fail('BAD_ORIGIN', 'Origen no permitido.', 403);
  clearSession(cookies);
  return json({ ok: true });
};
