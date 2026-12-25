// The per-user limit on tools that write. Wrap a write tool's handler in limited() and the check
// runs before anything else in it. test/rate-limit.spec.ts reads tools/list and fails if a tool that
// is not read-only was left out.
import type { TenantContext } from "./tenant";
import { WRITES_PER_MINUTE } from "./user-state";

export type ToolFailure = { isError: true; content: { type: "text"; text: string }[] };

export function limited<Input, Result>(who: TenantContext, handler: (input: Input) => Promise<Result>) {
  return async (input: Input): Promise<Result | ToolFailure> => {
    // If the object cannot answer, this throws and the tool does not run: no count, no write.
    const count = await who.state.countWrite();
    if (count.allowed) return handler(input);
    const seconds = Math.max(1, Math.ceil((count.retry_at - Date.now()) / 1000));
    const text =
      `Rate limit reached: each user can make at most ${WRITES_PER_MINUTE} changes per minute. This call changed nothing. ` +
      `Wait ${seconds} seconds (until ${new Date(count.retry_at).toISOString()}), then make the same call again. ` +
      "Trying sooner will be refused too. Tools that only read still work.";
    return { isError: true, content: [{ type: "text", text }] };
  };
}
