// "Last quarter" must always mean the same days. No database here, and today is given, so every edge can be tested.
import { describe, expect, it } from "vitest";
import { monthLabels, monthsBefore, namedDays, PERIOD_NAMES, resolvePeriod } from "../src/periods";

const days = (from_date: string, to_date: string) => ({ from_date, to_date });

describe("the named periods", () => {
  it("in a calendar year", () => {
    const at = (today: string) => PERIOD_NAMES.map((n) => Object.values(namedDays(n, today, 1)).join(" "));
    expect(at("2026-12-28")).toEqual([
      "2026-12-01 2026-12-31", "2026-11-01 2026-11-30", "2026-10-01 2026-12-31", "2026-07-01 2026-09-30", "2026-01-01 2026-12-31", "2025-01-01 2025-12-31",
    ]);
    // Three days later everything has moved over the new year.
    expect(at("2027-01-01")).toEqual([
      "2027-01-01 2027-01-31", "2026-12-01 2026-12-31", "2027-01-01 2027-03-31", "2026-10-01 2026-12-31", "2027-01-01 2027-12-31", "2026-01-01 2026-12-31",
    ]);
  });

  it("follow the company's fiscal year", () => {
    expect(namedDays("this_year", "2026-06-30", 7)).toEqual(days("2025-07-01", "2026-06-30"));
    expect(namedDays("this_year", "2026-07-01", 7)).toEqual(days("2026-07-01", "2027-06-30"));
    // The year starts in February, so the quarters are Feb-Apr, May-Jul, Aug-Oct and Nov-Jan.
    expect(namedDays("this_quarter", "2027-01-15", 2)).toEqual(days("2026-11-01", "2027-01-31"));
    expect(namedDays("last_quarter", "2027-01-15", 2)).toEqual(days("2026-08-01", "2026-10-31"));
    expect(namedDays("last_month", "2027-01-15", 7)).toEqual(days("2026-12-01", "2026-12-31"));
  });
});

describe("a period and its neighbours", () => {
  it("a finished quarter is compared with the whole quarter before", () => {
    expect(resolvePeriod(days("2026-07-01", "2026-09-30"), "2026-12-28")).toMatchObject({
      name: "July to September 2026", in_progress: false, months: 3, days: 92,
      compared_with: days("2026-04-01", "2026-06-30"), earlier: days("2026-04-01", "2026-06-30"), later: days("2026-10-01", "2026-12-31"),
    });
  });

  it("a running month ends today, and is compared with the same number of days", () => {
    expect(resolvePeriod(days("2026-12-01", "2026-12-31"), "2026-12-10")).toMatchObject({
      name: "December 2026, so far", to_date: "2026-12-10", in_progress: true, days: 10, days_in_full: 31,
      compared_with: days("2026-11-01", "2026-11-10"), earlier: days("2026-11-01", "2026-11-30"), later: null,
    });
    // The last day is still running. On the next day the month is over.
    expect(resolvePeriod(days("2026-12-01", "2026-12-31"), "2026-12-31")).toMatchObject({ in_progress: true, compared_with: days("2026-11-01", "2026-11-30") });
    expect(resolvePeriod(days("2026-12-01", "2026-12-31"), "2027-01-01")).toMatchObject({ in_progress: false, name: "December 2026" });
  });

  it("30 days of March are not compared with days that February does not have", () => {
    expect(resolvePeriod(days("2027-03-01", "2027-03-31"), "2027-03-30").compared_with).toEqual(days("2027-02-01", "2027-02-28"));
    expect(resolvePeriod(days("2028-02-01", "2028-02-29"), "2028-06-01")).toMatchObject({ months: 1, days: 29, name: "February 2028" });
  });

  it("days that are no whole months move by their own length, and have no monthly target", () => {
    expect(resolvePeriod(days("2026-03-03", "2026-03-09"), "2026-12-28")).toMatchObject({
      name: "3 March 2026 to 9 March 2026", months: null, earlier: days("2026-02-24", "2026-03-02"), later: days("2026-03-10", "2026-03-16"),
    });
    expect(resolvePeriod(days("2026-03-03", "2026-03-03"), "2026-12-28").name).toBe("3 March 2026");
  });

  it("names a year, and months over the new year", () => {
    expect(resolvePeriod(days("2025-01-01", "2025-12-31"), "2026-12-28").name).toBe("2025");
    expect(resolvePeriod(days("2025-07-01", "2026-06-30"), "2026-12-28").name).toBe("July 2025 to June 2026");
  });

  it("a period in the future is neither running nor cut", () => {
    expect(resolvePeriod(days("2027-05-01", "2027-05-31"), "2026-12-28")).toMatchObject({ in_progress: false, to_date: "2027-05-31", later: null });
  });
});

it("lists months without a gap, also over the new year", () => {
  expect(monthLabels("2026-11-15", "2027-02-01")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  expect(monthsBefore("2027-02-28", 5)).toBe("2026-09-01");
});
