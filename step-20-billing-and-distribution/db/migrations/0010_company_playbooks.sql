-- 0010: one playbook per company: its sales targets, product terms and sign-off steps.
-- They are plain data. src/skills.ts quotes them inside the company-playbook skill, and nothing
-- on the server ever acts on them. The limits here repeat the ones in src/playbook.ts, so a
-- script that skips the tool cannot store a huge text either.
create table public.company_playbooks (
  org_id                 text primary key,
  monthly_revenue_target numeric(12,2) check (monthly_revenue_target >= 0),
  monthly_order_target   integer check (monthly_order_target >= 0),
  product_terms          text[] not null default '{}'
    check (cardinality(product_terms) <= 10 and length(array_to_string(product_terms, '')) <= 2000),
  sign_off_steps         text[] not null default '{}'
    check (cardinality(sign_off_steps) <= 10 and length(array_to_string(sign_off_steps, '')) <= 2000),
  updated_at             timestamptz not null default now(),
  updated_by             text
);

alter table public.company_playbooks enable row level security;
alter table public.company_playbooks force row level security;
create policy tenant_isolation on public.company_playbooks for all to public
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
grant select, insert, update on public.company_playbooks to stockroom_app;
revoke truncate on public.company_playbooks from public, stockroom_app, current_user;
