# How an import works

Events have two queues of their own: see `EVENTS.md`.

1. `bulk_import_orders` checks the file: the header, the size, and that the user is an admin.
2. In one transaction it saves the import, and every row of the file as `pending`, in Neon.
3. It sends the rows to the queue, 50 in each message, and answers with an import ID.
4. Cloudflare calls `queue()` in the same Worker with up to 5 messages. For each one the consumer checks the
   person's rights again, then saves the good rows as orders and writes down why the others failed.
5. `get_import_status` counts the rows. Nothing pending means finished.

## Why nothing is added twice

A queue delivers a message **at least** once, so sometimes twice. An order is saved only for a row that moves
from `pending` to `done` in the same transaction. The second time, nothing is pending. The order also carries
`(import_id, import_row)`, which is unique for the company.

The tool itself can be repeated too, when its answer is lost. The same file from the same company is recognised
by its hash, and the first import's ID comes back.

## What is retried

| It goes wrong | What happens |
| --- | --- |
| A row is bad (date, quantity, unknown name) | That row fails with a reason. The others are saved. No retry: it would fail again |
| The person was removed or is no longer an admin | The import is refused and stops. No retry |
| The message is damaged | It is logged and dropped. No retry |
| Neon or D1 does not answer | Nothing is half saved. Retried after 10, 20, 40, 80 and 160 seconds |
| Still failing after 5 retries | The message moves to the dead-letter queue, whose consumer marks its rows failed. So the import ends |
| The queue does not accept the rows | They are marked failed at once |
| A message disappears completely | After 48 hours the status says "stalled" and lists the rows that are left |

## The settings (`cloudflare.config.ts`)

| Setting | Value | Why |
| --- | --- | --- |
| `maxBatchSize` | 5 | A message is already 50 rows, so one run handles up to 250 |
| `maxBatchTimeout` | 2 s | A user is waiting for the status |
| `maxConcurrency` | 2 | An import must not take all of Neon's connections from the chat |
| `maxRetries` | 5 | About 5 minutes in total, enough for a short outage |
| `deadLetterQueue` | `...-dlq` | Without it, a message is deleted after its last retry |

## Queue or Workflow?

The rows do not depend on each other and may be saved in any order, so a queue fits. A Workflow (`WORKFLOWS.md`) is for
one job whose steps must happen in order, or that has to wait for something.
