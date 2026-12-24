# Step 13 setup (Windows PowerShell)

Everything that changes the cloud is run or approved by YOU. Run all commands from
`step-13-cloudflare-workflows`. Never paste a password, connection string or token into chat.
It uses the Cloudflare CLI (`cf` 1.0.0), like steps 09 to 12, and needs the same Node version (see step 09's SETUP.md).

## 1. Neon
This step adds one migration (`0013_reports.sql`), so it needs its own branch:
* `step-13` as a child of `step-12` (graded, no expiry). The free plan allows 10 branches.

Put its owner connection string in `.dev.vars.production` as one line, `OWNER_DATABASE_URL=...`.

**Do not apply 0013 to an earlier step's branch.** Those steps are still graded.
GitHub CI runs the tests on its own throwaway Postgres. To run them on your computer, make a separate
development branch and put it in `.dev.vars.owner`, then:
```powershell
npm ci
Copy-Item .dev.vars.example .dev.vars
node scripts/create-tenant-database.mjs
node scripts/migrate-all.mjs
node scripts/set-app-password.mjs
npm run typecheck
npm test
```

## 2. Cloudflare resources
```powershell
npx cf auth login
npx cf auth whoami
npx cf d1 create --name learn-mcp-step-13-auth
npx cf kv namespaces create --title learn-mcp-step-13-settings
```
Paste each printed ID into `cloudflare.config.ts` (`AUTH_DB` and `SETTINGS_CACHE`), then:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir migrations
```

Create the two queues. The names are new for this step, because a queue has one consumer:
```powershell
npx cf queues create --queue-name learn-mcp-step-13-order-imports
npx cf queues create --queue-name learn-mcp-step-13-order-imports-dlq
```
There is no ID to paste: `cloudflare.config.ts` uses the names, from `src/queue-names.ts`.
The Workflow needs no command either. The first deploy creates it from `exports.workflow` in `cloudflare.config.ts`.

## 3. Hyperdrive, with query caching off
This gives the connector role a new password on the `step-13` branch and writes both requests.
```powershell
node scripts/migrate-all.mjs --production
node scripts/set-app-password.mjs --production
npx cf hyperdrive create --body ((Get-Content hyperdrive.json -Raw) -replace '"','\"')
Remove-Item hyperdrive.json, hyperdrive.enterprise.json
```
The `-replace` keeps the quotes that Windows PowerShell 5.1 strips. In PowerShell 7 leave it out.
Paste the ID into `cloudflare.config.ts`.

**The free plan allows 10 Hyperdrive configs, and after step 12 all 10 were used.** Step 09's enterprise config was
deleted to make room, after checking that no company in step 09's live sign-in database used it. Never delete a config
that a graded server still uses: that server would lose its database at once. To deploy step 09 again, first take
`HYPERDRIVE_ENTERPRISE` out of its `cloudflare.config.ts`.

As in steps 11 and 12 there is no config for the enterprise database, so **no company may be moved to the enterprise
tier on the live server**. Such a company would get an error, never another company's database.

## 4. Deploy
A new Worker needs its sign-in secret in the same command as its first deploy. This makes a random one,
deploys, and deletes the file (git ignores it):
```powershell
npm run build
npx cf deploy --prebuilt --dry-run
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [IO.File]::WriteAllText("$PWD\.dev.vars.deploy", "BETTER_AUTH_SECRET=" + ([BitConverter]::ToString($b) -replace '-','')); npx cf deploy --prebuilt --secrets-file .dev.vars.deploy; Remove-Item .dev.vars.deploy
```
Later deploys keep the secret: `npm run deploy`.

## 5. Data for two companies
The branch holds step 12's companies, but sign-in is new, so new accounts get new company ids.
Sign up two accounts, each with its own company, then for each one:
```powershell
node scripts/seed.mjs <companyId> --production
node scripts/embed.mjs <companyId> a --production
```
Use `b` instead of `a` for the second company. `embed` needs `.dev.vars.workers-ai` from step 09.

## 6. Check the Workflow
```powershell
npx cf workflows list
npx cf workflows instances list --workflow-name learn-mcp-step-13-sales-report
npx cf workflows instances get <report ID> --workflow-name learn-mcp-step-13-sales-report
```
`WORKFLOWS.md` says what the output means. `npx cf observability tail --worker learn-mcp-step-13` shows a
`sales_report` line when a run is published, refused, expired or failed.

## 7. Try in Claude and ChatGPT
Connect `https://learn-mcp-step-13.ismailahmedshahpk.workers.dev/mcp`, and turn other connectors off in the chat.
The sample orders are all in 2026.

| Say, one message at a time | Expect |
| --- | --- |
| Start the 2026 sales report. | A report ID at once. The app may check by itself and show the numbers a few seconds later |
| Is my report ready? | The numbers, and that it waits for approval |
| I approve this report. Publish it. | Approval sent |
| Was it published? | Published, with the date |

- [ ] Save `claude.png` and `chatgpt.png` in this folder: started, checked until it is ready, approved and published
