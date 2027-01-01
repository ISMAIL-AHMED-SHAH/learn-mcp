# Capstone plan: Stockroom Inventory

**Status: proposed by Claude and approved by Ismail Ahmed on 2026-12-29.** Nothing was built before that.

## 1. The product

Small distributors run their stockroom by asking Claude or ChatGPT. "What is running low?" opens a table. "Reorder it" opens a form. A manager says yes to a big order in the chat.

The aim of this plan is a **small** app. The grade is for good judgment, and an extra without a need costs points. We reuse the parts of steps 1 to 20 that already have tests, and remove the rest.

## 2. The client's needs (assumed, until the interview)

| Need | What the app does |
| --- | --- |
| Know what is in stock and what is running low | Stock table with a reorder point for each product |
| Know why a number changed | Every change is a movement with a reason, a person and a time |
| Order in time, from the right supplier | A reorder form, already filled in from the rules |
| No expensive order without the boss | An order above the company's limit waits for a manager |
| Know what is late | Late deliveries on the dashboard |

The interview (section 9) can change this table. Then we change the plan, not only the text.

**After the interview, 31 December 2026** (`CLIENT.md`, section 3): one need was missing. When something runs out, the client buys it in the market at a higher price. Version 1.1.0 records such an urgent purchase and shows its extra cost.

## 3. The core rows

| Core row | How |
| --- | --- |
| Remote server, good tools | One Worker. The gate, error style and annotations of step 20 |
| Sign-in, many companies | Better Auth with D1. A `member` is staff, an `admin` or `owner` is a manager |
| Tenant isolation | Step 7's tenant module and its cross-tenant tests, with the new tables |
| Business data | Neon, 3NF, row-level security forced on every table |
| Screens | Stock table, reorder form, purchase-order card, KPI dashboard |
| Security | Threat model, confirmations, and an injection test with a bad supplier note and a bad order note |
| Tests and proof | Tests, 25 prompts, logs and traces, `VERIFICATION.md` at four levels |
| Production | Staging and production, a pipeline with Ismail Ahmed's approval, a rollback that we try once |
| A price | Section 8 |

## 4. The two extras

| | Know-how (step 10) | Per-user state (step 11) |
| --- | --- | --- |
| What | A skill, `weekly-reorder-review`, and a playbook for each company | A draft order built over several messages, and a limit on calls for each user |
| The need | Every company reorders by its own rules, and a new worker does not know them | People build an order bit by bit while they walk through the stockroom. An AI in a loop must not use up everybody's free database hours |
| Why not something simpler | A long tool description would give every company the same rules | KV can be a minute old, so a line could get lost. A draft row in Neon would work, but then half-finished orders sit beside real ones, and the call limit would need a database write on every call. One object does both jobs |
| Cost to run | Nothing extra. The playbook is a row in Neon | $0 on the free plan: 100,000 requests a day |
| If an app does not support it | The tool `get_company_playbook` gives the same rules | Nothing needed. These are plain tools |

### Left out, and why

| Extra | Why this client does not need it |
| --- | --- |
| Resources and prompts | The tools already give supplier terms and the catalog |
| Company sign-in (SSO) | Shops with 3 to 20 people have no identity provider |
| Enterprise database | No customer has asked for its own database |
| Search by meaning | Supplier terms are five fields, not documents. A normal query finds them |
| KV cache | One small settings row is quick to read from Neon |
| Queues, bulk import | The list would have to pass through the chat, and that is slow and unsafe for 1,000 lines. The first list is loaded by a script at setup |
| Workflows | An approval is a status in a table. Nothing has to run while the order waits. "Late" is a date in a query |
| Tasks | The stock value is one quick query, so there is no long job |
| Events | Our tests in step 15 showed that neither Claude nor ChatGPT receives them by itself |
| Self-serve billing | The first customers get an invoice. Stripe does not offer Pakistan at sign-up |
| Directory listing | First one paying customer, then a public listing |

## 5. The data

| Table | Holds |
| --- | --- |
| `suppliers` | Name, contact, delivery days, minimum order, return days, payment days, note |
| `products` | SKU, name, unit, reorder point, reorder quantity |
| `supplier_products` | Which supplier sells what, at which cost, and which one is preferred |
| `stock_movements` | Every change: product, quantity (+ or -), reason, person, time, and the order if it was a delivery |
| `purchase_orders` | Supplier, status, who made it, who approved it, expected date |
| `purchase_order_lines` | Product, quantity, and the cost on that day |
| `company_settings` | Approval limit, currency, time zone |
| `company_playbooks`, `audit_log` | From steps 10 and 16 |

Five rules:

- **The stock is the sum of its movements.** There is no second number that could be wrong.
- **Two people at once:** a movement locks its product first, so both counts are right and stock never goes below zero.
- **The status** goes `waiting_approval`, `approved`, `sent`, `received`, or `cancelled`. At or below the limit, an order is approved at once.
- **Only the server decides about the limit.** A worker cannot approve, whatever the chat says. A manager may approve their own order, because in a small shop the boss is often the only one. The audit log shows it.
- **Stock value** is the stock multiplied by the preferred supplier's cost today. The client must agree with this rule.

## 6. The tools

| For | Tools |
| --- | --- |
| Everybody, reading | `show_stock` (table), `show_inventory_dashboard`, `list_stock_movements`, `list_suppliers`, `list_purchase_orders`, `show_purchase_order` (card), `get_company_playbook` |
| Everybody, writing | `open_reorder_form` (form), `add_to_draft`, `view_draft`, `clear_draft`, `submit_draft`, `record_stock_movement`, `mark_order_sent`, `receive_delivery` |
| Managers only | `approve_purchase_order`, `cancel_purchase_order`, `save_product`, `save_supplier`, `update_company_settings`, `update_company_playbook`, `list_audit_log` |
| Company and members, from step 20 | `list_my_companies`, `list_company_members`, `invite_member`, `remove_member`, `get_company_settings` |

- Approving, cancelling, receiving a delivery and removing a member ask for a yes first.
- **The app never sends an email to a supplier.** It writes the order text, a person sends it, then says "sent". A wrong order to a real supplier cannot be taken back.
- One delivery receives a whole order. Part deliveries are a known limit and go into the notes.

## 7. Accounts and limits

| What | Where | New | Free limit |
| --- | --- | --- | --- |
| Cloudflare | **A new account**, as Ismail Ahmed proposed | 2 Workers, 2 D1, 2 Hyperdrive. No KV, queue or clock | 10 D1, 10 Hyperdrive |
| Neon | **A new project**, `stockroom-inventory`, in Singapore | Branches `main` (production) and `staging` | [100 projects, 10 branches in each](https://neon.com/docs/introduction/plans) |
| GitHub | Same fork | Two environments, `inventory-staging` and `inventory-production`, with their own Cloudflare token | |

Nothing old is touched or deleted. The names `learn-mcp-step-21` and `learn-mcp-step-21-staging` follow the bootcamp's rule.

**Choose the new account's `workers.dev` name with care.** Clients see it in the address, and it is the portfolio piece.

## 8. The price (first idea)

**$49 a month for one company, up to 10 people**, by invoice.

| Cost for all customers together | A month |
| --- | --- |
| [Cloudflare Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) | $5 |
| [Neon](https://neon.com/docs/introduction/plans), smallest size (0.25 CU), awake all month | about $19, plus a little for storage |

One customer covers about $25 of cost. The interview decides if $49 is right for the client.

## 9. Work that only Ismail Ahmed can do

Claude prepares questions, forms and drafts, but must not invent these:

1. **The client.** A real small shop, or a classmate who plays one: a 30-minute talk, later a demo, and five acceptance tests in **their** words. This takes the longest because it needs another person, so **ask somebody now**.
2. **The oracle answers.** Worked out in Excel from the sample data, not with the server.
3. **The required reading** (four pages) and the choice of a service to sell. Claude can then draft the paragraph.
4. **The demo video**, up to three minutes. It is on the checklist and worth 1 of 20 points. Claude writes the script.

## 10. The order of work

| # | What | Who | Where |
| --- | --- | --- | --- |
| 1 | Say yes to this plan, or what to change | Ismail Ahmed | Anywhere |
| 2 | Ask somebody to be the client, make the new Cloudflare account | Ismail Ahmed | Anywhere |
| 3 | Copy step 20, remove the sales parts and unused extras, all remaining tests pass | Claude | Cloud |
| 4 | Data, tools, screens, draft, skill, security tests, setup guide | Claude | Cloud |
| 5 | The interview, with Claude's list of questions. Changes go into the plan | Ismail Ahmed | Phone or in person |
| 6 | Neon project, Cloudflare, first deploy, GitHub secrets | Ismail Ahmed, with commands ready to paste | **Home laptop** |
| 7 | 25 prompts in Claude and ChatGPT, screenshots, oracle, browser check | Ismail Ahmed, with Claude | Same laptop |
| 8 | Demo for the client, acceptance tests, video | Ismail Ahmed | |
| 9 | Notes, `CLIENT.md`, `VERIFICATION.md`, reflection: Claude drafts, Ismail Ahmed checks | Both | Anywhere |
| 10 | Merge, then all missing tags together, then the form | Ismail Ahmed | Anywhere |

The form closes on **17 January 2027, 11:59 PM** Pakistan time.

## 11. How we save Claude usage

- Old code is reused where it fits, and only two extras are built.
- The build happens in one piece, with one setup guide, not many small rounds.
- While fixing, only the failing tests run again.
- The 25 prompts run once in each app, several in one chat. After a fix, only the failed ones run again.
- Setup is one sitting on one PC, because the secret files stay where they are made.

**If the usage gets short,** the app comes first (steps 3 to 7). Papers can wait for the next usage window. We do not drop the tests for company isolation: a leak there fails the whole capstone.
