import { z } from 'zod';
import { db } from '../../../lib/supabase';
import { adminPost } from '../../../lib/admin-api';
import { json, dbError } from '../../../lib/http';
import { uuidSchema } from '../../../lib/validation';

const schema = z.object({
  id: uuidSchema,
  action: z.enum(['complete', 'no_show', 'cancel']),
  use_free_cut: z.boolean().optional(),
});

/** Completar / No-Show (con penalización automática en BD) / Cancelar o desbloquear. */
export const POST = adminPost(schema, async ({ id, action, use_free_cut }) => {
  const supa = db();
  if (action === 'complete') {
    const { error } = await supa.rpc('admin_complete', { p_id: id, p_use_free_cut: !!use_free_cut });
    if (error) return dbError(error)!;
  } else if (action === 'no_show') {
    const { error } = await supa.rpc('admin_no_show', { p_id: id });
    if (error) return dbError(error)!;
  } else {
    const { data, error } = await supa
      .from('appointments').update({ status: 'cancelled' }).eq('id', id).in('status', ['unverified', 'confirmed']).select('id');
    if (error) return dbError(error)!;
    if (!data?.length) return json({ ok: false, code: 'BAD_STATE', message: 'La cita ya no está activa.' }, 409);
  }
  return json({ ok: true });
});
