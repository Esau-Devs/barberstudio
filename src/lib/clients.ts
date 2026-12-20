import { db } from './supabase';

export const CLIENT_COLS =
  'id,first_name,last_name,email,phone,client_code,completed_count,account_status,stamps_count,free_cuts_available';

export type ClientRow = {
  id: string; first_name: string; last_name: string; email: string; phone: string; client_code: string;
  completed_count: number; account_status: 'active' | 'restricted' | 'banned';
  stamps_count: number; free_cuts_available: number;
};

/** Identifica a un cliente con código + correo (doble factor "ligero"). */
export async function clientByCodeAndEmail(code: string, email: string): Promise<ClientRow | null> {
  const { data } = await db().from('clients').select(CLIENT_COLS).eq('client_code', code).maybeSingle();
  if (!data || data.email !== email) return null;
  return data as ClientRow;
}

export const maskEmail = (e: string) => e.replace(/^(.).*(@.*)$/, '$1•••$2');

export type ApptWithClient = {
  id: string; status: string; kind: string; appointment_date: string; time_slot: string;
  reschedule_count: number; expires_at: string | null; manage_token: string;
  clients: { first_name: string; email: string; client_code: string } | null;
  services: { name: string; price: number } | null;
};

export async function apptByToken(token: string): Promise<ApptWithClient | null> {
  const { data } = await db()
    .from('appointments')
    .select(
      'id,status,kind,appointment_date,time_slot,reschedule_count,expires_at,manage_token,clients(first_name,email,client_code),services(name,price)',
    )
    .eq('manage_token', token)
    .maybeSingle();
  return (data as unknown as ApptWithClient) ?? null;
}
