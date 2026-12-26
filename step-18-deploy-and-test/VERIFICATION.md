# Verification: step 18, release 1.18.0

**Not complete. Nothing is deployed yet, so levels 3 and 4 have not run on staging.** The commit that is released is written here when it is known.

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | Typecheck, architecture check (13 checks for 10 rules), nothing shared between environments | pass, on Claude's machine | CI run: not yet |
| 2. Automated tests | 477 tests in 31 files, with the cross-tenant suite and two users over MCP | pass, on Claude's machine | CI run: not yet |
| 2. Evals | 7 prompts again on staging, in Claude and ChatGPT. 23 are carried over from step 17 | not run yet | `evals/results-manual.md` |
| 3. Browser | The oracle questions with a screen, on claude.ai against staging, as Manager A and Manager B | not run yet | `verification/browser/` |
| 4. Domain | 12 oracle cases against staging | not run yet. 12 of 12 on a local server | `verification/oracle.md` |
| Two companies kept apart, live | `npm run check:isolation`, 7 checks | not run yet on staging. 7 of 7 on a local server | the staging job |

**The browser driver** is the one Ali chose in step 17, the browser inside the Claude app. **The oracle** is Ali's own from step 17: staging gets the same sample data, so the same
answers must come back.

## What failed and what I changed

While building, on a local server:
- A program that signs in gets JSON from the sign-in server, not a redirect as a browser does. The sign-in script for the pipeline now handles both.
- The check scripts could not sign in on a new server until it had been called once. `SETUP.md` now has the smoke test first.

## What this does not prove

- That the live pipeline works. Its scripts were tried on a local server and against a pretend Cloudflare, not against the real one.
- That a prompt which passed in step 17 still passes. 23 of 30 are carried over, because their tools did not change.
- That production's settings are right. Production gets a smoke test and the manual test plan. The oracle runs only on staging.
- Speed or safety with many users. There was no load test.
- The search question set did not run on Claude's machine, because its pgvector is too old. The CI run has the right one.
