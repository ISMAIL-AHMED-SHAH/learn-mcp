-- 0003: buying in the market at a higher price because something ran out (asked for by the first client, CLIENT.md).
-- What was paid, and what one unit costs from the usual supplier on that day, are kept with the movement: the
-- supplier's cost can change tomorrow, and the extra cost of today must stay the same.
-- It only adds, so the version before this one keeps working with it.
alter table public.stock_movements
  add column paid_total numeric(12, 2) check (paid_total >= 0),
  add column normal_unit_cost numeric(12, 2) check (normal_unit_cost >= 0),
  drop constraint stock_movements_reason_check,
  add constraint stock_movements_reason_check check (reason in ('opening', 'sold', 'damaged', 'returned_by_customer', 'returned_to_supplier', 'count_correction', 'delivery', 'urgent_purchase')),
  add constraint stock_movements_urgent_check check (case when reason = 'urgent_purchase' then change > 0 and paid_total is not null else paid_total is null and normal_unit_cost is null end);
