# Step 05: Relational databases and normal forms with Neon

Live MCP server: https://learn-mcp-step-05.smile-mcp.workers.dev/mcp

Route: On my own

Hours: about 8 in total (an estimate from the step's length, I did not track the time)

## What I built

The step 4 server now sits on a Neon Postgres sales database. Sign-in stays in D1 (its own database for this step, `learn-mcp-step-05-auth`). The KV notes tools are gone, so this step can never touch step 4's notes. There are three read-only tools: `describe_schema`, `answer_business_question` (ten named questions) and `compare_designs` (four comparisons of the flat spreadsheet against the normalized tables). The model never sends SQL. It picks a name from a fixed list, and the server runs SQL that was written and reviewed in `src/questions.ts`.

## The flat spreadsheet and what is wrong with it

`staging.flat_sales` has 500 rows, one per order line, with the customer and the product repeated on every row. Problems I planted on purpose, and what each one costs:

- **Update anomaly (customer city).** Ayesha Khan is Lahore on some lines and Islamabad on others, even inside one order, because her city is repeated on every line and only some lines were updated.
- **Update anomaly (price).** Notebook A5 is 250 on early lines and 275 from July. The table cannot say which one is the real price.
- **Split cells (breaks 1NF).** Lines 41 and 322 hold two products in one cell ("Desk Lamp, Stapler", "Wireless Mouse, Stapler"). Totals by category lose the second product: the flat file gives Stationery 107,850 and the normalized tables give 109,950, a difference of 2,100.
- **Insert and delete anomalies (concept, not planted in the data).** In a flat table a new product cannot be stored until someone buys it, and deleting a customer's only order deletes the customer's details too.

## First normal form (migration 0002)

Rule: one value per cell, no repeating groups. Broken by `product_name` on lines 41 and 322. Fix: one row per line and product (`staging.sales_1nf`, key `(line_id, product_name)`). The split-off product takes its category and price from its latest single-product sale. 500 rows became 502.

## Second normal form (migration 0003)

Rule: with a composite key, every other column depends on the whole key. The natural key is `(order_id, product_name)`, but `order_date` and the `customer_*` columns depend on `order_id` alone, and `category` and the list price depend on `product_name` alone. Fix: three tables, `orders_2nf` (250 rows), `products_2nf` (10) and `order_lines_2nf` (502). Where rows disagreed about the same order, the most recently typed row wins, so Ayesha's city became Islamabad.

## Third normal form (migration 0004)

Rule: no column depends on another non-key column. In the 2NF tables the customer's name, email and city depend on the customer, not on the order (order, then customer, then city), and the category is a fact about the category, not about the product line. Fix: `customers` (12) and `categories` (3) get their own tables. Final design: `customers`, `categories`, `products`, `orders`, `order_items`.

## A copy kept on purpose

`order_items.unit_price` is the price at the time of the sale. That breaks 3NF deliberately, because a catalog price change must not change old sales. The `price_changes` question shows it: Notebook A5 sold at 250 and 275 while the catalog says 275.

## ER diagram

```mermaid
erDiagram
  customers ||--o{ orders : places
  categories ||--o{ products : groups
  orders ||--|{ order_items : contains
  products ||--o{ order_items : "is sold as"
  customers {
    text org_id PK
    bigint id PK
    text name
    text email
    text city
  }
  categories {
    text org_id PK
    bigint id PK
    text name
  }
  products {
    text org_id PK
    bigint id PK
    bigint category_id FK
    text name
    numeric list_price
  }
  orders {
    text org_id PK
    bigint id PK
    bigint customer_id FK
    date order_date
  }
  order_items {
    text org_id PK
    bigint order_id PK
    bigint product_id PK
    int quantity
    numeric unit_price
  }
```

## How a company's data stays apart

- Every business table has `org_id`, and `org_id` is part of every primary key and every foreign key, for example `foreign key (org_id, customer_id) references customers (org_id, id)`. The database itself refuses an order line that points at another company's order. `test/sales.spec.ts` proves it.
- The company comes only from the verified token (the `org_id` claim chosen when the user connected). It is never a tool input. The role is read from D1 on every request, so removal or demotion applies on the next call.
- Every query takes the company as `$1`. `answer_business_question` also takes a limit (1 to 20, checked by Zod) as `$2`.
- The sample data lives in company `demo`. `npm run seed -- <companyId>` copies it into a real company with a single SQL statement, so it either all lands or none of it does.

## Where I differ from the README, and why

- **No `pg`. I use `@neondatabase/serverless` 1.2.2.** From my office network, connections to Postgres on port 5432 are reset at the first packet, while HTTPS on port 443 works. The serverless driver works over HTTPS and WebSocket, so the Worker, the tests and the migrations run everywhere. Step 6 can bring `pg` back with Hyperdrive.
- I kept `nodejs_als`. The HTTP driver needs no Node layer, so no `nodejs_compat`.
- Tests run against a real Postgres (the `step-05-dev` branch), not a mock. They create two test companies and delete them afterwards.
- The migration runner is `scripts/migrate.mjs`. It applies the numbered files in `db/migrations/` once each, in order, and records them in `schema_migrations`.
- Neon branches: `step-05` is the graded branch. `step-05-dev` is made from `production` (Neon will not allow a child of a branch that has an expiry) and is used locally.

## Limits I know about

- The sample data comes from a formula, so it is very even (every customer has 21 orders). It is good for showing the design, not realistic sales.
- `compare_designs` does not say which of two conflicting values is current, and a model can invent a story around that (ChatGPT said the Lahore entry was the mistake, but the data shows the opposite). Adding dates to the result would fix it.
- The neon HTTP driver sends one statement per request, so multi-statement transactions need the WebSocket pool (the migrations use it).
- The `step-05` branch expires about 9 January 2027 and has to be extended.

## How to run

- `npm install`, then `npm run typecheck` and `npm test` (needs `DATABASE_URL` in `.dev.vars`, pointing at the dev branch).
- `npm run migrate` applies the migrations to the branch in `.dev.vars`.
- `npm run seed -- <companyId>` copies the demo data into a company.
- `npm run dev` runs it locally, `npm run deploy` deploys. Secrets: `BETTER_AUTH_SECRET` and `DATABASE_URL`.

## Problems I hit

- Postgres connections reset on port 5432 from my network: I tested the TCP, TLS and HTTP paths one by one and switched to the HTTP driver.
- Neon would not create a child branch of `step-05` because it had an expiry: I made the dev branch from `production` and ran the migrations.
- A `wrangler d1` id got pasted twice into one line and the remote migration failed with "Invalid uuid": I fixed the id, nothing was changed on the old database.
- I expected 503 rows after 1NF and got 502, because one of my three split cells already held a single product.

## Screenshots

- `claude.png`, `chatgpt.png`: a business question and the comparison of the two designs.
- `claude2.png`, `chatgpt2.png`: Claude and ChatGPT explaining the schema with `describe_schema`. The row counts are for the connected company only, and the company connected in `claude2.png` had no sales data, so it shows 0 rows.

## Reflection

1. **What I learned:** I learned that in a messy spreadsheet, the same information can be stored in different places, which can create conflicts. For example, Ayesha's city or the price of a notebook may be different in different rows. Normalization helps keep each piece of information in one place. I also learned that adding `org_id` to database keys helps prevent one company from accessing another company's data.

2. **What was difficult:** My office network was blocking the PostgreSQL port (5432). I tested TCP, TLS, and HTTP separately and found that only the PostgreSQL connection was blocked. To solve this, I used Neon's driver, which works over HTTPS. I also faced an issue when creating a child branch from an expired branch. I solved it by creating a new development branch from `production` and running the migrations again.

3. **What I want to learn next:** In the next step, I want to understand Row-Level Security (RLS) and Hyperdrive. I also want to learn how to give proper context in tool results. I noticed that when a tool returns only numbers without dates or other details, the model may make wrong assumptions, like what happened with Ayesha's city. I want to understand how adding dates and context can help avoid this.