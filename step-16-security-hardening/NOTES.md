Live server: https://learn-mcp-step-16.smile-mcp.workers.dev/mcp

# Step 16: Security Hardening

Route: On my own
Hours: (to be filled in)

## What I built and how to run it

The same server, made harder to trick or attack.

| What | Before | Now |
| --- | --- | --- |
| Tools that cannot be undone | The app decided whether to ask | The server asks the person, who types a word. Without forms: two calls |
| What an app may do | One permission for everything | `sales:read`, `sales:write`, `company:admin`, checked for each tool |
| Names and other typed text | Plain text in the answer | Marked as data, hidden characters taken out |
| Limits | 20 writes a minute | Also 120 reads and 30 searches, and 3 sign-in tries in 10 seconds |
| Who did what | Only in the logs | `list_audit_log`, for admins |

`SECURITY.md` has the threat model: 11 risks, each with its fix and the test that proves it. `SETUP.md` has the setup, the deploy commands and the
test plan. In short: `npm ci`, `npm run typecheck`, `npm test`, `npm run test:security`, `npm run deploy`.

## My decisions

- **The person answers, not the model.** In an app with forms, a token from the two-call way is refused, so the model cannot say yes for me.
- **A confirmation also holds what I was shown.** If the price changes before I answer, my yes does not count for the new price.
- **It works once.** The step asks for a signature and an expiry, but those alone would let the same yes save two orders.
- **The order form saves through its own tool**, `save_order_form`, because pressing Save is already a yes. It needs a pass that only the screen gets.
- **`company:admin` can be switched off on the consent page.** At first an app got it only when somebody used an admin tool, but ChatGPT could not ask for it afterwards. The role is
  still checked in the database on every call.
- **Not everything asks.** A draft or a setting can simply be changed back. If everything asked, people would stop reading the questions.
- **The audit log holds no input and no answer**, because those can contain customers' names and emails.

## Isolation

- Guessed IDs, company names in the input, shared caches, confirmations from another company, and people who were removed or demoted while work was
  waiting: each has a passing test, listed in `SECURITY.md` under R2 and R4.
- `npm test` on a local PostgreSQL 16 with pgvector: 438 of 438 passed in 26 files. Not run on Neon in this step.
- 76 bugs were planted, one at a time: 11 new ones and all those of steps 7 to 15. The tests caught 75 at first. One showed a hole: an admin could have read another
  company's audit log if row-level security failed too. The test is stricter now, and all 76 are caught.

## Live results

Deployed on 25 December 2026. Without a token and with a wrong one the server answers 401, and says where to sign in. The test in Claude and ChatGPT is still to come.

## Known limitations

- In an app without forms, a fooled model could make both calls itself. The server cannot see whether I was asked.
- A confirmed action counts as two writes, so in effect 10 a minute.
- There is no email check at sign-up and no second factor.
- Audit rows are never deleted while the company exists.
- There is no enterprise Hyperdrive config, so no company can be moved to the enterprise tier on the live server.

## Screenshots

- `claude.png`: not taken yet
- `chatgpt.png`: not taken yet

## Practice

Practice:

## Reflection

1. **What I learned:**

2. **What was hard, and how I got past it:**

3. **What I want to learn next:**
