Live server: https://learn-mcp-step-17.smile-mcp.workers.dev/mcp

# Step 17: Testing, Evals and Observability

Route: On my own
Hours: about 10 (about 9 on the first day, with short breaks, and up to one on the second)

## What I built and how to run it

The same server. New is how we know that it works, and how we see what it is doing.

| What | Where | Run it |
| --- | --- | --- |
| Integration tests: two users, the real client, over HTTP | `test/integration/` | `npm run test:integration` |
| Tests for what is logged, and what never is | `test/telemetry.spec.ts` | `npm test` |
| 30 prompts: does the model pick the right tool? | `evals/` | `npm run evals` |
| Logs and traces that can be followed into the background | `src/trace.ts`, `src/gate.ts`, `OBSERVABILITY.md` | `npm run logs` |
| Ten rules for the shape of the code | `ARCHITECTURE.md` | `npm run check:architecture` |
| Twelve business questions with my own answers | `verification/oracle.md` | `npm run oracle` |
| The evidence | `VERIFICATION.md` | |

`SETUP.md` has the setup and the order of the live tests.

## The test plan

| Part of the server | Unit tests | Integration, over MCP | Evals and people |
| --- | --- | --- | --- |
| Sales tools, resources and prompts | `sales`, `orders`, `matrix` | Two users see only their own orders | Right tool and right dates |
| Screens (widgets) | `screens` | | By hand: the manual pass, and level 3 |
| Drafts and limits (Durable Object) | `drafts`, `user-state`, `rate-limit` | Each user has a draft of their own | "What is in my draft?" |
| Imports (queue) | `imports`, `csv` | | "Import these orders" |
| Reports (Workflow, tasks) | `reports`, `tasks` | | "Build the yearly report" |
| Events | `events`, `webhook` | | "What is new?" |
| Sign-in and rights | `auth`, `cimd-fetch`, `security/` | No token, a wrong one, too few rights | |
| Companies kept apart | `tenancy/`, `matrix` | A new order of one never reaches the other | Oracle cases 11 and 12 |
| Logs and traces | `telemetry` | | One trace read by hand |

What each one catches that the others do not:

- **Unit tests** find a wrong rule or a wrong sum in one part, and say which part.
- **Integration tests** find what sits between the parts: sign-in, headers, schemas, the order of the checks.
- **Evals** find a tool that works but is not chosen. No test can see that, because the mistake is in the description.
- **The oracle** finds a number that every test agrees with and that is still wrong.

## The architecture check fails when it should

A direct import of the database driver was added to `src/sales-tools.ts`, not committed, and the check was run. It ended with 1 and printed:

```text
FAIL  rule 1  only src/db.ts imports a database driver
        src/sales-tools.ts:1:import { Client } from "pg";

The architecture check failed. ARCHITECTURE.md says why each rule exists. Change the code, or change the rule in a commit of its own.
```

Then the line was taken out again, and the check passed.

## The tool set, and what I decide

The model sees 30 tools. These could be mixed up. The first pass of the evals showed one real mix-up: ChatGPT did not
find `answer_business_question` for prompts 7 and 8. Its description was rewritten, and no tool was removed.
I decided on 2026-12-26 to keep every tool in this step, because all the checks were made on this version.

| Tools | Why they overlap | Proposal | My decision |
| --- | --- | --- | --- |
| `get_sales_summary` and `answer_business_question` | Both know revenue by month, best products and best customers | Take `monthly_revenue`, `top_products`, `best_customers` and `orders_per_month` out of the second one | Keep both now, remove the four questions in a later step |
| `generate_sales_report` and `start_sales_report` | Both build the yearly report, one for apps with Tasks | Keep one. The first already works in an app without Tasks | Keep both now. Not decided for later |
| `open_order_form`, `create_order`, `add_to_draft` | Three ways to a new order | Keep them. The descriptions say when to use which. Prompts 11 to 14 test it | Keep |
| `list_recent_events`, `list_orders`, `get_import_status`, `get_report_status` | Each can answer "what is new?" | Keep them. Prompt 26 tests it | Keep |
| `get_company_playbook` and `search_sales_policy` | Both know rules of the company | Keep them. Prompts 17, 18 and 20 test it | Keep |
| `describe_schema`, `compare_designs` | Teaching tools from step 5. A sales person never needs them, and they cost tokens on every message | Remove both before a customer uses the server | Keep now, remove both in a later step, before a customer uses the server |

## What the live logs showed

The first real job was an import of 7 orders, from Claude, on 2026-12-25.

- **One request ID told the whole story:** `tenant`, `tool_call` (ok, 1,970 ms), `import_message` (7 saved), `event_message`.
- **The trace crossed the queue.** The span `queue import rows` is in a trace of its own, and its `origin.trace_id` is the trace of the tool call.
- **Nothing private was in our lines or spans:** no email, name, product or amount.
- **Metrics of the first 3 hours:** 65 requests and no server error. Three 401 (no sign-in yet) and six 404 (`favicon.ico`) are normal.
- **It is slow, and the trace says where.** A call takes about 1.5 seconds, and each query to Neon 170 to 250 ms. The Worker ran in America and the database is in
  Singapore, so the distance is the likely reason. A trace of 2026-12-26 shows the Worker in Washington. It is not proven yet. Running the Worker near the database is something to try in step 18.
- **Not explained:** one `/mcp` request stayed open for 141 seconds and was then cancelled. On 2026-12-26 it happened again, for 1.96 minutes. No tool ran
  in that one. It looks like the app holding a connection open and then closing it, but that is a guess.

## Good to know

- I have no Claude API credits, so `npm run evals` was written but not run against the real API. All 30 prompts are tried by hand in Claude and ChatGPT instead, in
  `evals/results-manual.md`. The step's checklist allows this.
- The check scripts sign in as an app that may only **read**, so they cannot change data by mistake.
- No Neon migration is new in this step. The only new SQL, `verification/checks-client/`, goes to the sign-in database, after the first deploy.

## The screenshots

- `claude.png`: an answer in Claude, and the trace of a `get_sales_summary` call from Claude at the same time. The time in the tool, its limit check and its database queries are lines in it.
- `chatgpt.png`: an answer in ChatGPT through this server.
- `ci.png` and `evals.png`: the passing CI run and the eval results.

## Practice

Practice:

## Reflection

1. **What I learned:** Tests that pass do not mean that the answers are right. So I worked out 12 answers myself in Excel, without looking at the server, and then compared them. All 12 matched. I also learned that a tool can work and still not be used: ChatGPT said that the server does not know which city sells the most, although it has a tool for exactly that. The words in a tool's description matter as much as its code.

2. **What was hard, and how I got past it:** The 30 prompts were harder than they look. I sent one wrong prompt, skipped number 14, forgot to press "No", and ChatGPT's free plan stopped me twice. The server's own log showed which tool ran for which prompt, so the mistakes could be found and only a few prompts had to be sent again. One still fails in ChatGPT, and I wrote it down as a fail.

3. **What I want to learn next:** How to bring a new version to real users safely: test it on a separate server first, and go back quickly if something is wrong. I also want to find out why the server is slow, about 1.5 seconds for a call, and if it helps to run it nearer to the database.
