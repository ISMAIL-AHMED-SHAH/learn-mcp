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

## Live results

I started, checked and approved the 2026 report in each app, in two different companies.

| | Claude (company "Ismail") | ChatGPT (company "Ali") |
| --- | --- | --- |
| Orders, units, revenue | 250, 1,255, 6,034,950 | 250, 1,255, 6,034,950 |
| Run started, then report ready | 6.9 seconds | 1.0 second |
| Waited for my approval | about 3.5 minutes | about 4 minutes |
| Approval received, then published | 1.4 seconds | 0.4 seconds |

- The numbers are the same because both companies have the same sample orders. They match a separate SQL query on the
  orders, written without the report's code.
- In ChatGPT I asked for the report of the other company by its ID. The answer was that there is no such report,
  although it exists and is published in its own company. I did not try it the other way round.
- Every step of both runs worked at the first try, so no retry was seen live. The tests cover retries.
- Claude checked the status by itself right after starting, so its first answer already showed the numbers.

## Known limitations

- There is no "reject" or "cancel". A report nobody approves ends after 3 days, and until then the same person gets that
  report back when they ask for the same year.
- Orders added while the report is being built are left out.
- A refusal, an expired approval, and a removal or demotion while a report waits are proved by the tests, not on the live server.

## Screenshots

- `claude.png`: the report started, checked, approved and published in Claude
- `chatgpt.png`: the same in ChatGPT, then the other company's report, which is not found

## Practice

Practice:

## Reflection

1. **What I learned:** I learned that a long job can be split into small steps, and each finished step is saved. If something breaks, the job continues from there and does not start again. It can also wait for a person. My report was ready in about 7 seconds in Claude, then it waited until I approved it. I also learned that the rights are checked again just before publishing, because an admin can lose them while the job waits.

2. **What was hard, and how I got past it:** The free plan was the hard part again. All 10 Hyperdrive configs and all 10 Neon branches were used. I deleted an old test branch, and we removed one enterprise config from step 09 after checking that no company was using it. This cannot go on for every step, so from the next step I will use a separate Cloudflare account.

3. **What I want to learn next:** I want to learn how an app can follow a long job by itself, so I do not have to ask "is it ready?". The next step is MCP Tasks. I also want to try a report that an admin can reject, not only approve.
