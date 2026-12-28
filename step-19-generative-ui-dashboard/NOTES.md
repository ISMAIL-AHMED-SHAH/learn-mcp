Live server: https://learn-mcp-step-19.smile-mcp.workers.dev/mcp

# Step 19 notes: Generative UI Sales Dashboard

Route: On my own
Hours: about 6 (an estimate: one day, on and off beside office work)
<!-- Defence video: -->

## What I built and how to run it

A manager asks one broad question and gets one screen with the right parts on it. The model chooses the parts and the server fills in the numbers.

| What | Where |
| --- | --- |
| The dashboard tool, `show_dashboard` | `src/dashboard-tool.ts`, `src/dashboard.ts` |
| "Last quarter" as real dates, with the company's fiscal year | `src/periods.ts` |
| The widget library: KPI row, chart, table, form field, report | `widgets/library/` |
| The dashboard screen | `widgets/dashboard/` |
| Which blocks fit which question | `src/skills/sales-dashboard/SKILL.md` |
| 20 prompts with the tool and blocks we expect | `evals/prompts.json`, `evals/results.md` |
| Four new oracle questions about the dashboard | `verification/oracle.md` |

`plan.md` is the plan I approved, with ten intents. `SETUP.md` has the setup. The screens can be seen without a server: `npm run preview:widgets`.

## My decisions

- **The model chooses blocks from a fixed list.** It cannot send a number, a title, a company or HTML. So it can choose a wrong block, but it cannot show a wrong number.
- **One live server, no staging.** This step does not ask for staging, and the free plan has room for only two more D1 databases.
- **No hourly check for lost events.** It would take the last free clock in the account.
- **Rule 11:** no screen writes raw HTML. A product name that holds page code stays a name.

## Where a generated screen helps, and where a fixed one is better

I ran 20 prompts by hand in Claude and in ChatGPT (`evals/results.md`). First pass: Claude 17 of 20, ChatGPT 19 of 20.

| Generated | Fixed |
| --- | --- |
| Broad questions that are different every time: "how did we do last quarter?" | The order form. It is used many times a day and should look the same each time |
| Several things together, such as a pending import and a draft order | One chart or one list. A single tool is quicker and leaves less to choose |
| The same question from people who need other parts of the answer | The yearly report. People compare it with last year's, so its parts must not change |

**What the prompts showed:**

- **It worked well** for "how did we do last quarter?", "are we on track?" and "I have a meeting in five minutes". One question gave one screen, and each question got other blocks.
- **The failures were wrong choices, not wrong numbers.** Claude answered "my pending import and my draft order" with two separate tools. ChatGPT made two charts for "by city and by category". The
  descriptions of the small tools were stronger than the one of the dashboard, so I changed those. After that Claude was right in new chats. ChatGPT still made its own charts for "by city and by category".
- **In a long chat, Claude can answer from what it already has**, without a new screen. The answer was right, but a manager who expects a screen does not get one. A fixed screen would always open.
- **ChatGPT draws the same figures again** under our screen. The model decides that, and we cannot stop it.

## The checks on the live server

- `npm run oracle`: 16 of 16 match. The first run had 15, because question 15 asked for 3 cities where the third place is a tie. We changed the question (`verification/oracle.md`).
- `npm run check:isolation`: all 7 checks pass.

## What is weaker than it should be

- **The 20 prompts are run by hand**, because there is no API key. So a later change of a description is not checked by itself.
- **The same question can give other blocks** on another day. The skill and the description make that less likely, not impossible.
- **The dashboard shows the top 5 and the last 10 orders.** For more, the user asks for one chart or the orders table.

## The screenshots

- `claude.png`: two screenshots from Claude, side by side. Left: "How did we do last quarter?" with key figures, months and products. Right: "Show me my pending import and my draft order."
- `chatgpt.png`: two screenshots from ChatGPT, side by side. Left: "Are we on track to hit our target this month?" with key figures, the target and an estimate. Right: "Show me my pending import and my draft order."

## Practice

Practice:

## Reflection

1. **What I learned:** The model does not have to draw the screen. It only chooses blocks from a list, and my server fills in the numbers. So the screen can be different for each question, but the numbers are always from the database. I also learned that a tool's description decides which tool the model picks. When two descriptions fit the same question, the stronger words win.

2. **What was hard, and how I got past it:** The question about my import and my draft order opened no dashboard, two times. The audit log showed that Claude had called two small tools. We changed the descriptions and deployed. After that I tested again, but the answer still came from the old version. The version number in the smoke test showed it. I deployed again, and then it worked in new chats. Now I check the version number after each deploy.

3. **What I will learn next on my own:** How to test descriptions by a script and not by hand, because 20 prompts in two apps take a long time.
