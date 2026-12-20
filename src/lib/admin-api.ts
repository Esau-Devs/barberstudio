import type { APIContext, APIRoute } from 'astro';
import type { ZodType } from 'zod';
import { fail, parseBody, sameOrigin } from './http';

/** GET de admin: exige sesión (el middleware ya la valida; aquí se re-comprueba como defensa en profundidad). */
export const adminGet =
  (fn: (ctx: APIContext) => Promise<Response>): APIRoute =>
  async (ctx) => {
    if (!ctx.locals.admin) return fail('UNAUTHORIZED', 'Sesión requerida.', 401);
    return fn(ctx);
  };

/** POST de admin: sesión + same-origin + cuerpo validado con zod. */
export const adminPost =
  <T>(schema: ZodType<T>, fn: (data: T, ctx: APIContext) => Promise<Response>): APIRoute =>
  async (ctx) => {
    if (!ctx.locals.admin) return fail('UNAUTHORIZED', 'Sesión requerida.', 401);
    if (!sameOrigin(ctx.request)) return fail('BAD_ORIGIN', 'Origen no permitido.', 403);
    const parsed = await parseBody(ctx.request, schema);
    if ('error' in parsed) return parsed.error;
    return fn(parsed.data, ctx);
  };
