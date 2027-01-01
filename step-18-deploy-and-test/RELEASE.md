# RELEASE.md: how a version reaches the customers

## The order

```text
merge to main -> tests -> one build per environment -> staging -> checks on staging
   Ismail Ahmed approves -> 10 percent of production -> smoke test of that version
   Ismail Ahmed looks at the logs, approves -> 100 percent -> smoke test
```

The very first deploy of each environment is made by hand (`SETUP.md`), because there is no older version to share the traffic with.

## Checklist for every release

Copy it into the pull request.

**Before the merge**
- [ ] `package.json` has a new version, and `CHANGELOG.md` says in plain words what changes for a user
- [ ] The approved plan covers the change. If not: stop, explain, wait for a new approval
- [ ] A database change only **adds**. It is applied by hand first: `node scripts/migrate-all.mjs --staging`, later `--production`
- [ ] No new shape for queue messages, drafts or Workflow steps that the older version cannot read
- [ ] A changed tool has a new manual pass (`evals/results-manual.md`)

**The release gate, on staging**
- [ ] The staging job is green: smoke test, two companies kept apart, 12 oracle answers, evals
- [ ] The browser check was done again on staging
- [ ] `VERIFICATION.md` names the commit that is released
- [ ] The review by the rules of `REVIEW.md` has no open **blocking** finding

**Production**
- [ ] First approval: 10 percent, and the smoke test of that version is green
- [ ] At least 15 minutes of real calls, and the table below looks normal
- [ ] Second approval: 100 percent, and the smoke test is green
- [ ] One question in Claude and one in ChatGPT

A file that only holds notes (`*.md`, pictures) starts no pipeline, so the evidence can be written after the staging job without making a new release.

## Which version is live?

```powershell
npm run release -- production status
```

`https://learn-mcp-step-18.smile-mcp.workers.dev/version` shows the number, the environment and Cloudflare's ID of the version that answered. During the 10 percent, two calls
can come from two versions.

**Numbers:** `1.<step>.<patch>`. A fix raises the last number. A removed or renamed tool is a big change for an app that uses it, so it is written first in the changelog.

## What to watch after a release

| Look at | Normal | Take it back when |
| --- | --- | --- |
| `npm run logs` (production) | Almost every line `ok`. A few `invalid_input` or `forbidden` | `database_…` appears, or many more `tool_error` than before |
| Anybody who reports data of another company | Nobody | **At once**, for one single case |
| Dashboard, **Workers & Pages**, the Worker, **Metrics**, by version | Errors as before | The new version has clearly more errors than the old one |
| `npm run logs -- --traces` | About the time of before | Calls take twice as long |
| Queues `…-dlq` | Empty | A message arrives |

With few users, 10 percent can mean no call at all. Then the smoke test of exactly that version is the evidence, and not the quiet logs.

## Rollback

```powershell
npm run release -- production rollback
node scripts/smoke.mjs production --version <the ID it printed>
```

It gives the version before all of the traffic. To choose another one, add its ID at the end. Check first with `status`.

**What a rollback does not take back:** saved data, database changes, secrets, queue settings and the hourly check. Work that already waits on a queue is done by the older code.
Cloudflare refuses a rollback when a Durable Object class was added or removed in between. Then the way back is a new release.

Afterwards: say in `CHANGELOG.md` that it was taken back and why. The next merge to `main` releases again, so fix or revert the change in git first.

## Releases so far

| Release | Commit | Version | 10 percent | 100 percent | What was seen in between |
| --- | --- | --- | --- | --- | --- |
| 1.18.0 | `0925ef468842` | `73e5fe9f` | 2026-12-27 16:11 Karachi, smoke test 4 of 4 | 18:14, smoke test 4 of 4 | 5 tool calls, all `ok`, no `database_` line. One of the five reached the new version (183 ms). So few calls only show that nothing is plainly broken. Later, after the whole test plan (2026-12-28, 04:58): still no `database_` line in 24 hours |

## Practice rollback

On staging first, then once on production. For each: `status`, `rollback`, smoke test with the ID, a question in Claude, then the newer version again
(`rollback <the newer ID>`), smoke test.

| Environment | Date | From version | To version | Time it took | A call during it | Newer version back |
| --- | --- | --- | --- | --- | --- | --- |
| staging | 2026-12-27 | `4dfd3acc` | `c9515f00` | not timed | none in an app. Smoke test 4 of 4 | yes, smoke test 4 of 4 |
| production | 2026-12-27 | `73e5fe9f` | `b230fbe1` | 2 min 44 s from going back to being on the new one again, with the checks | "How many orders did we get in October 2026?" gave 20, as in the oracle. Smoke test 4 of 4 | yes, smoke test 4 of 4 |

Both older versions run the same server code as the newer ones, because 1.18.0 is the first release. So this shows that the way back works, and not yet that an older code gets along with newer data.

## Does it help to run near the database?

`placement` in `cloudflare.config.ts` asks Cloudflare to run the Worker near Neon in Singapore. Step 17, without it, needed about 1.5 seconds for a call.
So the same question was asked eleven times on staging with it, and eleven times without it (`scripts/measure.mjs`, 2026-12-27). The time is the one the server wrote in its audit log.

| Staging | Median of `get_sales_summary` | Fastest | Slowest |
| --- | --- | --- | --- |
| with `placement` | **45 ms** | 33 ms | 782 ms (the first call, which wakes the database) |
| without | about 1,510 ms | 1,457 ms | 2,174 ms |

**It stays.** A user also waits for the way from the app to the Worker, which is not in these numbers.
