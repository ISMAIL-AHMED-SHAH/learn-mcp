# Verification: step 18, release 1.18.0

**Not complete: the released commit is missing.** It is the merge of pull request 11. The checks below ran on staging with the same server code, deployed by hand. The pipeline repeats
the smoke test, the two-company check, the oracle and the eval gate on the merged commit, and the result is written here before production is approved.

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | Typecheck, architecture check (13 checks for 10 rules), nothing shared between environments | pass | [CI run](https://github.com/ISMAIL-AHMED-SHAH/learn-mcp/actions/workflows/step-18-ci.yml) of the branch |
| 2. Automated tests | 477 tests in 31 files, with the cross-tenant suite and two users over MCP | pass | the same CI run |
| 2. Evals | 7 prompts again on staging, in Claude and ChatGPT. 23 are carried over from step 17 | pass: 7 of 7 in both apps, 2026-12-27. With the carried-over ones 30 of 30 | `evals/results-manual.md` |
| 3. Browser | The oracle questions with a screen, on claude.ai against staging, as Manager A. As Manager B in the desktop app | **6 of 6 match**, 2026-12-27 | `verification/browser/` |
| 4. Domain | 12 oracle cases against staging | **12 of 12 match**, 2026-12-26 | `verification/oracle.md`, `verification/oracle-results.md` |
| Two companies kept apart, live | `npm run check:isolation`, 7 checks | 7 of 7, 2026-12-26 | the staging job repeats it |

**The browser driver** is the one Ali chose in step 17, the browser inside the Claude app. **The oracle** is Ali's own from step 17: staging gets the same sample data, so the same
answers must come back.

## What failed and what I changed

While building, on a local server:
- A program that signs in gets JSON from the sign-in server, not a redirect as a browser does. The sign-in script for the pipeline now handles both.

On the real Cloudflare:
- Production's first smoke test failed, because the sign-in tables were not made yet. With them it passed, 4 of 4.
- The branch `step-18` in Neon had 15 of the 16 migrations. The last one was applied. Why it was missing is not known.
- A call took about 1.5 seconds when the Worker ran far from the database, and 0.05 seconds near it.

Also on a local server:
- The check scripts could not sign in on a new server until it had been called once. `SETUP.md` now has the smoke test first.

## What this does not prove

- That the release jobs work. They have not run yet. The scripts for the setup did run against the real Cloudflare.
- That a prompt which passed in step 17 still passes. 23 of 30 are carried over, because their tools did not change.
- That production's settings are right. Production gets a smoke test and the manual test plan. The oracle runs only on staging.
- Speed or safety with many users. There was no load test.
- That the policy search answers on staging. No policy documents are loaded there.
