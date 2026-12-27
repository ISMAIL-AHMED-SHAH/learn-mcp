// Six named business questions: the ones get_sales_summary cannot answer. Every query is fixed SQL that
// was written and reviewed here. The model only picks a name, never writes SQL.
// $1 is always the company (org_id) from the verified token. $2 is a row limit (1 to 20).

export const QUESTION_NAMES = [
  "revenue_by_category",
  "revenue_by_city",
  "average_order_value",
  "repeat_customers",
  "slowest_products",
  "price_changes",
] as const;
export type QuestionName = (typeof QUESTION_NAMES)[number];

export type Question = { title: string; sql: string };

export const QUESTIONS: Record<QuestionName, Question> = {
  revenue_by_category: {
    title: "Revenue and units sold in each product category",
    sql: `select c.name as category,
       round(sum(oi.quantity * oi.unit_price), 2)::float8 as revenue,
       sum(oi.quantity)::int as units_sold
from public.order_items oi
join public.products p on p.org_id = oi.org_id and p.id = oi.product_id
join public.categories c on c.org_id = p.org_id and c.id = p.category_id
where oi.org_id = $1
group by c.id, c.name
order by revenue desc`,
  },
  revenue_by_city: {
    title: "Revenue and number of orders for each customer city",
    sql: `select cu.city,
       round(sum(oi.quantity * oi.unit_price), 2)::float8 as revenue,
       count(distinct o.id)::int as orders
from public.orders o
join public.customers cu on cu.org_id = o.org_id and cu.id = o.customer_id
join public.order_items oi on oi.org_id = o.org_id and oi.order_id = o.id
where o.org_id = $1
group by cu.city
order by revenue desc`,
  },
  average_order_value: {
    title: "Average, smallest and largest order value",
    sql: `select count(*)::int as orders,
       round(avg(total), 2)::float8 as average_order_value,
       round(min(total), 2)::float8 as smallest_order,
       round(max(total), 2)::float8 as largest_order
from (
  select o.id, sum(oi.quantity * oi.unit_price) as total
  from public.orders o
  join public.order_items oi on oi.org_id = o.org_id and oi.order_id = o.id
  where o.org_id = $1
  group by o.id
) t`,
  },
  repeat_customers: {
    title: "Customers with more than one order (uses the limit)",
    sql: `select cu.name as customer, cu.city, count(*)::int as orders,
       min(o.order_date)::text as first_order, max(o.order_date)::text as latest_order
from public.customers cu
join public.orders o on o.org_id = cu.org_id and o.customer_id = cu.id
where cu.org_id = $1
group by cu.id, cu.name, cu.city
having count(*) > 1
order by orders desc, cu.name
limit $2`,
  },
  slowest_products: {
    title: "Products that sold the fewest units (uses the limit)",
    sql: `select p.name as product, coalesce(sum(oi.quantity), 0)::int as units_sold
from public.products p
left join public.order_items oi on oi.org_id = p.org_id and oi.product_id = p.id
where p.org_id = $1
group by p.id, p.name
order by units_sold, p.name
limit $2`,
  },
  price_changes: {
    title: "Products whose sale price differs from today's catalog price",
    sql: `select p.name as product, p.list_price::float8 as current_list_price,
       min(oi.unit_price)::float8 as lowest_price_sold, max(oi.unit_price)::float8 as highest_price_sold
from public.products p
join public.order_items oi on oi.org_id = p.org_id and oi.product_id = p.id
where p.org_id = $1
group by p.id, p.name, p.list_price
having min(oi.unit_price) <> max(oi.unit_price) or min(oi.unit_price) <> p.list_price
order by p.name`,
  },
};
