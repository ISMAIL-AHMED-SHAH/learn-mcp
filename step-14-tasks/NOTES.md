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

- **Claude: yes**, in new chats on paid plans ([documentation](https://code.claude.com/docs/en/mcp)). It does not run a tool that has a screen as a task, so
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

## Known limitations

- The app has to ask for the status again and again. The server does not send task updates by itself.
- A report covers at most 5 years.
- As in step 13, an admin can approve a report but not reject it.
- There is no enterprise Hyperdrive config, so no company can be moved to the enterprise tier on the live server.

## Practice

Practice:
