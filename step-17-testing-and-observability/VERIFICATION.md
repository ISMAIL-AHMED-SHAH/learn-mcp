# Verification: step 17, for the commit tagged `step-17-done`

The live server runs the code of commit `b17fad0`. Everything after it is notes, results and pictures, no code.

What gives you grounds to trust this server, on four levels. **All four levels were run.**

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | Typecheck, and the architecture check: 13 checks for 10 rules | pass | `npm run typecheck`, `npm run check:architecture`, [CI run 18](https://github.com/ISMAIL-AHMED-SHAH/learn-mcp/actions/runs/51863660384), `ci.png` |
| 2. Automated tests | 469 tests in 30 files, in the Workers runtime, with the cross-tenant suite and two users over MCP | pass | `npm test`, [CI run 18](https://github.com/ISMAIL-AHMED-SHAH/learn-mcp/actions/runs/51863660384), `ci.png` |
| 2. Evals | 30 prompts by hand, in Claude and in ChatGPT | First: 27 and 27. Final: **30 and 29**. Prompt 7 still fails in ChatGPT | `evals/results-manual.md`: by hand in Claude and ChatGPT, because there are no API credits |
| 3. Browser | 6 oracle questions with a screen, on claude.ai: 4 as Manager A, 2 as Manager B | **6 of 6 match**. No console error that names our screens as Manager A; not looked at as Manager B | `verification/browser/` |
| 4. Domain | 12 oracle cases against the live server, as two test users, money exact to the cent | **12 of 12 match** on the first run, 2026-12-26 (Karachi) | `verification/oracle.md`, `verification/oracle-results.md` |

## The two design calls

**The browser driver** (Ismail Ahmed decides, and writes why):

| Driver | What it can do | What it costs |
| --- | --- | --- |
| Claude in Chrome, or the browser inside the Claude app | Uses claude.ai with the real connector, as a user would. It sees the screens where users see them | Nothing extra. Not repeatable by itself, and it uses the plan's messages |
| Chrome DevTools for agents | The same, plus console errors and network calls in detail | One more MCP server to install. Not repeatable by itself |
| Playwright | A script that can run again before every release | The most work. It tests the screens in a reference host, not in claude.ai |

Claude's suggestion: the first, because it tests what a customer sees.

- Driver: **the browser inside the Claude app**, chosen by Ismail Ahmed on 2026-12-26 (Karachi)
- Why: I chose the browser inside the Claude app because it shows claude.ai as my client's users see it, and it needs no extra install or cost.

**The oracle cases and the match rule:** 12 cases and a rule in `verification/oracle.md`, proposed by Claude. Ismail Ahmed worked out every answer in Excel from the order
lines, before the comparison. Money must be the same to the cent.

## What failed and what I changed

Found while building, on levels 1 and 2:

- A call with input that does not fit the schema was refused by the SDK and left **no line in the logs**. Now it is logged as `invalid_input`, without the input.
- The first integration test for a new order failed. The test was wrong, not the server: the seed data has later orders, so the new one was not on the first page.
- The first pattern of architecture rule 8 found lines that were right. The pattern was wrong, and was changed before the rule was used.

Evals, first pass: ChatGPT did not find the tool for revenue by city (7) and used the wrong one for the average order (8), and Claude asked for prices instead of starting the import
(25). Three descriptions were rewritten and deployed. After that 8 and 25 passed, 8 only with the server named in the prompt. **7 still fails in ChatGPT** unless the user names the server.

Level 4: every case matched the first time, so nothing was changed. To be sure that the comparison can fail, it was also given an answer that is one cent too much, and it
refused it.

Level 3: every figure matched the first time, so nothing was changed. The driver could not type or click on claude.ai, so Ismail Ahmed sent the questions and Claude read the screens
(see `verification/browser/README.md`). The screens are not clicked through by an agent.

## Do the checks notice?

- **Tests:** four mistakes in the logging were planted (an error's text in the log, input in a trace, a refused call without a line, a lost trace). All four were caught.
- **Architecture check:** 15 broken rules were planted, one at a time. All were found, with the right rule. With a missing folder it says that it is broken, instead of passing.
- **Oracle comparison:** tried on a local server with 12 wrong answers: 12 mismatches. In every run it also tries one answer that is a cent too much, and must refuse it.

## What this does not prove

- That the screens are right in every app. Level 3 looks at a few screens in one browser.
- That the model always picks the right tool. 30 prompts are a sample, and an answer can differ the next time.
- That the numbers are right for real customers. The data is made up: about 250 orders in a company.
- That the server is fast or safe with many users at the same time. No load test was made.
- That the live settings are right. The tests use a local Postgres and a stand-in for the AI search.
