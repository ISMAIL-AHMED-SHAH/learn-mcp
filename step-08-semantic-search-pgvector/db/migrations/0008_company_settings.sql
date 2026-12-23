-- 0008: per-company settings and limits. One row per company, in the company's own database,
-- under the same forced row-level security as every business table.
create table public.company_settings (
  org_id                  text primary key,
  currency                text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  fiscal_year_start_month smallint not null default 1 check (fiscal_year_start_month between 1 and 12),
  sales_threshold         numeric(12,2) not null default 1000 check (sales_threshold >= 0),
  updated_at              timestamptz not null default now(),
  updated_by              text
);

alter table public.company_settings enable row level security;
alter table public.company_settings force row level security;
create policy tenant_isolation on public.company_settings for all to public
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
grant select, insert, update on public.company_settings to stockroom_app;
revoke truncate on public.company_settings from public, stockroom_app, current_user;
