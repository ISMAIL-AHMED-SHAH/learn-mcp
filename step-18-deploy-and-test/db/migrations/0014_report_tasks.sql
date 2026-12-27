-- 0014: a report is also an MCP task (src/tasks.ts). It covers a period instead of one calendar year, can wait
-- for its owner to confirm its size, can be cancelled, and counts the orders it has read.
alter table public.reports
  add column first_day     date,
  add column last_day      date,
  add column orders_total  integer, -- orders in the period, counted when the run starts
  add column orders_read   integer not null default 0,
  add column updated_at    timestamptz not null default now();

-- Row-level security is forced, also for the owner of the table, so an UPDATE here would find no rows.
alter table public.reports no force row level security;
update public.reports set first_day = make_date(year, 1, 1), last_day = make_date(year, 12, 31),
  updated_at = coalesce(published_at, created_at);
alter table public.reports force row level security;

drop index public.reports_one_unfinished_idx;
alter table public.reports
  alter column first_day set not null,
  alter column last_day set not null,
  drop column year,
  drop constraint reports_state_check,
  drop constraint reports_check2, -- the rule about ended_reason, without a name of its own in 0013
  add constraint reports_state_check
    check (state in ('running', 'confirming', 'waiting', 'published', 'refused', 'expired', 'failed', 'cancelled')),
  add constraint reports_ended_reason_check
    check ((state in ('refused', 'expired', 'failed', 'cancelled')) = (ended_reason is not null)),
  add constraint reports_period_check check (first_day <= last_day);

-- One unfinished report per person and period.
create unique index reports_one_unfinished_idx on public.reports (org_id, created_by, first_day, last_day)
  where state in ('running', 'confirming', 'waiting');
