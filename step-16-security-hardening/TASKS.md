# How a report works as an MCP task

`WORKFLOWS.md` explains how a report is built. This file explains how an app follows it without anyone asking "is it ready?".

## One ID for three things

The task ID is the ID of the row in `public.reports` and of the Workflow run. Nothing is kept in the Worker's memory,
so any copy of the Worker can answer any call.

| The app calls | The server does |
| --- | --- |
| `tools/call` `generate_sales_report` | Saves the row, starts the run, answers at once with a task handle |
| `tasks/get` | Reads the row. While it works: the progress. While it asks: the question. At the end: the report |
| `tasks/update` | Sends the user's answer to the waiting run as an event |
| `tasks/cancel` | Marks the row as cancelled, then terminates the run |

The SDK (2.4.0) has no server side for Tasks yet, so `src/tasks.ts` handles these methods itself.

## The states

| Task | Report row | When |
| --- | --- | --- |
| `working` | `running` | Orders are being read. The message says how many of how many |
| `input_required` | `confirming` | The period is more than a year and nobody has answered yet |
| `completed` | `waiting`, then `published`, `refused` or `expired` | The numbers are saved |
| `cancelled` | `cancelled`, or `refused` before the numbers were ready | Cancelled, declined, not answered in 24 hours, or the person was removed |
| `failed` | `failed` | A step failed after all its tries |

**A task is completed when the numbers are ready, not when an admin approves them.** A finished task may never change,
and an approval can take 3 days. Approving stays a separate step, as in step 13.

## The question about a big report

1. `check the run` counts the orders. For more than a year it sets `confirming` and the run waits (`step.waitForEvent`).
2. `tasks/get` answers `input_required` with a form: the period, the number of orders, and one box to tick.
3. `tasks/update` accepts an answer only from the person who started the report, not even from an admin.
4. The Workflow checks again who answered, and reads in D1 if they are still a member **now**. If not, the report is cancelled
   with that reason, and no order is read.

A second answer is ignored. No answer within 24 hours cancels the report.

## Cancelling

The row is changed first, in one statement that works only while the report is not ready. From then on the run can save
nothing, even if terminating it fails. A report that is already finished stays as it is.

## Apps without Tasks

Every request says what the app supports, and the server never assumes it.

| The app | Up to a year | More than a year |
| --- | --- | --- |
| Tasks and forms | A task | A task that asks first |
| Tasks, no forms | A task | An error. Nothing is started |
| No tasks | A normal answer with a `report_id`, for `get_report_status` | An error. Nothing is started |

`start_sales_report` and `get_report_status` still work as in step 13.

## The TaskStatus widget

It is on `get_report_status`, not on `generate_sales_report`. In its chats, Claude does not run a tool that names a
screen as a task ([Claude's documentation](https://code.claude.com/docs/en/mcp)). While a report is being built, the widget asks for the status every 3 seconds,
for about 10 minutes, and then shows the report.

## Limits

- The app asks again and again (polling). The server does not send task updates by itself.
- A report covers at most 5 years and 50,000 orders.
- After 3 days Cloudflare forgets a finished run (free plan). The task can still be read, because it comes from Neon.
