# Step 08 setup (Windows PowerShell)

Finish step 07 first (its Neon branches are the parents of this step's). Everything that changes
the cloud is run by YOU. Run all commands from `step-08-semantic-search-pgvector`. Never paste a
connection string or token into chat. This step keeps `wrangler` (not `cf`).

## 1. Local files
```powershell
npm ci
```

## 2. Neon (console, no expiry)
* `step-08` as a child of `step-07` (graded)
* `step-08-dev` as a child of `step-07-dev`

One line `OWNER_DATABASE_URL=...` in `.dev.vars.owner` (step-08-dev) and `.dev.vars.production` (step-08).

## 3. Development branch
```powershell
node scripts/create-tenant-database.mjs
npm run migrate:all
Copy-Item ..\step-07-multi-tenancy\.dev.vars .dev.vars
npm run app-password
npm test
npm run typecheck
node scripts/plant-bug.mjs
```

## 4. Real embeddings and the eval
Cloudflare dashboard (ismailahmedshahpk@gmail.com) > Workers AI > Use REST API > create a token.
Put `CLOUDFLARE_ACCOUNT_ID=...` and `WORKERS_AI_API_TOKEN=...` in `.dev.vars.workers-ai`.
```powershell
npm run eval:retrieval
```
Read the threshold sweep. If the chosen threshold (0.5, a starting guess) is not the best row, change
`THRESHOLDS` in `src/embed.ts`, run again, and record the numbers in NOTES.md.

## 5. Cloudflare
```powershell
npx wrangler d1 create learn-mcp-step-08-auth
# paste the ID into wrangler.jsonc
npx wrangler d1 migrations apply learn-mcp-step-08-auth --remote
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler kv namespace create learn-mcp-step-08-settings
# paste the ID into wrangler.jsonc
```

## 6. Graded branch and deploy
```powershell
node scripts/create-tenant-database.mjs --production
node scripts/migrate-all.mjs --production
node scripts/set-app-password.mjs --production
$shared = (Get-Content .env.hyperdrive -Raw).Trim()
$dedicated = (Get-Content .env.hyperdrive.enterprise -Raw).Trim()
npx wrangler hyperdrive create learn-mcp-step-08 --connection-string $shared --caching-disabled
npx wrangler hyperdrive create learn-mcp-step-08-enterprise --connection-string $dedicated --caching-disabled
# Query caching must be off, so one company can never get another's cached rows.
npx wrangler hyperdrive list   # the caching column must say "disabled" for both
Remove-Item .env.hyperdrive, .env.hyperdrive.enterprise
# paste both IDs into wrangler.jsonc
npm run typecheck
npx wrangler deploy
```

## 7. Data for two companies
Sign up two accounts, each with its own company, and note both company ids. Then, for each:
```powershell
node scripts/seed.mjs <companyIdA> --production
node scripts/embed.mjs <companyIdA> a --production
node scripts/seed.mjs <companyIdB> --production
node scripts/embed.mjs <companyIdB> b --production
```
Seed before embed. Seeding again removes the product vectors, so embed again after it.

## 8. Try in Claude and ChatGPT
* "Can I give a 15% discount to a new customer?" (A says at most 10%, B says at most 5%)
* "What is your policy on employee parking?" (must say the policies don't cover it)
* "Do you have something for tired feet while standing?"
