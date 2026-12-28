// Per-company settings and limits: the same code for every company, different values.
// The source of truth is Neon (row-level security, the company's own database). Workers KV
// only caches it, under a company-scoped key, so a read is fast and a leak is impossible.
import { z } from "zod";
import { tenantKey, type TenantContext } from "./tenant";

export const settingsShape = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  fiscal_year_start_month: z.number().int().min(1).max(12),
  sales_threshold: z.number().min(0).max(1_000_000_000),
});
export type CompanySettings = z.infer<typeof settingsShape>;

export const DEFAULT_SETTINGS: CompanySettings = {
  currency: "USD",
  fiscal_year_start_month: 1,
  sales_threshold: 1000,
};

export const settingsPatch = z
  .strictObject({
    currency: z.string().trim().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code, like USD").optional(),
    fiscal_year_start_month: z.number().int().min(1).max(12).optional().describe("1 = January ... 12 = December"),
    sales_threshold: z.number().min(0).max(1_000_000_000).optional().describe("Orders above this amount count as large"),
  })
  .refine((p) => Object.keys(p).length > 0, "Give at least one setting to change");
export type SettingsPatch = z.infer<typeof settingsPatch>;

const CACHE_SECONDS = 300; // KV may serve a value up to a minute stale elsewhere: settings can bear that.

const READ_SQL = `select currency, fiscal_year_start_month::int as fiscal_year_start_month,
       sales_threshold::float8 as sales_threshold
from public.company_settings where org_id = $1`;

const SAVE_SQL = `insert into public.company_settings (org_id, currency, fiscal_year_start_month, sales_threshold, updated_by)
values ($1, coalesce($2::text, 'USD'), coalesce($3::int, 1), coalesce($4::numeric, 1000), $5)
on conflict (org_id) do update set
  currency = coalesce($2::text, company_settings.currency),
  fiscal_year_start_month = coalesce($3::int, company_settings.fiscal_year_start_month),
  sales_threshold = coalesce($4::numeric, company_settings.sales_threshold),
  updated_at = now(), updated_by = $5
returning currency, fiscal_year_start_month::int as fiscal_year_start_month,
          sales_threshold::float8 as sales_threshold`;

export async function readSettings(
  ctx: TenantContext,
  kv: KVNamespace,
): Promise<{ settings: CompanySettings; source: "cache" | "database" }> {
  const key = tenantKey(ctx, "settings");
  try {
    const cached = settingsShape.safeParse(await kv.get(key, "json"));
    if (cached.success) return { settings: cached.data, source: "cache" };
  } catch {
    // the cache is optional: fall through to the database
  }
  const [row] = await ctx.inCompany((query) => query(READ_SQL, [ctx.orgId]));
  const settings = row ? settingsShape.parse(row) : DEFAULT_SETTINGS;
  await kv.put(key, JSON.stringify(settings), { expirationTtl: CACHE_SECONDS }).catch(() => {});
  return { settings, source: "database" };
}

export async function saveSettings(
  ctx: TenantContext,
  kv: KVNamespace,
  patch: SettingsPatch,
): Promise<CompanySettings> {
  const [row] = await ctx.inCompany((query) =>
    query(SAVE_SQL, [ctx.orgId, patch.currency ?? null, patch.fiscal_year_start_month ?? null, patch.sales_threshold ?? null, ctx.userId]),
  );
  // The transaction has committed. Clear the cache so the next read loads the new values.
  await kv.delete(tenantKey(ctx, "settings")).catch(() => {});
  return settingsShape.parse(row);
}
