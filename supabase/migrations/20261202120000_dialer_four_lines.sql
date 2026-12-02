-- The predictive dialer may ring up to 4 leads at once (lib/dialer-pacing.ts
-- MAX_DIAL_LINES). Pacing still picks fewer lines whenever four would push
-- abandoned calls past the target.
alter table public.dialer_sessions drop constraint if exists dialer_sessions_max_lines_check;
alter table public.dialer_sessions add constraint dialer_sessions_max_lines_check check (max_lines between 1 and 4);
alter table public.dialer_sessions drop constraint if exists dialer_sessions_lines_check;
alter table public.dialer_sessions add constraint dialer_sessions_lines_check check (lines between 1 and 4);
