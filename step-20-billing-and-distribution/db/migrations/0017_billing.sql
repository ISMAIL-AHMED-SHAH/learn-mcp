-- 0017: plans and payment (step 20). Three tables, all with forced row-level security.
-- They exist in every tenant database, because the same migrations run everywhere, but like public.tenants only the
-- SHARED database's copy is ever used: a message from Stripe arrives before the server knows the company.

-- What a company has paid for. No row = the Free plan. Only src/stripe-webhook.ts writes here (ARCHITECTURE.md, rule 13).
create table public.company_plans (
  org_id     text primary key,
  plan       text not null check (plan in ('free', 'pro', 'team')),
  status     text not null, -- Stripe's own word for the subscription, such as active, past_due or canceled
  ends_at    timestamptz,   -- set when the subscription was cancelled but still runs to the end of its month
  updated_at timestamptz not null default now()
);

-- Which company a Stripe ID belongs to. Written by this server when it creates the customer or the checkout.
create table public.billing_refs (
  stripe_id  text primary key check (length(stripe_id) between 5 and 255),
  org_id     text not null,
  kind       text not null check (kind in ('customer', 'checkout')),
  created_at timestamptz not null default now()
);
-- One Stripe customer for each company, even when two admins press the button at the same moment.
create unique index billing_refs_one_customer_idx on public.billing_refs (org_id) where kind = 'customer';

-- The events that were handled, so that the same one works only once.
create table public.stripe_events (
  event_id    text primary key,
  org_id      text not null,
  type        text not null,
  received_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['company_plans', 'billing_refs', 'stripe_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format(
      'create policy tenant_isolation on public.%I for all to public
         using (org_id = current_setting(''app.tenant_id'', true))
         with check (org_id = current_setting(''app.tenant_id'', true))', t);
    execute format('revoke truncate on public.%I from public, stockroom_app, current_user', t);
  end loop;
end $$;
grant select, insert, update on public.company_plans to stockroom_app;
-- A reference or an event that could be changed would prove nothing.
grant select, insert on public.billing_refs, public.stripe_events to stockroom_app;

-- THE ONE LOOKUP WITHOUT A COMPANY. A webhook has no signed-in user, so no company is set and the policy above hides
-- every row. This second policy shows one row: the one whose exact Stripe ID is being asked for. Nobody can list them.
create policy by_exact_stripe_id on public.billing_refs for select to public
  using (stripe_id = current_setting('app.stripe_id', true));

-- Asks for one ID, answers with the company and nothing else, and closes the door again. It runs with the rights of
-- the caller (security invoker), so it can do nothing that the caller could not.
create function public.company_of_stripe_id(wanted text) returns text
language plpgsql security invoker set search_path = '' as $$
declare found_org text;
begin
  perform set_config('app.stripe_id', wanted, true);
  select org_id into found_org from public.billing_refs where stripe_id = wanted;
  perform set_config('app.stripe_id', '', true);
  return found_org;
end $$;
revoke execute on function public.company_of_stripe_id(text) from public;
grant execute on function public.company_of_stripe_id(text) to stockroom_app;
