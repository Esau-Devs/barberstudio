import { createHash, randomInt } from 'node:crypto';
import { TURNSTILE_SECRET_KEY } from 'astro:env/server';
import { db } from './supabase';

/** Valida el token de Cloudflare Turnstile en el servidor. */
export async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  try {
    const body = new URLSearchParams({ secret: TURNSTILE_SECRET_KEY, response: token });
    if (ip && ip !== 'unknown') body.set('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(6000),
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch (e) {
    console.error('[turnstile]', e);
    return false;
  }
}

/**
 * Rate limit por ventana fija, almacenado en Postgres (atómico y compartido entre
 * instancias serverless). Falla cerrado: si no se puede comprobar, se rechaza.
 */
export async function rateLimit(key: string, windowSeconds: number, max: number): Promise<boolean> {
  const { data, error } = await db().rpc('rate_limit_hit', {
    p_key: key,
    p_window_seconds: windowSeconds,
    p_max: max,
  });
  if (error) {
    console.error('[ratelimit]', error.message);
    return false;
  }
  return data === true;
}

export const newOtp = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** El PIN nunca se guarda en claro: sha256(manage_token:pin). */
export const hashOtp = (manageToken: string, otp: string): string =>
  createHash('sha256').update(`${manageToken}:${otp}`).digest('hex');
