-- 0013: yearly sales reports, built by a Workflow (src/report-workflow.ts).
-- One row per run. The row says whose run it is, how far it is, and holds the finished report. It is
-- written BEFORE the Workflow starts, so a run that is not in this table belongs to nobody.
create table public.reports (
  org_id       text not null,
  id           uuid not null, -- also the ID of the Workflow run
  created_by   text not null,
  year         integer not null check (year between 2000 and 2100),
  state        text not null default 'running'
               check (state in ('running', 'waiting', 'published', 'refused', 'expired', 'failed')),
  current_step text not null default 'waiting to start',
  created_at   timestamptz not null default now(),
  summary      jsonb,
  approved_by  text,
  published_at timestamptz,
  ended_reason text, -- a sentence for the user
  primary key (org_id, id),
  check (state not in ('waiting', 'published') or summary is not null),
  check ((state = 'published') = (approved_by is not null and published_at is not null)),
  check ((state in ('refused', 'expired', 'failed')) = (ended_reason is not null))
);
create index reports_org_created_idx on public.reports (org_id, created_at desc);
-- A repeated call must not start a second run: one unfinished report per person and year.
create unique index reports_one_unfinished_idx on public.reports (org_id, created_by, year)
  where state in ('running', 'waiting');

alter table public.reports enable row level security;
alter table public.reports force row level security;
create policy tenant_isolation on public.reports for all to public
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
grant select, insert, update on public.reports to stockroom_app;
revoke truncate on public.reports from public, stockroom_app, current_user;
