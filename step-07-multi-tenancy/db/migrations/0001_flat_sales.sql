-- 0001: the messy spreadsheet. One row per order line, with the customer and the product
-- repeated on every row. Three problems are planted on purpose:
--   1. a price rise for one product part-way through the year,
--   2. one customer who appears with two cities, even inside one order,
--   3. a few rows where a clerk typed two products into one cell.
create schema if not exists staging;

create table staging.flat_sales (
  line_id        integer primary key,
  org_id         text not null default 'demo',
  order_id       integer not null,
  order_date     date not null,
  customer_name  text not null,
  customer_email text not null,
  customer_city  text not null,
  product_name   text not null,
  category       text not null,
  unit_price     numeric(10,2) not null,
  quantity       integer not null
);

with customers(i, name, email, city) as (
  values
    (0,  'Ayesha Takiya',   'ayesha.takiya@example.com',     'Lahore'),
    (1,  'Bilawal Bhutto',  'bilawal.bhutto@example.com',    'Karachi'),
    (2,  'Asadullah',       'asadullah @example.com',        'Karachi'),
    (3,  'Usman Dar',       'usman.dar@example.com',         'Faisalabad'),
    (4,  'Hira Siddiqui',   'hira.siddiqui@example.com',     'Karachi'),
    (5,  'Omar Farooq',     'omar.farooq@example.com',       'Lahore'),
    (6,  'Zainab Lakhani',  'zainab.lakhani@example.com',    'Multan'),
    (7,  'Hamza Sharif',    'hamza.sharif@example.com',      'Rawalpindi'),
    (8,  'Maryam Nawaz',    'maryam.nawaz@example.com',      'Lahore'),
    (9,  'Kamran Tessori',  'kamran.tessori@example.com',    'Lahore'),
    (10, 'Punja Jinah',     'punja.jinah@example.com',       'Hyderabad'),
    (11, 'Zia Khan',        'zia.khan@example.com',          'Quetta')
),
products(i, name, category, price) as (
  values
    (0, 'Notebook A5',             'Stationery',       250.00),
    (1, 'Ballpoint Pens (10 pack)','Stationery',       180.00),
    (2, 'Stapler',                 'Stationery',       420.00),
    (3, 'Desk Lamp',               'Office Furniture', 2400.00),
    (4, 'Office Chair',            'Office Furniture', 18500.00),
    (5, 'Standing Desk Mat',       'Office Furniture', 3200.00),
    (6, 'USB-C Hub',               'Electronics',      6800.00),
    (7, 'Wireless Mouse',          'Electronics',      2900.00),
    (8, 'Webcam HD',               'Electronics',      8400.00),
    (9, 'Whiteboard 90x60',        'Office Furniture', 5200.00)
),
lines as (
  select n, ((n - 1) / 2) + 1 as order_id, ((n - 1) % 2) as pos
  from generate_series(1, 500) as n
)
insert into staging.flat_sales
  (line_id, order_id, order_date, customer_name, customer_email, customer_city,
   product_name, category, unit_price, quantity)
select l.n, l.order_id, date '2026-01-01' + ((l.order_id * 11) % 365),
       c.name, c.email, c.city, p.name, p.category, p.price, 1 + ((l.n * 5) % 4)
from lines l
join customers c on c.i = (l.order_id * 7) % 12
join products  p on p.i = ((l.order_id * 3) + (l.pos * 4)) % 10;

update staging.flat_sales set unit_price = 275.00
 where product_name = 'Notebook A5' and order_date >= date '2026-07-01';

update staging.flat_sales set customer_city = 'Islamabad'
 where customer_email = 'ayesha.khan@example.com'
   and order_date >= date '2026-09-01' and line_id % 2 = 0;

update staging.flat_sales set product_name = product_name || ', Stapler'
 where line_id in (41, 187, 322) and product_name <> 'Stapler';