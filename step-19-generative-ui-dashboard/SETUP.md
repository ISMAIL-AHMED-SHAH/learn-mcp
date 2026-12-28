# Step 19 setup (Windows PowerShell)

You run everything that changes the cloud. **Never paste a password, a connection string or a token into a chat.** If a command fails, stop there and show Claude the error text.

There is one live server and no staging (`plan.md`, section 6). In the scripts it is called `production`.

## 1. Get the code

The path is the one of the office PC. On the home laptop it is `C:\Users\DELL\projects\learn-mcp`.

```powershell
cd C:\Users\aismail\projects\learn-mcp
git status
git fetch origin
git switch claude/project-thread-gvlcyw
git pull
cd step-19-generative-ui-dashboard
npm ci
```

`git status` must show no changed files. If it shows some, stop and ask Claude.

## 2. Neon: one new branch

In the [Neon console](https://console.neon.tech), project **learn-mcp-2**, **Branches**. Count them first: the free plan allows 10. If there are 10 already, stop and ask Claude.
Then **New branch**: name `step-19`, parent `step-18`, no expiry.

Make the file for its connection string. Git ignores it:

```powershell
Set-Content .dev.vars.production "OWNER_DATABASE_URL="
notepad .dev.vars.production
```

In Neon, on the branch `step-19`, press **Connect** and copy the owner's connection string. Paste it after the `=`, on the same line, and save. Then check it. It must say that **nothing new** was applied:

```powershell
node scripts/migrate-all.mjs --production
```

## 3. The right Cloudflare account

```powershell
npx cf auth create second-account
npx cf auth activate second-account
npx cf auth whoami
```

It must be the `smile-mcp` account. If `create` says that the profile exists, go on with the next line. **Delete nothing there:** the older steps are still being graded.

## 4. Resources and first deploy

The first line gives the server's database role a new password on this branch and writes `hyperdrive.json`. The second only **looks**: it shows the account and what is missing.

```powershell
node scripts/set-app-password.mjs --production
node scripts/create-resources.mjs production
```

If the account is right, create one D1 database, one KV namespace, one Hyperdrive config and four queues. The IDs go into `cloudflare.config.ts` by themselves, and `hyperdrive.json` is deleted:

```powershell
node scripts/create-resources.mjs production --create
node scripts/auth-tables.mjs production
node scripts/first-deploy.mjs production
node scripts/smoke.mjs production
```

`first-deploy` makes two random secrets and never shows them. A new address can need a minute before the smoke test passes. If `--create` stops half way, run it again. It goes on where it stopped.

## 5. Two companies

Open `https://learn-mcp-step-19.smile-mcp.workers.dev/login`, press **Create an account**, and make two accounts. Use a private window for the second. Each gets a company of its own.

| Name | Email |
| --- | --- |
| `Manager A` | `manager-a@example.com` |
| `Manager B` | `manager-b@example.com` |

Give each a new long password and keep both. In each window, open `https://learn-mcp-step-19.smile-mcp.workers.dev/companies`. It shows the company's `id`. With the two IDs:

```powershell
node scripts/seed.mjs <ID of company A> --production
node scripts/seed.mjs <ID of company B> --production
node scripts/auth-tables.mjs production --checks
```

The last line lets the check scripts sign in. It must come **after** the smoke test, because it needs a row that the first call makes.

Policy search (prompt 18) needs the file `.dev.vars.workers-ai` from step 09 in this folder. If you have it:

```powershell
node scripts/embed.mjs <ID of company A> a --production
node scripts/embed.mjs <ID of company B> b --production
```

A password is lost? `node scripts/reset-password.mjs production manager-a@example.com`.

## 6. The seven orders, and your answers

1. Connect Claude to `https://learn-mcp-step-19.smile-mcp.workers.dev/mcp` as Manager A.
2. Write `Import these orders exactly as they are:` and paste the lines of `samples/oracle-company-a.csv` under it. Check that all 7 are saved.
3. **Save no other order until section 7 is done.** It would change the answers.
4. Save the order lines for Excel:

```powershell
node scripts/order-lines.mjs <ID of company A> order-lines-a.csv --production
node scripts/order-lines.mjs <ID of company B> order-lines-b.csv --production
```

5. Work out questions 13 to 16 of `verification/oracle.md` in Excel, and write the answer and how you got it in the table. **Do not ask the server or Claude.** Answers 1 to 12 are there already.

## 7. Check it from your computer

```powershell
node scripts/login.mjs a
node scripts/login.mjs b
npm run check:isolation
npm run oracle
```

Your browser opens for each login. Sign out before the second one, or use a private window.

## 8. Save the IDs and the answers

An ID is not a secret. `git status` must not list a `.dev.vars` file or an `order-lines` file.

```powershell
git status
git add cloudflare.config.ts verification/oracle.md verification/oracle-results.md
git commit -m "step-19: IDs of the live resources and the oracle"
git push
```

## 9. The 20 prompts and the screenshots

1. As Manager A, the 20 prompts of `evals/results.md` in Claude and in ChatGPT, each in a new chat. Tell Claude in the project thread what came, or write it in the table.
2. `claude.png` and `chatgpt.png`: in each, **two different questions with two different dashboards**. Good ones are prompt 1 and prompt 5. For prompt 5, make a draft first, for example with prompt 15.
3. Read `NOTES.md` and change what is not right.
4. Merge the pull request. **No tag:** the tags come all together at the end.

## A later deploy

```powershell
npm run deploy
node scripts/smoke.mjs production
```

## Tests on your computer (not needed: GitHub runs them)

They need a development database of their own in `.dev.vars.owner`. Never use the branch `step-19` there. A local PostgreSQL 16 with pgvector works.

```powershell
Copy-Item .dev.vars.example .dev.vars
node scripts/create-tenant-database.mjs
node scripts/migrate-all.mjs
node scripts/set-app-password.mjs
npm run typecheck
npm test
```
