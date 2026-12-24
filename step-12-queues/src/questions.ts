// Ten named business questions and four design comparisons. Every query is fixed SQL that
// was written and reviewed here. The model only picks a name, never writes SQL.
// $1 is always the company (org_id) from the verified token. $2 is a row limit (1 to 20).

export const QUESTION_NAMES = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_category",
  "revenue_by_city",
  "orders_per_month",
  "average_order_value",
  "repeat_customers",
  "slowest_products",
  "price_changes",
] as const;
export type QuestionName = (typeof QUESTION_NAMES)[number];

export type Question = { title: string; sql: string };

export const QUESTIONS: Record<QuestionName, Question> = {
  monthly_revenue: {
    title: "Revenue and number of orders for each month",
    sql: `select to_char(date_trunc('month', o.order_date), 'YYYY-MM') as month,
       round(sum(oi.quantity * oi.unit_price), 2)::float8 as revenue,
       count(distinct o.id)::int as orders
from public.orders o
join public.order_items oi on oi.org_id = o.org_id and oi.order_id = o.id
where o.org_id = $1
group by 1 order by 1`,
  },
  top_products: {
    title: "Best-selling products by revenue (uses the limit)",
    sql: `select p.name as product, c.name as category,
       sum(oi.quantity)::int as units_sold,
       round(sum(oi.quantity * oi.unit_price), 2)::float8 as revenue
from public.order_items oi
join public.products p on p.org_id = oi.org_id and p.id = oi.product_id
join public.categories c on c.org_id = p.org_id and c.id = p.category_id
where oi.org_id = $1
group by p.id, p.name, c.name
order by revenue desc, p.name
limit $2`,
  },
  best_customers: {
    title: "Customers who spent the most (uses the limit)",
    sql: `select cu.name as customer, cu.city,
       count(distinct o.id)::int as orders,
       round(sum(oi.quantity * oi.unit_price), 2)::float8 as revenue
from public.customers cu
join public.orders o on o.org_id = cu.org_id and o.customer_id = cu.id
join public.order_items oi on oi.org_id = o.org_id and oi.order_id = o.id
where cu.org_id = $1
group by cu.id, cu.name, cu.city
order by revenue desc, cu.name
limit $2`,
  },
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
  orders_per_month: {
    title: "Number of orders placed each month",
    sql: `select to_char(date_trunc('month', order_date), 'YYYY-MM') as month, count(*)::int as orders
from public.orders
where org_id = $1
group by 1 order by 1`,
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

export const COMPARISON_NAMES = [
  "revenue_by_category",
  "customer_city",
  "product_price",
  "split_cells",
] as const;
export type ComparisonName = (typeof COMPARISON_NAMES)[number];

export type Comparison = { title: string; flat: string; normalized: string; explanation: string };

// The flat spreadsheet is the shared sample file (company "demo"), the same for everyone.
// The normalized side always reads only the signed-in company's own rows ($1).
export const COMPARISONS: Record<ComparisonName, Comparison> = {
  revenue_by_category: {
    title: "Revenue by category, asked of both designs",
    flat: `select category, round(sum(quantity * unit_price), 2)::float8 as revenue
from staging.flat_sales where org_id = 'demo'
group by category order by revenue desc`,
    normalized: QUESTIONS.revenue_by_category.sql,
    explanation:
      "In the flat table a cell holding two products ('Desk Lamp, Stapler') is one line with one category and one price, so the second product's sales are never counted: Stationery comes out short by the hidden staplers. The normalized design has one row per product on each order, so every product counts under its own category.",
  },
  customer_city: {
    title: "Customers who appear with more than one city",
    flat: `select customer_name as customer, count(distinct customer_city)::int as cities_on_file,
       string_agg(distinct customer_city, ', ') as cities
from staging.flat_sales where org_id = 'demo'
group by customer_name having count(distinct customer_city) > 1
order by customer_name`,
    normalized: `select name as customer, 1 as cities_on_file, city as cities
from public.customers
where org_id = $1
  and name in (select customer_name from staging.flat_sales where org_id = 'demo'
               group by customer_name having count(distinct customer_city) > 1)
order by name`,
    explanation:
      "In the flat table the city is repeated on every line, so a customer can have two cities (an update anomaly). In the normalized design the city is stored once on the customer, so there is only one.",
  },
  product_price: {
    title: "Products that appear with more than one price",
    flat: `select product_name as product, count(distinct unit_price)::int as prices_on_file,
       min(unit_price)::float8 as lowest, max(unit_price)::float8 as highest
from staging.flat_sales
where org_id = 'demo' and position(',' in product_name) = 0
group by product_name having count(distinct unit_price) > 1
order by product_name`,
    normalized: `select p.name as product, 1 as prices_on_file,
       p.list_price::float8 as lowest, p.list_price::float8 as highest
from public.products p
where p.org_id = $1
  and p.name in (select product_name from staging.flat_sales
                 where org_id = 'demo' and position(',' in product_name) = 0
                 group by product_name having count(distinct unit_price) > 1)
order by p.name`,
    explanation:
      "The flat table repeats the price on every line, so one product has two prices and nobody knows which is current. The normalized catalog has one current price per product. Each order line keeps the price at the time of sale on purpose (order_items.unit_price), so old sales do not change when the catalog price does.",
  },
  split_cells: {
    title: "Rows where one cell holds two products",
    flat: `select line_id, order_id, product_name as flat_cell
from staging.flat_sales
where org_id = 'demo' and position(',' in product_name) > 0
order by line_id`,
    normalized: `select f.order_id, f.product_name as flat_cell, count(oi.product_id)::int as order_lines_in_normalized
from staging.flat_sales f
left join public.order_items oi on oi.org_id = $1 and oi.order_id = f.order_id
where f.org_id = 'demo' and position(',' in f.product_name) > 0
group by f.line_id, f.order_id, f.product_name
order by f.line_id`,
    explanation:
      "A cell like 'Notebook A5, Stapler' breaks first normal form: one cell, two values, so nothing can total or count the products properly. In the normalized design each product on an order is its own row in order_items.",
  },
};