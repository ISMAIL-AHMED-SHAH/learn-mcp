// What travels on the queue. The producer and both consumers use this one file.
import { z } from "zod";
import { COLUMNS, MAX_CELL, type Column, type RawRow } from "./csv";
import type { TenantEnvelope } from "./tenant";

export const ROWS_PER_MESSAGE = 50;

// The company and user are in the tenant envelope, which the server fills in from the verified token.
// Nothing in the file can set them: "company" is not even an allowed column.
export type ImportMessage = { tenant: TenantEnvelope; import_id: string; columns: Column[]; rows: RawRow[] };

// The tenant part is checked by parseEnvelope in src/tenant.ts.
export const importBody = z.object({
  tenant: z.unknown(),
  import_id: z.uuid(),
  columns: z.array(z.enum(COLUMNS)).min(1).max(COLUMNS.length),
  rows: z
    .array(z.object({ row: z.number().int().min(2), cells: z.array(z.string().max(MAX_CELL + 1)).max(COLUMNS.length + 1) }))
    .min(1)
    .max(ROWS_PER_MESSAGE),
});

export function toMessages(tenant: TenantEnvelope, importId: string, columns: Column[], rows: RawRow[]): ImportMessage[] {
  const messages: ImportMessage[] = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_MESSAGE) {
    messages.push({ tenant, import_id: importId, columns, rows: rows.slice(i, i + ROWS_PER_MESSAGE) });
  }
  return messages;
}

// One sendBatch takes at most 100 messages and 256 KB in total. The space left over is for Cloudflare's
// own data about each message.
const MAX_SEND_BYTES = 200_000;

export function sendGroups(messages: ImportMessage[]): ImportMessage[][] {
  const groups: ImportMessage[][] = [];
  let bytes = Infinity;
  for (const message of messages) {
    const size = new TextEncoder().encode(JSON.stringify(message)).length;
    if (bytes + size > MAX_SEND_BYTES || groups[groups.length - 1].length === 100) {
      groups.push([]);
      bytes = 0;
    }
    groups[groups.length - 1].push(message);
    bytes += size;
  }
  return groups;
}
