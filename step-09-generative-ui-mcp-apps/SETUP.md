# Step 09 setup (Windows PowerShell)

Everything that changes the cloud is run or approved by YOU. Run all commands from
`step-09-generative-ui-mcp-apps`. Never paste a password, connection string or token into chat.

This step uses the Cloudflare CLI (`cf` 1.0.0) instead of `wrangler`. `cf` has its own sign-in.
It needs Node 22.23 or newer in the 22 line, or 24.22 or newer in the 24 line: check `node --version`.

| wrangler (steps 01 to 08) | cf (this step) |
| --- | --- |
| `wrangler.jsonc` | `cloudflare.config.ts`, checked by TypeScript |
| `wrangler dev` / `wrangler deploy` | `cf dev` / `cf deploy` (through `npm run dev` / `npm run deploy`) |
| `wrangler types` | `cf workers types`, written to `.cloudflare/types` (git-ignored) |
| `wrangler secret put NAME` | `cf workers secrets update NAME` |
| `d1 migrations apply NAME --remote` | `cf d1 migrations apply ID` (**remote unless you say `--local`**) |

## 1. Look at the screens first (no cloud, no database)
```powershell
npm ci
npm run build:widgets
npm run preview:widgets
```
Open the address it prints with `/preview/` at the end. Try each sample in light and dark.

## 2. Neon
This step adds no migration, so it needs only ONE new branch:
* `step-09` as a child of `step-08` (graded, no expiry)

Tests can keep using `step-08-dev`. The free plan allows 10 branches, so count yours in the console
first. If you are at 10, delete a branch only after its step is graded: it cannot be restored.

Copy the two git-ignored files for the tests, then put the `step-09` owner connection string in
`.dev.vars.production` as one line, `OWNER_DATABASE_URL=...`:
```powershell
Copy-Item ..\step-08-semantic-search-pgvector\.dev.vars.owner .dev.vars.owner
Copy-Item ..\step-08-semantic-search-pgvector\.dev.vars .dev.vars
```
In `.dev.vars`, delete the `BETTER_AUTH_URL` line (it is in `cloudflare.config.ts` now) and give
`BETTER_AUTH_SECRET` a new random value.
```powershell
npm test
npm run typecheck
```

## 3. Cloudflare resources
```powershell
npx cf auth login
npx cf auth whoami
npx cf d1 create --name learn-mcp-step-09-auth
npx cf kv namespaces create --title learn-mcp-step-09-settings
```
Paste each printed ID into `cloudflare.config.ts` (`REPLACE_WITH_D1_ID`, `REPLACE_WITH_KV_ID`), then:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir migrations
```

## 4. Hyperdrive, with query caching off
This gives the connector role a new password on the `step-09` branch and writes both requests.
```powershell
node scripts/migrate-all.mjs --production
node scripts/set-app-password.mjs --production
npx cf hyperdrive create --body (Get-Content hyperdrive.json -Raw)
npx cf hyperdrive create --body (Get-Content hyperdrive.enterprise.json -Raw)
Remove-Item hyperdrive.json, hyperdrive.enterprise.json
```
Windows PowerShell 5.1 can strip the quotes inside `--body`. If `cf` reports invalid JSON, run these
lines in PowerShell 7 (`pwsh`). Paste both IDs into `cloudflare.config.ts`.

## 5. Deploy
```powershell
npm run build
npx cf deploy --prebuilt --dry-run
npm run deploy
npx cf workers secrets update BETTER_AUTH_SECRET
```
Choose `secret_text` if it asks for a type, and paste a new random value at the hidden prompt.
If the deploy refuses because the secret is missing, set the secret first and deploy again.

## 6. Data for two companies
The branch holds step 08's companies, but sign-in is new, so new accounts get new company ids.
Sign up two accounts, each with its own company, then for each one:
```powershell
node scripts/seed.mjs <companyId> --production
node scripts/embed.mjs <companyId> a --production
```
Use `b` instead of `a` for the second company. `embed` needs `.dev.vars.workers-ai` from step 08.

## 7. Try in Claude and ChatGPT
Connect `https://learn-mcp-step-09.ismailahmedshahpk.workers.dev/mcp`. Each prompt should show a
different screen:

| Say | Expect |
| --- | --- |
| Show me last month's orders | Orders table |
| What did Ayesha Khan buy this year? | Orders table, filtered |
| How are sales going month by month? | Sales chart, columns |
| Which products bring in the most money? | Sales chart, ranking |
| I want to enter an order: 2 desk lamps for Ayesha Khan | Order form, filled in |

Check in **each** app, and write down anything that differs:
- [ ] The screen appears, in light and in dark mode
- [ ] Next and Previous work in the table
- [ ] Save order shows the order number, and the order then appears in the table once
- [ ] Ask "did my order go through?": the assistant knows, and does not create it again
- [ ] Sign in as the second company: none of the first company's customers appear in the form
- [ ] Save `claude.png` and `chatgpt.png` in this folder, each showing a screen

If a changed screen still looks old, the app has cached it: remove the connector, add it again and
start a new chat.
