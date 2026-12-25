# Step 15 setup (Windows PowerShell)

Everything that changes the cloud is run or approved by YOU. Run all commands from
`step-15-events`. Never paste a password, connection string or token into chat.
It uses the Cloudflare CLI (`cf` 1.0.0), like steps 09 to 14, and needs the same Node version (see step 09's SETUP.md).

## 1. Neon
Step 15 has its own branch `step-15` in the project **learn-mcp-2** (AWS Singapore), a child of `step-14`. It already
has step 14's 14 migrations, so only `0015_events.sql` is new.

Put the branch's owner connection string in `.dev.vars.production` as one line, `OWNER_DATABASE_URL=...`, then:
```powershell
npm ci
node scripts/migrate-all.mjs --production
```
Check that the script says it applied `0015_events.sql` only. If it wants to apply all of them, the string is not from this branch.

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
Like step 14, this step goes to the second Cloudflare account, the one of steps 01 to 05. The sign-in profile already
exists, but it has to be bound to this folder too:
```powershell
npx cf auth activate second-account
npx cf auth whoami
```
**Check that `whoami` names the right account before going on.** Delete nothing there: steps 01 to 05 and 14 are still graded.
```powershell
npx cf d1 create --name learn-mcp-step-15-auth
npx cf kv namespaces create --title learn-mcp-step-15-settings
```
Paste each printed ID into `cloudflare.config.ts` (`AUTH_DB` and `SETTINGS_CACHE`), then:
```powershell
npx cf d1 migrations apply <the D1 ID> --dir migrations
```

Create the four queues. The names are new for this step, because a queue has one consumer:
```powershell
npx cf queues create --queue-name learn-mcp-step-15-order-imports
npx cf queues create --queue-name learn-mcp-step-15-order-imports-dlq
npx cf queues create --queue-name learn-mcp-step-15-events
npx cf queues create --queue-name learn-mcp-step-15-events-dlq
```
There is no ID to paste: `cloudflare.config.ts` uses the names, from `src/queue-names.ts`.
The Workflow and the hourly check need no command either. The first deploy creates both from `cloudflare.config.ts`.

## 3. Hyperdrive, with query caching off
This gives the connector role a new password on the `step-15` branch and writes both requests.
```powershell
node scripts/set-app-password.mjs --production
npx cf hyperdrive create --body ((Get-Content hyperdrive.json -Raw) -replace '"','\"')
Remove-Item hyperdrive.json, hyperdrive.enterprise.json
```
The `-replace` keeps the quotes that Windows PowerShell 5.1 strips. In PowerShell 7 leave it out.
Paste the ID into `cloudflare.config.ts`.

As in steps 11 to 14 there is no config for the enterprise database (the free plan allows 10 in an account), so **no company may be moved to the enterprise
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
The sign-in database is new, so there are no companies yet. The two sample companies that the branch brought
from step 14 have no account here, and nobody can reach them.
Sign up two accounts, each with its own company, then for each one:
```powershell
node scripts/seed.mjs <companyId> --production
node scripts/embed.mjs <companyId> a --production
```
Use `b` instead of `a` for the second company. `embed` needs `.dev.vars.workers-ai` from step 09.

## 6. Watch the events
```powershell
npx cf observability tail --worker learn-mcp-step-15
```
| Line | Meaning |
| --- | --- |
| `event_subscribed` | An app subscribed, by webhook |
| `event_message` with `published` | How many events went out, to how many subscriptions |
| `event_message` with `delivered` | The receiver took it |
| `event_message` with `retry` or `gave_up` | The receiver did not. The reason is in `error` |
| `outbox_sweep` | The hourly check, at minute 17 |

## 7. Trigger each event, and confirm it arrived
Connect `https://learn-mcp-step-15.smile-mcp.workers.dev/mcp`, and turn other connectors off in the chat.

**In any app** (`list_recent_events`, no support for Events needed). Use a company with sample data, as its admin.

| | Say, one message at a time | Expect |
| --- | --- | --- |
| Target | What is our revenue for this month? Set our monthly revenue target a little above that. | The playbook is saved |
| Both events | Create an order for today for (customer): 5 of (product). | The order is saved |
| Confirm | What is new in the company? | `order.created` for that order, and `sales.threshold_reached` if the order was big enough |
| Once only | Create one more order for today, then show me what is new. | One more `order.created`, no second target event |
| Next step | Show this month as a chart. | The sales chart |

**ChatGPT, by webhook.** Its [documentation](https://developers.openai.com/plugins/build/mcp-events.md) offers this only in some
chats, on the web or the desktop app. Say: "Watch for new orders and tell me when one is created." If it subscribes, `event_subscribed`
appears in the log. Then create an order **from the other app, in the same company**.

**Claude Code, in a terminal.** This is an opt-in beta ([documentation](https://code.claude.com/docs/en/mcp#mcp-events)). Connectors
from claude.ai are not included, so the server is added by hand:
```powershell
$env:CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS = "1"
claude mcp add --transport http stockroom https://learn-mcp-step-15.smile-mcp.workers.dev/mcp
claude
```
Sign in with `/mcp`, then ask it to watch for new orders.

**Another company.** In an app signed in to the second company, ask "What is new in the company?". The first company's orders must not appear.

- [ ] Save `claude.png` and `chatgpt.png` in this folder: an event that was received
