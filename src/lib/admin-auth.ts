import type { AstroCookies } from 'astro';
import { authClient, db } from './supabase';

const ACCESS = 'sb-access';
const REFRESH = 'sb-refresh';

export type Admin = { id: string; email: string };

const cookieOpts = (maxAge: number) => ({
  httpOnly: true,
  secure: import.meta.env.PROD,
  sameSite: 'strict' as const,
  path: '/',
  maxAge,
});

export function setSession(cookies: AstroCookies, s: { access_token: string; refresh_token: string; expires_in?: number }) {
  cookies.set(ACCESS, s.access_token, cookieOpts(s.expires_in ?? 3600));
  cookies.set(REFRESH, s.refresh_token, cookieOpts(60 * 60 * 24 * 7));
}

export function clearSession(cookies: AstroCookies) {
  cookies.delete(ACCESS, { path: '/' });
  cookies.delete(REFRESH, { path: '/' });
}

async function isAdmin(userId: string): Promise<boolean> {
  const { data } = await db().from('admin_users').select('user_id').eq('user_id', userId).maybeSingle();
  return !!data;
}

/** Valida la sesión contra Supabase Auth (no solo decodifica el JWT) y exige estar en admin_users. */
export async function getAdmin(cookies: AstroCookies): Promise<Admin | null> {
  const auth = authClient();
  const access = cookies.get(ACCESS)?.value;

  if (access) {
    const { data } = await auth.auth.getUser(access);
    if (data.user?.email && (await isAdmin(data.user.id))) return { id: data.user.id, email: data.user.email };
  }

  const refresh = cookies.get(REFRESH)?.value;
  if (refresh) {
    const { data, error } = await auth.auth.refreshSession({ refresh_token: refresh });
    if (!error && data.session && data.user?.email && (await isAdmin(data.user.id))) {
      setSession(cookies, data.session);
      return { id: data.user.id, email: data.user.email };
    }
  }
  clearSession(cookies);
  return null;
}
