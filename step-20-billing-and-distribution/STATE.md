# Where this server keeps state, and why

| Data | Where | Why there |
| --- | --- | --- |
| Orders, customers, products | Neon | Business records, asked about across users, under row-level security |
| The draft order, the write counter | `UserState` Durable Object, one per user of a company | Small, short-lived, and must be exact when two calls arrive together |
| Imports and the state of each of their rows | Neon | Saved in the same transaction as the orders they made |
| Rows waiting to be imported | A queue, `learn-mcp-step-20-order-imports` | Work to do later, brought back if it fails |
| Reports and their tasks: whose they are, how far, and the finished numbers | Neon | Business records that must stay, seen only by the right people. A task has no other storage |
| The saved steps of a running report | The Workflow `learn-mcp-step-20-sales-report` | Lets the job go on after a crash. Kept for 3 days after it ends |
| Events, and which targets were announced | Neon | Saved in the same transaction as the order (`EVENTS.md`) |
| Event subscriptions and open deliveries | `UserState`, beside the draft | They belong to one person, and must be exact when two messages arrive together |
| Event messages on their way | A queue, `learn-mcp-step-20-events` | They hold only IDs, and are brought back if sending fails |
| Company settings cache | Workers KV | May be up to a minute old without harm |
| The units a company used this month | `CompanyUsage` Durable Object, one per company | Twenty calls can arrive together, and the last units must not be spent twice |
| Plans, Stripe IDs, handled Stripe events | Neon, the shared database | Business records. A message from Stripe arrives before the server knows the company |
| The Worker's memory | Nothing | The next call may reach another copy |

`/mcp` is still stateless (`createMcpHandler`). The old `McpAgent` class made one Durable Object per MCP
**session**, so a new chat meant new, empty state. Here the object belongs to the **person**, so a draft
started in Claude is there in ChatGPT, if they signed in as the same user and company.

## The draft

`add_to_draft`, `view_draft`, `clear_draft`, `submit_draft`. A quantity is the total wanted, not an extra
amount, so a repeated call changes nothing.

Submitting must never lose an order or save it twice, and two systems are involved:

1. The object locks the draft. A late `add_to_draft` is refused instead of being wiped later.
2. The Worker saves the order in Neon, with the draft's id. `(org_id, draft_id)` is unique there.
3. Only then does the object remove the draft.

| It breaks | What happens |
| --- | --- |
| A name or product is wrong | Nothing is saved, the draft is unlocked, and the tool says what to fix |
| The database does not answer | The draft stays locked. The next `submit_draft` finds the order or saves it |
| After the save, before the removal | The next `submit_draft` returns the same order |

The object never waits for Neon itself. While an object waits inside `blockConcurrencyWhile`, all other calls
for that user wait too.

## The rate limit

At most 20 writes per user in any 60 seconds. `limited()` in `src/rate-limit.ts` runs first in every tool
that is not read-only, and a test compares `tools/list` with the list of covered tools. The order form's Save
button calls `save_order_form`, so it is covered too. Since step 16 there are also limits for reads (120) and searches (30), and
a confirmed action is two calls, so it counts as two writes. Refused calls are not counted. Cloudflare's own
rate-limiting binding is simpler, but it counts per location and approximately.

## When no requests come

An idle object is removed from memory. Its storage stays, and so does its alarm: the runtime wakes the
object when the alarm is due. After 24 hours without a change the alarm deletes the draft. A subscription is deleted
when its own time is over. When nothing is left the object is emptied, so an unused one leaves nothing behind.
