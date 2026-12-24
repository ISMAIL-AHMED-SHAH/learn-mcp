# Step 07 setup (Windows PowerShell)

Everything that changes the cloud is run by YOU, one step at a time. Run all commands from
`step-07-multi-tenancy`. Never paste a connection string into chat. Keep using `wrangler`
(the repo's newer `cf` CLI is not used here).

## 0. Local files

If this folder came from the zip, skip this. Otherwise copy the unchanged files from step 06
(it never overwrites a file that is already here):

```powershell
cd C:\Users\aismail\projects\learn-mcp
robocopy step-06-neon-production step-07-multi-tenancy /E /XC /XN /XO /XD node_modules .wrangler .cloudflare dist /XF README.md NOTES.md SETUP.md SECURITY-CHECKS.md .dev.vars .dev.vars.* .env.hyperdrive *.png
cd step-07-multi-tenancy
npm ci
```

(robocopy exit codes 0 to 7 mean success.)

## 1. Neon: two branches (Neon console, no expiry)

* `step-07` as a child of `step-06` (graded)
* `step-07-dev` as a child of `step-06-dev`

Put each branch's OWNER connection string in a git-ignored file with one line `OWNER_DATABASE_URL=...`:
`.dev.vars.owner` for `step-07-dev`, `.dev.vars.production` for `step-07`.

## 2. Development branch: dedicated database, migrations, password

```powershell
node scripts/create-tenant-database.mjs
npm run migrate:all
Copy-Item ..\step-06-neon-production\.dev.vars .dev.vars
npm run app-password
```

`npm run app-password` rewrites only the `DEV_DATABASE_URL=` line of `.dev.vars`, now for the new
branch. Keep `DB_OVER_WEBSOCKET=true` there.

## 3. Prove it locally

```powershell
npm test
npm run typecheck
node scripts/plant-bug.mjs
```

## 4. Cloudflare (account ismailahmedshahpk@gmail.com)

```powershell
npx wrangler d1 create learn-mcp-step-07-auth
```
Paste the printed ID into `wrangler.jsonc` (`REPLACE_WITH_D1_DATABASE_ID`), then:
```powershell
npx wrangler d1 migrations apply learn-mcp-step-07-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler kv namespace create learn-mcp-step-07-settings
```
Paste the KV ID into `wrangler.jsonc` (`REPLACE_WITH_KV_NAMESPACE_ID`).

## 5. Graded branch: dedicated database, migrations, Hyperdrive

```powershell
node scripts/create-tenant-database.mjs --production
node scripts/migrate-all.mjs --production
node scripts/set-app-password.mjs --production
$shared = (Get-Content .env.hyperdrive -Raw).Trim()
$dedicated = (Get-Content .env.hyperdrive.enterprise -Raw).Trim()
npx wrangler hyperdrive create learn-mcp-step-07 --connection-string $shared --caching-disabled
npx wrangler hyperdrive create learn-mcp-step-07-enterprise --connection-string $dedicated --caching-disabled
# Query caching must be off, so one company can never get another's cached rows.
npx wrangler hyperdrive list   # the caching column must say "disabled" for both
Remove-Item .env.hyperdrive, .env.hyperdrive.enterprise
```
Paste the two IDs into `wrangler.jsonc` (`REPLACE_WITH_SHARED_HYPERDRIVE_ID` and
`REPLACE_WITH_ENTERPRISE_HYPERDRIVE_ID`). Then `npm run typecheck` and `npx wrangler deploy`.

## 6. Try an enterprise company

Sign in with a second account (a new company), note its company id, then:
```powershell
node scripts/set-tier.mjs <companyId> enterprise --production
node scripts/seed.mjs <companyId> --production
node scripts/query.mjs <companyId> "select current_database()"
```
The last line prints `stockroom_enterprise`. `npx wrangler tail` shows `"db":"HYPERDRIVE_ENTERPRISE"`
for that company's calls and `"db":"HYPERDRIVE"` for the others.
