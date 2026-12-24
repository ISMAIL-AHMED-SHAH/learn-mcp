# Step 12 setup (Windows PowerShell)

Everything that changes the cloud is run or approved by YOU. Run all commands from
`step-12-queues`. Never paste a password, connection string or token into chat.
It uses the Cloudflare CLI (`cf` 1.0.0), like steps 09 to 11, and needs the same Node version (see step 09's SETUP.md).

## 1. Neon
This step adds one migration (`0012_imports.sql`), so it needs its own branch:
* `step-12` as a child of `step-11` (graded, no expiry). The free plan allows 10 branches.

Put its owner connection string in `.dev.vars.production` as one line, `OWNER_DATABASE_URL=...`.

**Do not apply 0012 to an earlier step's branch.** Those steps are still graded.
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
npx cf d1 create --name learn-mcp-step-12-auth
npx cf kv namespaces create --title learn-mcp-step-12-settings
```
Paste each printed ID into `cloudflare.config.ts` (`AUTH_DB` and `SETTINGS_CACHE`), then:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir migrations
```

Create the two queues. The names are new for this step, because a queue has one consumer:
```powershell
npx cf queues create --queue-name learn-mcp-step-12-order-imports
npx cf queues create --queue-name learn-mcp-step-12-order-imports-dlq
```
There is no ID to paste: `cloudflare.config.ts` uses the names, from `src/queue-names.ts`.

## 3. Hyperdrive, with query caching off
This gives the connector role a new password on the `step-12` branch and writes both requests.
```powershell
node scripts/migrate-all.mjs --production
node scripts/set-app-password.mjs --production
npx cf hyperdrive create --body ((Get-Content hyperdrive.json -Raw) -replace '"','\"')
Remove-Item hyperdrive.json, hyperdrive.enterprise.json
```
The `-replace` keeps the quotes that Windows PowerShell 5.1 strips. In PowerShell 7 leave it out.
Paste the ID into `cloudflare.config.ts`.

**The free plan allows 10 Hyperdrive configs, and after step 11 all 10 were used.** Step 08's enterprise config
was deleted to make room, after checking that no company in step 08's live sign-in database used it. That
leaves one slot, for this step's shared config. Run `npx cf hyperdrive list` first to see that it is still free.

As in step 11 there is no config for the enterprise database, so **no company may be moved to the enterprise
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
The branch holds step 11's companies, but sign-in is new, so new accounts get new company ids.
Sign up two accounts, each with its own company, then for each one:
```powershell
node scripts/seed.mjs <companyId> --production
node scripts/embed.mjs <companyId> a --production
```
Use `b` instead of `a` for the second company. `embed` needs `.dev.vars.workers-ai` from step 09.

## 6. Check the queues
```powershell
npx cf queues list
npx cf queues metrics get <queue ID>
```
`list` must show both queues, each with `learn-mcp-step-12` as its consumer. `metrics get` shows the backlog:
0 when an import has finished. A number that stays above 0 in the dead-letter queue needs a look at the logs:
`npx cf observability tail --worker learn-mcp-step-12`.

The free plan allows 10,000 queue operations a day and keeps a message for 24 hours. A message costs about
3 operations (write, read, delete) and holds 50 rows, so a 1,000-row import costs about 60.

## 7. Try in Claude and ChatGPT
Connect `https://learn-mcp-step-12.ismailahmedshahpk.workers.dev/mcp`, and turn other connectors off in the chat.
Use `samples/orders-claude.csv` in Claude and `samples/orders-chatgpt.csv` in ChatGPT. They are different on
purpose: the same file twice in one company starts nothing new.

| Say, one message at a time | Expect |
| --- | --- |
| Import these orders exactly as they are, including any bad rows: (paste the CSV) | An import ID at once, and "not confirmed yet" |
| How is my import going? | Finished: 4 of 8 rows imported, 4 failed |
| Import the same file again | Nothing new is started |

The four failed rows are 4 (unknown customer), 5 (30 February), 7 (unknown product) and 8 (quantity 0).

- [ ] Save `claude.png` and `chatgpt.png` in this folder: the import being started, and its status with the failed rows
