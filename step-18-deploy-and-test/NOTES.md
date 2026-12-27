Live server: https://learn-mcp-step-18.smile-mcp.workers.dev/mcp

> Draft by Claude, to be finished after the release.

# Step 18 notes: Production Deploy and Cross-Client Testing

Route: On my own
Hours:
Defence video:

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

## Practice

Practice:

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
