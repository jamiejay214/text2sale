-- Run once in the Palm & Polish Supabase project (fmhjvapgmhptgoalzsmt)
-- so the Command Center can chart site visits. Only the service role
-- (the Command Center server) can read or write this table.
create table if not exists public.website_visits (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  page text,
  device_type text,
  source text,
  visitor_id text,
  region text,
  country text
);
alter table public.website_visits enable row level security;
create index if not exists website_visits_created_at_idx on public.website_visits (created_at);

create or replace function public.command_visit_charts()
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
with visits as materialized (
 select created_at,page,country,region, device_type, source from public.website_visits where created_at>=now()-interval '30 days'
), origins as (select device_type,source from visits), dims as (
 select 'pages' kind,coalesce(nullif(split_part(split_part(regexp_replace(page,'^https?://[^/]+',''),'?',1),'#',1),''),'/') label,count(*) value from visits group by 2
 union all select 'geo',region,count(*) from visits where country='US' and region is not null group by 2
 union all select 'devices',coalesce(nullif(device_type,''),'Unknown'),count(*) from origins group by 2
 union all select 'sources',coalesce(nullif(source,''),'Direct'),count(*) from origins group by 2
), ranked as (select *,row_number() over(partition by kind order by value desc,label) r from dims),
series as (select kind,jsonb_agg(jsonb_build_object('label',label,'value',value) order by r) items from ranked where r<=6 or kind='geo' group by kind),
daily as (select (created_at at time zone 'America/New_York')::date as day,count(*) n from visits group by 1)
select jsonb_build_object('daily',(select jsonb_object_agg(to_char(day,'Mon FMDD'),n) from daily),'series',(select jsonb_object_agg(kind,items) from series))
$function$;
revoke execute on function public.command_visit_charts() from public, anon, authenticated;
grant execute on function public.command_visit_charts() to service_role;
