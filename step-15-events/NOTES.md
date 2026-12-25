Live server: not deployed yet

# Step 15: Events

Route: On my own

## What I built and how to run it

The server now tells an app when something happened, so nobody has to ask.

| Event, method or tool | What it does |
| --- | --- |
| `order.created` | A new order was saved |
| `sales.threshold_reached` | A month's revenue reached the company's monthly target |
| `events/list`, `events/poll`, `events/subscribe`, `events/unsubscribe` | The MCP Events extension, by polling or by webhook |
| `list_recent_events` | The same events as an ordinary tool, for apps without the extension |

`EVENTS.md` explains the design, `SETUP.md` has the setup, the deploy commands and the test plan. In short: `npm ci`,
`npm run typecheck`, `npm test`, `npm run deploy`.

## Client support for Events (checked on 25 December 2026)

- **Claude Code, in a terminal: an opt-in beta** ([documentation](https://code.claude.com/docs/en/mcp#mcp-events)). Connectors added in claude.ai are not included yet, so
  claude.ai and Claude Desktop use `list_recent_events`.
- **ChatGPT: by webhook, in some chats** ([documentation](https://developers.openai.com/plugins/build/mcp-events.md)).
- The [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) has no column for Events.

## My decisions

- **The event is saved in the same transaction as the order** (an outbox). A rolled-back order has no event, and a failed send loses nothing.
- **Subscriptions live in each person's `UserState`, not in one object per company.** They end with the person's access, and no object holds
  everybody's secrets. The price: every event has to ask each member's object. For thousands of members I would choose the company object.
- **The last target that was announced is in Neon, not in `UserState`** as the step suggests, because it has to be saved together with the order.
- **The threshold is the monthly target from the company playbook**, so there is one number to set.
- **A bulk import announces no orders**, because they are past orders. It can still take the current month over the target.
- **No subscription is for ever.** It ends after at most 24 hours if the app does not renew it.

## Isolation

- Only current members of the event's own company are asked. Their membership is read again right before each POST.
- Tested by webhook, by polling and with the tool, also without row-level security.
- A removed person gets nothing, even if the event was already on the queue. The app is told that access ended.
- A webhook address must be https and public, redirects are not followed, and it must first agree by answering a signed question.
- A repeated queue message sends nothing again, and every copy has the same event ID.
- `npm test` on a local PostgreSQL 16 with pgvector: 370 of 370 passed in 22 files. Not run on Neon in this step.
- Thirteen bugs were planted in the event code. The tests caught eleven at first. The other two showed holes in the tests, and with those closed
  all thirteen are caught.

## Known limitations

- Push, the third way in the spec, is optional and not built.
- A Worker cannot pin the address between the DNS check and the request, so a name that changes in that moment is not caught.
- A webhook subscription stays until its time is over after the app is disconnected.
- Old events are never deleted.
- There is no enterprise Hyperdrive config, so no company can be moved to the enterprise tier on the live server.
