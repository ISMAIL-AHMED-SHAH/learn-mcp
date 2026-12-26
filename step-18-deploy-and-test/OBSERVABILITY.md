# Where to look when something breaks

Three things are kept, all in Cloudflare (**Workers & Pages**, `learn-mcp-step-18` or `learn-mcp-step-18-staging`, **Observability**), plus one in Neon.

| | What it answers | Kept for |
| --- | --- | --- |
| **Logs** | What happened, to whom, how it ended | 7 days |
| **Traces** | Where the time went, and what called what | 7 days |
| **Metrics** | How many requests and errors, how slow | Shown by Cloudflare for every Worker |
| **Audit log** (`list_audit_log`) | Who used which tool. For the company's own admins | Until the company is closed |

The free plan takes in 0.5 GB of logs and traces a day together. That is plenty here, and every request is kept. A busy server would keep a part
of them (`headSamplingRate` in `cloudflare.config.ts`). Traces need their own switch there: `traces: { enabled: true }`.

## Look from the terminal

```powershell
npm run logs                                    # the tool calls of the last hour
npm run logs -- <request ID>                    # everything one call did, in the background too
npm run logs -- database_error 1440             # one kind of line, for the last day
npm run logs -- --traces                        # the list of traces
npm run logs -- --staging                       # the same for the staging server
npx cf observability tail --worker learn-mcp-step-18    # live, while you try something
```
`npm run logs` builds the long `npx cf o11y telemetry query` command. New lines can need a minute to appear.

## The most important line

Every tool call that starts writes one:

```json
{"org":"…","event":"tool_call","user":"…","action":"list_orders","outcome":"ok","ms":84,"requestId":"…"}
```

`outcome` is `ok`, `error`, `forbidden` (no right), `limited` (too many calls), `asked` (waiting for a yes) or `not_confirmed`. A failed call also has `error`:

| `error` | Meaning |
| --- | --- |
| `invalid_input` | The input did not fit the schema. Many of these mean that the tool's description is unclear |
| `tool_error` | The tool explained the problem to the model, for example "no customer with this email" |
| `database_…` | The database failed, with the Postgres code: `database_28P01` is a wrong password, `database_57014` is too slow |
| Another word | An unexpected error, by its type |

**What is never written:** the input, the answer, names, emails, amounts, SQL, secrets, or the text of an error, because that can quote any of them.
IDs are written. `test/telemetry.spec.ts` checks it.

## Follow one call

Each call has a **request ID**. It is in the call's log line and span, in the message it puts on a queue, and in the lines and spans of the background work.
So a search for it shows the whole story, for example an import: `tool_call`, then `import_message` for each group of rows.

Background work gets a **trace of its own**, because it is another run of the Worker. Cloudflare does not connect the two for a queue. So the background span has
`origin.trace_id` and `origin.span_id`: the trace and the span that started it.

## The spans

```text
POST /mcp                         Cloudflare
└─ tool bulk_import_orders        org, user, request.id, outcome, error.type
   ├─ db transaction              which database
   │  ├─ db connect
   │  ├─ db begin, db select, db insert, db commit      how many rows
   └─ queue send import           how many messages

queue                             Cloudflare
└─ queue import rows              org, request.id, origin.trace_id, attempt, rows, outcome
   └─ db transaction …
```

The others: `queue send event`, `queue event publish`, `queue event deliver`, `workflow start report`, and `workflow <step>` for each step of a report.
Cloudflare adds its own for D1, KV, Durable Objects and `fetch`. Its D1 span shows the text of the query, with `?1` in place of a value.
A span with no waiting in it can show 0 ms: a Worker's clock stands still while it computes. Tracing in Workers is still in beta, so names can change.

## Start from what you see

| What you see | Look at | Often it is |
| --- | --- | --- |
| The app says "could not connect", 401 | `npm run logs -- /mcp`, status of `POST /mcp` | The sign-in ended. Connect again |
| "I don't have permission" | `scope_missing`, `outcome: forbidden` | The app was not allowed the admin permission, or the user is not an admin |
| One tool always fails | `tool_call` with its name, the `error` | See the table above |
| Every tool fails, status 503 | `database_error`. There is no `tool_call` line, because the server looks up the company first and that needs the database | `28P01`: the password in Hyperdrive is old. No code: Neon is not reachable |
| Slow answers | The trace: which `db` span is long | `db connect`: Neon was asleep. `db select`: the query |
| An import stays "running" | `import_message` with the request ID: `outcome: retry`, `error` | The database was away. It tries again up to 5 times, then the rows are marked as failed |
| A report stays unfinished | `sales_report`, and the spans `workflow …` | It waits for an admin's approval, or a step is trying again |
| An event did not arrive | `event_message`, `events_not_announced` | The receiver was away, or nobody was subscribed |
| "Please confirm" again and again | `confirmation_refused`, its `reason` | The question was too old, or the order changed in between |
| The model picks the wrong tool | Not in the logs of one call. Run the evals | An unclear description |
