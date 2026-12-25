# How a sales report works

Step 14 also offers a report as an MCP task: see `TASKS.md`.

1. `start_sales_report` or `generate_sales_report` saves a row in `public.reports`, starts a Workflow run with the same ID, and answers at once.
2. The Workflow (`src/report-workflow.ts`) runs its steps one after another. Cloudflare saves the result of each.
3. `get_report_status` reads the row. The Workflow keeps the current step and the finished report there.
4. The run stops at `step.waitForEvent`. `approve_report` sends it the event it is waiting for.
5. The publish step checks the rights again and publishes, or ends the run as refused.

## Durable execution in plain words

A run is a list of named steps. When a step finishes, its result is saved under its name. After a crash, a deploy
or a long wait, `run()` starts again from the top, but a finished step is not done again: its saved result comes
back. So every read and write is inside a step, and a name never holds a time or a random number.

## The steps

| Step | What it saves | Why running it twice is safe |
| --- | --- | --- |
| `check the run` | The period, how many orders it has, and the highest order ID | Counts again and sets the same state |
| `wait for the answer` | Who answered, and yes or no. Only for more than a year | It is a wait |
| `continue` | true, or why it was cancelled | Sets the same state again |
| `read orders, page 1`, `2`, ... | Subtotals of up to 500 orders, not the orders themselves | The same IDs give the same page. The progress is an absolute number, so it is not counted twice |
| `compute totals` | The whole report | Only arithmetic |
| `save the report` | true or false | Writes to the run's own row, only while it is `running` |
| `wait for approval` | Who approved | It is a wait. An event sent early is kept |
| `publish` | true, or why it was refused | Writes only while the row is `waiting` |
| `end: refused`, `end: expired`, `end: failed`, `end: cancelled` | Nothing | The first end stays |

A step's saved result may be at most 1 MiB, which is why the database adds each page up first.

## While it waits

The instance has the status `waiting`. It uses no CPU and holds no database connection. It ends after 3 days without
an approval. The approval may come from any admin of the company, also the person who started the report.

**Checking and publishing are one step.** A check in its own step would be saved. If the publish step then had to be
tried again an hour later, it would trust that old answer.

## What is tried again

| It goes wrong | What happens |
| --- | --- |
| Neon or D1 does not answer | That step only is tried again, after 5, 10, 20, 40 and 80 seconds |
| Still failing | The report is `failed` and names the step. The run shows as `errored` in Cloudflare |
| Neon is away even for writing that down | The status tool compares the row with the run and says it stopped |
| The approver or the starter lost the right | `refused`, with the reason. No retry: it would change nothing |
| The tool is called twice | One unfinished report per person and period, so the same report ID comes back |

## Watching a run

```powershell
npx cf workflows instances list --workflow-name learn-mcp-step-15-sales-report
npx cf workflows instances get <report ID> --workflow-name learn-mcp-step-15-sales-report
```
`get` lists every step with its attempts and its saved result. That includes product and customer names, so crop a
screenshot of it. On the free plan a finished run is kept for 3 days. The report itself stays in Neon.

## Seeing a retry

`npx vitest run test/reports.spec.ts -t "real step"` takes the right to read order lines away from the server,
starts a report, gives the right back, and expects the run to finish. Two more tests make a step fail twice, and
always.

## Limits

One run is about 6 steps for a small company. The free plan allows 1,024 steps in a run, 100 runs at the same time
and 10 ms of CPU for each step. A report stops at 100 pages, which is 50,000 orders. Reports of that size
were not tried: the largest test has 1,203 orders.
