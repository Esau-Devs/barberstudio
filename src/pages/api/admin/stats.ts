import { db } from '../../../lib/supabase';
import { adminGet } from '../../../lib/admin-api';
import { json, fail } from '../../../lib/http';

export const GET = adminGet(async ({ url }) => {
  const months = Math.min(12, Math.max(2, Number(url.searchParams.get('months') ?? 6) || 6));
  const { data, error } = await db().rpc('admin_monthly_stats', { p_months: months });
  if (error) return fail('SERVER_ERROR', 'No se pudieron cargar las métricas.', 500);
  return json({ ok: true, months: data });
});
