// The audit log: who called which tool, when, and how it ended. Never what they sent or got back: arguments
// can hold customers' names and emails, so not even their size is kept. "error" is a short type, such as
// invalid_input or database_57014, and never an error's message.
//
// It is written twice. The line in Workers Logs is there even when Neon is away. The row in Neon stays longer
// than logs do, belongs to the company like all its rows, and can be read with list_audit_log. The connector
// role may add rows and read them, but not change or delete one (migration 0016).
import type { Outcome } from "./results";
import type { TenantContext } from "./tenant";

export type AuditRow = { at: string; user_id: string; action: string; outcome: Outcome; duration_ms: number; request_id: string };

export async function audit(who: TenantContext, action: string, outcome: Outcome, startedAt: number, error?: string): Promise<void> {
  const ms = Date.now() - startedAt;
  console.log(JSON.stringify({ org: who.orgId, event: "tool_call", user: who.userId, action, outcome, error, ms, requestId: who.requestId }));
  // A call over the limit gets no row: a flood of refused calls must not become a flood of writes.
  if (outcome === "limited") return;
  try {
    await who.inCompany((query) =>
      query("insert into public.audit_log (org_id, user_id, action, outcome, duration_ms, request_id) values ($1, $2, $3, $4, $5, $6)", [
        who.orgId, who.userId, action, outcome, ms, who.requestId,
      ]),
    );
  } catch {
    // The work is already done, so the user still gets the answer. The line above is then the only record.
    console.error(JSON.stringify({ org: who.orgId, event: "audit_not_saved", action, requestId: who.requestId }));
  }
}

const RECENT_SQL = `select to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, user_id, action, outcome, duration_ms, request_id::text as request_id
from public.audit_log
where org_id = $1 and ($2::text is null or outcome = $2)
order by audit_log.at desc, id desc limit $3`;

export async function recentCalls(who: TenantContext, outcome: Outcome | undefined, limit: number): Promise<AuditRow[]> {
  return (await who.inCompany((query) => query(RECENT_SQL, [who.orgId, outcome ?? null, limit]))) as AuditRow[];
}
