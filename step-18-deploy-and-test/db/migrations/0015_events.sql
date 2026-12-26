-- 0015: business events (src/events.ts). This table is the OUTBOX: an event is written in the same transaction
-- as the change that caused it, so both are saved or neither is. It is also the history that apps catch up from.
create table public.events (
  org_id       text not null,
  seq          bigint not null, -- 1, 2, 3, ... inside one company, in the order the changes were saved
  id           uuid not null default gen_random_uuid(), -- the same in every delivery, so a copy can be ignored
  name         text not null check (name in ('order.created', 'sales.threshold_reached')),
  occurred_at  timestamptz not null default clock_timestamp(),
  data         jsonb not null,
  published_at timestamptz, -- null until it was handed to every subscriber
  primary key (org_id, seq),
  unique (org_id, id)
);
create index events_unpublished_idx on public.events (org_id, seq) where published_at is null;
create index events_org_name_idx on public.events (org_id, name, seq desc);
-- A second lock against telling the same thing twice: one event per order, and one per month and threshold.
create unique index events_one_per_order_idx on public.events (org_id, (data ->> 'order_id')) where name = 'order.created';
create unique index events_one_per_threshold_idx on public.events (org_id, (data ->> 'month'), (data ->> 'threshold'))
  where name = 'sales.threshold_reached';

alter table public.events enable row level security;
alter table public.events force row level security;
create policy tenant_isolation on public.events for all to public
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
-- What happened cannot be rewritten: the connector may only mark an event as published.
grant select, insert, update (published_at) on public.events to stockroom_app;
revoke truncate on public.events from public, stockroom_app, current_user;
