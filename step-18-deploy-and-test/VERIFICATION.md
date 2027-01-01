# Verification: step 18, release 1.18.0

**Released commit: `0925ef468842`**, the merge of pull request 11, on 2026-12-27.

The pipeline built it once and ran the tests, the smoke test, the two-company check, the oracle and the eval gate on it ([run 52087100227](https://github.com/ISMAIL-AHMED-SHAH/learn-mcp/actions/runs/52087100227)).
The browser check and the seven prompts ran a few hours earlier, on staging deployed by hand. The server code, the settings and the screens of that deploy are the same as in the
released commit: only notes, checks and the pipeline changed after it.

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | Typecheck, architecture check (13 checks for 10 rules), nothing shared between environments | pass | [the run](https://github.com/ISMAIL-AHMED-SHAH/learn-mcp/actions/runs/52087100227), job `test` |
| 2. Automated tests | 477 tests in 31 files, with the cross-tenant suite and two users over MCP | pass | the same job |
| 2. Evals | 7 prompts again on staging, in Claude and ChatGPT. 23 are carried over from step 17 | pass: 7 of 7 in both apps, 2026-12-27. With the carried-over ones 30 of 30 | `evals/results-manual.md` |
| 3. Browser | The oracle questions with a screen, on claude.ai against staging, as Manager A. As Manager B in the desktop app | **6 of 6 match**, 2026-12-27 | `verification/browser/` |
| 4. Domain | 12 oracle cases against staging | **12 of 12 match**, on the released commit | `verification/oracle.md`, `verification/oracle-results.md` |
| Two companies kept apart, live | `npm run check:isolation`, 7 checks | 7 of 7, on the released commit | the job `staging` |

**The browser driver** is the one Ismail Ahmed chose in step 17, the browser inside the Claude app. **The oracle** is Ismail Ahmed's own from step 17: staging gets the same sample data, so the same
answers must come back.

## What failed and what I changed

While building, on a local server:
- A program that signs in gets JSON from the sign-in server, not a redirect as a browser does. The sign-in script for the pipeline now handles both.

On the real Cloudflare:
- The pipeline's first run stopped at the sign-in: the password of test user a in GitHub was wrong. Nothing went to production. Ismail Ahmed corrected the secret and ran the failed job again.
- Production's first smoke test failed, because the sign-in tables were not made yet. With them it passed, 4 of 4.
- The branch `step-18` in Neon had 15 of the 16 migrations. The last one was applied. Why it was missing is not known.
- A call took about 1.5 seconds when the Worker ran far from the database, and 0.05 seconds near it.

Also on a local server:
- The check scripts could not sign in on a new server until it had been called once. `SETUP.md` now has the smoke test first.

## What this does not prove

- That the release to production went well. That is in `RELEASE.md`: it came after these checks.
- That a prompt which passed in step 17 still passes. 23 of 30 are carried over, because their tools did not change.
- That production's settings are right. Production gets a smoke test and the manual test plan. The oracle runs only on staging.
- Speed or safety with many users. There was no load test.
- That the policy search answers on staging. No policy documents are loaded there.
