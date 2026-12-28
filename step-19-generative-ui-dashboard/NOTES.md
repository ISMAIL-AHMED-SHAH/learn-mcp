Live server: https://learn-mcp-step-19.smile-mcp.workers.dev/mcp

> **Draft, 2026-12-28.** Not deployed yet, so the address above does not answer. Lines with "to do" wait for the live test.

# Step 19 notes: Generative UI Sales Dashboard

Route: On my own
Hours: to do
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

To do: check this against the 20 prompts.

| Generated | Fixed |
| --- | --- |
| Broad questions that are different every time: "how did we do last quarter?" | The order form. It is used many times a day and should look the same each time |
| Several things together, such as a pending import and a draft order | One chart or one list. A single tool is quicker and leaves less to choose |
| The same question from people who need other parts of the answer | The yearly report. People compare it with last year's, so its parts must not change |

## What is weaker than it should be

- **The 20 prompts are run by hand**, because there is no API key. So a later change of a description is not checked by itself.
- **The same question can give other blocks** on another day. The skill and the description make that less likely, not impossible.
- **The dashboard shows the top 5 and the last 10 orders.** For more, the user asks for one chart or the orders table.

## The screenshots

- `claude.png`: two screenshots from Claude, side by side. Left: "How did we do last quarter?" with key figures, months and products. Right: "Show me my pending import and my draft order."
- `chatgpt.png`: to do

## Practice

Practice:

## Reflection

To do: written after the live test.
