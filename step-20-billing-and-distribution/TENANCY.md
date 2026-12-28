# TENANCY.md: how learn-mcp separates companies

This server is multi-tenant: many companies use the same deployed Worker. This file records the
decision, how it works, what is tested, and what is NOT covered. "Company" means a Better Auth
organization; its id is the `org_id` claim in the verified token.

## 1. The decision

Three ways to separate companies in Postgres, and what each costs:

| Pattern | Isolation | Cost / operations | Verdict here |
| --- | --- | --- | --- |
| **Shared tables + `org_id` + row-level security** | Logical. A bug can leak, but RLS is a second lock | Cheapest. One schema, one migration | **Default (shared tier).** Steps 5 and 6 |
| Schema per company | Logical, in one database | Migrations run once per company; catalog bloat | Not used |
| **Database per company** | Physical. A query cannot name another company's rows | One database + one Hyperdrive config + one migration target each | **Enterprise tier**, for the few companies that pay for it |

**Both are built, behind one router.** A new company starts shared. A company can be moved to the
enterprise tier; nothing in a tool changes, because tools never learn which database they use.
Even the dedicated database keeps `org_id` and forced row-level security on every table (same
migrations): a mistake in routing must not become a leak.

*A dedicated database is a second database inside the same Neon branch* (`stockroom_enterprise`,
see `src/tenant-databases.ts`), reached through its own Hyperdrive config
(`HYPERDRIVE_ENTERPRISE`). That gives separate data, a separate Hyperdrive pool and separate
migration state. It does NOT give separate compute or a separate Neon bill: the compute is shared
by the branch. A company that needs those moves to its own Neon branch or project; only the
Hyperdrive config's connection string and `DATABASE_BY_BINDING` change.

## 2. How a request is handled

```
token (verified) -> claims { sub, org_id }
  -> src/tenant.ts  resolveTenant()
       1. membership + CURRENT role from D1 (every request: removal/demotion = next call)
       2. src/router.ts resolveRoute(): public.tenants row of the SHARED database
          -> { tier, binding } ; no row = shared ; invalid row = fail closed (503)
  -> TenantContext { orgId, userId, role, tier, binding, requestId, inCompany(fn) }
  -> tool code calls ctx.inCompany(fn): ONE transaction, company set with
     set_config('app.tenant_id', orgId, true), in the company's database
```

* The company and user come **only from the verified token**. No tool takes a company or user id
  as input (tested by reading `tools/list`). Tools that write use strict schemas, so a smuggled
  `org_id` is an error; read tools ignore unknown keys.
* `public.tenants` (the routing table) is readable by a company for **its own row only** and
  **not writable** by the connector role: a company cannot choose its own database. Only the owner
  script `scripts/set-tier.mjs` writes it.
* If an enterprise company's Hyperdrive binding is missing, the request **fails**; it never
  falls back to the shared database.
* One log line per request starts with the company and shows where it went:
  `{"org":"...","event":"tenant","tier":"enterprise","db":"HYPERDRIVE_ENTERPRISE",...}`.
  `npx cf observability tail --worker learn-mcp-step-20` shows it live.

### Names that carry the company (`src/tenant.ts`)

* `tenantKey(ctx, ...parts)` gives `org:<orgId>:<parts>` and **rejects** any part that could forge
  another company's key (`:`, `/`, spaces, empty). Used for the KV cache.
* `tenantObjectName(ctx, scope)` gives `org:<orgId>:user:<userId>` or `org:<orgId>`, for Durable
  Objects (step 11).
* `TenantEnvelope` (`envelopeOf`, `parseEnvelope`, `recheckEnvelope`): every queue message,
  Workflow, task or event (steps 11 to 15) carries `{ orgId, userId, requestId }` and the handler
  re-checks the user is still a member before touching data. Parsed as untrusted input.

## 3. A company's life

| Moment | How |
| --- | --- |
| Create | Better Auth creates the personal company at first sign-in (step 4). New companies are shared tier |
| Move to enterprise | `node scripts/set-tier.mjs <id> enterprise [--production]` on a company with no data, then `npm run seed -- <id>`. It **refuses** if the company already has rows in the shared database (they would be left behind). It does not move data |
| Invite | Tool `invite_member` (admin). Returns a link; **the server sends no email** |
| Accept | Invitee opens the link (`/accept-invitation?id=...`), signed in, and presses Accept |
| Switch company | No tool does it. Disconnect and connect again, then choose the company. `list_my_companies` says so |
| Remove | Tool `remove_member` (admin). The member row is deleted, so the next call is refused; their consent and tokens for that company are deleted too |
| Close | `node scripts/close-company.mjs <id> --really-close [--production]` deletes the company's rows and settings and its routing row, then prints the D1 and KV commands for the rest |

Invitations and removal write through **Better Auth's own database adapter**
(`(await auth.$context).adapter`), because the organization plugin's endpoints expect a signed-in
browser session, not the connector's OAuth token. Each function checks the caller is an admin
**itself** (`src/members.ts`), and takes the company from the token.

### The invitation limit (read this)

The server sends no email and does not verify email addresses. So an invitation is a **secret
link**: it works only for a person who (1) has the unguessable invitation id, and (2) is signed in
with the **exact address the admin typed**. The role is the one the admin chose. It expires after
48 hours, works once, and every failure returns the same message (no hint whether the id or the
address was wrong).

What this does not stop: someone who gets the link AND signs up with the invited address (nobody
proves they own it). Treat the link like a password and send it privately. Real address
verification needs sending email, which is out of scope for this step.

### Settings and limits

`get_company_settings` (any member) and `update_company_settings` (admin only): currency, fiscal
year start month, large-sale threshold. The same code for every company, different values.
Source of truth: `public.company_settings` in the company's own database (RLS). Cache: Workers KV
under `org:<orgId>:settings`, 5 minutes; an update clears the entry. A cache entry that fails the
schema is ignored and the database wins. KV is eventually consistent: another location can serve
the old value for up to about a minute after an update. That is fine for settings, and the reason
KV is only a cache here.

## 4. Single sign-on (optional, NOT built)

Not built in this step; it needs a new package (`@better-auth/sso`, 14-day wait) and a real
identity provider to test against. How it would differ from step 4: in step 4 every person signs
in with their own password at this server. With SSO the company's identity provider proves who the
person is, and the person is added to that company automatically. What does NOT change: the token
still carries one `org_id`, and `resolveTenant` still checks membership on every request.
A person who belongs to two companies still has two connections, one per company; signing in
through company X's SSO does not give access to company Y.

## 5. What the tests prove

All in `test/tenancy/` (plus the updated `test/matrix.spec.ts`). `npm test` runs everything.

| File | What it proves |
| --- | --- |
| `tenant.spec.ts` | Key and object names always carry the company and reject forged parts; envelopes are validated and re-checked against current membership; a token for a company you are not in is refused |
| `routing.spec.ts` | Shared company to shared database, enterprise company to the dedicated one (`current_database()` differs); each company's rows exist only in its own database; a MISROUTED company still sees nothing; missing binding fails instead of falling back; both databases have the same migrations; connector cannot write `tenants`; closing a company deletes only its rows |
| `isolation.spec.ts` | **Cross-tenant data matrix across databases**, in both directions (shared A vs dedicated E, and E vs A), as the connector role AND with row-level security bypassed (so a forgotten `where org_id = $1` fails): record everything one company can read, poison the other company's data, answers must not move; writes against the other company's names are "not found" in the same words as names nobody has. Raw SQL with the WHERE removed returns only the caller's rows. No tool accepts a company/user id; smuggled ids change nothing; resources and prompts expose no company data; a token for another company is refused; one person in two companies has two separate views, and removal from one leaves the other |
| `settings.spec.ts` | Admin only; partial updates; demotion applies on the next call; settings rows live in the right database; every KV key starts with its company; an update clears only that company's entry; a bad cache entry is ignored; E's cache entry is never served to A |
| `members.spec.ts` | Invite, replace, accept (right address only, role as invited, single use, identical error for every failure), the accept endpoint needs session and origin, remove (next call refused, not yourself, not the last admin, unknown email and another company's member look identical), cleanup of grants |

### Planted-bug proof: do the tests really fail?

`node scripts/plant-bug.mjs` plants **one bug at a time** in `src/`, runs the tests, requires them
to FAIL, and restores the file (also on Ctrl+C). `--list` shows the bugs.

| Planted bug | Caught by |
| --- | --- |
| a query forgets `where org_id = $1` | the "queries alone" matrix (RLS alone would have hidden it, which is why that run exists) |
| router sends an enterprise company to the shared database | routing, isolation |
| a cache key is built without the company | tenant, settings |
| membership is not checked (removed member keeps access) | tenant, isolation, members |
| settings admin check removed | settings |
| remove-member admin check removed | members |
| invitation accepted with a different email | members |

### Results

* Step 07, run in a sandbox against **local PostgreSQL 16** shaped like Neon (owner role is not a
  superuser and has BYPASSRLS): **10 test files, 98 tests, all passed**; typecheck clean; all 7
  planted bugs caught.
* Step 10, run on a local PostgreSQL 16 with pgvector: **13 test files, 131 tests, all passed**. GitHub CI
  passed too. The four skills bugs were planted there and `test/tenancy/skills.spec.ts` caught each one.
  The suite has not been run on a Neon branch in this step.

## 6. Not covered, on purpose

* Moving an existing company's data between tiers (`set-tier.mjs` refuses instead).
* Email delivery and address verification (see the invitation limit).
* Per-company quotas (step 20; the per-user limit is in step 11) and per-tenant observability dashboards (step 17).
* Separate Neon compute for the dedicated database (see section 1).

## Step 08: search by meaning
`policy_documents`, `policy_passages` and the product vectors live in the company's own database,
with `org_id` in every key and forced row-level security. The company comes from the token.
`test/tenancy/search.spec.ts` gives three companies the same rules with different tags, and checks
the search with both guards, with the query filter alone (owner role) and with row-level security
alone. Planted bugs: `policy-filter-removed`, `product-filter-removed`, `never-abstains`,
`document-admin-check-removed`.

## Step 09: screens in the chat
* **The screens hold no company data.** The `ui://stockroom/...` resources are the same HTML for
  every company (`test/screens.spec.ts` compares them). Data arrives only in a tool result.
* **A click acts as the signed-in user.** A widget has no token. Next page and Save order go through
  the host as ordinary `list_orders` and `create_order` calls, so the company, membership and names
  are checked again on the server each time.
* **`open_order_form`** reads the company's customers and catalog through `inCompany`, and each query
  also names the company. Another company's customer or product is reported as "not found".
  Planted bugs: `form-customers-filter-removed`, `form-products-filter-removed`.
* **Names are untrusted text.** React writes them as text, so a name that contains HTML never runs.
* Hyperdrive is created with query caching off, for both databases.

## Step 10: skills served by the server
* **Two skills.** `monthly-sales-review` is the same files for every company and names only
  company-scoped tools. `company-playbook` is built on each request from the signed-in company's row in
  `public.company_playbooks` (forced row-level security, and every query also names the company).
* **The address names no company.** Everyone asks for `skill://company-playbook/SKILL.md`. What comes back
  depends only on the token, so there is no address to guess. A company without a playbook gets
  "no such skill".
* **Nothing is shared by a cache.** `skills/list`, `skills/get` and every skill file are answered with
  `cacheScope: "private"` and `ttlMs: 0`. The playbook is not cached in KV either.
* **Admin text is data.** It is limited in length, refused if it hides characters or spans lines, and
  written as JSON strings under "Company settings (quoted data)". It never reaches the skill's name or
  description, which a client shows the model before anyone approves the skill. This lowers the risk of
  prompt injection but cannot rule it out, so no action depends on the text: every tool checks rights itself.
* Tests: `test/tenancy/skills.spec.ts`. Planted bugs: `playbook-filter-removed`,
  `playbook-admin-check-removed`, `skills-cached-as-public`, `playbook-in-description`.

## Step 11: one Durable Object per user of a company
* **The name is `org:<orgId>:user:<userId>`**, built by `tenantObjectName` from the verified token
  (`userStateOf` in `src/tenant.ts`). No draft tool has an input for a user, company or draft id. If the
  model could pass one, text it had read could steer it into someone else's draft.
* **The company is in the name**, so one person in two companies has two drafts and two rate limits.
* **Membership is checked first**, on every request, as for every tool. A removed member cannot reach
  their object, and the alarm empties it within a day.
* **Names go through Neon** under both guards before they enter a draft. Another company's customer or
  product is "not found".
* Tests: `test/user-state.spec.ts`, `test/drafts.spec.ts`, `test/rate-limit.spec.ts`, and `view_draft` and
  `add_to_draft` in the data matrix. Planted bugs: `object-without-company`, `object-without-user`,
  `write-tool-without-limit`, `limit-counts-late`, `draft-id-not-saved`, `draft-customer-filter-removed`,
  `draft-product-filter-removed`. All seven were caught.
* Step 11 on a local PostgreSQL 16 with pgvector: **16 test files, 155 tests, all passed**.
* **The live server has no enterprise Hyperdrive config.** The Cloudflare free plan allows 10 and this step
  took the last one. The router, the second database and its tests are all still here, but an enterprise
  company would get an error on the live server (it fails closed, `test/tenancy/routing.spec.ts`). The branch
  inherited one enterprise row in `public.tenants` from an earlier step. That company has no account in
  this step's new sign-in database, so nobody can reach it here.

## Step 12: imports in the background
* **Who and which company** come from the tenant envelope on every message. `bulk_import_orders` fills it in
  from the verified token (`envelopeOf`). A `company` or `org_id` column in the CSV is refused.
* **Rights are checked when the work runs.** For every message the consumer reads the person's membership and
  role from D1 again, just before it writes. Removed, or no longer an admin: the import is marked refused, with
  the reason, and the remaining rows are not written. It stays refused if the person comes back.
* **The import must belong to that company and person** (`saveRows` in `src/imports.ts`). Both tables have
  forced row-level security, and every query also names the company.
* **The router is used as for a request** (`companyOfEnvelope`), so an enterprise company's import goes to its
  own database.
* **Status** is only for the person who started the import. A colleague, or another company, gets "no import
  with that ID", as for an ID that does not exist.
* Tests: `test/imports.spec.ts`. Planted bugs, all eight caught: `import-membership-not-rechecked`,
  `import-role-not-rechecked`, `import-admin-check-removed`, `import-row-claimed-twice`,
  `import-failure-not-retried`, `import-customer-filter-removed`, `import-product-filter-removed`,
  `import-status-for-everyone`. The older planted bugs were not run again.
* Step 12 on a local PostgreSQL 16 with pgvector: **18 test files, 206 tests, all passed**.
* As in step 11, the live server is set up with no enterprise Hyperdrive config, and fails closed without it.

## Step 13: a Workflow that waits for an approval
* **Who and which company** come from the tenant envelope in the run's parameters, filled in from the verified token.
  The run must also have a row in `public.reports` with the same company and person, or it changes nothing. That
  table has forced row-level security, and every query also names the company.
* **Rights are read again in every step that touches the company's data** (`forStarter` in `src/report-workflow.ts`). If
  the person who started the report was removed, the run is refused.
* **The approver is checked in the publish step itself**: still a member, still an admin, of this company. The
  tool checked it too, but that may be long ago when the step runs.
* **Status and approval** answer "no report with that ID" for another company's report, as for an ID that does not exist.
  No event is sent. Inside a company, an unpublished report is seen by the person who started it and by admins only.
* **The router is used in each step**, so an enterprise company's report is read from and saved in its own database.
* **Cloudflare keeps each step's saved result** (subtotals with product and customer names) for up to 3 days after a run ends.
  Only the owner of the Cloudflare account can read it. No tool returns it.
* Tests: `test/reports.spec.ts`. Planted bugs: `report-approver-role-not-rechecked`,
  `report-approver-membership-not-rechecked`, `report-starter-not-rechecked`, `report-approval-from-any-company`,
  `report-approve-admin-check-removed`, `report-status-company-filter-removed`, `report-status-for-every-colleague`,
  `report-page-filter-removed`, `report-published-twice`. All nine are caught. The older planted bugs were not run again.
* Step 13 on a local PostgreSQL 16 with pgvector: **19 test files, 234 tests, all passed**.
* As in steps 11 and 12, the live server is set up with no enterprise Hyperdrive config, and fails closed without it.

## Step 14: reports as MCP tasks
* **A task ID is not a key.** `tasks/get`, `tasks/update` and `tasks/cancel` look the task up with the company from the verified
  token (`findTask` in `src/tasks.ts`). Another company's ID, a colleague's ID and an ID that does not exist get the same
  "Task not found".
* **Who may do what:** the person who started the report may follow, answer and cancel. An admin may follow and cancel. A
  published report can be read by the whole company, but its task still belongs to the person who started it.
* **The answer to the question** goes to the run with a tenant envelope from the token. The Workflow checks again that it is the same
  company and person, and reads their membership from D1 before it continues. Removed meanwhile: cancelled, and no order is read.
* **Cancelling** names the company in the query, and only then touches the Workflow run.
* Tests: `test/tasks.spec.ts`, the isolation part also without row-level security. Planted bugs: the eleven that start with `task-`
  (`node scripts/plant-bug.mjs --list`). All eleven are
  caught, one of them (`task-removed-user-continues`) only after a test was made stricter. The older ones, except step 13's nine, were not run again.
* Step 14 on a local PostgreSQL 16 with pgvector: **20 test files, 266 tests, all passed**.
* As in steps 11 to 13, the live server is set up with no enterprise Hyperdrive config, and fails closed without it.

## Step 15: events
* **Events are company data.** `public.events` has forced row-level security, and every query also names the company. The connector can
  add an event and mark it as published. It cannot change or delete one.
* **Who hears it:** only the current members of the company that the event belongs to are asked if they subscribed. A subscription is kept
  in the person's own object, `org:<orgId>:user:<userId>`, and its ID is made from the company and user of the verified token.
* **Rights are read again right before each POST.** Removed meanwhile: nothing is sent, all their subscriptions in that company end, and the
  app is told that access ended. A demoted admin keeps hearing events, because every member may see orders.
* **The hourly check has no person behind it.** It uses the name `service-outbox-sweeper`, which is a member of no company. It can only ask
  for a company's saved events to be published, and the subscribers' rights are checked as always.
* **Positions count inside one company**, so they do not show how busy another company is.
* Tests: `test/events.spec.ts` (the isolation part also without row-level security) and `test/webhook.spec.ts`. Planted bugs: the thirteen
  that start with `event-`. Eleven were caught at first. The other two (`event-poll-company-filter-removed` and
  `event-subscription-of-others`) were caught after the tests were made stricter. The older planted bugs were not run again.
* Step 15 on a local PostgreSQL 16 with pgvector: **22 test files, 370 tests, all passed**.
* As in steps 11 to 14, the live server is set up with no enterprise Hyperdrive config, and fails closed without it.

## Step 16: attacks across companies
SECURITY.md has the whole threat model. What it adds about companies:
* **A confirmation belongs to one company, one user and one app.** `boundTo` in `src/confirm.ts` seals all three into it, from the verified token. The same
  person in another company cannot use it either. That it was used is written in their own object, `org:<orgId>:user:<userId>`.
* **The audit log is company data.** `public.audit_log` has forced row-level security and every query names the company. An admin reads only their own company's.
  The connector can add rows, not change or delete them. When a company is closed, its rows go too.
* **Rights are read again after the question too.** An admin who is demoted between the question and the answer is refused.
* **A scope is not a role and not a company.** It only limits the app. The company still comes from `org_id`, and the role from the database.
* **Reads and searches have limits too**, per person and company, in the same object as the write limit.
* Tests: `test/security/` (four files), and `audit_log` in the list of company tables that `test/matrix.spec.ts` checks.
* Step 16 on a local PostgreSQL 16 with pgvector: **26 test files, 438 tests, all passed**.
* All 76 planted bugs were run again, because so much changed. 75 were caught at first. `audit-company-filter-removed` was hidden by row-level security, and is
  caught since the test also runs without it.
* As in steps 11 to 15, the live server is set up with no enterprise Hyperdrive config, and fails closed without it.

## Step 17: seen from outside
No new data and no new way to a company. New is how the separation is tested and watched:
* **Two users over HTTP.** `test/integration/two-users.spec.ts` signs real tokens for company A and company B and uses the SDK's own client through the whole Worker. The
  older tests skip the token check, so they could not notice a mistake there.
* **The rules have a check.** `scripts/check-architecture.sh` fails when code outside the tenant module builds a company's name, opens a transaction or asks for a company as input.
* **The envelope also carries the trace** that started the work. It is for looking things up and decides nothing. A damaged one is left out, and the work goes on.
* **Logs and spans hold the company's ID**, and never its data (`test/telemetry.spec.ts`).
* **Oracle cases 11 and 12** ask the live server as company B, where company A has orders and B has none.
* Step 17 on a local PostgreSQL 16 with pgvector: **30 test files, 468 tests (469 since the eval fixes, on GitHub), all passed**. Four new planted bugs were caught. The 76 older ones were not run again: their lines are unchanged.

## Step 18: also asked of the live server
* **The tests are also asked of the deployed server.** `npm run check:isolation` signs in as Manager A and Manager B and only reads. It is smaller than the full suite, which makes and
  deletes companies and so runs on a throwaway database.
* Step 18 has a staging server too. This step has one live server (`plan.md`, section 6). It shares no name, database or secret with step 18, so a token of step 18 is refused here.
* The enterprise tier still has no Hyperdrive config here. It fails closed.

## Step 19: one screen from several places
* **No block has a field for a company or a person.** `show_dashboard` takes names of blocks and a period. An extra field, such as `org_id`, is refused.
* **The company's numbers** (KPIs, trend, rankings, orders) are read in the caller's tenant transaction, with row-level security, like every other sales tool.
* **The personal blocks:** `draft` is the caller's own Durable Object, `import` the caller's own latest import. `report` follows `get_report_status`: your own reports and published ones, and all of
  the company's for an admin.
* **The buttons on the screen** call the same tool through the app, with the user's own token. The screen holds no data of its own: it is the same file for every company.
* **Proved by** `test/dashboard.spec.ts` and the matrix in `test/tenancy/`, which now has every block: company A's data is changed, and company B's dashboard must stay the same.

## Step 20: plans and payment
* **The limit belongs to the company.** `CompanyUsage` is named `org:<companyId>`. Its people share one count, and another company's number never moves.
* **Three tables** (`company_plans`, `billing_refs`, `stripe_events`) have the same forced row-level security as all others. They live in the shared database for every company, also for one with its own database.
* **The one lookup without a company.** A message from Stripe has no signed-in user. The function `company_of_stripe_id` answers with the company of one exact Stripe ID. It runs with the caller's rights,
  and nobody can list the IDs. After that the company is set as always.
* **The message is not believed.** If it names company B but its ID was written down for company A, only A changes.
* **Work that waits checks the plan again**, like the membership: each part of an import, each step of a report, and the publishing.
* **Proved by** `test/billing/` and `test/matrix.spec.ts`, which has the three new tables.
