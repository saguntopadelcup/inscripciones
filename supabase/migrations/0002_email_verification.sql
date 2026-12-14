-- Verificación de los correos de ambos jugadores antes de crear una inscripción.
-- Esta migración es aditiva: no elimina ni modifica las inscripciones existentes.

create extension if not exists pgcrypto;

-- La Edge Function de inscripción ya utiliza estos campos para menores.
alter table public.image_consents
  add column if not exists granted_by text,
  add column if not exists representative_name text;

alter table public.players
  add column if not exists birth_date date,
  add column if not exists guardian_name text,
  add column if not exists guardian_email text,
  add column if not exists guardian_phone text,
  add column if not exists guardian_authorized boolean not null default false,
  add column if not exists guardian_data_consent boolean not null default false;

create table if not exists public.email_verifications (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  verified_at timestamptz,
  consumed_at timestamptz,
  attempts smallint not null default 0 check (attempts between 0 and 5),
  created_at timestamptz not null default now()
);

create index if not exists idx_email_verifications_email_created
  on public.email_verifications (email, created_at desc);

create index if not exists idx_email_verifications_expiry
  on public.email_verifications (expires_at);

alter table public.email_verifications enable row level security;
revoke all on public.email_verifications from anon, authenticated;

-- Consumo atómico: ambas verificaciones deben corresponder exactamente
-- a los dos emails enviados, estar verificadas, vigentes y no consumidas.
create or replace function public.consume_registration_email_verifications(
  p_verification_ids uuid[],
  p_emails text[]
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  matched_count integer;
begin
  if coalesce(array_length(p_verification_ids, 1), 0) <> 2
     or coalesce(array_length(p_emails, 1), 0) <> 2
     or p_verification_ids[1] = p_verification_ids[2]
     or lower(trim(p_emails[1])) = lower(trim(p_emails[2])) then
    return false;
  end if;

  -- Bloquea las dos filas para impedir que se consuman simultáneamente.
  perform ev.id
  from public.email_verifications ev
  join unnest(p_verification_ids, p_emails) as requested(id, email)
    on ev.id = requested.id
   and ev.email = lower(trim(requested.email))
  where ev.verified_at is not null
    and ev.expires_at > now()
    and ev.consumed_at is null
    and ev.attempts <= 5
  order by ev.id
  for update of ev;

  get diagnostics matched_count = row_count;
  if matched_count <> 2 then
    return false;
  end if;

  update public.email_verifications ev
     set consumed_at = now()
    from unnest(p_verification_ids, p_emails) as requested(id, email)
   where ev.id = requested.id
     and ev.email = lower(trim(requested.email))
     and ev.verified_at is not null
     and ev.expires_at > now()
     and ev.consumed_at is null;

  get diagnostics matched_count = row_count;
  return matched_count = 2;
end;
$$;

revoke all on function public.consume_registration_email_verifications(uuid[], text[]) from public, anon, authenticated;
grant execute on function public.consume_registration_email_verifications(uuid[], text[]) to service_role;

-- Limpieza opcional de verificaciones antiguas; puede ejecutarse periódicamente.
-- delete from public.email_verifications where created_at < now() - interval '30 days';