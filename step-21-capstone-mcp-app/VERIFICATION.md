# Verification: Stockroom Inventory

**Commit:** not chosen yet. Every level is run again on the commit that gets the tag.

| Level | What runs | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | Typecheck, architecture check (14 checks for 11 rules), nothing shared between environments | passes in development, 2026-12-29 | GitHub run: to do |
| 2. Automated tests | 212 tests: company isolation with and without row-level security, injection, confirmations, two users over MCP, stock and order rules | 212 pass in development, 2026-12-31 | GitHub run: to do |
| 2. Evals | 25 prompts in Claude and ChatGPT, by hand | to do | `evals/results.md` |
| 3. The running app | The oracle's questions with a screen, in a real browser, on claude.ai | to do | `verification/browser/` |
| 4. The business answers | 16 cases, worked out by Ali in Excel. Case 16 comes from the client's acceptance test 3 | 15 of 15 on staging with 1.0.0, 2026-12-31. Case 16 to do | `verification/oracle.md`, `verification/oracle-results.md` |
| Two companies, live | `npm run check:isolation`, 7 checks | to do | |

## What failed and what I changed

While building:
- The first sample data sold more than there was: six products went below zero. A test now adds up every movement in order.
- The four screens were looked at in light and dark, wide and narrow. On a narrow chat the stock table was too wide, so two columns are left out there.

Before the first deploy, on a local server with two real accounts: the smoke test passes, and the seven isolation checks found a mistake in the check itself (both companies have a supplier with the
same name, and that is right). The 15 oracle questions were compared with a separate calculation by Claude from the raw rows: 15 of 15. **That is not the oracle.** The oracle's answers must be Ali's.

## What this does not prove

- That a real shop can work with it. That is in `CLIENT.md`.
- Speed or safety with many users. There was no load test.
