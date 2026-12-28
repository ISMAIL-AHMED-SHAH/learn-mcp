-- 0002: first normal form. Rule: one value per cell, no repeating groups.
-- Broken by: staging.flat_sales.product_name, which sometimes holds "Notebook A5, Stapler".
-- Fix: one row per (line, product). The split-off product takes its category and price
-- from its latest single-product sale.
create table staging.sales_1nf as
with ref as (
  select distinct on (product_name) product_name, category, unit_price
  from staging.flat_sales
  where position(',' in product_name) = 0
  order by product_name, order_date desc, line_id desc
),
split as (
  select f.line_id, f.org_id, f.order_id, f.order_date, f.customer_name, f.customer_email,
         f.customer_city, trim(p.item) as product_name, f.category, f.unit_price, f.quantity, p.pos
  from staging.flat_sales f
  cross join lateral unnest(string_to_array(f.product_name, ',')) with ordinality as p(item, pos)
)
select s.line_id, s.org_id, s.order_id, s.order_date, s.customer_name, s.customer_email,
       s.customer_city, s.product_name,
       case when s.pos = 1 then s.category   else r.category   end as category,
       case when s.pos = 1 then s.unit_price else r.unit_price end as unit_price,
       s.quantity
from split s
left join ref r on r.product_name = s.product_name;

alter table staging.sales_1nf add primary key (line_id, product_name);