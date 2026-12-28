// CompanyUsage: one Durable Object per company, named org:<companyId>. It counts the units the company has used in
// this calendar month (UTC).
//
// Why a Durable Object: twenty calls can arrive at the same moment, in different copies of the Worker. All of them
// reach this one object, and take() reads and writes without an "await" in between, so the last units cannot be
// spent twice. The plan itself is not kept here. It lives in Neon, and the caller brings its limit along.
import { DurableObject } from "cloudflare:workers";

type Count = { month: string; used: number }; // month: "2026-12"
// Work in the background, so that units can come back if the server fails to do it.
type Job = { month: string; units: number; parts: string[] };
export type Taken = { ok: boolean; used: number; resets_on: string };

const DAY_MS = 24 * 60 * 60 * 1000;
export const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);
// The first day of the next month, when counting starts again.
export function resetsOn(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
}

export class CompanyUsage extends DurableObject {
  private count(): Count {
    const month = monthOf(Date.now());
    const saved = this.ctx.storage.kv.get<Count>("count");
    if (saved?.month === month) return saved;
    // A new month. The jobs of the old one can give nothing back any more.
    for (const [key] of [...this.ctx.storage.kv.list<Job>({ prefix: "job:" })]) this.ctx.storage.kv.delete(key);
    return { month, used: 0 };
  }
  private async save(count: Count): Promise<void> {
    this.ctx.storage.kv.put("count", count);
    // A company that stops working must not leave an object behind for ever.
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.parse(resetsOn(count.month)) + DAY_MS);
  }

  // All or nothing. "already": units that this same call took a moment ago, and that are part of the new number.
  async take(units: number, limit: number, more: { already?: number; job?: string } = {}): Promise<Taken> {
    const count = this.count();
    const used = Math.max(0, count.used - (more.already ?? 0)) + units;
    const resets_on = resetsOn(count.month);
    if (used > limit) return { ok: false, used: count.used, resets_on };
    if (more.job) this.ctx.storage.kv.put<Job>(`job:${more.job}`, { month: count.month, units, parts: [] });
    await this.save({ ...count, used });
    return { ok: true, used, resets_on };
  }

  async look(): Promise<{ used: number; resets_on: string }> {
    const { used, month } = this.count();
    return { used, resets_on: resetsOn(month) };
  }

  // For a call that was refused before it did anything.
  async giveBack(units: number): Promise<void> {
    const count = this.count();
    await this.save({ ...count, used: Math.max(0, count.used - units) });
  }

  // For background work that the server could not do. A step or a message can run twice, so each part of a job
  // gives its units back once, and a job never gives back more than it took. No units: all that is left.
  async giveBackJob(job: string, part: string, units?: number): Promise<number> {
    const count = this.count(); // first: it forgets the jobs of an older month
    const saved = this.ctx.storage.kv.get<Job>(`job:${job}`);
    if (!saved || saved.parts.includes(part)) return 0;
    const back = Math.min(units ?? saved.units, saved.units);
    this.ctx.storage.kv.put<Job>(`job:${job}`, { ...saved, units: saved.units - back, parts: [...saved.parts, part] });
    await this.save({ ...count, used: Math.max(0, count.used - back) });
    return back;
  }

  // Early in the next month. If the company is active, its next call has started a new count already.
  async alarm(): Promise<void> {
    const saved = this.ctx.storage.kv.get<Count>("count");
    if (!saved || saved.month !== monthOf(Date.now())) await this.ctx.storage.deleteAll();
    else await this.ctx.storage.setAlarm(Date.parse(resetsOn(saved.month)) + DAY_MS);
  }
}
