// The per-user limits. Wrap a write tool's handler in limited() and the check runs before anything else in
// it. test/rate-limit.spec.ts reads tools/list and fails if a tool that is not read-only was left out.
// Reads and searches have their own, higher limits, which src/gate.ts checks for every tool.
import type { ServerContext } from "@modelcontextprotocol/server";
import { failure, type ToolFailure } from "./results";
import type { TenantContext } from "./tenant";
import { LIMITS, type CallKind } from "./user-state";

const NAMES: Record<CallKind, string> = { writes: "changes", reads: "reads", searches: "searches" };

// null: allowed, and counted.
export async function overLimit(who: TenantContext, kind: CallKind): Promise<ToolFailure | null> {
  // If the object cannot answer, this throws and the tool does not run: no count, no work.
  const count = await who.state.countCall(kind);
  if (count.allowed) return null;
  const seconds = Math.max(1, Math.ceil((count.retry_at - Date.now()) / 1000));
  const text =
    `Rate limit reached: each user can make at most ${LIMITS[kind]} ${NAMES[kind]} per minute. This call changed nothing. ` +
    `Wait ${seconds} seconds (until ${new Date(count.retry_at).toISOString()}), then make the same call again. ` +
    "Trying sooner will be refused too." + (kind === "writes" ? " Tools that only read still work." : "");
  return failure(text, "limited");
}

export function limited<Input, Result>(who: TenantContext, handler: (input: Input, ctx: ServerContext) => Promise<Result>) {
  return async (input: Input, ctx: ServerContext): Promise<Result | ToolFailure> =>
    (await overLimit(who, "writes")) ?? handler(input, ctx);
}
