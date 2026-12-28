-- 0005: two roles. The OWNER role (the one running this file) changes the schema.
-- The Worker signs in as stockroom_app, which can only read and write business rows.
--
-- The role is made here in SQL, not in the Neon console: a console or API role joins
-- neon_superuser and gets BYPASSRLS, which skips every policy.
-- No password here, because this file is in git. scripts/set-app-password.mjs turns login on.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'stockroom_app') then
    create role stockroom_app with nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end $$;

revoke create on schema public from public;
grant usage on schema public to stockroom_app;
grant usage on schema staging to stockroom_app;

grant select, insert, update, delete on
  public.customers, public.categories, public.products, public.orders, public.order_items
  to stockroom_app;

-- The shared sample spreadsheet is read-only for the server.
grant select on staging.flat_sales to stockroom_app;
