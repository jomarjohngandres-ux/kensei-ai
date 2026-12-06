-- KENSEI AI 4.0 core schema. All app tables are accessed ONLY by the Cloudflare Worker
-- using the service role. RLS is enabled with no client policies (deny by default),
-- except profiles where a user may read their own row.

create schema if not exists kensei_private;

create table if not exists kensei_private.config (
  key text primary key,
  value text not null
);
insert into kensei_private.config(key, value)
values ('master_admin_email', 'jomarjohngandres@gmail.com')
on conflict (key) do nothing;

create or replace function kensei_private.master_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(value) from kensei_private.config where key = 'master_admin_email'
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'USER' check (role in ('USER','ADMIN','MASTER_ADMIN')),
  disabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_email text,
  action text not null,
  target text,
  details jsonb not null default '{}'::jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_created_idx on public.audit_log(created_at desc);

create table if not exists public.user_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  label text,
  ciphertext text not null,
  iv text not null,
  last4 text not null,
  default_model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

create table if not exists public.usage_events (
  id bigint generated always as identity primary key,
  user_id uuid,
  provider text not null,
  model text not null,
  mode text not null,
  key_source text not null check (key_source in ('platform','user')),
  ttft_ms integer,
  latency_ms integer,
  prompt_chars integer,
  completion_chars integer,
  status text not null,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists usage_events_created_idx on public.usage_events(created_at desc);
create index if not exists usage_events_user_idx on public.usage_events(user_id, created_at desc);
create index if not exists usage_events_provider_idx on public.usage_events(provider, model, created_at desc);

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table if not exists public.releases (
  id bigint generated always as identity primary key,
  version text not null,
  branch text,
  pr_number integer,
  commit_sha text,
  status text not null check (status in ('proposed','approved','deployed','failed','rolled_back')),
  notes text,
  created_by uuid,
  approved_by uuid,
  created_at timestamptz not null default now(),
  deployed_at timestamptz
);

create table if not exists public.error_events (
  id bigint generated always as identity primary key,
  source text not null,
  message text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists error_events_created_idx on public.error_events(created_at desc);

alter table public.profiles enable row level security;
alter table public.audit_log enable row level security;
alter table public.user_api_keys enable row level security;
alter table public.usage_events enable row level security;
alter table public.app_settings enable row level security;
alter table public.releases enable row level security;
alter table public.error_events enable row level security;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);

-- Role assignment: MASTER_ADMIN only for the configured email AND only once the
-- email is verified by Supabase Auth. Never from client input.
create or replace function kensei_private.sync_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  is_master boolean := lower(new.email) = kensei_private.master_email()
                       and new.email_confirmed_at is not null;
begin
  insert into public.profiles(id, email, role)
  values (new.id, lower(new.email), case when is_master then 'MASTER_ADMIN' else 'USER' end)
  on conflict (id) do update
    set email = excluded.email,
        role = case when is_master then 'MASTER_ADMIN'
                    when public.profiles.role = 'MASTER_ADMIN' then 'USER'
                    else public.profiles.role end,
        updated_at = now();
  return new;
end $$;

drop trigger if exists on_auth_user_sync on auth.users;
create trigger on_auth_user_sync
  after insert or update of email, email_confirmed_at on auth.users
  for each row execute function kensei_private.sync_profile();

-- Guard: nobody (including other admins via the API) can create a second master,
-- demote, disable, or delete the master admin.
create or replace function kensei_private.guard_profiles() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  confirmed boolean;
begin
  if tg_op = 'DELETE' then
    if old.role = 'MASTER_ADMIN' then
      raise exception 'The Master Administrator cannot be deleted';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.role = 'MASTER_ADMIN' then
    if new.role <> 'MASTER_ADMIN' or new.disabled then
      raise exception 'The Master Administrator cannot be demoted or disabled';
    end if;
  end if;
  if new.role = 'MASTER_ADMIN' then
    select (u.email_confirmed_at is not null) into confirmed
      from auth.users u where u.id = new.id;
    if lower(new.email) <> kensei_private.master_email() or not coalesce(confirmed,false) then
      raise exception 'MASTER_ADMIN is reserved for the verified owner account';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_profiles_trg on public.profiles;
create trigger guard_profiles_trg
  before insert or update or delete on public.profiles
  for each row execute function kensei_private.guard_profiles();

revoke all on schema kensei_private from public, anon, authenticated;

insert into public.app_settings(key, value) values
  ('maintenance', '{"enabled": false, "message": ""}'),
  ('limits', '{"requests_per_minute": 20, "platform_requests_per_day": 200}'),
  ('router', '{"modes": {"fast": [{"provider":"pollinations","model":"openai-fast"}], "balanced": [{"provider":"pollinations","model":"openai-fast"}], "advanced": [{"provider":"pollinations","model":"openai-fast"}]}, "fallback": ["pollinations"], "slow_ttft_ms": 4000}'),
  ('notifications', '{"enabled": false, "events": ["deploy_success","deploy_failed","critical_error","security_alert","release_available","backend_outage","admin_action"]}'),
  ('version', '{"current": "4.0.0"}')
on conflict (key) do nothing;
