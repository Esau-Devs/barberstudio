import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AstroCookies } from 'astro';
import { SUPABASE_SERVICE_ROLE_KEY } from 'astro:env/server';
import { db } from './supabase';
import { CLIENT_COLS, type ClientRow } from './clients';
import { uuidSchema } from './validation';

const COOKIE = 'ub_session';
const MAX_AGE = 60 * 60 * 24 * 365; // 1 año en este dispositivo

const sign = (payload: string) =>
  createHmac('sha256', `ub-session:${SUPABASE_SERVICE_ROLE_KEY}`).update(payload).digest('base64url');

/** Guarda la sesión del cliente (cookie httpOnly firmada con HMAC). */
export function setClientSession(cookies: AstroCookies, clientId: string) {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const payload = `${clientId}.${exp}`;
  cookies.set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: import.meta.env.PROD,
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE,
  });
}

export function clearClientSession(cookies: AstroCookies) {
  cookies.delete(COOKIE, { path: '/' });
}

/** Devuelve el cliente de la sesión actual o null. */
export async function sessionClient(cookies: AstroCookies): Promise<ClientRow | null> {
  const value = cookies.get(COOKIE)?.value;
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [id, exp, sig] = parts as [string, string, string];
  const good = Buffer.from(sign(`${id}.${exp}`));
  const given = Buffer.from(sig);
  if (good.length !== given.length || !timingSafeEqual(good, given)) return null;
  if (Number(exp) < Date.now() / 1000 || !uuidSchema.safeParse(id).success) return null;
  const { data } = await db().from('clients').select(CLIENT_COLS).eq('id', id).maybeSingle();
  return (data as ClientRow | null) ?? null;
}
