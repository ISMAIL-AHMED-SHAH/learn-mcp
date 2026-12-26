# REVIEW.md: the rules for every release

**Status: draft by Claude, 2026-12-26. Waiting for Ali's approval.** Until then no release is judged by it.

Before production is approved, the change is read against these rules. Every finding gets one of three marks:

| Mark | Meaning |
| --- | --- |
| **blocking** | No production deploy until it is fixed and the checks that it touches ran again |
| **important** | Fixed before the release, or Ali writes down why not and until when |
| **minor** | Can wait. It is written down |

## The rules

**1. It does what the approved plan says, and nothing else.**
- Every change belongs to a line of `plan.md`, or to a change of the plan that Ali approved. Otherwise: *blocking*.
- The changelog tells a user everything that is different for them. If not: *important*.

**2. Companies, rights and secrets.**
- Company, user and role never come from a tool's input. Every query runs in the tenant module. A new way to data has a cross-tenant test. Otherwise: *blocking*.
- Work in the background checks the person's rights again before it writes. Otherwise: *blocking*.
- No secret in code, build, log or commit. Staging and production share nothing. Otherwise: *blocking*.
- A job on GitHub gets only the secrets that it needs. Otherwise: *important*.

**3. ARCHITECTURE.md.**
- `npm run check:architecture` passes. A broken rule: *blocking*.
- A rule and the code it governs are not changed in the same commit. Otherwise: *blocking*.

**4. The tools.**
- Schemas are tight, `readOnlyHint` and `destructiveHint` tell the truth, and what cannot be undone asks first. A wrong hint or a missing question: *blocking*.
- A description says when to use the tool and when not. If two tools could be mixed up: *important*.
- Tools that changed had a new manual or automated pass. Otherwise: *blocking*.

**5. The evidence.**
- `VERIFICATION.md` names the commit that is released, and its checks ran on that commit. Otherwise: *blocking*.
- What was not checked is written there. If not: *important*.

**6. The way back.**
- The older version can run beside the new one and read what it wrote. Otherwise: *blocking*.

## Review of 1.18.0

Not started. It begins when Ali has approved the rules above.

| # | Finding | Rule | Mark | What was done |
| --- | --- | --- | --- | --- |
