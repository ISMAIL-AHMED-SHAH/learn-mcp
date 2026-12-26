# Step 17 setup (Windows PowerShell)

Everything that changes the cloud is run or approved by YOU. Run all commands from
`step-17-testing-and-observability`. Never paste a password, connection string or token into chat.
It uses the Cloudflare CLI (`cf` 1.0.0), like steps 09 to 16, and needs the same Node version (see step 09's SETUP.md).

## 1. Neon
Step 17 has its own branch `step-17` in the project **learn-mcp-2** (AWS Singapore), a child of `step-16`. Make it in the Neon
console: **Branches**, **New branch**, parent `step-16`, no expiry. It already has all 16 migrations, and this step adds none.

Put the branch's owner connection string in `.dev.vars.production` as one line, `OWNER_DATABASE_URL=...`, then:
```powershell
npm ci
node scripts/migrate-all.mjs --production
```
Check that the script applies nothing new. If it wants to apply all of them, the string is not from this branch.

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
Like steps 14 to 16, this step goes to the second Cloudflare account, the one of steps 01 to 05. On a computer that
has never signed in to it, make the profile first (`npx cf auth create second-account`, a browser opens). Then bind it to this folder:
```powershell
npx cf auth activate second-account
npx cf auth whoami
```
**Check that `whoami` names the right account before going on.** Delete nothing there: steps 01 to 05 and 14 to 16 are still graded.
```powershell
npx cf d1 create --name learn-mcp-step-17-auth
npx cf kv namespaces create --title learn-mcp-step-17-settings
```
Paste each printed ID into `cloudflare.config.ts` (`AUTH_DB` and `SETTINGS_CACHE`), then:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir migrations
```
Two are applied: the sign-in tables, and `0002_rate_limit.sql`, which counts sign-in tries.

Create the four queues. The names are new for this step, because a queue has one consumer:
```powershell
npx cf queues create --queue-name learn-mcp-step-17-order-imports
npx cf queues create --queue-name learn-mcp-step-17-order-imports-dlq
npx cf queues create --queue-name learn-mcp-step-17-events
npx cf queues create --queue-name learn-mcp-step-17-events-dlq
```
There is no ID to paste: `cloudflare.config.ts` uses the names, from `src/queue-names.ts`.
The Workflow and the hourly check need no command either. The first deploy creates both from `cloudflare.config.ts`.

## 3. Hyperdrive, with query caching off
This gives the connector role a new password on the `step-17` branch and writes both requests.
```powershell
node scripts/set-app-password.mjs --production
npx cf hyperdrive create --body ((Get-Content hyperdrive.json -Raw) -replace '"','\"')
Remove-Item hyperdrive.json, hyperdrive.enterprise.json
```
The `-replace` keeps the quotes that Windows PowerShell 5.1 strips. In PowerShell 7 leave it out.
Paste the ID into `cloudflare.config.ts`.

As in steps 11 to 16 there is no config for the enterprise database (the free plan allows 10 in an account), so **no company may be moved to the enterprise
tier on the live server**. Such a company would get an error, never another company's database.

## 4. Deploy
A new Worker needs its secrets in the same command as its first deploy. This makes two random ones (sign-in, and
the key that signs confirmations), deploys, and deletes the file (git ignores it):
```powershell
npm run build
npx cf deploy --prebuilt --dry-run
function New-Key { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [BitConverter]::ToString($b) -replace '-','' }
[IO.File]::WriteAllText("$PWD\.dev.vars.deploy", "BETTER_AUTH_SECRET=$(New-Key)`nCONFIRM_SECRET=$(New-Key)`n"); npx cf deploy --prebuilt --secrets-file .dev.vars.deploy; Remove-Item .dev.vars.deploy
```
Later deploys keep both secrets: `npm run deploy`. SECURITY.md says how to change each one.

## 5. Two companies with different data
The sign-in database is new, so there are no accounts and no companies yet. Sign up two accounts at the live address, each with its own company:
**user a** (company A) and **user b** (company B). Then for each company:
```powershell
node scripts/seed.mjs <companyId> --production
```
If you have a Workers AI token (step 09), also `node scripts/embed.mjs <companyId> a --production`, and `b` for the second one. Without it the
policy search answers that the policies do not cover the question.

Now company A gets seven more orders, so that the same question has another answer in each company. Connect Claude as user a and paste
the lines of `samples/oracle-company-a.csv` after the words `Import these orders exactly as they are:`. Check that all 7 were imported.

## 6. Let the check scripts sign in
The evals and the oracle comparison use the server as your two test users. First call the server once from Claude (step 5 did), then register the
script as an app. It may only read:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir verification/checks-client
node scripts/login.mjs a
node scripts/login.mjs b
```
Each `login` opens your browser. **You** type the password there. For the second one sign out first, or use a private window. The tokens stay on
your computer and end after about an hour.

## 7. The evals
With Claude API credits: put `ANTHROPIC_API_KEY=...` in `.dev.vars` yourself, then
```powershell
npm run evals
```
It prints the cost and writes `evals/results-automated.md`. Without credits, the manual pass alone is enough for the checklist. Either way, make its table:
```powershell
npm run evals -- --sheet
```
It writes `evals/results-manual.md`: the 30 prompts, to try in Claude and in ChatGPT.

## 8. The oracle
Fill in `verification/oracle.md` yourself. It says how. Then
```powershell
npm run oracle
```
If something does not match, change nothing yet: first decide whether the oracle or the code is wrong.

## 9. The running app in a browser
Choose a driver and write it in `VERIFICATION.md`. Sign in yourself, as user a and later as user b. Ask oracle questions 1, 3, 4 and 5 in Claude, because they show a
screen. Save a picture of each in `verification/browser/`, and write down the figure on the screen and any error in the browser's console.

## 10. Logs, a trace and the metrics
Make a few calls from Claude and from ChatGPT, wait a minute, then:
```powershell
npm run logs
npm run logs -- --traces
npx cf observability tail --worker learn-mcp-step-17
```
In the dashboard: **Workers & Pages**, `learn-mcp-step-17`, **Observability**. Open one trace of `tool list_orders`. OBSERVABILITY.md says how to read it.

## 11. The architecture check
```powershell
& "C:\Program Files\Git\bin\bash.exe" scripts/check-architecture.sh
```
Git for Windows brings this `bash`. The plain word `bash` can start another one (WSL). CI runs the check on every push.

- [ ] Save `claude.png` and `chatgpt.png` in this folder. Between them they show: passing CI, the eval results, and a trace of a call from Claude or ChatGPT
