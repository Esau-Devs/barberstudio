import type { APIRoute } from 'astro';
import { clearClientSession } from '../../lib/session';
import { json, fail, sameOrigin } from '../../lib/http';

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!sameOrigin(request)) return fail('BAD_ORIGIN', 'Origen no permitido.', 403);
  clearClientSession(cookies);
  return json({ ok: true });
};
