// The background half of an import. Cloudflare calls queue() in src/index.ts with a few messages, and
// each message is finished on its own: ack() = done with it, retry() = bring it back later. One bad
// message never makes the others run again.
//
// What is retried and what is not:
//   retry      the database or the sign-in database did not answer. Later it may.
//   no retry   a bad row (written down as failed), a person who lost the right (the import is refused),
//              a message that is damaged or does not fit its import. Trying again changes nothing.
import { checkRow } from "./csv";
import type { DbEnv } from "./db";
import { queueKind } from "./environments";
import { announce } from "./event-delivery";
import { isAdmin } from "./identity";
import { importBody } from "./import-messages";
import { failRows, refuseImport, saveRows } from "./imports";
import { unitsBack } from "./plans";
import { companyOfEnvelope, companyUsageOf, parseEnvelope, recheckEnvelope, workOfEnvelope } from "./tenant";
import { errorType, inBackgroundSpan } from "./trace";

type ConsumerEnv = DbEnv & { AUTH_DB: D1Database; EVENTS: Queue; COMPANY_USAGE: DurableObjectNamespace };

const MAX_WAIT_SECONDS = 3600;
export const retryDelay = (attempts: number) => Math.min(MAX_WAIT_SECONDS, 10 * 2 ** (attempts - 1));

function read(body: unknown) {
  const parsed = importBody.safeParse(body);
  const envelope = parsed.success ? parseEnvelope(parsed.data.tenant) : null;
  return parsed.success && envelope ? { ...parsed.data, envelope } : null;
}
type Incoming = NonNullable<ReturnType<typeof read>>;

async function importRows(message: Incoming, env: ConsumerEnv): Promise<Record<string, unknown>> {
  const { envelope } = message;
  const from = { importId: message.import_id, userId: envelope.userId };
  const { inCompany, planLost } = await workOfEnvelope(env, envelope);
  // The rights are read NOW, for every message. The person may have been removed or demoted since the
  // import started, or since the last message.
  const member = await recheckEnvelope(env.AUTH_DB, envelope);
  if (!member.ok || !isAdmin(member.role)) {
    const reason = member.ok
      ? "The person who started this import is no longer an admin of the company."
      : "The person who started this import is no longer a member of the company.";
    await inCompany((query) => refuseImport(query, envelope.orgId, from, reason));
    return { outcome: "refused" };
  }
  // So is the plan. A company that cancelled does not get the rest of a big import.
  if (planLost) {
    await inCompany((query) => refuseImport(query, envelope.orgId, from, planLost));
    return { outcome: "refused" };
  }
  const checked = message.rows.map((row) => checkRow(message.columns, row));
  const result = await inCompany((query) => saveRows(query, envelope.orgId, from, checked));
  // These rows may have taken the month over its target (src/events.ts).
  if (result.outcome === "saved" && result.done > 0) await announce(env.EVENTS, envelope);
  return result;
}

// These rows ran out of retries. Writing that down is what lets the import finish. Nothing is imported
// here, so this needs no right to import, only that the import is the company's own.
async function giveUp(message: Incoming, env: ConsumerEnv): Promise<Record<string, unknown>> {
  const { orgId } = message.envelope;
  const inCompany = await companyOfEnvelope(env, message.envelope);
  const reason = "The server could not save this row, even after several tries. Import this row again.";
  const failed = await inCompany((query) =>
    failRows(query, orgId, message.import_id, message.rows.map((r) => r.row), "gave_up", reason),
  );
  // The server failed here, not the user. A repeated message gives nothing back a second time.
  if (failed > 0) await companyUsageOf(env, { orgId }).giveBackJob(message.import_id, `rows from ${message.rows[0].row}`, unitsBack(message.rows.length));
  return { outcome: "gave_up", failed };
}

const HANDLERS: Partial<Record<string, typeof importRows>> = { imports: importRows, "imports-dlq": giveUp };

export async function consumeQueue(batch: MessageBatch, env: ConsumerEnv): Promise<void> {
  const handle = HANDLERS[queueKind(batch.queue) ?? ""];
  if (!handle) throw new Error("Messages from an unknown queue"); // keeps them, instead of losing them
  for (const message of batch.messages) {
    const incoming = read(message.body);
    if (!incoming) {
      console.error(JSON.stringify({ event: "import_message", outcome: "unreadable", messageId: message.id }));
      message.ack();
      continue;
    }
    // Starts with the company, as every log line does. Never a value from the file.
    const about = {
      org: incoming.envelope.orgId, event: "import_message", importId: incoming.import_id,
      requestId: incoming.envelope.requestId, firstRow: incoming.rows[0].row, attempt: message.attempts,
    };
    try {
      const result = await inBackgroundSpan("queue import rows", incoming.envelope, { attempt: message.attempts, rows: incoming.rows.length }, async (add) => {
        const done = await handle(incoming, env);
        add({ outcome: String(done.outcome) });
        return done;
      });
      console.log(JSON.stringify({ ...about, ...result }));
      message.ack();
    } catch (error) {
      const delaySeconds = retryDelay(message.attempts);
      console.error(JSON.stringify({ ...about, outcome: "retry", error: errorType(error), delaySeconds }));
      message.retry({ delaySeconds });
    }
  }
}
