-- Run once in the Palm & Polish Supabase project (fmhjvapgmhptgoalzsmt).
-- Engagement events from t2s.js (data-site="palm"): scroll depth, time on
-- page, button clicks, form starts (field NAMES only, never values) and
-- outbound link clicks. Service role only — no anon/authenticated policies.
create table if not exists public.website_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visitor_id text,
  session_id text,
  path text,
  kind text not null,
  detail text,
  value text
);
alter table public.website_events enable row level security;
create index if not exists website_events_created_at_idx on public.website_events (created_at);

create table if not exists public.website_exits (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visitor_id text,
  session_id text,
  from_path text,
  to_url text,
  to_domain text
);
alter table public.website_exits enable row level security;
create index if not exists website_exits_created_at_idx on public.website_exits (created_at);

-- 30-day engagement summary for the Command Center.
create or replace function public.command_activity_summary()
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
with ev as materialized (
  select * from public.website_events where created_at >= now() - interval '30 days'
), eng as (
  select value::numeric as ms, detail::numeric as scroll
  from ev where kind = 'engagement' and value ~ '^[0-9]+$' and detail ~ '^[0-9]+$'
), ctas as (
  select detail label, count(*) value from ev where kind = 'cta_click' and detail is not null
  group by 1 order by 2 desc, 1 limit 6
), exits as (
  select coalesce(to_domain, 'unknown') label, count(*) value from public.website_exits
  where created_at >= now() - interval '30 days' group by 1 order by 2 desc, 1 limit 6
)
select jsonb_build_object(
  'avgSeconds', coalesce(round((select avg(least(ms, 1800000)) from eng) / 1000), 0),
  'avgScroll', coalesce(round((select avg(scroll) from eng)), 0),
  'readToBottom', (select count(distinct coalesce(session_id, id::text)) from ev where kind = 'scroll_90'),
  'formStarts', (select count(distinct coalesce(session_id, id::text)) from ev where kind = 'form_start'),
  'ctaClicks', (select count(*) from ev where kind = 'cta_click'),
  'exitClicks', (select count(*) from public.website_exits where created_at >= now() - interval '30 days'),
  'topCtas', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'value', value)) from ctas), '[]'::jsonb),
  'topExits', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'value', value)) from exits), '[]'::jsonb)
)
$function$;
revoke execute on function public.command_activity_summary() from public, anon, authenticated;
grant execute on function public.command_activity_summary() to service_role;
