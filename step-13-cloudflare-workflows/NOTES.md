Live server: https://learn-mcp-step-13.ismailahmedshahpk.workers.dev/mcp

# Step 13: Durable jobs with Cloudflare Workflows

Route: On my own
Hours: about 4.5 in total (an estimate from the step's length, I did not track the time)

## What I built and how to run it

A yearly sales report is built in the background, waits for an admin's approval, and is then published.

| Tool | What it does |
| --- | --- |
| `start_sales_report` | Starts the report of one year and returns its ID |
| `get_report_status` | The current step, why it stopped, and the report when it is ready |
| `approve_report` | An admin's approval, which the last step waits for |

`WORKFLOWS.md` explains the design, `SETUP.md` has the setup and deploy commands. In short: `npm ci`,
`npm run typecheck`, `npm test`, `npm run deploy`.

## My decisions

- **Every member can start a report, only an admin can approve it.** An admin may approve their own.
- **Before it is published**, only the person who started it and the admins can see it. Then everyone in the company can.
- **The run's owner is written in Neon first**, then the run starts. A run without that row changes nothing.
- **The rights are checked in the same step that publishes**, so a retry never trusts an old check.
- **An approval must come within 3 days.** After that a new report is needed, with newer numbers.
- **The database adds up each page**, and money is counted in cents, so the pages add up exactly.

## Isolation

- The run carries the company and user from the verified token. Status and approval treat another company's report as
  one that does not exist.
- The approver is demoted, or removed, between the approval and the publish step: the report is refused. The same if
  the person who started it was removed.
- `npm test` on a local PostgreSQL 16 with pgvector: 234 of 234 passed in 19 files. Not run on Neon in this step.
- Nine bugs were planted in the new code. The tests caught eight at first. The ninth, a page of orders read without the
  company filter, showed a hole in a test. With the test fixed, all nine are caught.

## Known limitations

- There is no "reject" or "cancel". A report nobody approves ends after 3 days, and until then the same person gets that
  report back when they ask for the same year.
- Orders added while the report is being built are left out.

## Screenshots

- (after the live test)

## Practice

Practice:

## Reflection

(after the live test)
