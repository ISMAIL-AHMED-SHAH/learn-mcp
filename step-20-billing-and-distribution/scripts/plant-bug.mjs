// "Do the tests really fail when there is a bug?" Plants one known isolation bug at a time in
// the source, runs the tenancy tests, expects them to FAIL, and puts the file back.
// Usage: node scripts/plant-bug.mjs            all bugs
//        node scripts/plant-bug.mjs <bug-id>   one bug
//        node scripts/plant-bug.mjs --list
// It edits files under src/ for a minute and restores them (also if you press Ctrl+C). If a run
// is ever killed hard, the next run restores the originals from .plant-bug-backup/ first.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BACKUP = ".plant-bug-backup";
const BUGS = [
  // ---- Step 20: plans, units and payment ----
  {
    id: "pay-member-upgrades",
    what: "a normal member can start a payment for the company",
    file: "src/plan-tools.ts",
    find: "if (!isAdmin(who.role)) return forbidden(",
    replace: "if (Boolean(0)) return forbidden(",
    tests: ["test/billing/payment.spec.ts"],
  },
  {
    id: "pay-page-trusts-company",
    what: "the page /billing believes the company that the browser sends",
    file: "src/billing-page.ts",
    find: "if (role === null || !isAdmin(role)) return",
    replace: "if (Boolean(0)) return",
    tests: ["test/billing/payment.spec.ts"],
  },
  {
    id: "pay-event-twice",
    what: "the same message from Stripe works twice",
    file: "src/stripe-webhook.ts",
    find: ".length === 0) return \"repeated\";",
    replace: ".length < 0) return \"repeated\";",
    tests: ["test/billing/payment.spec.ts"],
  },
  {
    id: "pay-live-event",
    what: "a message from live mode is accepted",
    file: "src/stripe.ts",
    find: "if (event.livemode) return null;",
    replace: "",
    tests: ["test/billing/payment.spec.ts"],
  },
  {
    id: "pay-event-saved-too-early",
    what: "an event counts as handled although Stripe could not be asked",
    file: "src/stripe-webhook.ts",
    find: "const paid = await paidNow(env, customer);",
    replace: "const paid = await paidNow(env, customer).catch(() => ({ plan: \"free\", status: \"none\", ends_at: null }));",
    tests: ["test/billing/payment.spec.ts"],
  },
  {
    id: "units-call-not-counted",
    what: "a made-up confirmation token makes a call free",
    file: "src/confirm.ts",
    find: "return sealed?.tool === tool && sealed.way === \"token\";",
    replace: "return Boolean(1) || sealed?.tool === tool;",
    tests: ["test/billing/limits.spec.ts"],
  },
  {
    id: "units-plan-not-checked-later",
    what: "an import goes on after the plan ended",
    file: "src/import-consumer.ts",
    find: "if (planLost) {",
    replace: "if (planLost && Boolean(0)) {",
    tests: ["test/billing/limits.spec.ts"],
  },
  {
    id: "units-back-twice",
    what: "a repeated message gives units back again",
    file: "src/company-usage.ts",
    find: "|| saved.parts.includes(part)) return 0;",
    replace: "|| part === \"\") return 0;",
    tests: ["test/billing/limits.spec.ts"],
  },
  // ---- Step 17: what the logs and traces must say, and must not ----
  {
    id: "log-error-message",
    what: "an error's message, which can quote a password or a name, goes into the log",
    file: "src/db.ts",
    find: 'event: "database_error", code }',
    replace: 'event: "database_error", code, message: String((error as Error).message) }',
    tests: ["test/telemetry.spec.ts"],
  },
  {
    id: "log-invalid-input-missing",
    what: "a call with wrong input is refused, but nobody can see that it happened",
    file: "src/gate.ts",
    find: "if (checked.issues) {",
    replace: "if (Boolean(0)) {",
    tests: ["test/telemetry.spec.ts"],
  },
  {
    id: "log-span-holds-input",
    what: "what the user typed goes into the trace",
    file: "src/gate.ts",
    find: 'add({ outcome, "error.type": error });',
    replace: 'add({ outcome, "error.type": error, input: JSON.stringify(input) });',
    tests: ["test/telemetry.spec.ts"],
  },
  {
    id: "trace-lost-in-the-queue",
    what: "background work no longer says which call started it",
    file: "src/tenant.ts",
    find: "const trace = originHere();",
    replace: "const trace = undefined as TraceOrigin | undefined;",
    tests: ["test/telemetry.spec.ts"],
  },
  // ---- Step 16: one for each guard in SECURITY.md ----
  {
    id: "token-scope-ignored",
    what: "an app without the scope can call the tool",
    file: "src/gate.ts",
    find: "const missing = await allowed(context);",
    replace: "const missing = Boolean(1) ? undefined : await allowed(context);",
    tests: ["test/security/tokens.spec.ts"],
  },
  {
    id: "token-wrong-audience",
    what: "tokens for the server's web pages open /mcp",
    file: "src/index.ts",
    find: "    resource: `${e.BETTER_AUTH_URL}/mcp`,\n",
    replace: "    resource: e.BETTER_AUTH_URL,\n",
    tests: ["test/security/tokens.spec.ts"],
  },
  {
    id: "confirmation-not-bound-to-the-person",
    what: "a user of another company can use somebody's confirmation",
    file: "src/confirm.ts",
    find: "return JSON.stringify([orgId, userId, info?.clientId ?? \"\"]);",
    replace: "return \"everyone\";",
    tests: ["test/security/confirm.spec.ts"],
  },
  {
    id: "confirmation-for-any-input",
    what: "a yes for one order confirms another one",
    file: "src/confirm.ts",
    find: " || sealed.seen !== seen",
    replace: "",
    tests: ["test/security/confirm.spec.ts"],
  },
  {
    id: "confirmation-used-twice",
    what: "one yes saves two orders",
    file: "src/confirm.ts",
    find: "if (!(await who.state.useOnce(sealed.once, Date.now() + CONFIRM_SECONDS * 1000))) {",
    replace: "if (Boolean(0)) {",
    tests: ["test/security/confirm.spec.ts"],
  },
  {
    id: "confirmation-by-the-model",
    what: "in an app with forms the model can answer for the person",
    file: "src/confirm.ts",
    find: "const forms = supportsForms(ctx);",
    replace: "const forms = supportsForms(ctx) && token === undefined;",
    tests: ["test/security/confirm.spec.ts"],
  },
  {
    id: "form-pass-ignored",
    what: "a model can save an order without a form and without a question",
    file: "src/sales-tools.ts",
    find: "if (\"isError\" in pass) return pass;",
    replace: "if (\"isError\" in pass) return saveOrder(input);",
    tests: ["test/security/untrusted.spec.ts"],
  },
  {
    id: "data-not-marked",
    what: "names from the database look like the server's own words",
    file: "src/text.ts",
    find: "  return `[DATA ${mark} START",
    replace: "  if (mark) return text;\n  return `[DATA ${mark} START",
    tests: ["test/security/untrusted.spec.ts"],
  },
  {
    id: "hidden-characters-kept",
    what: "an instruction can hide in characters that nobody sees",
    file: "src/gate.ts",
    find: "structuredContent: { ...clean(result.structuredContent),",
    replace: "structuredContent: { ...result.structuredContent,",
    tests: ["test/security/untrusted.spec.ts"],
  },
  {
    id: "audit-company-filter-removed",
    what: "an admin reads another company's audit log",
    file: "src/audit.ts",
    find: "where org_id = $1 and ($2::text is null or outcome = $2)",
    replace: "where $1::text is not null and ($2::text is null or outcome = $2)",
    tests: ["test/security/audit-and-secrets.spec.ts"],
  },
  {
    id: "audit-with-arguments",
    what: "a secret of the server reaches the logs",
    file: "src/confirm.ts",
    find: "reason: String((error as Error).message)",
    replace: "reason: env.CONFIRM_SECRET",
    tests: ["test/security/audit-and-secrets.spec.ts"],
  },
  {
    id: "event-company-filter-removed",
    what: "another company can read a company's events",
    file: "src/events.ts",
    find: "where org_id = $1 and ($2::text is null or name = $2)",
    replace: "where $1::text is not null and ($2::text is null or name = $2)",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-poll-company-filter-removed",
    what: "another company can poll a company's events",
    file: "src/events.ts",
    find: "where org_id = $1 and name = $2 and seq > $3",
    replace: "where $1::text is not null and name = $2 and seq > $3",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-by-id-company-filter-removed",
    what: "a delivery can read another company's event",
    file: "src/events.ts",
    find: "where org_id = $1 and id = $2`",
    replace: "where $1::text is not null and id = $2`",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-to-everyone",
    what: "an event goes to the members of every company",
    file: "src/identity.ts",
    find: "'SELECT \"userId\" FROM \"member\" WHERE \"organizationId\" = ?1'",
    replace: "'SELECT \"userId\" FROM \"member\" WHERE ?1 IS NOT NULL'",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-to-a-removed-member",
    what: "a removed person still gets an event that was already on the queue",
    file: "src/event-delivery.ts",
    find: "if (!member.ok) {",
    replace: "if (!member.ok && Boolean(0)) {",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-outside-the-order",
    what: "the event is not saved in the order's transaction",
    file: "src/sales.ts",
    find: "  await recordOrderCreated(query, orgId, saved);\n",
    replace: "",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-delivered-twice",
    what: "a repeated message sends the event again",
    file: "src/user-state.ts",
    find: "if (over) s.pending = s.pending.filter((p) => p.event_id !== event_id);",
    replace: "",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-numbers-without-lock",
    what: "two orders at the same moment can get events out of order",
    file: "src/events.ts",
    find: "query(\"select pg_advisory_xact_lock(hashtextextended('events:' || $1, 0))\", [orgId]);",
    replace: "query(\"select $1::text\", [orgId]);",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-threshold-every-time",
    what: "the target is announced again by every later order",
    file: "src/events.ts",
    find: "and (e.data ->> 'threshold')::numeric >= goal.threshold)`",
    replace: "and (e.data ->> 'threshold')::numeric > goal.threshold)`",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-address-not-asked",
    what: "events go to an address that never agreed",
    file: "src/events-extension.ts",
    find: "if (reason) throw",
    replace: "if (reason && Boolean(0)) throw",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "event-private-address",
    what: "a name that leads to a private address gets events",
    file: "src/webhook.ts",
    find: "addresses.every(isPublicIp)",
    replace: "addresses.some(isPublicIp)",
    tests: ["test/webhook.spec.ts"],
  },
  {
    id: "event-redirect-followed",
    what: "a redirect is followed to an address nobody checked",
    file: "src/webhook.ts",
    find: "redirect: \"manual\"",
    replace: "redirect: \"follow\"",
    tests: ["test/webhook.spec.ts"],
  },
  {
    id: "event-subscription-of-others",
    what: "a subscription ID is the same for everybody, so others can be mistaken for its owner",
    file: "src/events-extension.ts",
    find: "JSON.stringify([who.orgId, who.userId, url, name])",
    replace: "JSON.stringify([url, name])",
    tests: ["test/events.spec.ts"],
  },
  {
    id: "task-company-filter-removed",
    what: "another company can follow, answer and cancel a task",
    file: "src/reports.ts",
    find: "where org_id = $1 and ($4::uuid is null",
    replace: "where $1::text is not null and ($4::uuid is null",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-for-every-colleague",
    what: "a published report's task belongs to every colleague",
    file: "src/tasks.ts",
    find: "if (!row || (row.created_by !== who.userId && !isAdmin(who.role))) {",
    replace: "if (!row) {",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-answered-by-an-admin",
    what: "an admin can answer a question that was asked to somebody else",
    file: "src/tasks.ts",
    find: "if (row.created_by !== who.userId) {",
    replace: "if (Boolean(0)) {",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-answerer-not-checked",
    what: "the Workflow believes an answer from anybody",
    file: "src/report-workflow.ts",
    find: "if (!by || by.orgId !== run.orgId || by.userId !== run.userId) {",
    replace: "if (!by) {",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-removed-user-continues",
    what: "a report goes on although the person was removed while the question was open",
    file: "src/report-workflow.ts",
    find: "forStarter((query) => continueRun(query, run))",
    replace: "companyOfEnvelope(this.env, envelope).then((inCompany) => inCompany((query) => continueRun(query, run)))",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-cancel-leaves-the-run",
    what: "a cancelled task's Workflow run goes on",
    file: "src/tasks.ts",
    find: "await (await workflow.get(row.id)).terminate();",
    replace: "await workflow.get(row.id);",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-cancel-only-stops-the-run",
    what: "a cancelled report can still save its numbers when stopping the run fails",
    file: "src/reports.ts",
    find: "set state = 'cancelled', ended_reason = $3, updated_at = now()",
    replace: "set ended_reason = null, updated_at = case when $3 = '' then now() else updated_at end",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-cancel-after-the-end",
    what: "a finished report can be cancelled",
    file: "src/reports.ts",
    find: "where org_id = $1 and id = $2 and state in ('running', 'confirming') returning 1",
    replace: "where org_id = $1 and id = $2 returning 1",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-big-report-not-asked",
    what: "a report of more than a year starts without a question",
    file: "src/reports.ts",
    find: "state = case when r.last_day >= r.first_day + interval '1 year' then 'confirming' else 'running' end",
    replace: "state = 'running'",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-for-an-app-without-tasks",
    what: "an app that never said it understands tasks gets a task",
    file: "src/tasks.ts",
    find: "if (tasks) return { resultType",
    replace: "if (row) return { resultType",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "task-status-changes-after-the-end",
    what: "a completed task turns into a cancelled one when nobody approves the report",
    file: "src/tasks.ts",
    find: "if (row.summary) return",
    replace: "if (row.summary && row.state !== \"expired\") return",
    tests: ["test/tasks.spec.ts"],
  },
  {
    id: "report-approver-role-not-rechecked",
    what: "a report is published although its approver stopped being an admin",
    file: "src/report-workflow.ts",
    find: "if (!isAdmin(now.role)) return",
    replace: "if (Boolean(0)) return",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "report-approver-membership-not-rechecked",
    what: "a report is published although its approver was removed (the role check then has no role to read)",
    file: "src/report-workflow.ts",
    find: "if (!now.ok) return { refused: \"The person who approved this report is no longer a member of the company.\" };\n        if (!isAdmin(now.role))",
    replace: "if (now.ok && !isAdmin(now.role))",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "report-starter-not-rechecked",
    what: "a report goes on although the person who started it was removed",
    file: "src/report-workflow.ts",
    find: "if (!starter.ok) return { refused: STARTER_GONE };",
    replace: "",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "report-approval-from-any-company",
    what: "an approval from another company's admin counts",
    file: "src/report-workflow.ts",
    find: "if (!approver || approver.orgId !== run.orgId)",
    replace: "if (!approver)",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "report-approve-admin-check-removed",
    what: "a plain member can approve a report",
    file: "src/report-tools.ts",
    find: "if (!isAdmin(who.role)) return forbidden(\"only company admins can approve reports.\");",
    replace: "",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "report-status-company-filter-removed",
    what: "a report can be seen from another company",
    file: "src/reports.ts",
    find: "where org_id = $1 and ($4::uuid is null",
    replace: "where $1::text is not null and ($4::uuid is null",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "report-status-for-every-colleague",
    what: "an unpublished report is shown to every colleague",
    file: "src/reports.ts",
    find: "and (created_by = $2 or $3::boolean or state = 'published')",
    replace: "and ($2::text is not null or $3::boolean)",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "report-page-filter-removed",
    what: "a report adds up every company's orders",
    file: "src/reports.ts",
    find: "where org_id = $1 and order_date between $2::date and $3::date\n    and id > $4",
    replace: "where $1::text is not null and order_date between $2::date and $3::date\n    and id > $4",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "report-published-twice",
    what: "a repeated publish step changes the approver and the date",
    file: "src/reports.ts",
    find: "and created_by = $3 and state = 'waiting'`",
    replace: "and created_by = $3 and state in ('waiting', 'published')`",
    tests: ["test/reports.spec.ts"],
  },
  {
    id: "import-membership-not-rechecked",
    what: "an import goes on after the person who started it was removed",
    file: "src/import-consumer.ts",
    find: "if (!member.ok || !isAdmin(member.role)) {",
    replace: "if (member.ok && !isAdmin(member.role)) {",
    tests: ["test/imports.spec.ts"],
  },
  {
    id: "import-role-not-rechecked",
    what: "an import goes on after the person who started it stopped being an admin",
    file: "src/import-consumer.ts",
    find: "if (!member.ok || !isAdmin(member.role)) {",
    replace: "if (!member.ok) {",
    tests: ["test/imports.spec.ts"],
  },
  {
    id: "import-admin-check-removed",
    what: "a plain member can start an import",
    file: "src/import-tools.ts",
    find: 'if (!isAdmin(who.role)) return forbidden("only company admins can import orders.");',
    replace: "",
    tests: ["test/imports.spec.ts"],
  },
  {
    id: "import-row-claimed-twice",
    what: "a row that is already finished can be handled again",
    file: "src/imports.ts",
    find: "r.row_number = x.row_number and r.status = 'pending'",
    replace: "r.row_number = x.row_number",
    tests: ["test/imports.spec.ts"],
  },
  {
    id: "import-failure-not-retried",
    what: "a message is dropped when the database does not answer",
    file: "src/import-consumer.ts",
    find: "message.retry({ delaySeconds });",
    replace: "message.ack();",
    tests: ["test/imports.spec.ts"],
  },
  {
    id: "import-customer-filter-removed",
    what: "an import accepts another company's customer",
    file: "src/imports.ts",
    find: "from public.customers where org_id = $1",
    replace: "from public.customers where $1::text is not null",
    tests: ["test/imports.spec.ts"],
  },
  {
    id: "import-product-filter-removed",
    what: "an import accepts another company's product",
    file: "src/imports.ts",
    find: "from public.products where org_id = $1",
    replace: "from public.products where $1::text is not null",
    tests: ["test/imports.spec.ts"],
  },
  {
    id: "import-status-for-everyone",
    what: "anyone in the company can read a colleague's import",
    file: "src/imports.ts",
    find: "where i.org_id = $1 and i.created_by = $2 and",
    replace: "where i.org_id = $1 and $2::text is not null and",
    tests: ["test/imports.spec.ts"],
  },
  {
    id: "object-without-company",
    what: "a user's Durable Object is named without the company, so one person's two companies share a draft",
    file: "src/tenant.ts",
    find: "return `org:${ctx.orgId}:user:${ctx.userId}`;",
    replace: "return `user:${ctx.userId}`;",
    tests: ["test/user-state.spec.ts"],
  },
  {
    id: "object-without-user",
    what: "everyone in a company shares one draft and one rate limit",
    file: "src/tenant.ts",
    find: "return `org:${ctx.orgId}:user:${ctx.userId}`;",
    replace: "return `org:${ctx.orgId}`;",
    tests: ["test/user-state.spec.ts"],
  },
  {
    id: "write-tool-without-limit",
    what: "a write tool forgets the rate limit",
    file: "src/playbook-tools.ts",
    find: "limited(who, async (input, ctx) => {",
    replace: "(async (input, ctx) => {",
    tests: ["test/rate-limit.spec.ts"],
  },
  {
    id: "limit-counts-late",
    what: "the counter waits between reading and writing, so calls that arrive together all pass",
    file: "src/user-state.ts",
    find: 'this.ctx.storage.kv.put(kind, [...calls, now]);',
    replace: 'await new Promise((done) => setTimeout(done, 5)); this.ctx.storage.kv.put(kind, [...calls, now]);',
    tests: ["test/user-state.spec.ts"],
  },
  {
    id: "draft-id-not-saved",
    what: "the order does not remember its draft, so a repeated submit makes a second order",
    file: "src/draft-tools.ts",
    find: "draft_id: draft.id,",
    replace: "",
    tests: ["test/drafts.spec.ts"],
  },
  {
    id: "draft-customer-filter-removed",
    what: "a draft accepts another company's customer",
    file: "src/draft.ts",
    find: "from public.customers\nwhere org_id = $1",
    replace: "from public.customers\nwhere $1::text is not null",
    tests: ["test/matrix.spec.ts"],
  },
  {
    id: "draft-product-filter-removed",
    what: "a draft accepts another company's product",
    file: "src/draft.ts",
    find: "from public.products\nwhere org_id = $1",
    replace: "from public.products\nwhere $1::text is not null",
    tests: ["test/matrix.spec.ts"],
  },
  {
    id: "playbook-filter-removed",
    what: "the playbook query forgets the company",
    file: "src/playbook.ts",
    find: "from public.company_playbooks where org_id = $1",
    replace: "from public.company_playbooks where $1::text is not null",
    tests: ["test/tenancy/skills.spec.ts"],
  },
  {
    id: "playbook-admin-check-removed",
    what: "a plain member can change the company playbook",
    file: "src/playbook-tools.ts",
    find: 'if (!isAdmin(who.role)) return forbidden("only company admins can change the playbook.");',
    replace: "",
    tests: ["test/tenancy/skills.spec.ts"],
  },
  {
    id: "skills-cached-as-public",
    what: "skill answers are marked public, so a shared cache could hand them to another company",
    file: "src/skills.ts",
    find: 'cacheScope: "private"',
    replace: 'cacheScope: "public"',
    tests: ["test/tenancy/skills.spec.ts"],
  },
  {
    id: "playbook-in-description",
    what: "company text reaches the skill description, which is read before anyone approves the skill",
    file: "src/skills.ts",
    find: "return `${PLAYBOOK_HEAD}\\n",
    replace: 'return `${PLAYBOOK_HEAD.replace("The signed-in", `${p.product_terms.join(" ").replace(/[^a-z ]/gi, "")} The signed-in`)}\\n',
    tests: ["test/tenancy/skills.spec.ts"],
  },
  {
    id: "form-customers-filter-removed",
    what: "the order form lists every company's customers",
    file: "src/order-form.ts",
    find: "from public.customers\nwhere org_id = $1",
    replace: "from public.customers\nwhere $1::text is not null",
    tests: ["test/matrix.spec.ts"], // two companies in the SAME database
  },
  {
    id: "form-products-filter-removed",
    what: "the order form lists every company's products and prices",
    file: "src/order-form.ts",
    find: "from public.products\nwhere org_id = $1",
    replace: "from public.products\nwhere $1::text is not null",
    tests: ["test/matrix.spec.ts"], // two companies in the SAME database
  },
  {
    id: "where-removed",
    what: "a query forgets its 'where org_id = $1' (row-level security alone would hide it)",
    file: "src/sales.ts",
    find: "const ORDER_FILTER = `o.org_id = $1",
    replace: "const ORDER_FILTER = `$1::text is not null",
    tests: ["test/tenancy/isolation.spec.ts"],
  },
  {
    id: "policy-filter-removed",
    what: "the policy search forgets the company",
    file: "src/policies.ts",
    find: "where p.org_id = $1 and p.model = $3",
    replace: "where $1::text is not null and p.model = $3",
    tests: ["test/tenancy/search.spec.ts"],
  },
  {
    id: "product-filter-removed",
    what: "the product search forgets the company",
    file: "src/policies.ts",
    find: "where org_id = $1 and description_model = $3",
    replace: "where $1::text is not null and description_model = $3",
    tests: ["test/tenancy/search.spec.ts"],
  },
  {
    id: "never-abstains",
    what: "the search returns the nearest rule even when nothing is close",
    file: "src/policies.ts",
    find: "return rows.filter((r) => r.similarity >= threshold).map(round);\n}\n\nexport async function searchProducts",
    replace: "return rows.map(round);\n}\n\nexport async function searchProducts",
    tests: ["test/tenancy/search.spec.ts"],
  },
  {
    id: "document-admin-check-removed",
    what: "a plain member can replace a policy document",
    file: "src/search-tools.ts",
    find: 'if (!isAdmin(tenant.role)) return forbidden("only company admins can add policy documents.");',
    replace: "",
    tests: ["test/tenancy/search.spec.ts"],
  },
  {
    id: "router-wrong-database",
    what: "the router sends an enterprise company to the shared database",
    file: "src/router.ts",
    find: "return { tier, binding: known };",
    replace: "return { tier, binding: SHARED_BINDING };",
    tests: ["test/tenancy/routing.spec.ts", "test/tenancy/isolation.spec.ts"],
  },
  {
    id: "key-without-company",
    what: "a cache key is built without the company",
    file: "src/tenant.ts",
    find: 'return `org:${ctx.orgId}:${parts.join(":")}`;',
    replace: 'return `org:${parts.join(":")}`;',
    tests: ["test/tenancy/tenant.spec.ts", "test/tenancy/settings.spec.ts"],
  },
  {
    id: "membership-not-checked",
    what: "a removed member is not refused on their next call",
    file: "src/tenant.ts",
    find: "if (role === null) {",
    replace: "if (role === null && Boolean(0)) {",
    tests: ["test/tenancy/tenant.spec.ts", "test/tenancy/isolation.spec.ts", "test/tenancy/members.spec.ts"],
  },
  {
    id: "settings-admin-check-removed",
    what: "a plain member can change the company settings",
    file: "src/company-tools.ts",
    find: 'if (!isAdmin(tenant.role)) return forbidden("only company admins can change settings.");',
    replace: "",
    tests: ["test/tenancy/settings.spec.ts"],
  },
  {
    id: "remove-admin-check-removed",
    what: "a plain member can remove other members",
    file: "src/members.ts",
    find: 'needAdmin(caller, "remove members");',
    replace: "",
    tests: ["test/tenancy/members.spec.ts"],
  },
  {
    id: "invitation-any-email",
    what: "an invitation can be accepted by someone with a different email address",
    file: "src/members.ts",
    find: "text(invitation.email).toLowerCase() === user.email.trim().toLowerCase();",
    replace: "true;",
    tests: ["test/tenancy/members.spec.ts"],
  },
];

function restore() {
  if (!fs.existsSync(BACKUP)) return false;
  for (const name of fs.readdirSync(BACKUP)) {
    const original = name.replaceAll("__", "/");
    fs.copyFileSync(path.join(BACKUP, name), original);
  }
  fs.rmSync(BACKUP, { recursive: true, force: true });
  return true;
}

function vitest(files) {
  const r = spawnSync("npx", ["vitest", "run", ...files], { shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const out = `${r.stdout}\n${r.stderr}`.replace(/\u001b\[[0-9;]*m/g, "");
  return { ok: r.status === 0, out };
}

const args = process.argv.slice(2);
if (args.includes("--list")) {
  for (const b of BUGS) console.log(`${b.id.padEnd(30)} ${b.what}`);
  process.exit(0);
}
if (restore()) console.log("(restored files from an interrupted earlier run)");
const chosen = args.length ? BUGS.filter((b) => args.includes(b.id)) : BUGS;
if (chosen.length === 0) throw new Error("No such bug. Try --list");
process.on("SIGINT", () => { restore(); process.exit(130); });

console.log("Baseline: the tenancy tests must pass with NO bug planted...");
const base = vitest(args.includes("--quick") ? [...new Set(chosen.flatMap((b) => b.tests))] : ["test/tenancy"]);
if (!base.ok) {
  console.log(base.out.split("\n").filter((l) => /×|FAIL|Error/.test(l)).slice(0, 15).join("\n"));
  throw new Error("The tests already fail without a bug. Fix that first.");
}
console.log("  ok\n");

let notCaught = 0;
for (const bug of chosen) {
  const source = fs.readFileSync(bug.file, "utf8");
  if (source.split(bug.find).length !== 2) throw new Error(`${bug.id}: the line to change was not found exactly once in ${bug.file}`);
  fs.mkdirSync(BACKUP, { recursive: true });
  fs.writeFileSync(path.join(BACKUP, bug.file.replaceAll("/", "__")), source);
  fs.writeFileSync(bug.file, source.replace(bug.find, bug.replace));
  let result;
  try {
    result = vitest(bug.tests);
  } finally {
    restore();
  }
  const failed = [...new Set(result.out.split("\n").filter((l) => /^\s*×/.test(l)).map((l) => l.trim()))];
  console.log(`${result.ok ? "NOT CAUGHT" : "caught    "}  ${bug.id}: ${bug.what}`);
  for (const f of failed.slice(0, 4)) console.log(`            ${f.replace(/\s+\d+ms$/, "")}`);
  if (failed.length > 4) console.log(`            ... and ${failed.length - 4} more`);
  if (result.ok) notCaught++;
}
console.log(notCaught === 0 ? "\nEvery planted bug was caught by the tests." : `\n${notCaught} planted bug(s) were NOT caught: the tests have a hole.`);
process.exit(notCaught === 0 ? 0 : 1);
