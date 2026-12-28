-- 0007: the tenants table, the tenant router's routing table.
-- A company with no row here is a normal shared-tier company. An enterprise company has a row
-- that names the Hyperdrive binding of its own database.
-- It exists in every tenant database (the same migrations run everywhere), but only the
-- SHARED database's copy is ever read: that is where the router looks.
create table public.tenants (
  org_id     text primary key,
  tier       text not null check (tier in ('shared', 'enterprise')),
  db_binding text not null check (db_binding in ('HYPERDRIVE', 'HYPERDRIVE_ENTERPRISE')),
  created_at timestamptz not null default now(),
  check ((tier = 'shared' and db_binding = 'HYPERDRIVE') or (tier = 'enterprise' and db_binding <> 'HYPERDRIVE'))
);

-- A company reads only its own row. It must never be able to change it: the tier decides
-- which database the company's queries go to, so only the owner (scripts/set-tier.mjs) writes.
alter table public.tenants enable row level security;
alter table public.tenants force row level security;
create policy tenant_isolation on public.tenants for all to public
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
grant select on public.tenants to stockroom_app;
revoke truncate on public.tenants from public, stockroom_app, current_user;
