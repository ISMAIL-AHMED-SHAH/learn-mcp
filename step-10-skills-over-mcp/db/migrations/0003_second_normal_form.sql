-- 0003: second normal form. Rule: in a table with a composite key, every other column
-- must depend on the WHOLE key. Here the natural key is (order_id, product_name), but:
--   order_date, customer_* depend on order_id alone, and
--   category, list price depend on product_name alone.
-- Fix: split into orders, products and order lines.
-- Rule for rows that disagree about the same order: the most recently typed row wins.
create table staging.orders_2nf as
select distinct on (order_id) order_id, org_id, order_date,
       customer_name, customer_email, customer_city
from staging.sales_1nf
order by order_id, line_id desc;
alter table staging.orders_2nf add primary key (order_id);

create table staging.products_2nf as
select distinct on (product_name) product_name, category, unit_price as list_price
from staging.sales_1nf
order by product_name, order_date desc, line_id desc;
alter table staging.products_2nf add primary key (product_name);

create table staging.order_lines_2nf as
select order_id, product_name, sum(quantity)::integer as quantity, max(unit_price) as unit_price
from staging.sales_1nf
group by order_id, product_name;
alter table staging.order_lines_2nf add primary key (order_id, product_name);