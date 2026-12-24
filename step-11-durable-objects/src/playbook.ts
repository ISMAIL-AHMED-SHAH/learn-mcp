// The company playbook: targets, product terms and sign-off steps, as plain data in Neon.
// It is read from the database every time and never cached. The skill's digests are made from
// these values, so a stale copy would make a client's check of the skill fail.
import { z } from "zod";
import type { TenantContext } from "./tenant";

export const MAX_LINES = 10;
export const MAX_LINE_CHARS = 200;

// This text ends up in front of a model, and an admin must be able to see everything that is
// saved. So it is one line, with no control, zero-width, direction-changing or "tag" characters.
const HIDDEN = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u{E0000}-\u{E007F}]/u;
const line = z
  .string()
  .trim()
  .min(1)
  .max(MAX_LINE_CHARS)
  .refine((text) => !HIDDEN.test(text), "Use one line of plain text, without line breaks or hidden characters");
const lines = z.array(line).max(MAX_LINES);

export const playbookShape = z.object({
  monthly_revenue_target: z.number().nullable(),
  monthly_order_target: z.number().nullable(),
  product_terms: z.array(z.string()),
  sign_off_steps: z.array(z.string()),
});
export type Playbook = z.infer<typeof playbookShape>;

export const EMPTY_PLAYBOOK: Playbook = {
  monthly_revenue_target: null, monthly_order_target: null, product_terms: [], sign_off_steps: [],
};

export const playbookPatch = z
  .strictObject({
    monthly_revenue_target: z.number().min(0).max(1_000_000_000).nullable().optional().describe("Revenue goal per month, in the company's currency; null removes it"),
    monthly_order_target: z.number().int().min(0).max(1_000_000).nullable().optional().describe("Number of orders to reach per month; null removes it"),
    product_terms: lines.optional().describe("Terms for products, one short line each. Replaces the whole list; [] empties it"),
    sign_off_steps: lines.optional().describe("Who approves what, in order, one short line each. Replaces the whole list; [] empties it"),
  })
  .refine((p) => Object.keys(p).length > 0, "Give at least one part of the playbook to change");
export type PlaybookPatch = z.infer<typeof playbookPatch>;

export const hasPlaybook = (p: Playbook): boolean =>
  p.monthly_revenue_target !== null || p.monthly_order_target !== null || p.product_terms.length > 0 || p.sign_off_steps.length > 0;

const COLUMNS = `monthly_revenue_target::float8 as monthly_revenue_target, monthly_order_target, product_terms, sign_off_steps`;

const READ_SQL = `select ${COLUMNS} from public.company_playbooks where org_id = $1`;

// The boolean before each value says "this one was given", so null can mean "remove it".
const SAVE_SQL = `insert into public.company_playbooks as p
  (org_id, monthly_revenue_target, monthly_order_target, product_terms, sign_off_steps, updated_by)
values ($1, $3::numeric, $5::int, coalesce($7::text[], '{}'), coalesce($9::text[], '{}'), $10)
on conflict (org_id) do update set
  monthly_revenue_target = case when $2::boolean then $3::numeric else p.monthly_revenue_target end,
  monthly_order_target = case when $4::boolean then $5::int else p.monthly_order_target end,
  product_terms = case when $6::boolean then $7::text[] else p.product_terms end,
  sign_off_steps = case when $8::boolean then $9::text[] else p.sign_off_steps end,
  updated_at = now(), updated_by = $10
returning ${COLUMNS}`;

export async function readPlaybook(ctx: TenantContext): Promise<Playbook> {
  const [row] = await ctx.inCompany((query) => query(READ_SQL, [ctx.orgId]));
  return row ? playbookShape.parse(row) : EMPTY_PLAYBOOK;
}

export async function savePlaybook(ctx: TenantContext, patch: PlaybookPatch): Promise<Playbook> {
  const given = <T>(value: T | undefined): [boolean, T | null] => [value !== undefined, value ?? null];
  const [row] = await ctx.inCompany((query) =>
    query(SAVE_SQL, [
      ctx.orgId,
      ...given(patch.monthly_revenue_target),
      ...given(patch.monthly_order_target),
      ...given(patch.product_terms),
      ...given(patch.sign_off_steps),
      ctx.userId,
    ]),
  );
  return playbookShape.parse(row);
}
