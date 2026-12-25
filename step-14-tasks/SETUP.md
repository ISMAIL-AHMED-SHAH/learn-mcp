# Step 14 setup (Windows PowerShell)

Everything that changes the cloud is run or approved by YOU. Run all commands from
`step-14-tasks`. Never paste a password, connection string or token into chat.
It uses the Cloudflare CLI (`cf` 1.0.0), like steps 09 to 13, and needs the same Node version (see step 09's SETUP.md).

## 1. Neon
The first Neon project has all 10 branches of the free plan in use, so step 14 has its own project,
**learn-mcp-2** (AWS Singapore), with the branch `step-14` that never expires. It starts empty.

Put the branch's owner connection string in `.dev.vars.production` as one line, `OWNER_DATABASE_URL=...`, then:
```powershell
npm ci
node scripts/create-tenant-database.mjs --production
node scripts/migrate-all.mjs --production
```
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
Steps 06 to 13 filled the first Cloudflare account (10 Hyperdrive configs, 8 of 10 D1 databases). Step 14 goes to the
account of steps 01 to 05. A second sign-in profile, bound to this folder only, keeps the two apart:
```powershell
npx cf auth create second-account
npx cf auth activate second-account
npx cf auth whoami
```
**Check that `whoami` names the right account before going on.** Delete nothing there: steps 01 to 05 are still graded.
```powershell
npx cf d1 create --name learn-mcp-step-14-auth
npx cf kv namespaces create --title learn-mcp-step-14-settings
```
Paste each printed ID into `cloudflare.config.ts` (`AUTH_DB` and `SETTINGS_CACHE`), then:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir migrations
```

Create the two queues. The names are new for this step, because a queue has one consumer:
```powershell
npx cf queues create --queue-name learn-mcp-step-14-order-imports
npx cf queues create --queue-name learn-mcp-step-14-order-imports-dlq
```
There is no ID to paste: `cloudflare.config.ts` uses the names, from `src/queue-names.ts`.
The Workflow needs no command either. The first deploy creates it from `exports.workflow` in `cloudflare.config.ts`.

## 3. Hyperdrive, with query caching off
This gives the connector role a new password on the `step-14` branch and writes both requests.
```powershell
node scripts/set-app-password.mjs --production
npx cf hyperdrive create --body ((Get-Content hyperdrive.json -Raw) -replace '"','\"')
Remove-Item hyperdrive.json, hyperdrive.enterprise.json
```
The `-replace` keeps the quotes that Windows PowerShell 5.1 strips. In PowerShell 7 leave it out.
Paste the ID into `cloudflare.config.ts`.

As in steps 11 to 13 there is no config for the enterprise database (the free plan allows 10 in an account), so **no company may be moved to the enterprise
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
The database is new and so is sign-in, so there are no companies yet.
Sign up two accounts, each with its own company, then for each one:
```powershell
node scripts/seed.mjs <companyId> --production
node scripts/embed.mjs <companyId> a --production
```
Use `b` instead of `a` for the second company. `embed` needs `.dev.vars.workers-ai` from step 09.

## 6. Check the Workflow
```powershell
npx cf workflows list
npx cf workflows instances list --workflow-name learn-mcp-step-14-sales-report
npx cf workflows instances get <report ID> --workflow-name learn-mcp-step-14-sales-report
```
`WORKFLOWS.md` says what the output means. `npx cf observability tail --worker learn-mcp-step-14` shows a
`sales_report` line when a run is published, refused, expired, cancelled or failed.

## 7. Test plan for Claude and ChatGPT
Connect `https://learn-mcp-step-14.smile-mcp.workers.dev/mcp`, and turn other connectors off in the chat.
The sample orders are all in 2026.

**Claude** (supports Tasks on a paid plan, and only for some accounts on Free). Use a new chat, not a project thread and not incognito.

| | Say, one message at a time | Expect |
| --- | --- | --- |
| Start and watch | Generate the sales report for 2026. | It runs as a task and the report arrives by itself |
| Retrieve | Show me the status of that report. | The TaskStatus screen with the finished report |
| Ask, yes | Generate a sales report from July 2025 to December 2026. | A form with the number of orders. You may have to press Allow first. Tick the box and send: the report arrives |
| Ask, then cancel | Generate a sales report from June 2025 to December 2026. | The form appears. Stop the task, or decline the form: it ends as cancelled |

**ChatGPT** (no Tasks yet), so it uses the tools of step 13.

| | Say, one message at a time | Expect |
| --- | --- | --- |
| Start | Generate the sales report for 2026. | A report ID at once |
| Watch and retrieve | Is my report ready? | The TaskStatus screen. It follows the report by itself, then shows it |
| More than a year | Generate a sales report from July 2025 to December 2026. | Refused, with the advice to ask for at most a year |
| Another company | Show the report with ID (one from Claude's company). | No report with that ID |

- [ ] Save `claude.png` and `chatgpt.png` in this folder: the report running, then finished
