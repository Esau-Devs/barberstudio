# Barbería · Sistema de citas (Astro + Supabase)

Astro (`output: 'server'` + `@astrojs/vercel`) · Tailwind v4 · Supabase (Postgres + RLS + Auth) · Cloudflare Turnstile · Resend · Chart.js · html5-qrcode.

## 1. Comandos

```bash
pnpm install
cp .env.example .env        # completa las claves (ver abajo)
pnpm dev                    # http://localhost:4321
pnpm check                  # tipos (usa TypeScript 6; astro check aún no soporta TS 7)
pnpm build                  # genera la salida para Vercel
```

Comandos con los que se creó el proyecto:

```bash
pnpm add astro @astrojs/vercel @supabase/supabase-js zod resend chart.js html5-qrcode qrcode
pnpm add -D tailwindcss @tailwindcss/vite typescript@6 @astrojs/check @types/qrcode
```

## 2. Supabase

1. Crea un proyecto y ejecuta **`supabase/schema.sql`** completo en *SQL Editor*.
2. *Authentication → Users → Add user* (correo + contraseña del barbero). Desactiva el registro público en *Providers → Email → Allow new users to sign up*.
3. Autoriza ese usuario como admin:
   ```sql
   insert into public.admin_users (user_id)
   select id from auth.users where email = 'admin@tu-barberia.com';
   ```
4. Copia `URL`, `anon key` y `service_role key` (*Settings → API*) al `.env`. La `service_role` **solo** vive en el servidor.

## 3. Otros servicios

- **Turnstile**: crea un widget tipo *Invisible* y pon site key / secret en `.env` (en `.env.example` hay claves de prueba).
- **Resend**: verifica tu dominio y define `FROM_EMAIL`.
- **Vercel**: sube el repo, define las mismas variables de entorno y `SITE_URL` (dominio final). `vercel.json` programa `/api/cron/maintenance` a diario (libera reservas vencidas, purga cuentas fantasma, rota el QR si activaste la rotación). Define `CRON_SECRET`.

## 4. Dónde vive cada regla

| Regla | Dónde se aplica |
|---|---|
| Zero overbooking | Índice único parcial `appointments_slot_unique (fecha, hora) WHERE status IN ('confirmed','unverified')` |
| 1 cita activa por cliente | API (pre-chequeo friendly) + trigger con advisory lock (`BR001`) |
| OTP 15 min, 5 intentos | `verify_otp()`; el PIN se guarda **hasheado** (sha256 con el token) |
| Liberar `unverified` vencidas | `release_expired_appointments()` en cada reserva/consulta + cron |
| Reagendar/cancelar ≥ 2 h, máx. 2 reagendas | `reschedule_by_token()` / `cancel_by_token()` (dentro de la transacción) |
| No-show (1.º: advertencia −1 sello; 2.º: `restricted`) | `admin_no_show()` (respeta 15 min de tolerancia) |
| Sello solo con corte `completed` hoy + QR vigente, 1 por cita | `scan_stamp()` + índice único `loyalty_one_stamp_per_appt` |
| Rate limit | `rate_limit_hit()` en Postgres (válido en serverless) |
| RLS | Activo en todas las tablas, políticas `deny` para `anon`/`authenticated`; funciones solo `service_role` |

Endpoints: `/api/book`, `/api/verify-otp`, `/api/availability`, `/api/lookup`, `/api/recover-code`, `/api/manage-lookup`, `/api/reschedule`, `/api/cancel`, `/api/loyalty`, `/api/scan-stamp`, `/api/cron/maintenance`, `/api/admin/{login,logout,agenda,action,block,walkin,stats,clients,client-action,qr,services}`.

Páginas: `/` (reserva), `/cita/[token]`, `/fidelidad`, `/admin/login`, `/admin`.

## 5. Decisiones de seguridad que conviene conocer

- **Código `BRB-XXXX` + correo**: el código solo tiene ~1 M de combinaciones, así que para reservar sin OTP, autocompletar datos o sellar se exige **código + correo registrado** (y rate limit). Sin el correo, nadie puede suplantar a un cliente.
- **Cliente "validado"** = `completed_count >= 1` (ya asistió). Los demás siempre pasan por OTP aunque el correo ya exista.
- **Cuentas fantasma**: el cliente nuevo se crea al reservar; si nunca confirma ni asiste, el cron lo elimina a los 2 días.
- **Griefing residual**: alguien podría reservar con el correo de otra persona y bloquearle nuevas reservas hasta 15 min (la cita sin verificar cuenta como activa). Está acotado por Turnstile y 6 intentos/hora por correo.
- **Un servicio = un bloque de 30 min** (el modelo de calendario es de bloques fijos).
- Cabeceras de seguridad (CSP, HSTS, `Referrer-Policy`, etc.) en `src/middleware.ts`; CSRF por verificación de `Origin` en todo POST.
- Sesión admin en cookies `httpOnly` + `SameSite=Strict`, validada contra Supabase Auth y la tabla `admin_users` en cada request.
- Un solo admin/local: no hay multi-sucursal. Un día cerrado = ajusta `open_days` en `shop_settings`.
