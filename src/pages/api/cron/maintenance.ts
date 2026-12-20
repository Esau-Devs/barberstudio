import type { APIRoute } from 'astro';
import { CRON_SECRET } from 'astro:env/server';
import { db } from '../../../lib/supabase';

/** Vercel Cron: libera reservas sin verificar, purga cuentas fantasma y (opcional) rota el QR diario. */
export const GET: APIRoute = async ({ request }) => {
  if (!CRON_SECRET || request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const supa = db();
  const released = await supa.rpc('release_expired_appointments');
  const purged = await supa.rpc('purge_unverified_clients');
  const { data: s } = await supa.from('shop_settings').select('rotate_qr_daily').eq('id', 1).single();
  let rotated = false;
  if (s?.rotate_qr_daily) rotated = !(await supa.rpc('rotate_qr_token')).error;
  return new Response(JSON.stringify({ ok: true, released: released.data, purged: purged.data, rotated }), {
    headers: { 'content-type': 'application/json' },
  });
};
