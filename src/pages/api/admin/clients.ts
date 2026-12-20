import { db } from '../../../lib/supabase';
import { adminGet } from '../../../lib/admin-api';
import { json, fail } from '../../../lib/http';

const COLS = 'id,first_name,last_name,email,phone,client_code,stamps_count,free_cuts_available,completed_count,no_show_count,account_status,created_at';

export const GET = adminGet(async ({ url }) => {
  // Se limpia la búsqueda para que no pueda inyectar sintaxis de filtros PostgREST.
  const q = (url.searchParams.get('q') ?? '').replace(/[^\p{L}\p{N}@.+\- ]/gu, '').trim().slice(0, 60);
  const filter = url.searchParams.get('filter');
  let query = db().from('clients').select(COLS).order('created_at', { ascending: false }).limit(60);
  if (filter === 'restricted') query = query.neq('account_status', 'active');
  if (q) {
    const like = `%${q}%`;
    query = query.or(`first_name.ilike.${like},last_name.ilike.${like},email.ilike.${like},phone.ilike.${like},client_code.ilike.${like}`);
  }
  const { data, error } = await query;
  if (error) return fail('SERVER_ERROR', 'No se pudieron cargar los clientes.', 500);
  return json({ ok: true, clients: data });
});
