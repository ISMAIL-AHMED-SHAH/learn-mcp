-- 0002: who may do what. The OWNER role (the one running this file) changes the schema. The Worker signs in as
-- stockroom_app, which sees only the rows of the company that is set for its transaction.
--
-- The role is made here in SQL, not in the Neon console: a console role joins neon_superuser and gets BYPASSRLS,
-- which skips every policy. No password here, because this file is in git. scripts/set-app-password.mjs sets it.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'stockroom_app') then
    create role stockroom_app with nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end $$;

revoke create on schema public from public;
grant usage on schema public to stockroom_app;

do $$
declare t text;
begin
  foreach t in array array['suppliers', 'products', 'supplier_products', 'purchase_orders', 'purchase_order_lines',
                           'stock_movements', 'company_settings', 'company_playbooks', 'audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t); -- for the owner too
    execute format('create policy tenant_isolation on public.%I for all to public
      using (org_id = current_setting(''app.tenant_id'', true)) with check (org_id = current_setting(''app.tenant_id'', true))', t);
    -- TRUNCATE ignores row-level security, so nobody keeps the right to it.
    execute format('revoke truncate on public.%I from public, stockroom_app, current_user', t);
  end loop;
end $$;

grant select, insert, update on public.suppliers, public.products, public.supplier_products, public.purchase_orders,
  public.company_settings, public.company_playbooks to stockroom_app;
-- History: a movement, an order's lines and a log row are written once. A mistake is corrected with a new movement.
grant select, insert on public.stock_movements, public.purchase_order_lines, public.audit_log to stockroom_app;
-- Nothing is ever deleted by the Worker, so it has no right to delete.
