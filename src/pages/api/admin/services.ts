import { z } from 'zod';
import { db } from '../../../lib/supabase';
import { adminGet, adminPost } from '../../../lib/admin-api';
import { json, fail, dbError } from '../../../lib/http';
import { uuidSchema } from '../../../lib/validation';

export const GET = adminGet(async () => {
  const { data, error } = await db().from('services').select('id,name,price,duration_minutes,active').order('name');
  if (error) return fail('SERVER_ERROR', 'No se pudieron cargar los servicios.', 500);
  return json({ ok: true, services: data });
});

const schema = z.object({
  id: uuidSchema.optional(),
  name: z.string().trim().min(1).max(60),
  price: z.number().min(0).max(10000),
  duration_minutes: z.number().int().min(5).max(30).default(30), // 1 servicio = 1 bloque de 30 min
  active: z.boolean(),
});

export const POST = adminPost(schema, async ({ id, ...row }) => {
  const q = id ? db().from('services').update(row).eq('id', id) : db().from('services').insert(row);
  const { error } = await q;
  if (error) return dbError(error)!;
  return json({ ok: true });
});
