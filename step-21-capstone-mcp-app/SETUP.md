# Setup on the home laptop (Windows PowerShell)

You run everything that changes the cloud. **Never paste a password, a connection string or a token into a chat.** If a command fails, stop there and show Claude the error text.

Everything is done twice: first **staging**, where we test, then **production**, the address for the client. Plan about 90 minutes. You can stop after any part.

## 1. Get the code

```powershell
cd C:\Users\DELL\projects\learn-mcp
git fetch origin
git switch claude/project-thread-s8cxy5
git pull
cd step-21-capstone-mcp-app
npm ci
```

Run every command below from this folder.

## 2. The new Cloudflare account

1. Sign in to the new account on dash.cloudflare.com and open **Workers & Pages**. The first time, it asks for your **workers.dev name**. Choose it with care: clients see it in the address, and it is hard to change later.
2. Sign in on the laptop, for this folder only. The older steps keep their old account:

```powershell
npx cf auth create inventory
npx cf auth activate inventory
npx cf auth whoami
```

`whoami` must show the **new** account. If the browser signs in to the old one, sign out there first, or copy the link into a private window.

3. Open `src/environments.ts` and put the name in place of `CHANGE-ME`. Only the name: `my-name`, not `my-name.workers.dev`.

## 3. The new Neon project

In the Neon console: **New project**, name `stockroom-inventory`, region **AWS Asia Pacific (Singapore)**. The region cannot be changed later.

Its first branch is **production**, whatever Neon calls it (`main` or `production`). Make one more branch from it now, while it is empty: name `staging`, no expiry.

Make two files in this folder. Git ignores both. Each has one line, the **owner's** connection string of that branch (button **Connect**):

| File | Branch | Line |
| --- | --- | --- |
| `.dev.vars.staging` | `staging` | `OWNER_DATABASE_URL=postgresql://...` |
| `.dev.vars.production` | the first branch | `OWNER_DATABASE_URL=postgresql://...` |

If your network blocks database connections (port 5432), add a second line to both: `DB_OVER_WEBSOCKET=true`.

```powershell
node scripts/migrate.mjs --staging
node scripts/migrate.mjs --production
```

Each prints its host first. The two hosts must be **different**, and each applies two files.

## 4. Staging: resources and first deploy

The second command only looks. It shows the account and what is missing:

```powershell
node scripts/set-app-password.mjs --staging
node scripts/create-resources.mjs staging
```

If the account is right:

```powershell
node scripts/create-resources.mjs staging --create
node scripts/auth-tables.mjs staging
node scripts/first-deploy.mjs staging
node scripts/smoke.mjs staging
```

A new address can need a minute before the smoke test passes. If `--create` stops half way, run it again: it goes on where it stopped.

## 5. Staging: two companies

Open `https://learn-mcp-step-21-staging.<your name>.workers.dev/login`, press **Create an account**, and make two accounts. Use a **private window** for the second. Each gets its own company.

| Name | Email | Password |
| --- | --- | --- |
| `Manager A` | `manager-a@example.com` | A new long one, only for staging. Keep it for part 9 |
| `Manager B` | `manager-b@example.com` | Another new one |

```powershell
node scripts/companies.mjs staging
npm run seed -- <ID of company A> grocery --staging
npm run seed -- <ID of company B> hardware --staging
node scripts/auth-tables.mjs staging --checks
```

The first command shows the IDs. The last one lets the check scripts sign in.

## 6. Staging: the oracle and the check from your computer

**Do this before you record anything on staging.** First work out the answers in Excel, as `verification/oracle.md` says:

```powershell
node scripts/oracle-data.mjs <ID of company A> a --staging
node scripts/oracle-data.mjs <ID of company B> b --staging
```

Then, with all answers filled in:

```powershell
node scripts/login.mjs a
node scripts/login.mjs b
npm run check:isolation
npm run oracle
```

Your browser opens for each login. For `b`, copy the printed address into a private window. The sign-in lasts about an hour.

## 7. Production

```powershell
node scripts/set-app-password.mjs --production
node scripts/create-resources.mjs production
node scripts/create-resources.mjs production --create
node scripts/auth-tables.mjs production
node scripts/first-deploy.mjs production
node scripts/smoke.mjs production
npm run check:environments
```

Make the same two accounts at `https://learn-mcp-step-21.<your name>.workers.dev/login`, with **other passwords**. Then:

```powershell
node scripts/companies.mjs production
npm run seed -- <ID of company A> grocery --production
npm run seed -- <ID of company B> hardware --production
```

Save the IDs. An ID is not a secret:

```powershell
git add src/environments.ts cloudflare.config.ts verification/oracle.md verification/oracle-results.md
git commit -m "step-21: account name, resource IDs and oracle"
git push
```

## 8. A member of staff, and the two apps

You need one person who is **not** a manager, for prompt 22 and the demo.

1. Connect Claude to `https://learn-mcp-step-21.<your name>.workers.dev/mcp` as Manager A, with a clear name such as `stockroom-inventory`.
2. Ask: `Invite staff-a@example.com as a member.` Say yes, and copy the link.
3. Private window: make the account `Staff A` with that email, then open the link and accept. The account also has a company of its own. When you connect as Staff A, choose **company A**.
   On a phone, connect on a laptop first and then sign in to the same Claude or ChatGPT account on the phone. In the demo, connecting on the phone itself did not work.
4. Connect ChatGPT to the same address (Plugins, custom MCP server), also as Manager A.
5. Run the 25 prompts of `evals/results.md`.

A lost test password: `node scripts/reset-password.mjs production manager-a@example.com`.
To start again with clean sample data: the `seed` command with `--replace`. It **deletes** what that company has.

## 9. GitHub: the pipeline

In **your fork**, not in the bootcamp's repo. Step 18 uses the names `staging` and `production` already, so these have others. Do not change the old ones.

**a. Two environments.** **Settings**, **Environments**, **New environment**:
- `inventory-production`: tick **Required reviewers**, choose yourself, leave **Prevent self-review** off. Allow only the branch `main`.
- `inventory-staging`: no reviewer, only `main`.

**b. A token.** In the new Cloudflare account: **My Profile**, **API Tokens**, **Create Token**, template **Edit Cloudflare Workers**, only this account. Add **D1: Read** and **Hyperdrive: Read**. Give it an end date.

**c. The secrets.** You paste them there yourself:

| Secret | `inventory-staging` | `inventory-production` |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | yes | yes |
| `TEST_USER_A_EMAIL`, `TEST_USER_A_PASSWORD` | yes, the staging account | **no** |
| `TEST_USER_B_EMAIL`, `TEST_USER_B_PASSWORD` | yes, the staging account | **no** |

**d. The switch.** Tab **Variables**, repository variable `STEP_21_RELEASES` = `on`. Any other value stops releases again.

Then merge the pull request. `RELEASE.md` goes on from there.

## Tests on your computer (not needed: GitHub runs them)

They need a throwaway PostgreSQL 16 of their own in `.dev.vars.owner`. Never put staging or production there.

```powershell
Copy-Item .dev.vars.example .dev.vars
node scripts/migrate.mjs
node scripts/set-app-password.mjs
npm run typecheck
npm test
```
