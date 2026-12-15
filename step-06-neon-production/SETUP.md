# Step 06 Setup Guide (PowerShell)

> **Working directory:** `step-06-neon-production`
>
> **Important:** Run these commands yourself in your terminal. Never share passwords or secrets in chat, and never commit them to Git.

## Table of Contents

- [0. Install Packages](#0-install-packages)
- [1. Create Neon Branches](#1-create-neon-branches)
- [2. Set Up the Development Branch](#2-set-up-the-development-branch)
- [3. Set Up the Production Branch](#3-set-up-the-production-branch)
- [4. Create Hyperdrive](#4-create-hyperdrive)
- [5. Set Up the Authentication Database and Secret](#5-set-up-the-authentication-database-and-secret)
- [6. Deploy the Worker](#6-deploy-the-worker)
- [7. Add Sample Data](#7-add-sample-data)
- [8. Test in Claude and ChatGPT](#8-test-in-claude-and-chatgpt)
- [9. Verify Hyperdrive Usage](#9-verify-hyperdrive-usage)
- [Network Note](#network-note)

---

## 0. Install Packages

Run:

```powershell
npm ci
```

## 1. Create Neon Branches

Open the Neon console and create these two branches:

1. Create a branch named `step-06`, with `step-05` as its parent. This is the graded/production branch.
2. Create a branch named `step-06-dev`, with `step-06` as its parent.

### Set the owner connection strings

Copy the **OWNER (`neondb_owner`) connection string** for each branch.

Add the connection strings to these files:

| File | Value |
|---|---|
| `.dev.vars.owner` | `OWNER_DATABASE_URL=<step-06-dev connection string>` |
| `.dev.vars.production` | `OWNER_DATABASE_URL=<step-06 connection string>` |

Next, copy `.dev.vars.example` to `.dev.vars` and add a new `BETTER_AUTH_SECRET`.

> [!NOTE]
> Leave the example `DEV_DATABASE_URL` line in place. The next command will replace it.

## 2. Set Up the Development Branch

Run the development setup commands from your terminal.

> [!IMPORTANT]
> The original notes did not include the commands for this step. Add the development-branch commands here when they are available; no commands have been guessed or added.

## 3. Set Up the Production Branch

> [!WARNING]
> These commands make database changes to the production branch. Read `db/migrations/0005` and `db/migrations/0006` before running them.

Run:

```powershell
npm run migrate -- --production
npm run app-password -- --production
```

## 4. Create Hyperdrive

**Query caching must be OFF.**

First, log in to Cloudflare:

```powershell
npx wrangler login
```

Then run:

```powershell
$u = (Get-Content .env.hyperdrive -Raw).Trim()
npx wrangler hyperdrive create learn-mcp-step-06 --connection-string="$u" --caching-disabled
Remove-Item .env.hyperdrive; Remove-Variable u
```

After the command runs:

1. Copy the ID it prints.
2. Paste that ID into `wrangler.jsonc` at `hyperdrive[0].id`.

## 5. Set Up the Authentication Database and Secret

Create the D1 database:

```powershell
npx wrangler d1 create learn-mcp-step-06-auth
```

Copy the database ID and paste it into `wrangler.jsonc` at `database_id`.

Then apply the D1 migration remotely:

```powershell
npx wrangler d1 migrations apply learn-mcp-step-06-auth --remote
```

Add the authentication secret:

```powershell
npx wrangler secret put BETTER_AUTH_SECRET
```

## 6. Deploy the Worker

Run:

```powershell
npm run deploy
```

The expected MCP URL is:

```text
https://learn-mcp-step-06.ismailahmedshahpk.workers.dev/mcp
```

If your deployed URL is different, update `BETTER_AUTH_URL` to the correct URL and deploy again.

## 7. Add Sample Data

1. Add the connector in Claude using the MCP URL followed by `/mcp`.
2. Sign in through the connector.
3. Get your company ID by running:

   ```powershell
   npx wrangler d1 execute learn-mcp-step-06-auth --remote --command "select id, name from organization"
   ```

4. Use the returned company ID in the seed command:

   ```powershell
   npm run seed -- <companyId> --production
   ```

## 8. Test in Claude and ChatGPT

After connecting and signing in, try these prompts:

1. **List recent orders and test pagination**

   > Show my 5 newest orders, then the next page.

2. **Filter orders by product and date**

   > Show orders with a Desk Lamp between March and May 2026.

3. **Summarize sales**

   > Summarize my sales by month, then by product.

4. **Create an order with confirmation**

   > Create an order for ayesha.khan@example.com: 2 Desk Lamp and 1 Stapler. Confirm with me first.

5. **Test a customer that does not exist**

   > Create an order for nobody@example.com: 1 Stapler.

   The tool should return a clear `"not found"` response.

## 9. Verify Hyperdrive Usage

### Check the Hyperdrive configuration

Run:

```powershell
npx wrangler hyperdrive get <id>
```

Confirm that the output shows:

```text
caching disabled: true
```

### Check query activity in Cloudflare

Open:

**Cloudflare Dashboard → Hyperdrive → `learn-mcp-step-06` → Metrics**

After making tool calls, the query count should increase.

## Network Note

The office network blocks PostgreSQL port `5432`, so local development uses `DB_OVER_WEBSOCKET=true` over port `443`.

The deployed Worker uses **Hyperdrive + `pg`**.

> [!WARNING]
> Never add `DEV_DATABASE_URL` as a deployed secret.
