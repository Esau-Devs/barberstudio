import { z } from 'zod';

const nameRe = /^[\p{L}][\p{L}\p{M}' .-]{0,59}$/u;

export function normalizePhone(raw: string): string {
  const cleaned = raw.replace(/[^\d+]/g, '');
  if (/^\d{8}$/.test(cleaned)) return '+503' + cleaned;          // número local salvadoreño
  if (/^503\d{8}$/.test(cleaned)) return '+' + cleaned;
  return cleaned;
}

export const phoneSchema = z
  .string()
  .max(25)
  .transform(normalizePhone)
  .refine((p) => /^\+?\d{7,15}$/.test(p), 'Teléfono inválido');

export const emailSchema = z
  .string()
  .trim()
  .max(120)
  .transform((e) => e.toLowerCase())
  .pipe(z.email('Correo inválido'));

export const nameSchema = z.string().trim().regex(nameRe, 'Nombre inválido');
export const codeSchema = z
  .string()
  .trim()
  .transform((c) => c.toUpperCase())
  .pipe(z.string().regex(/^BRB-[A-Z2-9]{4}$/, 'Código inválido'));

export const uuidSchema = z.uuid();
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const slotSchema = z.string().regex(/^([01]\d|2[0-3]):(00|30)$/);

export const bookSchema = z.object({
  first_name: nameSchema.optional(),
  last_name: nameSchema.optional(),
  email: emailSchema,
  phone: phoneSchema.optional(),
  client_code: codeSchema.optional(),
  service_id: uuidSchema,
  date: dateSchema,
  time: slotSchema,
  turnstile_token: z.string().min(1).max(4096),
  website: z.string().max(0).optional(), // honeypot: debe ir vacío
});

export const verifyOtpSchema = z.object({
  manage_token: uuidSchema,
  otp: z.string().regex(/^\d{6}$/),
});

export const rescheduleSchema = z.object({
  manage_token: uuidSchema,
  client_code: codeSchema.optional(),
  date: dateSchema,
  time: slotSchema,
});

export const cancelSchema = z.object({ manage_token: uuidSchema, client_code: codeSchema.optional() });
export const lookupSchema = z.object({ client_code: codeSchema, email: emailSchema });
