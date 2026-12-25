-- 0006: row-level security on every table the server can read.
-- USING decides which rows a query may see, update or delete.
-- WITH CHECK decides which rows may be written.
-- With no company set, current_setting(..., true) gives null (or '' after a transaction that
-- set it), which matches no row: it fails closed.
-- FORCE makes the policies apply to the table's owner too.
do $$
declare t text;
begin
  foreach t in array array['customers', 'categories', 'products', 'orders', 'order_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format(
      'create policy tenant_isolation on public.%I for all to public
         using (org_id = current_setting(''app.tenant_id'', true))
         with check (org_id = current_setting(''app.tenant_id'', true))', t);
    -- Row-level security does not apply to TRUNCATE, so nobody keeps the right.
    execute format('revoke truncate on public.%I from public, stockroom_app, current_user', t);
  end loop;
end $$;

-- The sample spreadsheet belongs to no real company: everyone may read its "demo" rows,
-- and only those.
alter table staging.flat_sales enable row level security;
alter table staging.flat_sales force row level security;
create policy shared_sample on staging.flat_sales for all to public
  using (org_id = 'demo') with check (org_id = 'demo');
revoke truncate on staging.flat_sales from public, stockroom_app, current_user;
