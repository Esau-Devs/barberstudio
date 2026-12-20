import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } from 'astro:env/server';

const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } } as const;

let _admin: SupabaseClient | undefined;

/**
 * Cliente con SERVICE_ROLE: salta RLS. Solo se importa desde código de servidor
 * (endpoints / páginas SSR). Jamás debe llegar al bundle del navegador.
 */
export function db(): SupabaseClient {
  return (_admin ??= createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, opts));
}

/** Cliente anónimo, solo para Supabase Auth (login / verificación de JWT del admin). */
export function authClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, opts);
}

export type Settings = {
  timezone: string;
  open_time: string;
  close_time: string;
  open_days: number[];
  booking_horizon_days: number;
  min_reschedule_hours: number;
  max_reschedules: number;
  max_active_bookings: number;
  otp_ttl_minutes: number;
  stamps_per_card: number;
  no_show_grace_minutes: number;
};

/** Ajustes públicos del local. Nunca selecciona active_qr_token. */
export async function getSettings(): Promise<Settings> {
  const { data, error } = await db()
    .from('shop_settings')
    .select(
      'timezone,open_time,close_time,open_days,booking_horizon_days,min_reschedule_hours,max_reschedules,max_active_bookings,otp_ttl_minutes,stamps_per_card,no_show_grace_minutes',
    )
    .eq('id', 1)
    .single();
  if (error || !data) throw new Error('No se pudo leer shop_settings');
  return data as Settings;
}
