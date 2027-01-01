# Do the tests notice when something breaks?

2027-01-02. Claude broke the code in 20 places, one at a time, in a copy of this folder, and ran the tests after each one. **16 of 20 were noticed.** After four new or stricter tests, all 20 are.

| # | File | The break | Noticed | By |
| --- | --- | --- | --- | --- |
| 1 | `src/db.ts` | The company is set for the connection, not for one transaction | **no**, then new | `tenancy/tenant` |
| 2 | `src/stock.ts` | A sale does not lock the product | yes | `stock`: 10 sales at the same moment |
| 3 | `src/stock.ts` | The stock may go below zero | yes | `stock` |
| 4 | `src/stock.ts` | An urgent purchase takes stock away | yes | `stock` |
| 5 | `src/stock.ts` | A product exactly at its reorder point is not "low" in the table | **no**, then new | `stock` |
| 6 | `src/orders.ts` | An order exactly at the limit needs approval | yes | `orders` |
| 7 | `src/orders.ts` | A cancelled order can be received | **no**, then new | `orders` |
| 8 | `src/orders.ts` | An approved order can be approved again | **no**, then new | `orders` |
| 9 | `src/orders.ts` | A delivery closes the order and adds no stock | yes | `orders` |
| 10 | `src/order-tools.ts` | Staff can approve an order | yes | `orders` |
| 11 | `src/order-tools.ts` | Staff can cancel an order | yes | `orders` |
| 12 | `src/company-tools.ts` | Staff can read the audit log | yes | `security/audit-and-secrets` |
| 13 | `src/confirm.ts` | One yes can be used twice | yes | `security/confirm` |
| 14 | `src/confirm.ts` | A yes for one thing counts for another | yes | `security/confirm` |
| 15 | `src/confirm.ts` | A yes is not tied to the person | yes | `security/confirm` |
| 16 | `src/tenant.ts` | A removed member is not refused | yes | `tenancy/isolation` |
| 17 | `src/tenant.ts` | A person's draft is shared between companies | yes | `tenancy/tenant` |
| 18 | `src/user-state.ts` | One change more than the limit is allowed | yes | `rate-limit` |
| 19 | `src/text.ts` | Hidden characters come out again | yes | `security/untrusted` |
| 20 | `src/gate.ts` | The note "names are data" is missing | yes | `security/untrusted` |

**What the four had in common.** In 7 and 8 the tool checks the status before it asks for a yes, and for 7 the database has a rule of its own, so a person would still have been stopped. The tests only looked at the first check. In 1 each request opens and closes its own connection in the tests, so they could not see a company that stays on a connection. Number 5 was simply not tested: no product in the sample data stands exactly at its reorder point.

The prompts, the screens and the sign-in pages were not part of this.
