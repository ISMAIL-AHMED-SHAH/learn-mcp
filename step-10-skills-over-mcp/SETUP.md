# Step 10 setup (Windows PowerShell)

Everything that changes the cloud is run or approved by YOU. Run all commands from
`step-10-skills-over-mcp`. Never paste a password, connection string or token into chat.
It uses the Cloudflare CLI (`cf` 1.0.0), like step 09, and needs the same Node version (see step 09's SETUP.md).

## 1. Neon
This step adds one migration (`0010_company_playbooks.sql`), so it needs its own branch:
* `step-10` as a child of `step-09` (graded, no expiry). The free plan allows 10 branches.

Put its owner connection string in `.dev.vars.production` as one line, `OWNER_DATABASE_URL=...`.

**Do not apply 0010 to `step-08-dev`.** Steps 08 and 09 test the exact list of tables and would fail there.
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
npx cf d1 create --name learn-mcp-step-10-auth
npx cf kv namespaces create --title learn-mcp-step-10-settings
```
Paste each printed ID into `cloudflare.config.ts` (`AUTH_DB` and `SETTINGS_CACHE`), then:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir migrations
```

## 3. Hyperdrive, with query caching off
This gives the connector role a new password on the `step-10` branch and writes both requests.
```powershell
node scripts/migrate-all.mjs --production
node scripts/set-app-password.mjs --production
npx cf hyperdrive create --body ((Get-Content hyperdrive.json -Raw) -replace '"','\"')
npx cf hyperdrive create --body ((Get-Content hyperdrive.enterprise.json -Raw) -replace '"','\"')
Remove-Item hyperdrive.json, hyperdrive.enterprise.json
```
The `-replace` keeps the quotes that Windows PowerShell 5.1 strips. In PowerShell 7 leave it out.
Paste both IDs into `cloudflare.config.ts`.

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
The branch holds step 09's companies, but sign-in is new, so new accounts get new company ids.
Sign up two accounts, each with its own company, then for each one:
```powershell
node scripts/seed.mjs <companyId> --production
node scripts/embed.mjs <companyId> a --production
```
Use `b` instead of `a` for the second company. `embed` needs `.dev.vars.workers-ai` from step 09.

Then sign in as each company's admin and set its playbook, for example in the chat:

> Set our playbook: monthly revenue target 500000, product term "Office Chair: 2 year warranty",
> sign-off step "Discounts above 5%: Sales Manager"

Use different values for the second company.

## 6. Try in Claude and ChatGPT
Connect `https://learn-mcp-step-10.ismailahmedshahpk.workers.dev/mcp`.

| Say | Expect |
| --- | --- |
| Prepare our monthly sales review for last month | The review steps: a trend chart, the target, what drove it, recommendations with sign-off |
| What are our sales targets and who signs off a discount? | This company's playbook only |

- [ ] Ask both in each app, signed in as a different company, and compare the targets
- [ ] Check the log for `skill_read` lines (see SKILLS.md): they show whether the app read the skill
- [ ] Change one setting as admin, start a new chat and ask again
- [ ] Save `claude.png` and `chatgpt.png` in this folder

**Support, checked on 2026-12-24.** Claude: [beta](https://claude.com/changelog/mcp-servers-now-deliver-skills)
in Claude and Claude Code, on by default for Pro, Max and Ultra. The Claude Desktop app does not load
skills from connectors, so use claude.ai in a browser. ChatGPT: OpenAI support said in
[this thread](https://community.openai.com/t/support-skills-over-mcp-on-custom-plugin/1394917) (October 2026)
that skills are copied when a plugin is submitted and not read live, so a custom connection may use
only the tools. `get_company_playbook` covers that case.
