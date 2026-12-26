-- 0016: the audit log (src/audit.ts). Who called which tool, when, and how it ended. No arguments and no results.
create table public.audit_log (
  org_id      text not null,
  id          bigint generated always as identity,
  at          timestamptz not null default clock_timestamp(),
  user_id     text not null,
  action      text not null check (length(action) <= 100),
  outcome     text not null check (outcome in ('ok', 'error', 'forbidden', 'asked', 'not_confirmed')),
  duration_ms integer not null,
  request_id  uuid not null,
  primary key (org_id, id)
);
create index audit_log_org_at_idx on public.audit_log (org_id, at desc);

alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;
create policy tenant_isolation on public.audit_log for all to public
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
-- A record that can be changed proves nothing: the connector may only add rows and read them.
grant select, insert on public.audit_log to stockroom_app;
revoke truncate on public.audit_log from public, stockroom_app, current_user;
