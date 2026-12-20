import { defineMiddleware } from 'astro:middleware';
import { getAdmin } from './lib/admin-auth';

const PUBLIC_ADMIN = new Set(['/admin/login', '/api/admin/login', '/api/admin/logout']);

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://challenges.cloudflare.com",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const onRequest = defineMiddleware(async (ctx, next) => {
  const path = ctx.url.pathname;
  const isAdminArea = path.startsWith('/admin') || path.startsWith('/api/admin');

  if (isAdminArea && !PUBLIC_ADMIN.has(path)) {
    const admin = await getAdmin(ctx.cookies);
    if (!admin) {
      if (path.startsWith('/api/')) {
        return new Response(JSON.stringify({ ok: false, code: 'UNAUTHORIZED', message: 'Sesión requerida.' }), {
          status: 401,
          headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        });
      }
      return ctx.redirect('/admin/login');
    }
    ctx.locals.admin = admin;
  }

  const res = await next();
  const h = new Headers(res.headers);
  h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'same-origin'); // el enlace /cita/<token> no debe filtrarse por Referer
  h.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  h.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  if (isAdminArea || path.startsWith('/cita') || path.startsWith('/api/')) h.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
});
