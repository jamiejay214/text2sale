-- Marketing Agent panel for the Command Center.
--
-- The owner's AI Marketing Agent (a scheduled Claude run on the owner's Mac)
-- posts each run's results here, reads the owner's messages typed in the
-- Command Center, and posts replies back. The agent authenticates with a
-- random key; only its SHA-256 hash is stored, in Vault as
-- 'marketing_agent_key_sha256' (set separately; never in a migration).

alter table public.command_notifications drop constraint command_notifications_kind_check;
alter table public.command_notifications add constraint command_notifications_kind_check
  check (kind in ('visit','signup','support','test','low_balance','payment','approved','rejected','platform','marketing'));

create table public.marketing_agent_runs (
  id uuid primary key default gen_random_uuid(),
  run_key text not null unique check (run_key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}-(morning|evening|manual)$'),
  run_at timestamptz not null,
  run_type text not null check (run_type in ('morning','evening','manual')),
  headline text not null,
  data jsonb not null default '{}'::jsonb,
  report_md text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index marketing_agent_runs_recent on public.marketing_agent_runs(run_at desc);

create table public.marketing_agent_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  body text not null check (char_length(body) between 1 and 4000),
  status text not null default 'new' check (status in ('new','answered')),
  reply text check (reply is null or char_length(reply) <= 8000),
  replied_at timestamptz,
  answered_in_run text
);
create index marketing_agent_messages_recent on public.marketing_agent_messages(created_at desc);

alter table public.marketing_agent_runs enable row level security;
alter table public.marketing_agent_messages enable row level security;
revoke all on public.marketing_agent_runs, public.marketing_agent_messages from anon, authenticated;
grant all on public.marketing_agent_runs, public.marketing_agent_messages to service_role;

-- Key check shared by the agent's two entry points.
create or replace function private.marketing_agent_key_ok(p_key text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare expected text;
begin
  select decrypted_secret into expected from vault.decrypted_secrets
    where name = 'marketing_agent_key_sha256' limit 1;
  return expected is not null and p_key is not null and char_length(p_key) between 32 and 200
    and encode(extensions.digest(p_key, 'sha256'), 'hex') = expected;
end $$;
revoke all on function private.marketing_agent_key_ok(text) from public, anon, authenticated;

-- Agent → owner: store (or replace) one run, answer messages, push one alert.
create or replace function public.marketing_agent_ingest(p_key text, p_run jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_key text := p_run->>'run_key';
  v_type text := p_run->>'run_type';
  v_head text := left(coalesce(nullif(p_run->>'headline',''), 'New report'), 300);
  r jsonb;
begin
  if not private.marketing_agent_key_ok(p_key) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_column_size(p_run) > 1500000 then
    raise exception 'run too large' using errcode = '22023';
  end if;

  insert into public.marketing_agent_runs (run_key, run_at, run_type, headline, data, report_md)
  values (v_key, coalesce((p_run->>'run_at')::timestamptz, now()), v_type, v_head,
          coalesce(p_run->'data', '{}'::jsonb), left(coalesce(p_run->>'report_md', ''), 200000))
  on conflict (run_key) do update set run_at = excluded.run_at, headline = excluded.headline,
    data = excluded.data, report_md = excluded.report_md, updated_at = now()
  returning id into v_id;

  for r in select * from jsonb_array_elements(coalesce(p_run->'replies', '[]'::jsonb)) loop
    update public.marketing_agent_messages
      set status = 'answered', reply = left(r->>'reply', 8000), replied_at = now(), answered_in_run = v_key
      where id = (r->>'message_id')::uuid;
  end loop;

  insert into public.command_notifications (event_key, kind, title, body, url)
  values ('marketing-agent-' || v_key, 'marketing',
          'Marketing Agent: ' || v_type || ' report ready', v_head, '/command#marketing-agent')
  on conflict (event_key) do nothing;
  return v_id;
end $$;

-- Agent ← owner: the messages still waiting for an answer, oldest first.
create or replace function public.marketing_agent_inbox(p_key text)
returns table (id uuid, created_at timestamptz, body text)
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.marketing_agent_key_ok(p_key) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select m.id, m.created_at, m.body from public.marketing_agent_messages m
    where m.status = 'new' order by m.created_at limit 50;
end $$;

revoke all on function public.marketing_agent_ingest(text, jsonb) from public;
revoke all on function public.marketing_agent_inbox(text) from public;
grant execute on function public.marketing_agent_ingest(text, jsonb) to anon, authenticated;
grant execute on function public.marketing_agent_inbox(text) to anon, authenticated;
