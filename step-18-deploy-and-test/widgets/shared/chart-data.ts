// Plain functions behind the chart, with no React, so the tests can call them.
import type { SalesSummary } from "../../src/shapes";

export type Bar = SalesSummary["rows"][number];

// The server sends months newest first and leaves out months without sales. A time axis reads
// left to right and must not hide a gap, so sort them and put the empty months back as zero.
export function monthBars(rows: Bar[]): Bar[] {
  if (rows.length === 0) return [];
  const byLabel = new Map(rows.map((r) => [r.label, r]));
  const labels = [...byLabel.keys()].sort();
  const last = labels[labels.length - 1];
  const bars: Bar[] = [];
  let [year, month] = labels[0].split("-").map(Number);
  for (;;) {
    const label = `${year}-${String(month).padStart(2, "0")}`;
    bars.push(byLabel.get(label) ?? { label, orders: 0, units: 0, revenue: 0 });
    if (label >= last) return bars;
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
}

// Round numbers for the axis: 0 and up to four steps of 1, 2 or 5 times a power of ten.
export function axisTicks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, ([1, 2, 5, 10].find((n) => n * power >= rough) ?? 10) * power);
  const ticks = [0];
  while (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}
