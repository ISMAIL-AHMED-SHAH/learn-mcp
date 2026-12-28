Live server: https://learn-mcp-step-18.smile-mcp.workers.dev/mcp

# Step 18 notes: Production Deploy and Cross-Client Testing

Route: On my own
Hours: about 9 (my estimate)
<!-- Defence video: -->

## What I built and how to run it

The server of step 17, now with a staging and a production version that share nothing, and a pipeline that brings a change from one to the other.

| What | Where | Run it |
| --- | --- | --- |
| One configuration for each environment | `cloudflare.config.ts`, `src/environments.ts` | `npm run check:environments` |
| The pipeline | `.github/workflows/step-18-ci.yml` | A merge to `main` |
| Two companies kept apart, on the live staging server | `scripts/check-isolation.mjs` | `npm run check:isolation` |
| No release when the evals got worse | `evals/gate.mjs` | `npm run evals:gate` |
| 10 percent, 100 percent, and back | `scripts/release.mjs`, `RELEASE.md` | `npm run release -- production status` |
| The rules for a release | `REVIEW.md` | |
| Every tool and screen, in three apps | `TEST-PLAN.md` | By hand |

`plan.md` is the plan I approved. `SETUP.md` has the setup.

## My decisions

- **No domain of my own.** I approved the plan with `workers.dev`: a domain costs money every year, and the checklist does not ask for one.
- **Teaching tools removed.** `describe_schema`, `compare_designs` and four doubled questions are gone, as I decided in step 17.
- **The server stays near the database.** We measured it on staging: about 1,510 ms for a sales question without that setting, 45 ms with it. In step 17 I had asked why it is slow. This was the reason.

## What is weaker than it should be

- **The eval gate has no API key.** Without one it does not ask a model. It compares the tools on staging with those of the last pass by hand and stops if one changed.
- **The full cross-tenant suite does not run on staging.** It makes and deletes companies, so it runs on a throwaway database, before staging. On staging, a smaller check signs in as two
  companies and only reads.
- **Staging has no hourly check for lost events.** The free plan allows 5 clocks in an account.

## How the release went

- **Release 1.18.0** is live since 2026-12-27, 18:14. First 10 percent of the traffic, then a look at the logs, then all of it. I approved both steps. The times are in `RELEASE.md`.
- **Practice rollback** on staging and on production. Production was on the older version for less than three minutes, answered a question correctly from there, and went back.
- **The test plan** passes in claude.ai and ChatGPT, all lines. In Claude Desktop I only ran the four screens. As Manager B I saw only B's 250 orders.
- **What went wrong:** the first production check failed because the sign-in tables were not made yet. The pipeline's first run stopped because I had put a wrong password in GitHub. Later I could not
  sign in to production, because the test passwords were lost. There is now `scripts/reset-password.mjs` for that.

## The screenshots

- `claude.png`: the sales chart in Claude, from the production server.
- `chatgpt.png`: the yearly report in ChatGPT, from the production server.

## Practice

Practice:

## Reflection

1. **What I learned:** A release is more than one deploy. First I test the new version on staging. Then only 10 percent of the calls use it. If all is good, everyone gets it. If something is wrong, one command brings the old version back. I tried this on production and it worked. I also learned why my server was slow: it was far from its database. Now it runs near it, and the same question takes 45 ms, not 1,510 ms.

2. **What was hard, and how I got past it:** With staging and production I have two of everything: databases, passwords and secrets. Sign-in failed three times, each time for a different reason. I missed one step, I put a wrong password in GitHub, and I lost a password. I stopped at each error, read it, and fixed that one thing before I went on.

3. **What I want to learn next:** I want to get an alert when something breaks in production, so I do not have to look at the logs myself. I also want to build the sales dashboard in the next step.
