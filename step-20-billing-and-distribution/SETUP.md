# Step 20 setup (Windows PowerShell)

You run everything that changes the cloud. **Never paste a password, a key, a connection string or a token into a chat.** If a command fails, stop there and show Claude the error text.

Do sections 1 to 7 on **one** PC, because the secret files stay where they are made. There is one live server and no staging.

## 1. Get the code

Office PC: `C:\Users\aismail\projects\learn-mcp`. Home laptop: `C:\Users\DELL\projects\learn-mcp`.

```powershell
cd C:\Users\aismail\projects\learn-mcp
git status
git fetch origin
git switch claude/project-thread-rnop1b
git pull
cd step-20-billing-and-distribution
npm ci
```

`git status` must show no changed files. If it shows some, stop and ask Claude.

## 2. Stripe, in test mode

1. Sign up at [dashboard.stripe.com/register](https://dashboard.stripe.com/register). **Do not choose a false country, do not verify a business, and do not enter a bank account.** If Pakistan is not offered, stop and tell Claude: there is another way without an account.
2. The dashboard must say that you are in a **sandbox** or in **test mode**.
3. Make the file for the key. Git ignores it:

```powershell
Set-Content .dev.vars.stripe "STRIPE_SECRET_KEY="
notepad .dev.vars.stripe
```

4. In Stripe: **Developers**, **API keys**, **Secret key**. It starts with `sk_test_`. Paste it after the `=`, on the same line, and save.
5. The first line only looks. The second creates two prices, the portal settings and the webhook address, and writes the webhook's secret into the same file:

```powershell
node scripts/stripe-setup.mjs production
node scripts/stripe-setup.mjs production --create
```

**No Stripe today?** Go on. In section 5 use `node scripts/first-deploy.mjs production --without-stripe`. Everything works except buying. Later, when the file is ready, set each secret. The command asks for the value, and you paste it there:

```powershell
npx cf workers secrets update STRIPE_SECRET_KEY
npx cf workers secrets update STRIPE_WEBHOOK_SECRET
```

## 3. Neon: one new branch

In the [Neon console](https://console.neon.tech), project **learn-mcp-2**, **Branches**. Count them first: the free plan allows 10. If there are 10 already, stop and ask Claude.
Then **New branch**: name `step-20`, parent `step-19`, no expiry.

```powershell
Set-Content .dev.vars.production "OWNER_DATABASE_URL="
notepad .dev.vars.production
```

In Neon, on the branch `step-20`, press **Connect** and copy the owner's connection string. Paste it after the `=` and save. Then:

```powershell
node scripts/migrate-all.mjs --production
```

It must apply exactly **one** new file, `0017_billing.sql`.

## 4. The right Cloudflare account

```powershell
npx cf auth create second-account
npx cf auth activate second-account
npx cf auth whoami
```

It must be the `smile-mcp` account. If `create` says that the profile exists, go on with the next line. **Delete nothing there:** the older steps are still being graded.

## 5. Resources and first deploy

The second line only looks. The account should have 9 of 10 D1 databases. If it has 10, stop and ask Claude.

```powershell
node scripts/set-app-password.mjs --production
node scripts/create-resources.mjs production
```

If the account is right:

```powershell
node scripts/create-resources.mjs production --create
node scripts/auth-tables.mjs production
node scripts/first-deploy.mjs production
node scripts/smoke.mjs production
```

A new address can need a minute before the smoke test passes. If `--create` stops half way, run it again.

## 6. Three companies

Open `https://learn-mcp-step-20.smile-mcp.workers.dev/login` and make three accounts, each in its own private window. Give each a new long password and keep it.

| Name | Email | For |
| --- | --- | --- |
| `Manager A` | `manager-a@example.com` | Buys Pro on the page `/billing` |
| `Manager B` | `manager-b@example.com` | Stays on Free and must never change |
| `Manager C` | `manager-c@example.com` | Reaches the limit in the chat, then upgrades |

In each window open `https://learn-mcp-step-20.smile-mcp.workers.dev/companies` for the company's `id`. Then:

```powershell
node scripts/seed.mjs <ID of company A> --production
node scripts/seed.mjs <ID of company B> --production
node scripts/seed.mjs <ID of company C> --production
node scripts/auth-tables.mjs production --checks
```

## 7. Save the IDs

An ID is not a secret. `git status` must not list a `.dev.vars` file.

```powershell
git status
git add cloudflare.config.ts
git commit -m "step-20: IDs of the live resources"
git push
```

## 8. The live test

Stripe's test card is `4242 4242 4242 4242`, any future date, any three digits.

**A. The page.** As Manager A, open `https://learn-mcp-step-20.smile-mcp.workers.dev/billing`. Company A is on Free. Press **Pro**, pay with the test card, wait a minute and open the page again. It must say Pro.

**B. The limit in Claude.** Connect Claude to `https://learn-mcp-step-20.smile-mcp.workers.dev/mcp` as Manager C.

1. `What is my plan?` It must say Free, 0 of 100.
2. Three reports of 25 units each. Say yes when it asks:
   - `Build the sales report for 2026`
   - `Build the sales report for January to June 2026`
   - `Build the sales report for July to December 2026`
3. A fourth one: `Build the sales report for October to December 2026`. Fewer than 25 units are left, so the server must say **Monthly limit reached**. **Screenshot.** A small question still works, because it needs only 1 unit.

**C. The limit in ChatGPT.** Connect ChatGPT as Manager C too, and ask for the same fourth report. It must be refused too. **Screenshot.**

**D. The upgrade in Claude.** `Upgrade my company to the Pro plan`. Open the link, pay with the test card, go back and ask `What is my plan?` It must say Pro, 3,000 units. **Screenshot.** Ask the same in ChatGPT. **Screenshot.**

**E. Nobody else moved.** Connect Claude as Manager A, write `Import these orders exactly as they are:` and paste the lines of `samples/oracle-company-a.csv` under it. Only company A has these seven orders, so they show whether anything leaks. Look at `/companies` first: the browser may still be signed in as somebody else, and then the connector gets that company. Then sign in once as A and once as B (there is no sign-out button: for the second one, close the tab that opens, and open the address from the terminal in a private window):

```powershell
node scripts/login.mjs a
node scripts/login.mjs b
npm run check:isolation
```

If B has no units left this month, sign in as Manager C for `b`. Any second company does.

All 8 checks must pass. One of them checks that a call of A costs A one unit and B none.

**F. Cancel (optional).** As Manager A, open `/billing`, press **Change or cancel the plan** and cancel. `/billing` then shows the last day.

`claude.png` and `chatgpt.png`: in each, the limit on the left and `get_my_plan` after the upgrade on the right.

**A plan does not change?** In Stripe: **Developers**, **Webhooks**, this address. It shows what the server answered. Show Claude the number (for example 400 or 500), not the secret.

## A later deploy

```powershell
npm run deploy
node scripts/smoke.mjs production
```

The secrets stay. Merge at the end. **No tag:** the tags come all together.

## Tests on your computer (not needed: GitHub runs them)

They need a development database of their own in `.dev.vars.owner`. Never use the branch `step-20` there. They use a pretend Stripe.

```powershell
Copy-Item .dev.vars.example .dev.vars
node scripts/create-tenant-database.mjs
node scripts/migrate-all.mjs
node scripts/set-app-password.mjs
npm run typecheck
npm test
```
