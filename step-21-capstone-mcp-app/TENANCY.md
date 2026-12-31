# TENANCY.md: how companies are kept apart

One database, shared tables. Every business row has an `org_id`.

| Lock | Where | What it stops |
| --- | --- | --- |
| The company comes from the verified token only | `src/index.ts`, `src/tenant.ts` | A company named in a chat, a note or an input |
| Membership and role are read from D1 on every request | `src/tenant.ts` | A person who was removed or demoted a minute ago |
| Tools get `who.inCompany(...)` and never a connection | `src/tenant.ts`, rule 4 of `ARCHITECTURE.md` | A tool that chooses its own company |
| Every query names the company | `src/*.ts` | A join that mixes two companies |
| Row-level security, forced, with the company set for one transaction | `db/migrations/0002_isolation.sql`, `src/db.ts` | A query that forgot its company |
| The server's role owns nothing, cannot skip row-level security and cannot delete | The same migration | A mistake that empties a table |
| Drafts and limits: one object for each user of a company | `tenantObjectName` in `src/tenant.ts` | One person's draft in two companies |
| Confirmations are tied to company, person and app | `src/confirm.ts` | Somebody else's yes |
| Skill files and answers are `private` | `src/skills.ts` | A shared cache that hands one company's answer to another |

## The proof

`test/tenancy/isolation.spec.ts` has three companies. Two of them have the **same** products, suppliers and order numbers, so a mix-up cannot hide behind different names.

1. It reads everything company A can read, changes nearly everything in company E, and reads again. Not one answer may move.
2. It makes every kind of change in A, and compares a fingerprint of all of E's rows.
3. Both run twice: once as the server's own role, and once **with row-level security switched off**, so that a query without its company fails.
4. A query without a company, run by the server's role, still returns only its own rows.

On the live server, `npm run check:isolation` does seven checks as two real users.

## A company leaves

`node scripts/close-company.mjs <companyId> --really-close --production` deletes its stock, orders, suppliers, settings and playbook. The audit log stays.
