// Which days are "last quarter"? The server decides it, not the model: the company's fiscal year counts, and the same
// words must always give the same days. No clock and no database here, so test/periods.spec.ts can test every edge.
// A day is text, YYYY-MM-DD. "Today" is the date in UTC, as in the rest of the server.

export const PERIOD_NAMES = ["this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year"] as const;
export type PeriodName = (typeof PERIOD_NAMES)[number];

// Both days are included.
export type Days = { from_date: string; to_date: string };
export type ResolvedPeriod = Days & {
  name: string;
  // true while the period is still running. Then to_date is today, and not the last day.
  in_progress: boolean;
  // The period just before, for the comparison. For a running period: the same number of days, so that
  // 10 days of this month are not compared with 30 days of the last one.
  compared_with: Days;
  days: number;
  // For an average over the days: how many days the whole period has.
  days_in_full: number;
  // null when the period is not made of whole months. A monthly target means nothing then.
  months: number | null;
  // The whole periods beside this one, for the buttons on the screen. null: there is nothing later yet.
  earlier: Days;
  later: Days | null;
};

const DAY = 86_400_000;
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const text = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => text(new Date(utc(day).getTime() + n * DAY));
const daysIn = ({ from_date, to_date }: Days) => (utc(to_date).getTime() - utc(from_date).getTime()) / DAY + 1;

// Months are counted from year 0, so that adding and dividing works across years.
const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
const firstDay = (month: number) => text(new Date(Date.UTC(Math.floor(month / 12), month % 12, 1)));
const wholeMonths = (first: number, count: number): Days => ({ from_date: firstDay(first), to_date: addDays(firstDay(first + count), -1) });

export const isDaysOrder = ({ from_date, to_date }: Days) => from_date <= to_date;

export function namedDays(name: PeriodName, today: string, fiscalStartMonth: number): Days {
  const [when, unit] = name.split("_");
  const size = { month: 1, quarter: 3, year: 12 }[unit]!;
  const now = monthOf(today);
  // How far are we into the current month, quarter or year of THIS company?
  const into = (now - (fiscalStartMonth - 1)) % size;
  return wholeMonths(now - into - (when === "last" ? size : 0), size);
}

// How many whole months, or null.
function monthsIn(days: Days): number | null {
  const [first, last] = [monthOf(days.from_date), monthOf(days.to_date)];
  const whole = wholeMonths(first, last - first + 1);
  return whole.from_date === days.from_date && whole.to_date === days.to_date ? last - first + 1 : null;
}

function beside(days: Days, months: number | null, direction: 1 | -1): Days {
  if (months !== null) return wholeMonths(monthOf(days.from_date) + direction * months, months);
  const shift = direction * daysIn(days);
  return { from_date: addDays(days.from_date, shift), to_date: addDays(days.to_date, shift) };
}

const print = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(utc(day));
const month = (day: string) => print(day, { month: "long", year: "numeric" });

function nameOf(days: Days, months: number | null): string {
  if (months === 1) return month(days.from_date);
  if (months === 12 && days.from_date.endsWith("-01-01")) return days.from_date.slice(0, 4);
  if (months !== null) {
    const sameYear = days.from_date.slice(0, 4) === days.to_date.slice(0, 4);
    return `${sameYear ? print(days.from_date, { month: "long" }) : month(days.from_date)} to ${month(days.to_date)}`;
  }
  const day = (d: string) => print(d, { day: "numeric", month: "long", year: "numeric" });
  return days.from_date === days.to_date ? day(days.from_date) : `${day(days.from_date)} to ${day(days.to_date)}`;
}

export function resolvePeriod(full: Days, today: string): ResolvedPeriod {
  const months = monthsIn(full);
  const in_progress = full.from_date <= today && today <= full.to_date;
  const seen = in_progress ? { from_date: full.from_date, to_date: today } : full;
  const earlier = beside(full, months, -1);
  const later = beside(full, months, 1);
  const days = daysIn(seen);
  // February has fewer days than March, so the end of the earlier period is also a limit.
  const sameDays = addDays(earlier.from_date, days - 1);
  return {
    ...seen,
    name: `${nameOf(full, months)}${in_progress ? ", so far" : ""}`,
    in_progress,
    compared_with: { from_date: earlier.from_date, to_date: in_progress && sameDays < earlier.to_date ? sameDays : earlier.to_date },
    days,
    days_in_full: daysIn(full),
    months,
    earlier,
    later: later.from_date <= today ? later : null,
  };
}

// Every month from a to b as YYYY-MM, oldest first.
export function monthLabels(from: string, to: string): string[] {
  const first = monthOf(from);
  return Array.from({ length: monthOf(to) - first + 1 }, (_, i) => firstDay(first + i).slice(0, 7));
}

// The first day of the month that is n months before the month of this day.
export const monthsBefore = (day: string, n: number) => firstDay(monthOf(day) - n);
