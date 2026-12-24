https://learn-mcp-step-07.ismailahmedshahpk.workers.dev/mcp

Route: On my own

Hours: about 9 in total (an estimate from the step's length, I did not track the time)

# Step 07: multi-tenancy

## What I built
- One tenant context per request (`src/tenant.ts`): the company and user come only from the verified token, the role is read from the database on every request, so a removed or demoted person is refused on their next call. No tool takes a company or user id.
- A tenant router (`src/router.ts`, `public.tenants`): a normal company uses the shared tables (`org_id` plus row-level security), an enterprise company uses its own database `stockroom_enterprise` through its own Hyperdrive config (`HYPERDRIVE_ENTERPRISE`). Tools never know which one they use. A company cannot write its own routing row.
- Per-company settings (currency, fiscal year start month, large-sale threshold) in Neon, cached in Workers KV under `org:<companyId>:settings`.
- Company life: `invite_member`, `remove_member`, an accept-invitation page, `list_my_companies` (switching company = connect again), and a close-company script.
- Migrations run against every tenant database with `npm run migrate:all`.
- Decision record, invitation limits and what is not covered: `TENANCY.md`. Setup commands: `SETUP.md`.

## Proof
- `npm test` on my Neon development branch: 10 test files, 98 tests, all passed. The cross-tenant matrix runs both ways (shared company against the dedicated one and back), once as the connector role and once with row-level security bypassed so a forgotten `where org_id = $1` would fail.
- `node scripts/plant-bug.mjs` plants one bug at a time (settings admin check removed, remove-member admin check removed, invitation accepted with a different email) and the tests failed each time. The other four planted bugs were caught in my sandbox run.

## Live check
- Two users, two companies: Ismail Ahmed's company (shared tier, ChatGPT, USD) and Ismail 2's company (enterprise tier, its own database, Claude, GBP). Each sees only its own data.
- `claude-company1.png`, `chatgpt.png`: company 1 in Claude and ChatGPT. `claude.png`, `chatgpt1.png`: company 2 in Claude and ChatGPT. `claude-refused.png`: asking with another company's `org_id` changes nothing, because no tool accepts one. `chatgpt-refused.png`: connected as company 1 and asked for company 2 by name, ChatGPT finds it is not in the list, has no tool to switch to it, and shows none of its data.
- Confirmed with `node scripts/query.mjs <companyId> "select current_database()"` that company 1 answers from `neondb` and company 2 from `stockroom_enterprise`.

What I learned: the company must come from the verified token and never from tool input, and isolation needs two locks (each query's own `where org_id` and row-level security), a router so that shared and dedicated companies use the same tool code, and tests that I have seen fail when I plant a bug.
What was hard and how I got past it: the tests hung on Neon because a Worker can hold only a few connections open and broken ones kept locks, so I made test connections short-lived and added connect, query and lock timeouts with a retry for dropped connections; I also pasted the wrong branch string once and learned to check the host name before every `--production` command.
What I will learn next on my own: single sign-on for a company, sending and verifying real invitation emails, and moving an existing company's data between the shared and the enterprise tier.

## Reflection

### What I learned

- The company always comes from the verified token, never from the tool input. That's why tools don't have an `org_id` field, and the tests check this.
- There are two tiers behind one router: the shared tier (using `org_id` and Row-Level Security) and the enterprise tier (using a separate database). The tool doesn't need to know which database it is using.
- There are two layers of security: the query's own `WHERE org_id` condition and PostgreSQL RLS. One test bypasses RLS to catch cases where the `WHERE` condition is missing.
- I learned that tests are more trustworthy when we intentionally introduce a bug and check whether they fail.
- Cache keys, member removal, and invitations (secret links) are also important parts of tenant security.

### What was difficult and how I solved it

- Tests on Neon kept hanging for up to 300 seconds. The reason was that Workers allows only a limited number of WebSocket connections at a time. Failed connections were also holding locks and blocking later tests. I fixed this by using short-lived connections for each test and adding connection timeouts, retries, and statement/lock timeouts in the code.
- Everything passed in the local sandbox but failed on Neon. I learned that testing on a real network is important.
- I accidentally pasted the development branch connection string into `.dev.vars.production`. Checking the hostname helped me catch the mistake.
- I also faced some issues with the differences between `cmd` and PowerShell, and a wrong binding name in the Wrangler snippet (`HYPERDRIVE` instead of `HYPERDRIVE_ENTERPRISE`).
- The filesystem connector's write calls kept hanging, so the files were delivered through a ZIP file instead.

### What I will learn next on my own

- Single Sign-On (SSO), which was not implemented in this step.
- Sending real invitation emails and verifying them.
- Moving a company's data from the shared tier to the enterprise tier.
- Per-company rate limits (Step 16) and monitoring (Step 17).