
-- =========================================================
-- SAGUNTO PADEL CUP
-- 0003_email_link_verification.sql
--
-- Sustituye la verificación OTP por enlaces individuales.
-- No modifica ni elimina las migraciones anteriores.
-- =========================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------
-- 1. ESTADOS DE INSCRIPCIÓN
-- ---------------------------------------------------------

alter table public.registrations
  drop constraint if exists registrations_status_check;

alter table public.registrations
  add constraint registrations_status_check
  check (
    status in (
      'pending_verification',
      'registered',
      'cancelled'
    )
  );

-- ---------------------------------------------------------
-- 2. ESTADO DE VERIFICACIÓN DE CADA JUGADOR
-- ---------------------------------------------------------

alter table public.players
  add column if not exists email_verified_at timestamptz;

create index if not exists idx_players_registration_verified
  on public.players (registration_id, email_verified_at);

-- ---------------------------------------------------------
-- 3. TABLA DE TOKENS DE VERIFICACIÓN
-- ---------------------------------------------------------

create table if not exists public.email_link_verifications (
  id uuid primary key default gen_random_uuid(),

  player_id uuid not null
    references public.players(id)
    on delete cascade,

  token_hash text not null unique,

  expires_at timestamptz not null,

  verified_at timestamptz,

  consumed_at timestamptz,

  created_at timestamptz not null default now()
);

create index if not exists idx_email_link_player
  on public.email_link_verifications (player_id);

create index if not exists idx_email_link_created
  on public.email_link_verifications (created_at desc);

create index if not exists idx_email_link_expiry
  on public.email_link_verifications (expires_at);

alter table public.email_link_verifications
  enable row level security;

revoke all on public.email_link_verifications
  from anon, authenticated;

-- ---------------------------------------------------------
-- 4. FUNCIÓN RPC DE VERIFICACIÓN
--
-- El servidor envía el hash del token.
-- El token original nunca se almacena en la base de datos.
-- ---------------------------------------------------------

create or replace function public.verify_registration_email_link(
  p_token_hash text
)
returns table (
  success boolean,
  player_id uuid,
  registration_id uuid,
  registration_code text,
  both_verified boolean,
  message text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_verification public.email_link_verifications%rowtype;
  v_player public.players%rowtype;
  v_registration public.registrations%rowtype;
  v_verified_count integer;
  v_player_count integer;
begin

  -- Validación básica del hash SHA-256.
  if p_token_hash is null
     or p_token_hash !~ '^[a-f0-9]{64}$' then

    return query
      select
        false,
        null::uuid,
        null::uuid,
        null::text,
        false,
        'El enlace no es válido.';

    return;
  end if;

  -- Bloquear el token para impedir usos simultáneos.
  select *
    into v_verification
    from public.email_link_verifications
   where token_hash = p_token_hash
   for update;

  if not found then
    return query
      select
        false,
        null::uuid,
        null::uuid,
        null::text,
        false,
        'El enlace no existe o no es válido.';

    return;
  end if;

  if v_verification.verified_at is not null
     or v_verification.consumed_at is not null then

    return query
      select
        false,
        v_verification.player_id,
        null::uuid,
        null::text,
        false,
        'Este enlace ya ha sido utilizado.';

    return;
  end if;

  if v_verification.expires_at <= now() then

    update public.email_link_verifications
       set consumed_at = now()
     where id = v_verification.id;

    return query
      select
        false,
        v_verification.player_id,
        null::uuid,
        null::text,
        false,
        'El enlace ha caducado.';

    return;
  end if;

  -- Bloquear al jugador.
  select *
    into v_player
    from public.players
   where id = v_verification.player_id
   for update;

  if not found then
    return query
      select
        false,
        null::uuid,
        null::uuid,
        null::text,
        false,
        'No se ha encontrado el jugador.';

    return;
  end if;

  -- Bloquear la inscripción.
  select *
    into v_registration
    from public.registrations
   where id = v_player.registration_id
   for update;

  if not found
     or v_registration.status = 'cancelled' then

    return query
      select
        false,
        v_player.id,
        v_player.registration_id,
        null::text,
        false,
        'La inscripción no está disponible.';

    return;
  end if;

  -- Comprobar que la inscripción tiene exactamente dos jugadores.
  select count(*)
    into v_player_count
    from public.players
   where registration_id = v_player.registration_id;

  if v_player_count <> 2 then
    return query
      select
        false,
        v_player.id,
        v_player.registration_id,
        v_registration.registration_code,
        false,
        'La inscripción no tiene una pareja completa.';

    return;
  end if;

  -- Consumir el enlace.
  update public.email_link_verifications
     set verified_at = now(),
         consumed_at = now()
   where id = v_verification.id;

  -- Marcar el correo del jugador.
  update public.players
     set email_verified_at = now()
   where id = v_player.id
     and email_verified_at is null;

  -- Comprobar el estado de ambos jugadores.
  select count(*)
    into v_verified_count
    from public.players
   where registration_id = v_player.registration_id
     and email_verified_at is not null;

  -- Activar la inscripción únicamente cuando ambos
  -- jugadores hayan verificado su dirección.
  if v_verified_count = 2 then

    update public.registrations
       set status = 'registered',
           updated_at = now()
     where id = v_player.registration_id
       and status = 'pending_verification';

    return query
      select
        true,
        v_player.id,
        v_player.registration_id,
        v_registration.registration_code,
        true,
        'Los dos correos están verificados.';

    return;
  end if;

  return query
    select
      true,
      v_player.id,
      v_player.registration_id,
      v_registration.registration_code,
      false,
      'Correo verificado. Falta la verificación del otro jugador.';

end;
$$;

-- Solo el servidor puede ejecutar esta función.
revoke all on function
  public.verify_registration_email_link(text)
  from public, anon, authenticated;

grant execute on function
  public.verify_registration_email_link(text)
  to service_role;

-- ---------------------------------------------------------
-- 5. FUNCIÓN RPC PARA CONSULTAR EL ESTADO DE LOS JUGADORES
-- ---------------------------------------------------------

create or replace function public.get_registration_email_status(
  p_registration_id uuid
)
returns table (
  player_id uuid,
  player_number smallint,
  full_name text,
  email text,
  email_verified_at timestamptz
)
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    p.id,
    p.player_number,
    p.full_name,
    p.email,
    p.email_verified_at
  from public.players p
  where p.registration_id = p_registration_id
  order by p.player_number;
$$;

revoke all on function
  public.get_registration_email_status(uuid)
  from public, anon, authenticated;

grant execute on function
  public.get_registration_email_status(uuid)
  to service_role;

-- ---------------------------------------------------------
-- 6. SEGURIDAD
-- ---------------------------------------------------------

-- Los tokens solo son accesibles desde el servidor.
revoke all on table public.email_link_verifications
  from anon, authenticated;

-- ---------------------------------------------------------
-- FIN DE LA MIGRACIÓN
-- ---------------------------------------------------------
