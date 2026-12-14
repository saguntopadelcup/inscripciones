create extension if not exists pgcrypto;

create table if not exists public.events (
 id uuid primary key default gen_random_uuid(), slug text unique not null, name text not null,
 event_date date not null, venue text not null, location text not null, active boolean not null default true,
 created_at timestamptz not null default now()
);
insert into public.events(slug,name,event_date,venue,location)
values('tercera-prueba-2027','3.ª prueba Sagunto Padel Cup','2027-01-23','El Rincón del Pádel','Canet d''en Berenguer, Valencia')
on conflict(slug) do nothing;

create table if not exists public.admin_users (
 user_id uuid primary key references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);

create table if not exists public.registrations (
 id uuid primary key default gen_random_uuid(),
 registration_code text unique not null,
 event_id uuid not null references public.events(id),
 category text not null check(category in ('1ª','2ª','3ª','4ª')),
 meal_players smallint not null default 0 check(meal_players between 0 and 2),
 meal_guests integer not null default 0 check(meal_guests >= 0),
 confirmation_channel text not null check(confirmation_channel in ('email','whatsapp','both')),
 status text not null default 'registered' check(status in ('registered','cancelled')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.players (
 id uuid primary key default gen_random_uuid(),
 registration_id uuid not null references public.registrations(id) on delete cascade,
 player_number smallint not null check(player_number in (1,2)),
 full_name text not null,
 email text not null,
 phone text not null,
 privacy_ack boolean not null default false,
 whatsapp_opt_in boolean not null default false,
 created_at timestamptz not null default now(),
 unique(registration_id,player_number)
);

create table if not exists public.image_consents (
 id uuid primary key default gen_random_uuid(),
 player_id uuid not null references public.players(id) on delete cascade,
 granted boolean not null,
 consent_text_version text not null,
 created_at timestamptz not null default now(), withdrawn_at timestamptz
);

create table if not exists public.notifications (
 id uuid primary key default gen_random_uuid(),
 registration_id uuid not null references public.registrations(id) on delete cascade,
 player_id uuid references public.players(id) on delete set null,
 channel text not null check(channel in ('email','whatsapp')),
 recipient text not null,
 status text not null default 'pending' check(status in ('pending','sent','delivered','error')),
 provider_message_id text,
 error_message text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
 id uuid primary key default gen_random_uuid(),
 actor_user_id uuid references auth.users(id) on delete set null,
 action text not null, entity_type text not null, entity_id uuid,
 details jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.admin_users where user_id=auth.uid());
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

alter table public.events enable row level security;
alter table public.admin_users enable row level security;
alter table public.registrations enable row level security;
alter table public.players enable row level security;
alter table public.image_consents enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

create policy "admins read events" on public.events for select to authenticated using(public.is_admin());
create policy "admins read own admin row" on public.admin_users for select to authenticated using(user_id=auth.uid());
create policy "admins read registrations" on public.registrations for select to authenticated using(public.is_admin());
create policy "admins update registrations" on public.registrations for update to authenticated using(public.is_admin()) with check(public.is_admin());
create policy "admins read players" on public.players for select to authenticated using(public.is_admin());
create policy "admins read consents" on public.image_consents for select to authenticated using(public.is_admin());
create policy "admins read notifications" on public.notifications for select to authenticated using(public.is_admin());
create policy "admins update notifications" on public.notifications for update to authenticated using(public.is_admin()) with check(public.is_admin());
create policy "admins read audit" on public.audit_logs for select to authenticated using(public.is_admin());
create policy "admins insert audit" on public.audit_logs for insert to authenticated with check(public.is_admin() and actor_user_id=auth.uid());

revoke all on all tables in schema public from anon, authenticated;
grant select on public.admin_users to authenticated;
grant select on public.events,public.registrations,public.players,public.image_consents,public.notifications,public.audit_logs to authenticated;
grant update on public.registrations,public.notifications to authenticated;
grant insert on public.audit_logs to authenticated;

create index if not exists idx_registrations_created on public.registrations(created_at desc);
create index if not exists idx_players_registration on public.players(registration_id);
create index if not exists idx_notifications_registration on public.notifications(registration_id);
