# Step 11 setup (Windows PowerShell)

Everything that changes the cloud is run or approved by YOU. Run all commands from
`step-11-durable-objects`. Never paste a password, connection string or token into chat.
It uses the Cloudflare CLI (`cf` 1.0.0), like steps 09 and 10, and needs the same Node version (see step 09's SETUP.md).

## 1. Neon
This step adds one migration (`0011_order_drafts.sql`), so it needs its own branch:
* `step-11` as a child of `step-10` (graded, no expiry). The free plan allows 10 branches.

Put its owner connection string in `.dev.vars.production` as one line, `OWNER_DATABASE_URL=...`.

**Do not apply 0011 to an earlier step's branch.** Those steps are still graded.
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
npx cf d1 create --name learn-mcp-step-11-auth
npx cf kv namespaces create --title learn-mcp-step-11-settings
```
Paste each printed ID into `cloudflare.config.ts` (`AUTH_DB` and `SETTINGS_CACHE`), then:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir migrations
```

## 3. Hyperdrive, with query caching off
This gives the connector role a new password on the `step-11` branch and writes both requests.
```powershell
node scripts/migrate-all.mjs --production
node scripts/set-app-password.mjs --production
npx cf hyperdrive create --body ((Get-Content hyperdrive.json -Raw) -replace '"','\"')
Remove-Item hyperdrive.json, hyperdrive.enterprise.json
```
The `-replace` keeps the quotes that Windows PowerShell 5.1 strips. In PowerShell 7 leave it out.
Paste the ID into `cloudflare.config.ts`.

The free plan allows 10 Hyperdrive configs, and this step took the tenth. So there is none for the enterprise
database, and **no company may be moved to the enterprise tier on the live server** until there is one:
free a slot, run `set-app-password.mjs --production` again (it changes the password, so also update the first
config), create it from `hyperdrive.enterprise.json`, and add `HYPERDRIVE_ENTERPRISE` to `cloudflare.config.ts`.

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
The branch holds step 10's companies, but sign-in is new, so new accounts get new company ids.
Sign up two accounts, each with its own company, then for each one:
```powershell
node scripts/seed.mjs <companyId> --production
node scripts/embed.mjs <companyId> a --production
```
Use `b` instead of `a` for the second company. `embed` needs `.dev.vars.workers-ai` from step 09.

## 6. Check the Durable Object
```powershell
npx cf durable-objects namespaces list
```
It must show a namespace for `UserState` in `learn-mcp-step-11`. The first deploy creates it, from the
`exports` entry in `cloudflare.config.ts`. There is nothing to create by hand.

## 7. Try in Claude and ChatGPT
Connect `https://learn-mcp-step-11.ismailahmedshahpk.workers.dev/mcp`, and turn other connectors off in the chat.

| Say, one message at a time | Expect |
| --- | --- |
| Start a draft order for ayesha.khan@example.com with 2 Desk Lamps | A draft, not saved as an order |
| Add 1 Stapler to the draft | Two lines, total 5220 |
| Show me the draft, then submit it when I say yes | The draft, then an order number after "yes" |
| Rate limit test on my own test company: call add_to_draft 30 times, one call per quantity from 1 to 30 of Stapler. Do not stop early or wait between calls. Then tell me the first refusal word for word | Calls are refused after 20 within a minute, with the time to try again |
| Clear my draft (after a minute) | The draft is thrown away |

Some apps run calls one after another, and old calls leave the 60-second window meanwhile. If 30 calls
take more than a minute and a half, none is refused: ask for more calls. The exact limit is proved in
`test/user-state.spec.ts` with 60 calls at the same moment.

- [ ] Save `claude.png` and `chatgpt.png` in this folder: the draft over several messages, the saved order and the refusal
