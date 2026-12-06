-- Aggregations computed in Postgres (one round trip) for the router and admin dashboard.
create or replace function public.kensei_model_stats(window_minutes integer default 60)
returns table(provider text, model text, requests bigint, errors bigint,
              p50_ttft_ms double precision, p95_ttft_ms double precision,
              p50_latency_ms double precision, p95_latency_ms double precision)
language sql stable security definer set search_path = '' as $$
  select provider, model, count(*),
         count(*) filter (where status <> 'ok'),
         percentile_cont(0.5) within group (order by ttft_ms) filter (where status = 'ok'),
         percentile_cont(0.95) within group (order by ttft_ms) filter (where status = 'ok'),
         percentile_cont(0.5) within group (order by latency_ms) filter (where status = 'ok'),
         percentile_cont(0.95) within group (order by latency_ms) filter (where status = 'ok')
  from public.usage_events
  where created_at > now() - make_interval(mins => window_minutes)
  group by provider, model
  order by count(*) desc
$$;

create or replace function public.kensei_overview()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'users_total', (select count(*) from public.profiles),
    'admins', (select count(*) from public.profiles where role in ('ADMIN','MASTER_ADMIN')),
    'disabled_users', (select count(*) from public.profiles where disabled),
    'requests_24h', (select count(*) from public.usage_events where created_at > now() - interval '24 hours'),
    'errors_24h', (select count(*) from public.usage_events where created_at > now() - interval '24 hours' and status <> 'ok'),
    'active_users_24h', (select count(distinct user_id) from public.usage_events where created_at > now() - interval '24 hours'),
    'user_key_requests_24h', (select count(*) from public.usage_events where created_at > now() - interval '24 hours' and key_source = 'user'),
    'app_errors_24h', (select count(*) from public.error_events where created_at > now() - interval '24 hours')
  )
$$;

create or replace function public.kensei_user_usage(p_user uuid, days integer default 30)
returns table(day date, provider text, model text, key_source text, requests bigint, completion_chars bigint)
language sql stable security definer set search_path = '' as $$
  select created_at::date, provider, model, key_source, count(*), coalesce(sum(completion_chars),0)
  from public.usage_events
  where user_id = p_user and created_at > now() - make_interval(days => days)
  group by 1,2,3,4 order by 1 desc
$$;

revoke execute on function public.kensei_model_stats(integer) from public, anon, authenticated;
revoke execute on function public.kensei_overview() from public, anon, authenticated;
revoke execute on function public.kensei_user_usage(uuid, integer) from public, anon, authenticated;
grant execute on function public.kensei_model_stats(integer) to service_role;
grant execute on function public.kensei_overview() to service_role;
grant execute on function public.kensei_user_usage(uuid, integer) to service_role;
