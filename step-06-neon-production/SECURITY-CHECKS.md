# Planted bugs: which check caught which

Run on a local PostgreSQL 16 with an owner that has BYPASSRLS (like Neon's owner), on 14 December 2026.
Each bug was planted, the matrix run, and the bug removed. After removal: 48 of 48 tests passed.

| Planted bug | Table checks | Tool matrix (connector role) | Query check (bypass role) |
| --- | --- | --- | --- |
| 1. `orders` policy `WITH CHECK (true)` | CAUGHT | passed | passed |
| 2. `answer_business_question` query outside `forTenant` | passed | CAUGHT (company B got 0 rows) | passed |
| 3. `orders_per_month` without the `org_id` filter | passed | passed (row-level security hides it) | CAUGHT |

First attempt: bugs 2 and 3 both slipped through. The matrix did not require company B to get its
own rows back, and company A got no new orders. `test/matrix.ts` now does both.

Note: on Neon the owner role has BYPASSRLS, so FORCE ROW LEVEL SECURITY does not bind it.
That is one more reason the Worker signs in only as `stockroom_app`.

## Repeat it yourself
1. Bug 1: in Neon's SQL editor on the DEV branch:
   `alter policy tenant_isolation on public.orders with check (true);` then `npm test`.
   Undo: `alter policy tenant_isolation on public.orders with check (org_id = current_setting('app.tenant_id', true));`
2. Bug 3: in `src/questions.ts`, in `orders_per_month`, change `where org_id = $1` to
   `where $1::text is not null`, run `npm test`, then undo.
