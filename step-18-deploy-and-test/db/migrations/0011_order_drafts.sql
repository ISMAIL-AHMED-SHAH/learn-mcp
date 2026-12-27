-- 0011: which draft an order came from, so that one draft can never become two orders.
-- The draft itself lives in the user's Durable Object (src/user-state.ts). If submit_draft saves
-- the order but its answer is lost, the next submit sends the same draft_id, finds this row and
-- returns the saved order. The company is part of the key, as in every other key.
-- Orders made without a draft keep null here, and nulls never clash with each other.
-- The table's row-level security and the connector's rights already cover the new column.
alter table public.orders add column draft_id uuid;
alter table public.orders add constraint orders_org_draft_key unique (org_id, draft_id);
