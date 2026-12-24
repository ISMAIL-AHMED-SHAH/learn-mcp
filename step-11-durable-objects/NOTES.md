Live server: https://learn-mcp-step-11.ismailahmedshahpk.workers.dev/mcp

# Step 11: Per-user state with Durable Objects

Route: On my own
Hours: about 5.5 in total (an estimate from the step's length, I did not track the time)

## What I built and how to run it

A user can now build an order over several messages, and only a submit saves it as a real order. The draft lives in a Durable Object, a small store that belongs to one user of one company.

| Tool | What it does |
| --- | --- |
| `add_to_draft` | Starts or changes the draft |
| `view_draft` | Shows it with today's prices and what is still missing |
| `clear_draft` | Throws it away |
| `submit_draft` | Saves it as an order in Neon, then empties the draft |

Every tool that writes, old or new, also counts against a limit of 20 changes per user in any 60 seconds. A draft that nobody touches for 24 hours is deleted by an alarm.

Setup, deploy and seeding commands are in `SETUP.md`, and `STATE.md` explains the design. In short: `npm ci`, `npm run typecheck`, `npm test`, `npm run deploy`.

## My decisions

- **One draft never becomes two orders.** The draft's id is saved with the order (migration 0011). If the answer to a submit is lost, the next submit returns the same order.
- **A quantity is the total, not an extra amount.** If the app repeats a call, nothing changes.
- **The limit counts the last 60 seconds**, not the clock minute. Otherwise 20 calls before the minute changes and 20 after would both pass.
- **No enterprise Hyperdrive config on the live server.** The free plan allows 10 configs and this step took the last one. An enterprise company would get an error here, never another database.

## Isolation

- The object's name is `org:<orgId>:user:<userId>`, made from the verified token. No draft tool takes a user, company or draft id.
- `npm test` on a local PostgreSQL 16 with pgvector: 155 of 155 passed in 16 files. GitHub CI passed too. I did not run the suite on Neon in this step.
- Seven bugs were planted in the new code, and the tests caught all seven. The older planted bugs were not run again.
- In the unit test, 60 calls arrive at the same moment and exactly 20 pass.
- The live `/mcp` answers 401 without a token.
- Live check: my two orders are only in the company "Ali", which went from 250 to 252 orders. The company "ismail" still has 250.

## Live results

- Order #253 was built and submitted in Claude, and #254 in ChatGPT. Both are 2 Desk Lamps and 1 Stapler, 5,220 in total, and each came from its own draft.
- Both apps were signed in as the same user ("Ali"), so they shared one draft and one rate limit.
- One chat in Claude could not reach the limit. It made 17 calls one after another, about 5 seconds apart, and all 17 passed. With three chats at the same time, one chat was refused on its 7th call, because the limit counts the user, not the chat.
- In ChatGPT, four chats ran the same test. The server logs show 20 changes allowed in about 13 seconds, then the next 4 refused: each chat was refused on its 6th call.

## What differs between Claude and ChatGPT

- ChatGPT made its calls faster, about 1.5 to 3 seconds apart. Claude took about 5 seconds for each.
- One more ChatGPT chat said that `add_to_draft` was not in its tools, though the other chats could use it. It made no calls. I did not find out why.

## Known limitations

- The live calls came one after another in each chat. Calls at exactly the same moment are proved only by the unit test.
- The 24 hour clean-up is tested by moving the time back in a test, not by waiting a day on the live server.

## Screenshots

- `claude.png`: a draft built over several messages in Claude, then order #253
- `claude-rate-limit.png`: the refusal in Claude, with the time to try again
- `chatgpt-draft-start.png`: the first two messages of that draft in ChatGPT
- `chatgpt.png`: the finished draft in ChatGPT, then order #254
- `chatgpt-rate-limit.png`: the refusal in ChatGPT, in one of the four chats

## Practice

Practice:

## Reflection

1. **What I learned:** I learned that a Durable Object gives each user their own small store that is always exact. A draft order can stay there between messages, and only a submit turns it into a real order in Neon. I also saw that the rate limit belongs to the user, not to the chat. Four ChatGPT chats together got 20 changes, and then each one was refused.

2. **What was difficult:** Showing the rate limit in Claude was harder than I expected. One chat made only about 12 calls in a minute, so it was never refused. Running three chats at the same time solved it. I also reached the free plan limits, 10 branches in Neon and 10 Hyperdrive configs in Cloudflare. So the live server runs without the separate enterprise connection.

3. **What I want to learn next:** I want to learn how to plan the next steps within the free limits, because each step needs its own database connection. I also want to see what happens to a job that is too long for one tool call. The next step is Queues, where a big import runs in the background.
