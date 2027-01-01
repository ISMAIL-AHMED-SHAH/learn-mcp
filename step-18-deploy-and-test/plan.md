# Production plan: step 18

**Status: proposed by Claude and approved by Ismail Ahmed on 2026-12-26, with `workers.dev` as the address (section 3).**
At that time the code in this folder was a renamed copy of step 17. Its 469 tests passed.

## 1. Three environments

One `cloudflare.config.ts` with a `switch` on the mode. Every mode returns a complete configuration, and an unknown mode is an error.

| | Development | Staging | Production |
| --- | --- | --- | --- |
| For | Trying code on the computer | Checking a release | Customers |
| Command | `npm run dev` | `npm run deploy:staging` | `npm run deploy:production` (first time only, then the pipeline) |
| Worker | none, runs locally | `learn-mcp-step-18-staging` | `learn-mcp-step-18` |
| Address | `localhost:8787` | `learn-mcp-step-18-staging.smile-mcp.workers.dev` | `learn-mcp-step-18.smile-mcp.workers.dev` |
| Sign-in data (D1) | local file | `learn-mcp-step-18-staging-auth` | `learn-mcp-step-18-auth` |
| Business data (Neon) | a local or development database | new branch `step-18-staging`, child of `step-18` | branch `step-18` (exists already) |
| Hyperdrive, caching off | not used | `learn-mcp-step-18-staging` | `learn-mcp-step-18` |
| Settings cache (KV) | local | `learn-mcp-step-18-staging-settings` | `learn-mcp-step-18-settings` |
| Queues | local | four, with `staging` in the name | four |
| Durable Object, Workflow | local | its own | its own |
| Hourly check for lost events | no | **no**, see section 2 | yes |
| Test users and companies | tests make them | Manager A and B, made new | made new, with sample data |

The names of all resources come from one function that takes the environment, so staging cannot be given a production name by a typing mistake.
A test compares the two configurations and fails if they share one ID or name.

## 2. Does it fit the free plan?

The second Cloudflare account (`smile-mcp`), counted from my notes of 2026-12-26. Ismail Ahmed's computer has to confirm it before anything is created.

| Limit | Allowed | Used | After step 18 | Left for steps 19 to 21 |
| --- | --- | --- | --- | --- |
| D1 databases | 10 | 6 | 8 | 2: enough for 19 and 20, **not for the capstone** |
| Hyperdrive | 10 | 4 | 6 | 4 |
| Cron triggers | **5** | 3 (steps 15, 16, 17) | 4 | 1: enough for 19, **not for 20** |
| Queues | 10,000 | 14 | 22 | enough |

- That is why staging has no hourly check. It is only a safety net, and the tests cover its code.
- Neon (`learn-mcp-2`, 10 branches): one new branch. Claude cannot see this project, because the Neon connector is linked to another one. Ismail Ahmed checks the number there.
- Nothing is deleted. Nothing here costs money.

## 3. The address

**Proposal: stay on `workers.dev`.** A custom domain has to be bought and renewed, and the submission checklist does not ask for one.
If Ismail Ahmed has a domain in this Cloudflare account, it is one line (`domains`) in the production configuration. It should then be there from the first
day: a token belongs to one address, so a later move makes every user connect again.

## 4. Secrets

| Secret | Where | Who puts it there |
| --- | --- | --- |
| `BETTER_AUTH_SECRET`, `CONFIRM_SECRET` | Each Worker, **different** in staging and production | Made at random on Ismail Ahmed's computer in the first deploy, never shown |
| Database password of the connector role | Inside each Hyperdrive config | Ismail Ahmed runs the command |
| Owner's Neon connection string | Only in git-ignored files on Ismail Ahmed's computer | Ismail Ahmed. Never in GitHub, so migrations are run by hand |
| `CLOUDFLARE_API_TOKEN` | GitHub, environments `staging` and `production` | Ismail Ahmed makes it in Cloudflare, with the rights for this account's Workers only |
| Passwords of the two staging test users | GitHub, environment `staging` | Ismail Ahmed |
| `ANTHROPIC_API_KEY` | GitHub, environment `staging`. **Optional**, see section 5 | Ismail Ahmed, if there are API credits |

The fork is public. GitHub does not give secrets to a pull request from somebody else's fork, and the deploy jobs run only on `main`.

## 5. The pipeline

```text
every push         tests: architecture, typecheck, 469 tests, cross-tenant and security by name, build
merge to main      the same tests, then build once for staging and once for production from that commit
                   -> deploy staging
                   -> check staging: smoke test, two companies kept apart, evals
approval by Ismail Ahmed    -> production: 10 percent of the traffic
                   -> smoke test
approval by Ismail Ahmed    -> production: 100 percent
```

- **Build once.** `cf build` writes the environment into the build, so there are two builds from one commit. Each is made once, stored, and
  deployed with `cf deploy --prebuilt` or `cf workers versions create --prebuilt`. Nothing is built again after the checks.
- **Approval.** GitHub environments with Ismail Ahmed as required reviewer. This is free for a public repository.
- **Two companies kept apart, on staging.** A new script signs in as Manager A and Manager B, over the real sign-in, and may only read. It fails if
  one sees any order, customer or company of the other. The full cross-tenant suite (`test/tenancy`) runs before it, on a throwaway database: it creates and
  deletes companies, so it should not run on staging.
- **Evals.** With an API key the pipeline runs `npm run evals` on staging and stops if fewer prompts pass than in the saved result.
  **Ismail Ahmed has no key today.** Without one, the pipeline compares the tools on staging (names, descriptions, inputs) with the tools of the last manual pass, and stops
  if they differ. So a changed tool cannot reach production without a new manual pass. This is weaker than running them, and the notes will say so.
- **Fewer runs.** Pushing one tag (`step-17-done`) started all ten old workflows again, because the path filter does not count for tags. That is about 50 minutes per tag, and
  probably a reason why GitHub paused Actions. One line in each workflow (`branches: ["**"]`) stops it. Only the workflow files of steps 08 to 17 change, not the steps.

## 6. Releases and rollback

- **Gradual:** first 10 percent, then all. The very first release has no older version, so it goes to 100 percent.
- **Both versions run at the same time** for a while. So a release may not change the shape of a queue message, a stored draft or a table in a way that the other
  version cannot read. Database changes: add first, deploy, remove later.
- **Rollback:** give the previous version 100 percent again, with one command. It takes the code back, **not** the data, and not the queues or the hourly check.
  Cloudflare refuses it when a Durable Object class was added or removed in between.
- The practice rollback is done on staging first, then once on production.

## 7. Two changes to the server

1. **Run it near the database.** In step 17 a call took about 1.5 seconds, with the Worker in Washington and Neon in Singapore. `placement: { region: "aws:ap-southeast-1" }` asks
   Cloudflare to run it near Singapore. It is measured on staging before and after, and stays only if it helps.
2. **Remove the teaching tools**, as decided on 2026-12-26 ("in a later step, before a customer uses the server"): `describe_schema`, `compare_designs`, and the four questions of
   `answer_business_question` that `get_sales_summary` already answers. Step 18 is where customers arrive. The manual pass has to be done again in this step anyway.

## 8. The order of work

| # | What | Who |
| --- | --- | --- |
| 1 | Configuration for each mode, scripts, pipeline, test plan, release checklist, a draft of `REVIEW.md`, setup guide | Claude |
| 2 | Neon branch, Cloudflare resources, first deploy of staging and of production | Ismail Ahmed, with commands ready to paste |
| 3 | GitHub: two environments, the secrets, the approval | Ismail Ahmed |
| 4 | Oracle and browser check on staging, `VERIFICATION.md` | Both |
| 5 | Approve `REVIEW.md`, review the release, approve production | Ismail Ahmed decides |
| 6 | Test plan in claude.ai, Claude Desktop and ChatGPT, screenshots | Ismail Ahmed |
| 7 | Practice rollback, notes, defence video, tag, form | Both. The video is Ismail Ahmed's |

If the work has to leave this plan, Claude stops, says why, and waits for Ismail Ahmed to approve the new version.
