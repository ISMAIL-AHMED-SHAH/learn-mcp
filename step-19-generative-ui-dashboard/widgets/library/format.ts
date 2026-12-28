// Numbers and dates, written the same way on every screen, in the reader's own language.
import type { SalesSummary } from "../../src/shapes";

export type Line = SalesSummary["rows"][number];
export const MEASURES = ["revenue", "orders", "units"] as const;
export type Measure = (typeof MEASURES)[number];
export const MEASURE_NAMES: Record<Measure, string> = { revenue: "Revenue", orders: "Orders", units: "Units" };

export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`; // a code this browser does not know
  }
}
export const whole = (n: number) => new Intl.NumberFormat().format(n);
export const compact = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact" }).format(n);
export const show = (measure: Measure, n: number, currency: string) => (measure === "revenue" ? money(n, currency) : whole(n));

// "2026-11" as Nov, or as November 2026.
export const monthName = (label: string, style: "short" | "long") =>
  new Intl.DateTimeFormat(undefined, { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${label}-01T00:00:00Z`));
export const dayName = (day: string) =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
