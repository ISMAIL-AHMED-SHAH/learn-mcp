// The three plans, and what each kind of work costs. Prices and limits are explained in plan.md, section 2.
// scripts/stripe-setup.mjs reads this file too, so a price is never typed twice. No imports, for that reason.
export const PLAN_NAMES = ["free", "pro", "team"] as const; // from the smallest to the biggest
export type PlanName = (typeof PLAN_NAMES)[number];
export type PaidPlan = Exclude<PlanName, "free">;
export const PAID_PLANS = ["pro", "team"] as const satisfies readonly PaidPlan[];

export const PLANS: Record<PlanName, { title: string; usd_per_month: number; units: number }> = {
  free: { title: "Free", usd_per_month: 0, units: 100 },
  pro: { title: "Pro", usd_per_month: 29, units: 3000 },
  team: { title: "Team", usd_per_month: 99, units: 15000 },
};
// The name of a plan's price in Stripe. With it, no price ID has to be copied into the configuration.
export const priceKey = (plan: PaidPlan) => `stockroom_${plan}_monthly_usd`;

export const isPlanName = (value: unknown): value is PlanName => PLAN_NAMES.includes(value as PlanName);
export const isLower = (plan: PlanName, than: PlanName) => PLAN_NAMES.indexOf(plan) < PLAN_NAMES.indexOf(than);

// ---- Units -----------------------------------------------------------------------------------
export const ROWS_PER_UNIT = 10;
export const UNITS_PER_REPORT_YEAR = 25;
export const ASK_FROM_SHARE = 0.2; // an action that takes this much of the month's limit asks the person first

export const unitsForImport = (rows: number) => Math.max(1, Math.ceil(rows / ROWS_PER_UNIT));

// For rows that the server could not save after all.
export const unitsBack = (rows: number) => Math.floor(rows / ROWS_PER_UNIT);

// Each year that has begun counts. "2024-02-29" plus a year is a day no calendar has, but it still sorts correctly.
export function unitsForReport(period: { first_day: string; last_day: string }): number {
  const { first_day, last_day } = period;
  let years = 1;
  while (`${Number(first_day.slice(0, 4)) + years}${first_day.slice(4)}` <= last_day) years++;
  return years * UNITS_PER_REPORT_YEAR;
}
export const isCostly = (units: number, plan: PlanName) => units >= PLANS[plan].units * ASK_FROM_SHARE;
