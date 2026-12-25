Live server: https://learn-mcp-step-14.smile-mcp.workers.dev/mcp

# Step 14: Long-running reports with MCP Tasks

Route: On my own
Hours: about 4.5 in total (an estimate from the step's length, I did not track the time)

## What I built and how to run it

A sales report now runs as an MCP task. The app shows the progress and brings the report by itself.

| Tool or method | What it does |
| --- | --- |
| `generate_sales_report` | Starts a report for any period and returns a task handle at once |
| `tasks/get`, `tasks/update`, `tasks/cancel` | Follow the task, answer its question, stop it |
| `start_sales_report`, `get_report_status`, `approve_report` | As in step 13, for apps without Tasks |
| `TaskStatus` widget | Progress, then the finished report. It opens with `get_report_status` |

`TASKS.md` explains the design, `SETUP.md` has the setup, the deploy commands and the test plan. In short: `npm ci`,
`npm run typecheck`, `npm test`, `npm run deploy`.

## Client support for Tasks (checked on 24 December 2026)

- **Claude: yes on Pro.** [Its documentation](https://code.claude.com/docs/en/mcp) says new chats on paid plans have Tasks, and only some accounts on the Free
  plan. My chat on the Free plan sent no support for Tasks, my chat on Pro did (seen in the server's log). It does not run a tool that has a screen as a task, so
  the widget is on `get_report_status`.
- **ChatGPT: no.** OpenAI gave no date in its developer forum. It uses the tools of step 13.
- The [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) has no column for Tasks.

## My decisions

- **The task ID is the report's ID and the Workflow run's ID.** There is nothing else to store or to lose.
- **A task is completed when the numbers are ready**, not when an admin approves them. A finished task may not change, and an approval can take days.
- **A report of more than a year asks first**, and is cancelled without an answer in 24 hours.
- **Only the person who started a report can answer its question.** An admin can follow it and stop it.
- **Cancelling changes the database first, then stops the run**, so a run that could not be stopped still saves nothing.
- **An app that cannot show the question** gets an error for more than a year, and nothing is started.

## Isolation

- Another company's task ID gives "Task not found" for get, update and cancel, the same as an ID that does not exist. This is also
  tested without row-level security.
- A person who is removed while the task waits in `input_required`: the task is cancelled with that reason, and no order is read.
- `npm test` on a local PostgreSQL 16 with pgvector: 266 of 266 passed in 20 files. Not run on Neon in this step.
- Eleven bugs were planted in the task code, and the nine from step 13 were planted again. The tests caught 19 at first. The twentieth, a removed
  person whose report still left the question, showed a hole in a test. With the test fixed, all twenty are caught.

## Live results

Two companies with the same 250 sample orders, one in each app. The numbers of all three saved reports match a separate SQL query.

| | Claude on Pro (company "Ismail") | ChatGPT (company "Ali") |
| --- | --- | --- |
| Report for 2026 | 250 orders, 1,255 units, 6,034,950. It was already built, so the task was completed at once | The same numbers, built in about 6 seconds, without a task |
| July 2025 to December 2026 | A task. The form opened, I ticked the box, and the report was ready 6 seconds later | Refused, nothing was started |
| June 2025 to December 2026 | A task. I declined the form: cancelled, no order was read | Not tried |
| The other company's report ID | Not tried | No report with that ID |

- Claude asked for the status of the 18-month task at least 9 times in 47 seconds, most of that while the form was open.
- My first try was on Claude's Free plan: the 2026 report came through the step 13 tools, and the 18-month report was refused.
- Every step of the runs worked at the first try.
- Not tried live: `tasks/cancel` (I declined the form instead), an approval, and removing a member while a task waits. The tests cover them.

## Known limitations

- The app has to ask for the status again and again. The server does not send task updates by itself.
- A report covers at most 5 years.
- As in step 13, an admin can approve a report but not reject it.
- There is no enterprise Hyperdrive config, so no company can be moved to the enterprise tier on the live server.

## Screenshots

- `claude.png`: the 18-month report runs as a task in Claude, asks its question and finishes
- `claude-2026.png`, `claude-declined.png`: the 2026 report, and a report that was declined
- `chatgpt.png`: the 2026 report in ChatGPT, in the TaskStatus screen
- `chatgpt-refused.png`: the 18-month report is refused, and the other company's report is not found

## Practice

Practice:

## Reflection

1. **What I learned:** I learned that an app can follow a long job by itself. The server gives a task ID at once, and the app keeps asking until the report is ready, so I do not have to ask "is it ready?". A task can also stop and ask me a question. When I ticked the box, my 18-month report was ready in about 6 seconds. When I declined, nothing was built.

2. **What was hard, and how I got past it:** At first the form did not open in Claude, and I thought something was broken. I had tested on the Free plan. When I tried again in a new chat on my Pro account, it worked. The server's log showed that the first chat never said it supports tasks. I also had to use a second Cloudflare account, and my browser was still signed in to the old one, so I had to sign out before I could approve it.

3. **What I want to learn next:** I want to learn how a server can tell the app that something has happened, so the app does not have to keep asking. The next step is Events. I also want to try cancelling a task while it is running.
