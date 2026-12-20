import { z } from 'zod';
import QRCode from 'qrcode';
import { SITE_URL } from 'astro:env/server';
import { db } from '../../../lib/supabase';
import { adminGet, adminPost } from '../../../lib/admin-api';
import { json, dbError, fail } from '../../../lib/http';

async function payload(token: string, rotatedAt?: string) {
  const url = `${SITE_URL.replace(/\/$/, '')}/fidelidad?t=${token}`;
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#05080F', light: '#FFFFFF' } });
  return { ok: true, url, svg, rotated_at: rotatedAt };
}

export const GET = adminGet(async () => {
  const { data, error } = await db().from('shop_settings').select('active_qr_token,qr_rotated_at,rotate_qr_daily').eq('id', 1).single();
  if (error || !data) return fail('SERVER_ERROR', 'No se pudo leer el QR.', 500);
  return json({ ...(await payload(data.active_qr_token, data.qr_rotated_at)), rotate_daily: data.rotate_qr_daily });
});

/** Regenera el QR del mostrador (invalida el anterior) o activa/desactiva la rotación diaria. */
export const POST = adminPost(
  z.object({ action: z.enum(['rotate', 'daily_on', 'daily_off']) }),
  async ({ action }) => {
    const supa = db();
    if (action === 'rotate') {
      const { data, error } = await supa.rpc('rotate_qr_token');
      if (error) return dbError(error)!;
      return json(await payload(data as string, new Date().toISOString()));
    }
    const { error } = await supa.from('shop_settings').update({ rotate_qr_daily: action === 'daily_on' }).eq('id', 1);
    if (error) return dbError(error)!;
    return json({ ok: true });
  },
);
