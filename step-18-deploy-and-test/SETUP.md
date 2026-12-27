# Step 18 setup (Windows PowerShell)

You run everything that changes the cloud. Run all commands from `step-18-deploy-and-test`, on this step's branch.
**Never paste a password, a connection string or a token into a chat.** If a command fails, stop there and show Claude the error text.

Everything is done twice: first **staging**, then **production**. `plan.md` says what each one owns.

## 1. Get the code

```powershell
cd C:\Users\DELL\projects\learn-mcp
git fetch origin
git switch claude/project-thread-ssq6on
git pull
cd step-18-deploy-and-test
npm ci
```

## 2. Neon: one new branch

In the Neon console, project **learn-mcp-2**. The branch `step-18` exists already: it is **production**. Make one more:
**Branches**, **New branch**, name `step-18-staging`, parent `step-18`, no expiry.

Then make two files in this folder. Git ignores both. Each has one line, the **owner's** connection string of that branch:

| File | Branch | Line |
| --- | --- | --- |
| `.dev.vars.staging` | `step-18-staging` | `OWNER_DATABASE_URL=...` |
| `.dev.vars.production` | `step-18` | `OWNER_DATABASE_URL=...` |

Check them. Each command must say that **nothing new** was applied, and the two hosts must be different:

```powershell
node scripts/migrate-all.mjs --staging
node scripts/migrate-all.mjs --production
```

## 3. The right Cloudflare account

```powershell
npx cf auth activate second-account
npx cf auth whoami
```

It must be the `smile-mcp` account. **Delete nothing there:** steps 01 to 05 and 14 to 17 are still being graded.

## 4. Staging: resources and first deploy

The first line gives the server's database role a new password and writes `hyperdrive.json`. The second only **looks**: it shows the account and what is missing.

```powershell
node scripts/set-app-password.mjs --staging
node scripts/create-resources.mjs staging
```

If the account is right, create one D1 database, one KV namespace, one Hyperdrive config and four queues. The IDs go into `cloudflare.config.ts` by themselves, and
`hyperdrive.json` is deleted:

```powershell
node scripts/create-resources.mjs staging --create
node scripts/auth-tables.mjs staging
node scripts/first-deploy.mjs staging
node scripts/smoke.mjs staging
```

`first-deploy` makes two random secrets for this environment and never shows them. A new address can need a minute before the smoke test passes.

If `--create` stops half way, run it again. It goes on where it stopped.

## 5. Staging: two companies

Open `https://learn-mcp-step-18-staging.smile-mcp.workers.dev/login`, press **Create an account**, and make two accounts. Use a private window for the second.
Each account gets a company of its own, by itself.

| Name | Email | Password |
| --- | --- | --- |
| `Manager A` | `manager-a@example.com` | A new long one, only for staging. Keep it for section 8 |
| `Manager B` | `manager-b@example.com` | Another new one |

In each window, then open `https://learn-mcp-step-18-staging.smile-mcp.workers.dev/companies`. It shows the company's `id`. With the two IDs:

```powershell
node scripts/seed.mjs <ID of company A> --staging
node scripts/seed.mjs <ID of company B> --staging
node scripts/auth-tables.mjs staging --checks
```

The last line lets the check scripts sign in. It must come **after** the smoke test, because it needs a row that the first call makes.

Policy search needs `.dev.vars.workers-ai` (step 09). If you have it: `node scripts/embed.mjs <ID of company A> a --staging`, and `b` for company B.

Now connect Claude to `https://learn-mcp-step-18-staging.smile-mcp.workers.dev/mcp` as Manager A. Write `Import these orders exactly as they are:` and paste the lines of
`samples/oracle-company-a.csv` under it. Check that all 7 are saved.

**After that, save no order on staging as Manager A or B.** It would change the twelve oracle answers, and the pipeline would stop.

## 6. Staging: check it from your computer

```powershell
node scripts/login.mjs a
node scripts/login.mjs b
npm run check:isolation
npm run oracle
```

Your browser opens for each login. Sign out before the second one, or use a private window.

## 7. Production: the same, without the check scripts

```powershell
node scripts/set-app-password.mjs --production
node scripts/create-resources.mjs production
node scripts/create-resources.mjs production --create
node scripts/auth-tables.mjs production
node scripts/first-deploy.mjs production
node scripts/smoke.mjs production
npm run check:environments
```

Make two accounts at `https://learn-mcp-step-18.smile-mcp.workers.dev/login`, and read the company IDs at `/companies`, as in section 5. The emails may be the same as on staging. **The passwords must be
different**, because the staging ones go to GitHub. Then `node scripts/seed.mjs <ID> --production` for each company.

A password is lost? There is no "forgot password" page, because the server sends no email. For the test accounts: `node scripts/reset-password.mjs production manager-a@example.com`.

Save the IDs. An ID is not a secret:

```powershell
git diff cloudflare.config.ts
git add cloudflare.config.ts
git commit -m "step-18: IDs of the staging and production resources"
git push
```

## 8. GitHub: secrets and your approval

On GitHub, in **your fork**, not in the bootcamp's repo.

**a. The approval first.** **Settings**, **Environments**, **New environment**, name `production`. Tick **Required reviewers**, choose yourself, and leave
**Prevent self-review** off. Under **Deployment branches and tags** choose **Selected branches and tags** and add `main`. Save.
Then make a second environment `staging`, also only for `main`, without a reviewer.

**b. A Cloudflare token.** In the `smile-mcp` account: **My Profile**, **API Tokens**, **Create Token**, template **Edit Cloudflare Workers**. Choose only this
account. Add the account permissions **Queues: Edit**, **D1: Read** and **Hyperdrive: Read**. Give it an end date, for example in three months.
Cloudflare does not write down the exact list for this case. If the staging job says that a permission is missing, tell Claude its name.
This token can change **every** Worker of the account, also the graded ones. A Workers token cannot be limited to one of them. This is why it is only given to jobs on `main`.

**c. The secrets.** In each environment, **Add environment secret**. You paste the values there yourself:

| Secret | `staging` | `production` |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | yes | yes |
| `CLOUDFLARE_ACCOUNT_ID` (from `npx cf auth whoami`) | yes | yes |
| `TEST_USER_A_EMAIL`, `TEST_USER_A_PASSWORD` | yes, the staging account | **no** |
| `TEST_USER_B_EMAIL`, `TEST_USER_B_PASSWORD` | yes, the staging account | **no** |
| `ANTHROPIC_API_KEY` | only if you have API credits | **no** |

The Neon connection strings never go to GitHub.

**d. The switch.** Until now the pipeline only runs tests. **Settings**, **Secrets and variables**, **Actions**, tab **Variables**, **New repository variable**:
`STEP_18_RELEASES` with the value `on`. Any other value stops the releases again.

## 9. The rest

1. Fill in the seven empty lines of `evals/results-manual.md`. Without them the pipeline stops before production.
2. Browser check on staging, for `VERIFICATION.md`.
3. Read `REVIEW.md` and approve it.
4. Merge the pull request. The pipeline deploys staging, checks it, and then waits for you. `RELEASE.md` goes on from there.
5. `TEST-PLAN.md` in claude.ai, Claude Desktop and ChatGPT, with `claude.png` and `chatgpt.png`.

## Tests on your computer (not needed: GitHub runs them)

They need a development database of their own in `.dev.vars.owner`. Never use the staging or production branch there. A local PostgreSQL 16 with pgvector works.

```powershell
Copy-Item .dev.vars.example .dev.vars
node scripts/create-tenant-database.mjs
node scripts/migrate-all.mjs
node scripts/set-app-password.mjs
npm run typecheck
npm test
```
