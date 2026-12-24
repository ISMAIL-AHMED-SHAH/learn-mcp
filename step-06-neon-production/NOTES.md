> **Live MCP server:** <https://learn-mcp-step-06.ismailahmedshahpk.workers.dev/mcp>

Route: On my own

Hours: about 8 in total (an estimate from the step's length, I did not track the time)

## Table of Contents

- [What I Built](#what-i-built)
- [Two Database Roles](#two-database-roles)
- [How a Company's Data Stays Apart](#how-a-companys-data-stays-apart)
  - [Guard 1: Database-Level Protection](#guard-1-database-level-protection)
  - [Guard 2: Code-Level Protection](#guard-2-code-level-protection)
  - [Request Flow](#request-flow)
- [The Seven MCP Tools](#the-seven-mcp-tools)
  - [Tools Carried Forward from Step 05](#tools-carried-forward-from-step-05)
  - [New Tools](#new-tools)
  - [list_orders](#list_orders)
  - [get_sales_summary](#get_sales_summary)
  - [create_order](#create_order)
- [Tests](#tests)
- [Planted Bugs](#planted-bugs)
- [Hyperdrive](#hyperdrive)
- [Where I Differ from the README, and Why](#where-i-differ-from-the-readme-and-why)
- [Known Limitations](#known-limitations)
- [How to Run](#how-to-run)
- [Problems I Hit](#problems-i-hit)
- [Screenshots](#screenshots)
- [Reflection](#reflection)
  - [What I Learned](#what-i-learned)
  - [What Was Difficult](#what-was-difficult)
  - [What I Want to Learn Next](#what-i-want-to-learn-next)

---

## What I Built

The Step 05 sales database now runs the way a production server would.

The Worker no longer signs in as the database owner. It signs in as a second role, `stockroom_app`, through Hyperdrive, and the database itself keeps each company's rows apart using **row-level security (RLS)**.

Sign-in stays in D1, using a new database for this step: `learn-mcp-step-06-auth`.

There are **seven tools**:

- `describe_schema`
- `answer_business_question`
- `compare_designs`
- `list_company_members`

These four tools are unchanged from Step 05, except that they now run through the new database layer.

The three new tools are:

- `list_orders`
- `get_sales_summary`
- `create_order`

`create_order` is the first tool that writes data.

## Two Database Roles

The project uses two separate database roles, each with a different responsibility.

| Role | Responsibility | Where It Is Used |
|---|---|---|
| Owner role | Runs migrations, seeding, and the test setup. | Development and setup only; it never goes into the deployed Worker. |
| `stockroom_app` | The Worker's application role, created in migration `0005`. | Used by the deployed Worker through Hyperdrive. |

### `stockroom_app` permissions and restrictions

The `stockroom_app` role:

- Is not a superuser.
- Has `NOBYPASSRLS`.
- Cannot create tables or roles.
- Is not a member of any other role.
- Can read and write the five business tables.
- Can only read the shared sample table, `staging.flat_sales`.

I created this role in SQL, not in the Neon console. A role created in the console joins `neon_superuser` and gets `BYPASSRLS`, which skips every row-level security policy.

For the same reason, `FORCE ROW LEVEL SECURITY` does not bind Neon's own owner role, so the Worker must never use the owner role.

The role has no password in Git. `scripts/set-app-password.mjs` gives it a random password and writes the connection string to a Git-ignored file.

Nobody keeps the `TRUNCATE` right on a business table, because row-level security does not apply to `TRUNCATE` (migration `0006`).

## How a Company's Data Stays Apart

There are **two guards** protecting company data.

### Guard 1: Database-Level Protection

Migration `0006` turns on row-level security with `FORCE` on every table the server can reach.

The `tenant_isolation` policy checks:

```sql
org_id = current_setting('app.tenant_id', true)
```

It applies this condition to both:

- **Reading (`USING`)**
- **Writing (`WITH CHECK`)**

If no company is set, the policy matches nothing. This means the database **fails closed**.

The shared sample table has its own policy, `shared_sample`, which allows only the `"demo"` rows.

### Guard 2: Code-Level Protection

Every query still names the company itself using `WHERE org_id = $1`, as in Step 05.

`forTenant(ctx, fn)` in `src/db.ts` is the only way a tool reaches the database.

It performs the following steps:

1. Opens one connection.
2. Starts a transaction.
3. Sets the company using:

   ```sql
   set_config('app.tenant_id', orgId, true)
   ```

   The `true` means **this transaction only**, so a pooled connection never carries one company's identity into the next request.
4. Runs the tool's queries.
5. Commits the transaction.

Any error rolls back the transaction.

The company comes only from the **verified token**, never from tool input.

A database error is logged as its code only, and the model receives one fixed sentence. This is because PostgreSQL messages can quote row values.

### Request Flow

```text
Client
  |
  v
Worker (token gives orgId)
  |
  v
forTenant
  |
  v
Hyperdrive
  |
  v
Neon, as stockroom_app, with RLS
```

## The Seven MCP Tools

### Tools Carried Forward from Step 05

These four tools remain unchanged in purpose, but now run through the new database layer:

| Tool | Status |
|---|---|
| `describe_schema` | Carried forward from Step 05 |
| `answer_business_question` | Carried forward from Step 05 |
| `compare_designs` | Carried forward from Step 05 |
| `list_company_members` | Carried forward from Step 05 |

### New Tools

The three new tools are `list_orders`, `get_sales_summary`, and `create_order`.

### `list_orders`

Returns orders with their lines, newest first.

**Filters:**

- Date range.
- Customer: part of the customer's name or the exact email.
- Product: part of the product's name.

It uses `strpos`, not `LIKE`, so a `%` typed by a user is treated as an ordinary character.

**Pagination:**

- Uses a cursor on `(order_date, id)`, so a page never repeats or skips an order.
- The cursor does not hold a company.
- A page contains **1 to 50 orders**, with a default of **20**.
- The result says how many orders match in total.
- An invalid cursor returns a message that tells the model what to do.

### `get_sales_summary`

Returns orders, units, and revenue grouped by:

- Month.
- Product.
- Customer.

It supports an optional date range and a limit from **1 to 24**.

The result includes the totals for the period and a `truncated` flag, so the model knows when rows were cut off.

### `create_order`

Accepts:

- The customer's email.
- One line per product, containing the full product name and a quantity from **1 to 1,000**.
- A maximum of **20 lines**.
- An optional date.

**Input validation and pricing:**

- The input is strict. An extra field such as a price or an `org_id` is refused.
- The price is copied from the catalog by the database using `INSERT ... SELECT list_price`, so the caller cannot choose the price.
- The same product on two lines is refused.

**Transaction and error handling:**

- The order and all its lines are saved in one transaction.
- If any line fails, nothing is saved.
- `"Not found"` reads the same for a customer or product that does not exist and for one that belongs to another company.

**Tool behavior and safety:**

- The tool is marked as **not read-only**, **not destructive**, and **not idempotent**.
- Its description tells the model to confirm with the user first.
- It also tells the model not to call it again for the same order, because a retry would save a second order.

## Tests

There are **48 tests in 5 files**, run against the real Neon development branch.

`test/matrix.spec.ts` has three parts.

### 1. Role Checks

The tests verify that:

- `stockroom_app` is not a superuser.
- It has no `BYPASSRLS`.
- It is not a member of another role.
- It cannot create tables.
- It cannot switch row-level security off.
- Nobody has `TRUNCATE`.
- The connector reaches no `SECURITY DEFINER` function and no unsafe view.

### 2. Table Checks

The list of tables comes from the catalog, so a table added later is tried too.

Each table the connector can reach must have forced row-level security.

Acting as company B, the tests verify that the following actions against company A's rows fail:

- Reading.
- Updating.
- Deleting.
- Inserting.
- Moving a row to company A.

With no company set, nothing is visible or writable.

The tests also verify that the company setting does not survive its transaction.

### 3. Tool Matrix

The test acts as company B and records everything every read tool returns. It then changes company A's data heavily:

- Renames everything.
- Multiplies quantities and prices.
- Adds new customers, products, and orders.

If anything belonging to company A reaches company B, company B's answers change.

The same matrix runs twice:

1. **As `stockroom_app`:** row-level security and the queries work together.
2. **As a role that bypasses row-level security:** only the query's own `org_id` filter keeps the companies apart. This second run is the query check.

## Planted Bugs

> [!NOTE]
> More details are in `SECURITY-CHECKS.md`.

The three planted bugs were:

1. **Orders policy changed to `WITH CHECK (true)`:** caught by the table checks only.
2. **A query outside `forTenant`:** caught by the tool matrix as the connector (company B got no rows).
3. **A query without its `org_id` filter:** caught only by the query check, because row-level security hides the mistake in the first run.

The first try caught only bug 1.

The matrix did not require company B to get its own rows back, and company A had no new orders. Therefore, a query that saw nothing, or a missing filter on a count, looked unchanged.

I strengthened the matrix, and then all three bugs were caught.

The bugs were run in a local PostgreSQL test with an owner that has `BYPASSRLS`, like Neon's owner. They have **not yet been repeated on Neon**.

## Hyperdrive

The deployed Worker has a Hyperdrive binding (the config `learn-mcp-step-06`) and uses the `pg` driver through it.

- Query caching is **off**, because a cached answer for one company could be served to another.
- The config signs in as `stockroom_app`.
- It uses the direct Neon host, not the pooler.
- The deployed Worker has no database secret, only `BETTER_AUTH_SECRET`, so Hyperdrive is its only way to the database.

`wrangler hyperdrive list` shows the user `stockroom_app` and confirms that caching is disabled.

## Where I Differ from the README, and Why

### Cloudflare CLI

The official repository now asks for the `cf` CLI and `cloudflare.config.ts`.

I kept `wrangler`, as in Steps 01 to 05, because `cf` 1.0 was only about a week old, and I wait **14 days** before using a new version.

I plan to move after this step.

### Local Network

My office network blocks PostgreSQL port `5432`.

Therefore, local runs and tests use the Neon driver over port `443` when:

```env
DB_OVER_WEBSOCKET=true
```

is in `.dev.vars`, with `DEV_DATABASE_URL` pointing at the development branch.

The deployed Worker uses `pg` and Hyperdrive and never sets these two.

### Neon Branches

Step 05 has an expiry, and Neon will not allow a child of a branch with an expiry.

Therefore:

- `step-06` is made from production.
- `step-06-dev` is made from `step-06`.

### Cloudflare Account

I deployed this step on a different Cloudflare account. The `workers.dev` subdomain is `ismailahmedshahpk`.

Steps 01 to 05 stay on my earlier account.

### Compatibility and Package Versions

- Compatibility date: `2026-11-24`, the newest date the installed `workerd` supports.
- Node APIs are on by default from `2026-08-04`, so there is no `nodejs_compat` flag.
- `pg` version: `8.23.1`.

### PowerShell Command Handling

Commands for the graded branch are written as:

```bash
node scripts/migrate.mjs --production
```

This is because PowerShell can drop the `--` in `npm run ... -- --production` and send the command to the wrong branch.

## Known Limitations

These are the limitations I know about:

1. **No role check for order creation:** Every company member can call `create_order`. There is no role check.
2. **Order creation is not idempotent:** A retry after a timeout saves a second order.
3. **Shared order ID counter:** Order IDs come from one counter shared by all companies, so gaps in the numbers can reveal how busy other companies are.
4. **Broad application-role permissions:** `stockroom_app` can update and delete business rows, but no tool does. A narrower grant would be safer.
5. **Future-dated sample data:** The sample data runs through **31 December 2026**, so "newest orders" are dated in the future. Claude noticed this and warned me.
6. **Development-only testing of the Neon port 443 path:** The Neon port 443 path was tested only through the development branch.
7. **Hyperdrive testing:** The deployed Hyperdrive path was tested with live use in Claude and ChatGPT.
8. **Hyperdrive metrics:** I have not looked at the Hyperdrive dashboard metrics.
9. **Step 05 branch expiry:** The Step 05 branch expires about **9 January 2027**. It has to be extended; Neon allows up to 30 days at a time.

## How to Run

### 1. Install Dependencies and Prepare Local Environment

```bash
npm ci
```

Copy `.dev.vars.example` to `.dev.vars` and set `BETTER_AUTH_SECRET`.

Make these two files:

- `.dev.vars.owner`
- `.dev.vars.production`

Each file should contain one `OWNER_DATABASE_URL=` line.

### 2. Run Migrations and Checks on the Development Branch

```bash
npm run migrate
npm run app-password
npm run typecheck
npm test
```

These commands use the development branch.

### 3. Run Production Migrations and Set the Application Password

```bash
node scripts/migrate.mjs --production
node scripts/set-app-password.mjs --production
```

### 4. Configure and Deploy

1. Create Hyperdrive with caching off.
2. Create the D1 database and apply its migration.
3. Set `BETTER_AUTH_SECRET`.
4. Deploy:

   ```bash
   npm run deploy
   ```

### 5. Seed a Company

```bash
node scripts/seed.mjs <companyId> --production
```

This copies the demo data into a company.

> [!TIP]
> More detail is in `SETUP.md`.

## Problems I Hit

### Cloudflare Login

I encountered these errors while switching accounts:

- `"Application authorization failed"`
- `"Timed out waiting for authorization code"`

**Fix:** Sign in to the dashboard first, then start `wrangler login` and use the new link right away.

### Hyperdrive Creation

`wrangler hyperdrive create` printed:

```text
fetch failed
```

However, the config had actually been created.

The second try said `"already exists"`, and `wrangler hyperdrive list` showed that the config was correct.

### Cloudflare Secret Upload

`wrangler secret put` failed with:

```text
verify your email address
```

The error code was `10034` on the new Cloudflare account.

It worked after I verified my email.

### Neon Branch Creation

Neon would not make a child of `step-05` because of its expiry. See [Neon Branches](#neon-branches) above.

## Screenshots

The screenshots are:

- `claude.png`
- `claude1.png`
- `claude2.png`
- `claude3.png`: a saved order (number 252) in Claude
- `chatgpt.png`
- `chatgpt1.png`
- `chatgpt2.png`: a saved order (number 251) in ChatGPT

They show newest orders, paging, and saving an order in Claude and in ChatGPT.

## Reflection

### What I Learned

I learned that company data can be kept apart by the database itself, not only by my code.

With row-level security, even if I forget one `WHERE org_id` filter, the database still hides the other company's rows.

I also learned why the Worker must use a separate role: Neon's owner role can skip these policies.

Hyperdrive keeps database connections ready so each request does not pay for a new one, and its caching must be off here so one company never gets another's cached answer.

### What Was Difficult

Setting up the Cloudflare account was the hardest part.

Login timed out, then I needed to verify my email before the secret could be saved, and Hyperdrive create showed an error even though it had worked.

I solved these one at a time by reading the exact error and checking with `wrangler hyperdrive list` and `whoami`.

I also found that a test can look fine and still miss a bug, so I should check that a test really fails when I break the code.

### What I Want to Learn Next

I want to move this project to the `cf` CLI and understand how it differs from `wrangler`.

I also want to learn how to protect tools that write data, such as who may create an order and how to avoid saving the same order twice.
