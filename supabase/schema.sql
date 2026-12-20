-- =====================================================================
--  BARBERÍA · ESQUEMA SUPABASE (PostgreSQL)
--  Ejecutar completo en: Supabase Dashboard → SQL Editor → New query
--  Seguro de re-ejecutar en un proyecto vacío. No requiere extensiones.
--
--  Modelo de seguridad:
--   • RLS activado en TODAS las tablas y SIN políticas permisivas:
--     anon / authenticated no pueden leer ni escribir nada directamente.
--   • Todo acceso pasa por los endpoints de Astro, que usan la
--     SERVICE_ROLE_KEY (solo servidor) y llaman funciones SECURITY DEFINER
--     cuyo EXECUTE está revocado a anon/authenticated/public.
--   • Las reglas críticas (cita única, 2 h de anticipación, límite de
--     reagendas, zero-overbooking, penalización de no-shows, sellos) viven
--     en la base de datos, así que no dependen de que el API esté bien.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. CONFIGURACIÓN DEL LOCAL (una sola fila)
-- ---------------------------------------------------------------------
create table public.shop_settings (
  id                    int primary key default 1 check (id = 1),
  active_qr_token       text        not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  qr_rotated_at         timestamptz not null default now(),
  rotate_qr_daily       boolean     not null default false,
  min_reschedule_hours  int         not null default 2  check (min_reschedule_hours >= 0),
  max_active_bookings   int         not null default 1  check (max_active_bookings >= 1),
  max_reschedules       int         not null default 2  check (max_reschedules >= 0),
  no_show_grace_minutes int         not null default 15 check (no_show_grace_minutes >= 0),
  stamps_per_card       int         not null default 6  check (stamps_per_card >= 1),
  otp_ttl_minutes       int         not null default 15 check (otp_ttl_minutes between 1 and 60),
  booking_horizon_days  int         not null default 30 check (booking_horizon_days between 1 and 365),
  timezone              text        not null default 'America/El_Salvador',
  open_time             time        not null default '09:00',
  close_time            time        not null default '19:00',
  open_days             int[]       not null default '{1,2,3,4,5,6}'  -- ISO: 1=lun … 7=dom
);
insert into public.shop_settings (id) values (1);

-- ---------------------------------------------------------------------
-- 2. CLIENTES
-- ---------------------------------------------------------------------
create or replace function public.gen_client_code() returns text
language plpgsql volatile as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 símbolos sin 0/O/1/I
  b bytea; code text; i int;
begin
  loop
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    code := 'BRB-';
    for i in 0..3 loop
      code := code || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.clients where client_code = code);
  end loop;
  return code;
end $$;

create table public.clients (
  id                  uuid primary key default gen_random_uuid(),
  first_name          text not null check (char_length(first_name) between 1 and 60),
  last_name           text not null check (char_length(last_name)  between 1 and 60),
  email               text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone               text not null check (phone ~ '^\+?[0-9]{7,15}$'),
  client_code         text not null unique default public.gen_client_code(),
  stamps_count        int  not null default 0 check (stamps_count >= 0),
  free_cuts_available int  not null default 0 check (free_cuts_available >= 0),
  completed_count     int  not null default 0 check (completed_count >= 0),
  no_show_count       int  not null default 0 check (no_show_count >= 0),
  account_status      text not null default 'active' check (account_status in ('active','restricted','banned')),
  created_at          timestamptz not null default now()
);
create unique index clients_email_uidx on public.clients (email);
create unique index clients_phone_uidx on public.clients (phone);

-- ---------------------------------------------------------------------
-- 3. SERVICIOS
-- ---------------------------------------------------------------------
create table public.services (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  price            numeric(10,2) not null check (price >= 0),
  duration_minutes int  not null default 30 check (duration_minutes > 0),
  active           boolean not null default true
);

-- ---------------------------------------------------------------------
-- 4. CITAS
--    kind: 'online' (cliente), 'walkin' (admin), 'block' (horario bloqueado)
--    Los bloqueos y walk-ins ocupan el mismo índice único → cero overbooking.
-- ---------------------------------------------------------------------
create table public.appointments (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid references public.clients(id) on delete restrict,
  service_id        uuid references public.services(id) on delete restrict,
  appointment_date  date not null,
  time_slot         time not null,
  status            text not null default 'unverified'
                    check (status in ('unverified','confirmed','completed','cancelled','no_show')),
  kind              text not null default 'online' check (kind in ('online','walkin','block')),
  walkin_name       text,
  manage_token      uuid not null unique default gen_random_uuid(),
  otp_code          text,                          -- guarda el HASH sha256 del PIN, nunca el PIN
  otp_attempts      int  not null default 0,
  expires_at        timestamptz,
  reschedule_count  int  not null default 0 check (reschedule_count >= 0),
  price_charged     numeric(10,2),
  used_free_cut     boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint slot_is_half_hour  check (extract(minute from time_slot) in (0,30) and extract(second from time_slot) = 0),
  constraint unverified_expires check (status <> 'unverified' or expires_at is not null),
  constraint online_has_client  check (kind <> 'online' or client_id is not null),
  constraint non_block_service  check (kind = 'block' or service_id is not null)
);

-- ★ ANTI-OVERBOOKING: un solo registro vivo por fecha+hora, a nivel de motor.
create unique index appointments_slot_unique
  on public.appointments (appointment_date, time_slot)
  where status in ('confirmed','unverified');

create index appointments_client_idx  on public.appointments (client_id, status);
create index appointments_date_idx    on public.appointments (appointment_date);
create index appointments_expires_idx on public.appointments (expires_at) where status = 'unverified';

-- ---------------------------------------------------------------------
-- 5. FIDELIZACIÓN (bitácora) · ADMINS · RATE LIMIT
-- ---------------------------------------------------------------------
create table public.loyalty_logs (
  id             uuid primary key default gen_random_uuid(),
  client_id      uuid not null references public.clients(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete set null,
  action         text not null check (action in
                   ('stamp_added','stamp_removed_no_show','free_cut_earned','free_cut_used',
                    'no_show_warning','admin_adjust','status_change')),
  delta_stamps   int not null default 0,
  note           text,
  created_at     timestamptz not null default now()
);
-- Un sello por cita, aunque escaneen dos veces en paralelo.
create unique index loyalty_one_stamp_per_appt
  on public.loyalty_logs (appointment_id) where action = 'stamp_added';
create index loyalty_client_idx on public.loyalty_logs (client_id, created_at desc);

create table public.admin_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.rate_limits (
  key          text primary key,
  window_start timestamptz not null default now(),
  hits         int not null default 0
);

-- ---------------------------------------------------------------------
-- 6. RLS: activado y sin acceso para anon / authenticated
-- ---------------------------------------------------------------------
alter table public.shop_settings enable row level security;
alter table public.clients       enable row level security;
alter table public.services      enable row level security;
alter table public.appointments  enable row level security;
alter table public.loyalty_logs  enable row level security;
alter table public.admin_users   enable row level security;
alter table public.rate_limits   enable row level security;

-- Políticas explícitas de denegación (documentan la intención; service_role las salta).
do $$
declare t text;
begin
  foreach t in array array['shop_settings','clients','services','appointments','loyalty_logs','admin_users','rate_limits']
  loop
    execute format('create policy deny_all_anon on public.%I as restrictive for all to anon using (false) with check (false)', t);
    execute format('create policy deny_all_auth on public.%I as restrictive for all to authenticated using (false) with check (false)', t);
  end loop;
end $$;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. UTILIDADES DE TIEMPO (hora local del local, sin DST en El Salvador)
-- ---------------------------------------------------------------------
create or replace function public.shop_now() returns timestamp
language sql stable as $$
  select now() at time zone (select timezone from public.shop_settings where id = 1)
$$;

create or replace function public.shop_today() returns date
language sql stable as $$ select public.shop_now()::date $$;

create or replace function public.slot_start(p_date date, p_slot time) returns timestamptz
language sql stable as $$
  select (p_date + p_slot) at time zone (select timezone from public.shop_settings where id = 1)
$$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

create trigger appointments_touch before update on public.appointments
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 8. TRIGGER DE VALIDACIÓN (última línea de defensa)
--    Códigos de error personalizados (SQLSTATE) que el API traduce:
--    BR001 MAX_ACTIVE_BOOKINGS   BR002 SLOT_IN_PAST    BR003 SHOP_CLOSED
--    BR004 BEYOND_HORIZON        BR013 CLIENT_RESTRICTED
-- ---------------------------------------------------------------------
create or replace function public.trg_validate_appointment() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  s public.shop_settings;
  v_now timestamp;
  v_today date;
  v_status text;
  v_active int;
begin
  -- Solo revalidar al insertar, mover de horario o reactivar.
  if tg_op = 'UPDATE'
     and new.appointment_date = old.appointment_date
     and new.time_slot = old.time_slot
     and old.status in ('unverified','confirmed') then
    return new;
  end if;
  if new.status not in ('unverified','confirmed') then
    return new;
  end if;

  select * into s from public.shop_settings where id = 1;
  v_now   := now() at time zone s.timezone;
  v_today := v_now::date;

  if not (extract(isodow from new.appointment_date)::int = any (s.open_days))
     or new.time_slot < s.open_time
     or new.time_slot + interval '30 minutes' > s.close_time then
    raise exception 'SHOP_CLOSED' using errcode = 'BR003';
  end if;

  if new.kind = 'online' then
    if new.appointment_date < v_today
       or (new.appointment_date = v_today and new.time_slot <= v_now::time) then
      raise exception 'SLOT_IN_PAST' using errcode = 'BR002';
    end if;
    if new.appointment_date > v_today + s.booking_horizon_days then
      raise exception 'BEYOND_HORIZON' using errcode = 'BR004';
    end if;

    select account_status into v_status from public.clients where id = new.client_id;
    if v_status is distinct from 'active' then
      raise exception 'CLIENT_RESTRICTED' using errcode = 'BR013';
    end if;

    -- ★ Cita única activa por cliente (a prueba de carreras con advisory lock).
    perform pg_advisory_xact_lock(hashtext(new.client_id::text));
    select count(*) into v_active
      from public.appointments a
     where a.client_id = new.client_id
       and a.id <> new.id
       and a.kind = 'online'
       and a.appointment_date >= v_today
       and (a.status = 'confirmed' or (a.status = 'unverified' and a.expires_at > now()));
    if v_active >= s.max_active_bookings then
      raise exception 'MAX_ACTIVE_BOOKINGS' using errcode = 'BR001';
    end if;
  end if;

  return new;
end $$;

create trigger appointments_validate
  before insert or update of appointment_date, time_slot, status on public.appointments
  for each row execute function public.trg_validate_appointment();

-- ---------------------------------------------------------------------
-- 9. FUNCIONES RPC (solo service_role)
-- ---------------------------------------------------------------------

-- 9.1 Libera reservas sin verificar vencidas y limpia rate-limits viejos.
create or replace function public.release_expired_appointments() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.appointments
     set status = 'cancelled'
   where status = 'unverified' and expires_at < now();
  get diagnostics n = row_count;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  return n;
end $$;

-- 9.2 Rate limit atómico (funciona en serverless, a diferencia de un Map en memoria).
create or replace function public.rate_limit_hit(p_key text, p_window_seconds int, p_max int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_hits int;
begin
  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update
    set hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning hits into v_hits;
  return v_hits <= p_max;
end $$;

-- 9.3 Verificación de OTP. Devuelve texto (no lanza error) para conservar el contador de intentos.
create or replace function public.verify_otp(p_token uuid, p_otp_hash text) returns text
language plpgsql security definer set search_path = public as $$
declare a public.appointments;
begin
  select * into a from public.appointments where manage_token = p_token for update;
  if not found then return 'not_found'; end if;
  if a.status = 'confirmed' then return 'already_confirmed'; end if;
  if a.status = 'cancelled' then return 'expired'; end if;
  if a.status <> 'unverified' then return 'not_found'; end if;

  if a.expires_at < now() then
    update public.appointments set status = 'cancelled' where id = a.id;
    return 'expired';
  end if;
  if a.otp_attempts >= 5 then
    update public.appointments set status = 'cancelled' where id = a.id;
    return 'locked';
  end if;

  if a.otp_code = p_otp_hash then
    update public.appointments
       set status = 'confirmed', expires_at = null, otp_code = null, otp_attempts = 0
     where id = a.id;
    return 'ok';
  end if;

  update public.appointments set otp_attempts = otp_attempts + 1 where id = a.id;
  return 'invalid';
end $$;

-- 9.4 Reagendar (valida 2 h y límite de reagendas dentro de la transacción).
--     BR005 TOO_LATE · BR006 RESCHEDULE_LIMIT · BR007 NOT_FOUND · BR008 BAD_STATE · BR009 SAME_SLOT
create or replace function public.reschedule_by_token(p_token uuid, p_date date, p_slot time)
returns public.appointments
language plpgsql security definer set search_path = public as $$
declare a public.appointments; s public.shop_settings;
begin
  select * into a from public.appointments where manage_token = p_token for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'BR007'; end if;
  if a.status <> 'confirmed' or a.kind <> 'online' then
    raise exception 'BAD_STATE' using errcode = 'BR008';
  end if;
  select * into s from public.shop_settings where id = 1;

  if public.slot_start(a.appointment_date, a.time_slot) - now() < make_interval(hours => s.min_reschedule_hours) then
    raise exception 'TOO_LATE' using errcode = 'BR005';
  end if;
  if a.reschedule_count >= s.max_reschedules then
    raise exception 'RESCHEDULE_LIMIT' using errcode = 'BR006';
  end if;
  if a.appointment_date = p_date and a.time_slot = p_slot then
    raise exception 'SAME_SLOT' using errcode = 'BR009';
  end if;

  update public.appointments
     set appointment_date = p_date, time_slot = p_slot, reschedule_count = reschedule_count + 1
   where id = a.id
  returning * into a;
  return a;
end $$;

-- 9.5 Cancelar por token (confirmadas: respeta la ventana de 2 h).
create or replace function public.cancel_by_token(p_token uuid)
returns public.appointments
language plpgsql security definer set search_path = public as $$
declare a public.appointments; s public.shop_settings;
begin
  select * into a from public.appointments where manage_token = p_token for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'BR007'; end if;
  if a.status not in ('confirmed','unverified') or a.kind <> 'online' then
    raise exception 'BAD_STATE' using errcode = 'BR008';
  end if;
  select * into s from public.shop_settings where id = 1;

  if a.status = 'confirmed'
     and public.slot_start(a.appointment_date, a.time_slot) - now() < make_interval(hours => s.min_reschedule_hours) then
    raise exception 'TOO_LATE' using errcode = 'BR005';
  end if;

  update public.appointments set status = 'cancelled' where id = a.id returning * into a;
  return a;
end $$;

-- 9.6 Admin · completar cita (opcionalmente canjeando un corte gratis).  BR017 NO_FREE_CUT
create or replace function public.admin_complete(p_id uuid, p_use_free_cut boolean default false)
returns public.appointments
language plpgsql security definer set search_path = public as $$
declare a public.appointments; v_price numeric(10,2); v_free int;
begin
  select * into a from public.appointments where id = p_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'BR007'; end if;
  if a.status <> 'confirmed' or a.kind = 'block' then
    raise exception 'BAD_STATE' using errcode = 'BR008';
  end if;

  select price into v_price from public.services where id = a.service_id;
  v_price := coalesce(v_price, 0);

  if p_use_free_cut then
    if a.client_id is null then raise exception 'NO_FREE_CUT' using errcode = 'BR017'; end if;
    select free_cuts_available into v_free from public.clients where id = a.client_id for update;
    if coalesce(v_free, 0) < 1 then raise exception 'NO_FREE_CUT' using errcode = 'BR017'; end if;
    update public.clients set free_cuts_available = free_cuts_available - 1 where id = a.client_id;
    insert into public.loyalty_logs (client_id, appointment_id, action, note)
      values (a.client_id, a.id, 'free_cut_used', 'Corte gratis canjeado');
    v_price := 0;
  end if;

  update public.appointments
     set status = 'completed', price_charged = v_price, used_free_cut = p_use_free_cut
   where id = a.id returning * into a;

  if a.client_id is not null then
    update public.clients set completed_count = completed_count + 1 where id = a.client_id;
  end if;
  return a;
end $$;

-- 9.7 Admin · marcar no-show con penalización automática.  BR016 TOO_EARLY
create or replace function public.admin_no_show(p_id uuid)
returns public.appointments
language plpgsql security definer set search_path = public as $$
declare a public.appointments; s public.shop_settings; c public.clients;
begin
  select * into a from public.appointments where id = p_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'BR007'; end if;
  if a.status <> 'confirmed' or a.kind = 'block' then
    raise exception 'BAD_STATE' using errcode = 'BR008';
  end if;
  select * into s from public.shop_settings where id = 1;
  if now() < public.slot_start(a.appointment_date, a.time_slot) + make_interval(mins => s.no_show_grace_minutes) then
    raise exception 'TOO_EARLY' using errcode = 'BR016';
  end if;

  update public.appointments set status = 'no_show' where id = a.id returning * into a;
  if a.client_id is null then return a; end if;

  update public.clients set no_show_count = no_show_count + 1
   where id = a.client_id returning * into c;

  if c.no_show_count = 1 then
    insert into public.loyalty_logs (client_id, appointment_id, action, note)
      values (c.id, a.id, 'no_show_warning', 'Primera ausencia: advertencia');
    if c.stamps_count > 0 then
      update public.clients set stamps_count = stamps_count - 1 where id = c.id;
      insert into public.loyalty_logs (client_id, appointment_id, action, delta_stamps, note)
        values (c.id, a.id, 'stamp_removed_no_show', -1, 'Sello descontado por ausencia');
    end if;
  elsif c.no_show_count >= 2 and c.account_status = 'active' then
    update public.clients set account_status = 'restricted' where id = c.id;
    insert into public.loyalty_logs (client_id, appointment_id, action, note)
      values (c.id, a.id, 'status_change', 'active → restricted (2+ ausencias)');
  end if;
  return a;
end $$;

-- 9.8 Escaneo de sello.  BR010 QR_INVALID · BR011 NO_COMPLETED_TODAY · BR012 ALREADY_STAMPED
create or replace function public.scan_stamp(p_client_id uuid, p_qr text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.shop_settings; c public.clients;
  v_today date; v_appt uuid; v_earned boolean := false;
begin
  select * into s from public.shop_settings where id = 1;
  if p_qr is distinct from s.active_qr_token then
    raise exception 'QR_INVALID' using errcode = 'BR010';
  end if;
  v_today := public.shop_today();

  select a.id into v_appt
    from public.appointments a
   where a.client_id = p_client_id and a.status = 'completed'
     and a.appointment_date = v_today and a.used_free_cut = false
     and not exists (select 1 from public.loyalty_logs l where l.appointment_id = a.id and l.action = 'stamp_added')
   order by a.time_slot desc limit 1;

  if v_appt is null then
    if exists (select 1 from public.appointments a
                where a.client_id = p_client_id and a.status = 'completed'
                  and a.appointment_date = v_today and a.used_free_cut = false) then
      raise exception 'ALREADY_STAMPED' using errcode = 'BR012';
    end if;
    raise exception 'NO_COMPLETED_TODAY' using errcode = 'BR011';
  end if;

  select * into c from public.clients where id = p_client_id for update;
  insert into public.loyalty_logs (client_id, appointment_id, action, delta_stamps, note)
    values (p_client_id, v_appt, 'stamp_added', 1, 'Sello por QR del local');
  update public.clients set stamps_count = stamps_count + 1 where id = p_client_id returning * into c;

  if c.stamps_count >= s.stamps_per_card then
    update public.clients set stamps_count = 0, free_cuts_available = free_cuts_available + 1
     where id = p_client_id returning * into c;
    insert into public.loyalty_logs (client_id, appointment_id, action, note)
      values (p_client_id, v_appt, 'free_cut_earned', 'Tarjeta completa: corte gratis');
    v_earned := true;
  end if;

  return jsonb_build_object('stamps_count', c.stamps_count,
                            'free_cuts_available', c.free_cuts_available,
                            'free_cut_earned', v_earned,
                            'stamps_per_card', s.stamps_per_card);
end $$;

-- 9.9 Admin · ajustar sellos / cortes gratis
create or replace function public.admin_adjust_client(p_client_id uuid, p_stamps int, p_free_cuts int, p_note text default null)
returns public.clients
language plpgsql security definer set search_path = public as $$
declare c public.clients; s public.shop_settings;
begin
  select * into s from public.shop_settings where id = 1;
  select * into c from public.clients where id = p_client_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'BR007'; end if;
  if p_stamps < 0 or p_stamps >= s.stamps_per_card or p_free_cuts < 0 then
    raise exception 'BAD_STATE' using errcode = 'BR008';
  end if;
  insert into public.loyalty_logs (client_id, action, delta_stamps, note)
    values (p_client_id, 'admin_adjust', p_stamps - c.stamps_count,
            coalesce(p_note, format('Ajuste manual: sellos %s→%s, cortes gratis %s→%s',
                                    c.stamps_count, p_stamps, c.free_cuts_available, p_free_cuts)));
  update public.clients set stamps_count = p_stamps, free_cuts_available = p_free_cuts
   where id = p_client_id returning * into c;
  return c;
end $$;

-- 9.10 Admin · cambiar estado de cuenta (active reinicia el contador de ausencias)
create or replace function public.admin_set_status(p_client_id uuid, p_status text)
returns public.clients
language plpgsql security definer set search_path = public as $$
declare c public.clients; v_old text;
begin
  if p_status not in ('active','restricted','banned') then
    raise exception 'BAD_STATE' using errcode = 'BR008';
  end if;
  select account_status into v_old from public.clients where id = p_client_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'BR007'; end if;
  update public.clients
     set account_status = p_status,
         no_show_count  = case when p_status = 'active' then 0 else no_show_count end
   where id = p_client_id returning * into c;
  insert into public.loyalty_logs (client_id, action, note)
    values (p_client_id, 'status_change', format('%s → %s (manual)', v_old, p_status));
  return c;
end $$;

-- 9.11 Rotar el token del QR del mostrador
create or replace function public.rotate_qr_token() returns text
language plpgsql security definer set search_path = public as $$
declare t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  update public.shop_settings set active_qr_token = t, qr_rotated_at = now() where id = 1;
  return t;
end $$;

-- 9.12 Estadísticas mensuales para el panel
create or replace function public.admin_monthly_stats(p_months int default 6)
returns table (month date, cuts int, revenue numeric, no_shows int, cancelled int, new_clients int)
language sql stable security definer set search_path = public as $$
  with months as (
    select generate_series(
             date_trunc('month', public.shop_today())::date - make_interval(months => greatest(p_months,1) - 1)::interval,
             date_trunc('month', public.shop_today())::date,
             interval '1 month')::date as m
  )
  select m.m,
    (select count(*)::int from public.appointments a
      where a.status = 'completed' and date_trunc('month', a.appointment_date) = m.m),
    (select coalesce(sum(a.price_charged), 0) from public.appointments a
      where a.status = 'completed' and date_trunc('month', a.appointment_date) = m.m),
    (select count(*)::int from public.appointments a
      where a.status = 'no_show' and date_trunc('month', a.appointment_date) = m.m),
    (select count(*)::int from public.appointments a
      where a.status = 'cancelled' and a.kind <> 'block' and date_trunc('month', a.appointment_date) = m.m),
    (select count(*)::int from public.clients c
      where date_trunc('month', c.created_at at time zone (select timezone from public.shop_settings where id = 1)) = m.m)
  from months m order by m.m;
$$;

-- 9.13 Limpieza de cuentas "fantasma": clientes que nunca confirmaron ni asistieron.
--      Evita que alguien deje registrados correos/teléfonos ajenos sin verificar.
create or replace function public.purge_unverified_clients() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with ghosts as (
    select c.id from public.clients c
     where c.completed_count = 0 and c.created_at < now() - interval '2 days'
       and not exists (select 1 from public.appointments a
                        where a.client_id = c.id and a.status in ('confirmed','unverified','completed','no_show'))
  ), del_appts as (
    delete from public.appointments where client_id in (select id from ghosts)
  )
  delete from public.clients where id in (select id from ghosts);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- 10. PERMISOS DE EJECUCIÓN: solo service_role
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant  execute on all functions in schema public to service_role;
grant  usage on schema public to service_role;
grant  all on all tables in schema public to service_role;

-- ---------------------------------------------------------------------
-- 11. DATOS INICIALES
-- ---------------------------------------------------------------------
insert into public.services (name, price, duration_minutes) values
  ('Corte clásico',     8.00, 30),
  ('Corte + barba',    12.00, 30),
  ('Barba y perfilado', 5.00, 30);

-- ---------------------------------------------------------------------
-- 12. ADMINISTRADOR
--  1) Crea el usuario en Supabase → Authentication → Users (email + contraseña,
--     desactiva "Allow new users to sign up" en Auth → Providers → Email).
--  2) Autorízalo (cambia el correo):
--
--     insert into public.admin_users (user_id)
--     select id from auth.users where email = 'admin@tu-barberia.com';
--
-- OPCIONAL (pg_cron en Supabase, además del cron de Vercel):
--     select cron.schedule('release-expired', '* * * * *', 'select public.release_expired_appointments()');
-- ---------------------------------------------------------------------
