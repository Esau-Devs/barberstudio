import { z } from 'zod';
import { db } from '../../../lib/supabase';
import { adminPost } from '../../../lib/admin-api';
import { json, dbError } from '../../../lib/http';
import { uuidSchema } from '../../../lib/validation';

const schema = z.discriminatedUnion('action', [
  z.object({ id: uuidSchema, action: z.literal('set_status'), status: z.enum(['active', 'restricted', 'banned']) }),
  z.object({ id: uuidSchema, action: z.literal('adjust'), stamps: z.number().int().min(0).max(50), free_cuts: z.number().int().min(0).max(50) }),
]);

export const POST = adminPost(schema, async (b) => {
  const supa = db();
  const { error } =
    b.action === 'set_status'
      ? await supa.rpc('admin_set_status', { p_client_id: b.id, p_status: b.status })
      : await supa.rpc('admin_adjust_client', { p_client_id: b.id, p_stamps: b.stamps, p_free_cuts: b.free_cuts });
  if (error) return dbError(error)!;
  return json({ ok: true });
});
