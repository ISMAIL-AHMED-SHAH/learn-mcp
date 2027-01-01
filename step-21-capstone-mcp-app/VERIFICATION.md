# Verification: Stockroom Inventory

**Version:** 1.1.4. Since 1.1.2 (`5e869bd`), where the prompts and level 3 ran, only two texts for the model changed: say after each change what was saved. No calculation and no screen changed, so levels 3 and 4 were not repeated. Both apps were asked once more on 2027-01-02: each records the sale and says the new stock, 50 and then 49 cans (`after-the-demo.png`). Levels 1 and 2 run again in the pipeline for every merge.

| Level | What runs | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | Typecheck, architecture check (14 checks for 11 rules), nothing shared between environments | passes | [GitHub run of release 1.1.4](https://github.com/ISMAIL-AHMED-SHAH/learn-mcp/actions/runs/53210118921) |
| 2. Automated tests | 218 tests: company isolation with and without row-level security, injection, confirmations, two users over MCP, stock and order rules | all pass | the same run. `verification/broken-on-purpose.md` |
| 2. Evals | 25 prompts in Claude and ChatGPT, by hand | Claude 25 of 25 (18 in the first round, the other 7 with 1.1.2), ChatGPT 25 of 25 with 1.1.2 | `evals/results.md` |
| 3. The running app | The oracle's questions with a screen, on claude.ai in Chrome, as Manager A and Staff A, on production | 4 of 4 match, 2027-01-01 | `verification/browser/` |
| 4. The business answers | 16 cases, worked out by Ismail Ahmed in Excel. Case 16 comes from the client's acceptance test 3 | 16 of 16 on staging with 1.1.0, 2026-12-31 | `verification/oracle.md`, `verification/oracle-results.md` |
| Two companies, live | `npm run check:isolation`, 7 checks | 7 of 7 on staging with 1.1.0 by hand, 2026-12-31, and with 1.1.4 in the release run | also in every release run |

## What failed and what I changed

While building:
- The first sample data sold more than there was: six products went below zero. A test now adds up every movement in order.
- The four screens were looked at in light and dark, wide and narrow. On a narrow chat the stock table was too wide, so two columns are left out there.

Before the first deploy, on a local server with two real accounts: the smoke test passes, and the seven isolation checks found a mistake in the check itself (both companies have a supplier with the
same name, and that is right). The 15 oracle questions were compared with a separate calculation by Claude from the raw rows: 15 of 15. **That is not the oracle.** The oracle's answers must be Ismail Ahmed's.

After the first prompts in Claude: half a product name was not found, and the chat gave up on the draft order. 1.1.2 names the closest products, and both apps then got it right.

The tests were tested too. 20 breaks were put into the code, one at a time. The tests noticed 16. For the other 4 there are new or stricter tests now, and all 20 are noticed: `verification/broken-on-purpose.md`.

## What this does not prove

- That a real shop can work with it. The client has tried it once, in the demo. Of the five acceptance tests two pass, one does not, and two need the trial (`CLIENT.md`, section 5).
- Speed or safety with many users. There was no load test.
