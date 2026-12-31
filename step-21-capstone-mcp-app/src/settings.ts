// Per-company settings: the same code for every company, different values. One small row in Neon, read in the same
// transaction as the work that needs it, so a new approval limit counts from the very next order.
import { z } from "zod";
import { confirmationToken } from "./confirm";
import type { Query } from "./db";

const knownZone = (zone: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: zone }));
  } catch {
    return false;
  }
};

export const settingsShape = z.object({
  currency: z.string(),
  approval_limit: z.number(),
  time_zone: z.string(),
});
export type CompanySettings = z.infer<typeof settingsShape>;
export const DEFAULT_SETTINGS: CompanySettings = { currency: "USD", approval_limit: 500, time_zone: "UTC" };

export const settingsPatch = z
  .strictObject({
    currency: z.string().trim().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code, like USD").optional(),
    approval_limit: z.number().min(0).max(1_000_000_000).optional().describe("A purchase order ABOVE this total waits for a manager. 0 means every order waits"),
    time_zone: z.string().max(60).regex(/^[A-Za-z]+(\/[A-Za-z0-9_+-]+)*$/).refine(knownZone, "Use a name like Asia/Karachi").optional().describe("For example Asia/Karachi. It decides which day it is"),
    confirmation_token: confirmationToken,
  })
  .refine((p) => Object.keys(p).some((key) => key !== "confirmation_token"), "Give at least one setting to change");
export type SettingsPatch = z.infer<typeof settingsPatch>;

const COLUMNS = "currency, approval_limit::float8 as approval_limit, time_zone";

export async function settingsOf(query: Query, orgId: string): Promise<CompanySettings> {
  const [row] = await query(`select ${COLUMNS} from public.company_settings where org_id = $1`, [orgId]);
  return row ? settingsShape.parse(row) : DEFAULT_SETTINGS;
}

export async function saveSettings(query: Query, orgId: string, userId: string, patch: Partial<CompanySettings>): Promise<CompanySettings> {
  const next = { ...(await settingsOf(query, orgId)), ...patch };
  const [row] = await query(
    `insert into public.company_settings (org_id, currency, approval_limit, time_zone, updated_by) values ($1, $2, $3, $4, $5)
     on conflict (org_id) do update set currency = $2, approval_limit = $3, time_zone = $4, updated_at = now(), updated_by = $5
     returning ${COLUMNS}`,
    [orgId, next.currency, next.approval_limit, next.time_zone, userId],
  );
  return settingsShape.parse(row);
}

// The day it is now where the company works. Postgres knows the rules of every time zone.
export async function todayIn(query: Query, zone: string): Promise<string> {
  const [row] = await query("select to_char(now() at time zone $1, 'YYYY-MM-DD') as today", [zone]);
  return String(row.today);
}
