# REVIEW.md: the rules for every release

**Status: written by Claude, approved by Ismail Ahmed on 2026-12-27.**

Before production is approved, the change is read against these rules. Every finding gets one of three marks:

| Mark | Meaning |
| --- | --- |
| **blocking** | No production deploy until it is fixed and the checks that it touches ran again |
| **important** | Fixed before the release, or Ismail Ahmed writes down why not and until when |
| **minor** | Can wait. It is written down |

## The rules

**1. It does what the approved plan says, and nothing else.**
- Every change belongs to a line of `plan.md`, or to a change of the plan that Ismail Ahmed approved. Otherwise: *blocking*.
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

By Claude, 2026-12-27. Read: every difference in `src/` from step 17, the configuration, the pipeline and the new scripts. `ARCHITECTURE.md`, the database migrations and the
screens did not change.

| # | Finding | Rule | Mark | What was done |
| --- | --- | --- | --- | --- |
| 1 | `VERIFICATION.md` does not name the released commit yet, because the merge makes it. The browser check on staging was not finished either | 5 | **blocking** | Closed on 2026-12-27: the file names commit `0925ef468842`, and the checks are green on it |
| 2 | In the two production jobs the Cloudflare token was given to the whole job, so also to `npm ci`, which runs code of other packages. That token can change every Worker of the account | 2 | **important** | Fixed: only the steps that release get it |
| 3 | The plan says that running near the database is measured and stays only if it helps. It was not measured yet | 1 | **important** | Done: 45 ms with it, about 1,510 ms without. It stays (`RELEASE.md`) |
| 4 | The pipeline also compares the 12 oracle answers. The plan does not name this check | 1 | minor | Kept: it only makes the gate stricter |
| 5 | The first production deploy was made by hand, before this review. The plan has it in that order, because a gradual release needs an older version | 1 | minor | Only sample data was there. This review comes before the first release by the pipeline |
| 6 | If the smoke test fails after 100 percent, nothing is taken back by itself. After 10 percent it is | 6 | minor | `RELEASE.md` has the command |
| 7 | The connector role may still read the shared sample table `staging.flat_sales`, which no tool uses any more | 2 | minor | Holds made-up data only. Can be taken away in a later migration |
| 8 | The pipeline uses GitHub's own actions by version (`@v4`) and not by an exact commit | 2 | minor | Written down |

**Result: no blocking finding is open.** Production may be approved for commit `0925ef468842`. The five findings marked minor stay as they are.

**No finding on:** where the company, user and role come from; the queries that are left; secrets in the code or in commits; shared names or IDs; hints and descriptions of the tools (no
tool that stayed was changed); reading the older version's messages and drafts (no shape changed).
