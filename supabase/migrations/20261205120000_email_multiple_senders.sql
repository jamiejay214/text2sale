-- More than one sending address per account (e.g. news.text2sale.com and
-- an insurance agency's own domain). Each campaign picks one; the default is
-- used where nothing was picked (older campaigns, inbox replies).
alter table public.email_senders drop constraint if exists email_senders_user_id_key;
alter table public.email_senders add column if not exists is_default boolean not null default false;
update public.email_senders set is_default = true
  where id in (select distinct on (user_id) id from public.email_senders order by user_id, created_at);
create unique index if not exists email_senders_one_default on public.email_senders (user_id) where is_default;
create unique index if not exists email_senders_user_domain on public.email_senders (user_id, domain);
alter table public.email_campaigns add column if not exists sender_id uuid references public.email_senders(id) on delete set null;
