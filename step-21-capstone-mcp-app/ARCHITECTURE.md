# The server's boundaries

Coding agents write most of this code, so nobody reads every line. These rules keep its shape. `scripts/check-architecture.sh` checks
the ones a search can check, and CI runs it on every push: `npm run check:architecture`.

**Status.** Ismail Ahmed accepted rules 1 to 10 in step 17 and rule 11 in step 19. The capstone keeps the same eleven rules. Two of them are smaller,
because the app is smaller, and Ismail Ahmed approved that with `plan.md` on 2026-12-29: rule 4 no longer names a router (there is one database), and
rule 5 no longer names KV (there is none). The rules about Stripe are gone, because this app does not talk to Stripe.

## The rules

| # | Rule | Why | Where it is allowed |
| --- | --- | --- | --- |
| 1 | Only one file imports a database driver | Every query then goes through the same connection, limits and logs | `src/db.ts` |
| 2 | Only one file opens a transaction or sets the company | Row-level security protects a company only if the company is set, and set for one transaction | `src/db.ts`. For the owner's scripts: `src/seed.ts` |
| 3 | The Worker never imports the owner's helper | It deletes whole companies and needs the owner's password | Nobody in `src/`. Scripts and tests only |
| 4 | Only the tenant module calls `forTenant` | A tool gets `who.inCompany(...)` and cannot choose a company | `src/tenant.ts` |
| 5 | Names that start with a company are built in one place | A name without its company is shared by all companies | `src/tenant.ts` |
| 6 | No input asks for a company or a user | They come from the verified token. The model must not be able to choose them | Nobody in `src/` |
| 7 | Each secret is read in one file | It is then clear what a leak or a change touches | `BETTER_AUTH_SECRET`: `src/auth.ts`. `CONFIRM_SECRET`: `src/confirm.ts`. Connection strings: `src/db.ts` |
| 8 | Screens take only types from the server | A screen runs in somebody else's page. Server code does not belong there | `widgets/` may import types from `src/shapes.ts` |
| 9 | The server imports nothing from tests, scripts, evals or the screens' source | None of it may reach the live server | `src/screens.ts` may import the built screens |
| 10 | Only the gate takes the place of `registerTool` | Every tool then passes the scope check, the limit, the cleaning and the log | `src/gate.ts` |
| 11 | No screen writes raw HTML | React turns a name into text. A product called `<img onerror=…>` must stay a name | Nobody in `widgets/` |

Two more rules that a search cannot check, so people and tests do:

- **Every query names its company**, even though row-level security would catch a query that forgets. Tests: `test/tenancy/`, partly without row-level security.
- **No log line or span holds an input, a row, SQL, a secret or the text of an error.** Tests: `test/telemetry.spec.ts`.

## Changing a rule

Never change a rule and the code it governs in one commit. First the rule, with the reason, and Ismail Ahmed decides. Then the code.
An agent may propose a change to a rule. If the check fails on code that nobody changed, stop and find out which of the two is wrong.

## What the check cannot see

It searches line by line. It misses a name put together from pieces, a function passed on under another name, a rule broken inside a file
that is allowed to do the thing, and what a dependency does. It is one guard of several. A green check does not prove that the server is safe.

It fails with 1 when a rule is broken. It fails with 2 when it cannot do its work, for example when a folder is missing or a pattern no longer
matches the file it was written for.
