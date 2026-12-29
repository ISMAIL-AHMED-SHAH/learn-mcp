// The company playbook: how this company reorders, as plain data in Neon.
// It is read from the database every time and never cached. The skill's digests are made from
// these values, so a stale copy would make a client's check of the skill fail.
import { z } from "zod";
import { confirmationToken } from "./confirm";
import type { Query } from "./db";
import type { TenantContext } from "./tenant";
import { plainText } from "./text";

export const MAX_LINES = 10;
export const MAX_LINE_CHARS = 200;

// This text ends up in front of a model, and an admin must be able to see everything that is saved.
const line = plainText(1, MAX_LINE_CHARS);
const lines = z.array(line).max(MAX_LINES);

export const playbookShape = z.object({
  monthly_spending_target: z.number().nullable(),
  cover_days: z.number().nullable(),
  reorder_rules: z.array(z.string()),
  sign_off_steps: z.array(z.string()),
});
export type Playbook = z.infer<typeof playbookShape>;

export const EMPTY_PLAYBOOK: Playbook = {
  monthly_spending_target: null, cover_days: null, reorder_rules: [], sign_off_steps: [],
};

export const playbookPatch = z
  .strictObject({
    monthly_spending_target: z.number().min(0).max(1_000_000_000).nullable().optional().describe("The most the company wants to spend on stock in a month, in its currency; null removes it"),
    cover_days: z.number().int().min(1).max(365).nullable().optional().describe("For how many days an order should last; null removes it"),
    reorder_rules: lines.optional().describe("How this company reorders, one short line each. Replaces the whole list; [] empties it"),
    sign_off_steps: lines.optional().describe("Who approves what, in order, one short line each. Replaces the whole list; [] empties it"),
    confirmation_token: confirmationToken,
  })
  .refine((p) => Object.keys(p).some((key) => key !== "confirmation_token"), "Give at least one part of the playbook to change");
export type PlaybookPatch = z.infer<typeof playbookPatch>;

export const hasPlaybook = (p: Playbook): boolean =>
  p.monthly_spending_target !== null || p.cover_days !== null || p.reorder_rules.length > 0 || p.sign_off_steps.length > 0;

const COLUMNS = `monthly_spending_target::float8 as monthly_spending_target, cover_days, reorder_rules, sign_off_steps`;

const READ_SQL = `select ${COLUMNS} from public.company_playbooks where org_id = $1`;

// The boolean before each value says "this one was given", so null can mean "remove it".
const SAVE_SQL = `insert into public.company_playbooks as p
  (org_id, monthly_spending_target, cover_days, reorder_rules, sign_off_steps, updated_by)
values ($1, $3::numeric, $5::int, coalesce($7::text[], '{}'), coalesce($9::text[], '{}'), $10)
on conflict (org_id) do update set
  monthly_spending_target = case when $2::boolean then $3::numeric else p.monthly_spending_target end,
  cover_days = case when $4::boolean then $5::int else p.cover_days end,
  reorder_rules = case when $6::boolean then $7::text[] else p.reorder_rules end,
  sign_off_steps = case when $8::boolean then $9::text[] else p.sign_off_steps end,
  updated_at = now(), updated_by = $10
returning ${COLUMNS}`;

export async function readPlaybook(ctx: TenantContext): Promise<Playbook> {
  return ctx.inCompany((query) => playbookOf(query, ctx.orgId));
}

async function playbookOf(query: Query, orgId: string): Promise<Playbook> {
  const [row] = await query(READ_SQL, [orgId]);
  return row ? playbookShape.parse(row) : EMPTY_PLAYBOOK;
}

export async function savePlaybook(ctx: TenantContext, patch: PlaybookPatch): Promise<Playbook> {
  const given = <T>(value: T | undefined): [boolean, T | null] => [value !== undefined, value ?? null];
  const [row] = await ctx.inCompany((query) =>
    query(SAVE_SQL, [
      ctx.orgId,
      ...given(patch.monthly_spending_target),
      ...given(patch.cover_days),
      ...given(patch.reorder_rules),
      ...given(patch.sign_off_steps),
      ctx.userId,
    ]),
  );
  return playbookShape.parse(row);
}
