-- Instant replies from the Marketing Agent.
--
-- A watcher on the owner's Mac starts the agent within about a minute of a new
-- Command Center message. Those quick runs answer through this function, which
-- only marks messages answered and queues one phone notification. It does not
-- touch marketing_agent_runs, so the panel keeps showing the latest scheduled
-- morning/evening report. Same agent key check as marketing_agent_ingest.

create or replace function public.marketing_agent_reply(p_key text, p_replies jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  r jsonb;
  v_count integer := 0;
  v_first text;
  v_rows integer;
begin
  if not private.marketing_agent_key_ok(p_key) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if jsonb_typeof(p_replies) is distinct from 'array' or jsonb_array_length(p_replies) > 50 then
    raise exception 'replies must be an array of at most 50' using errcode = '22023';
  end if;

  for r in select * from jsonb_array_elements(p_replies) loop
    continue when coalesce(r->>'reply', '') = '';
    update public.marketing_agent_messages
      set status = 'answered', reply = left(r->>'reply', 8000), replied_at = now(), answered_in_run = 'command'
      where id = (r->>'message_id')::uuid and status = 'new';
    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      v_count := v_count + 1;
      v_first := coalesce(v_first, r->>'reply');
    end if;
  end loop;

  if v_count > 0 then
    insert into public.command_notifications (event_key, kind, title, body, url)
    values ('marketing-agent-reply-' || gen_random_uuid(), 'marketing',
            'Marketing Agent replied' || case when v_count > 1 then ' (' || v_count || ' messages)' else '' end,
            left(v_first, 300), '/command#marketing-agent');
  end if;
  return v_count;
end $$;

revoke all on function public.marketing_agent_reply(text, jsonb) from public;
grant execute on function public.marketing_agent_reply(text, jsonb) to anon, authenticated;
