Live server: https://learn-mcp-step-15.smile-mcp.workers.dev/mcp

# Step 15: Events

Route: On my own
Hours: about 4 in total (an estimate from the step's length, I did not track the time)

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
- **ChatGPT: by webhook, in some chats** ([documentation](https://developers.openai.com/plugins/build/mcp-events.md)). In my live test it read the list of events
  when it connected, but it did not subscribe. I asked it to watch for new orders, and it made its own check once a day instead.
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

## Live results

Two companies with the same 250 sample orders, one in each app. December 2026 started at 472,105 in both. Everything below was also
checked in the database and in the server's log.

| | Claude (company "Ismail") | ChatGPT (company "Ali") |
| --- | --- | --- |
| Before the first order | Not asked | "What is new?" gave 0 events, although the other company already had 5 |
| New orders | 251, 252, 253 and 254: one `order.created` each | 255: one `order.created` |
| Target | 520,000. Order 253 took December to 522,705: one `sales.threshold_reached` | 500,000. Order 255 took December to 509,105: one `sales.threshold_reached` |
| The next order after that | 254: no second target event | Not tried |

- Both apps got the events with `list_recent_events`. **No app received an event by webhook or by polling with the extension**, because neither
  subscribed. That part is only proven by the tests.
- After an order the queue had published its events in 4 to 7 seconds. There were no errors in the log.
- Both apps asked me to confirm before they saved the target, and Claude asked before it made the same order again.
- Not tried live: removing a member who has a subscription, a receiver that fails, and the hourly check. The tests cover them.

## Known limitations

- Order numbers are shared by all companies (from step 5). My first order in ChatGPT was 255, because Claude's company had made 251 to 254. No
  data of another company is visible, but gaps in the numbers show that others are busy.

- Push, the third way in the spec, is optional and not built.
- A Worker cannot pin the address between the DNS check and the request, so a name that changes in that moment is not caught.
- A webhook subscription stays until its time is over after the app is disconnected.
- Old events are never deleted.
- There is no enterprise Hyperdrive config, so no company can be moved to the enterprise tier on the live server.

## Screenshots

- `claude.png`: the target is announced after order 253, and not again after order 254
- `claude-target.png`: the target is saved, then order 253 reaches it
- `claude-orders.png`: the first order, while no target was saved yet
- `chatgpt.png`: order 255, and both events in ChatGPT
- `chatgpt-empty.png`: before that, ChatGPT's company has no events
- `chatgpt-watch.png`: ChatGPT sets up a daily check instead of a subscription

## Project defence

Video: not recorded yet

## Practice

Practice:

## Reflection

1. **What I learned:** I learned that a server can tell people when something happens, so they do not have to keep asking. When order 253 took December over my target, the "target reached" note was already there when I asked what was new. I also learned to save the note together with the order. If the order fails, there is no note, and if sending fails, the note is still there and can be sent again.

2. **What was hard, and how I got past it:** The first time, the target event did not come, and I thought something was broken. Claude had asked me to confirm the target, and I had gone straight to the next message, so it was never saved. I set a new target, made one more order, and the event came. ChatGPT was also different from what I expected. I asked it to watch for new orders, and it made a check once a day. The server's log showed that it had never subscribed.

3. **What I want to learn next:** I want to see an event arrive by itself in an app, without asking for it. I also want to learn how someone could try to trick or attack this server, because now it sends messages out to other addresses. The next step is security.
