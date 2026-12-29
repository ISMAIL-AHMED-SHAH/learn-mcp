// Spans: named, timed parts of a request that Cloudflare shows as a trace. Cloudflare makes its own for
// fetch, D1 and Durable Objects. The ones here add what it cannot know: which tool ran, for which
// company, and how long the business database took.
//
// The same rule as for logs: IDs, names of ours, counts and times. Never an input, a row, SQL or an error's text.
import { tracing } from "cloudflare:workers";

type Facts = Record<string, string | number | boolean | undefined>;

// What went wrong, as a short word that is safe to keep. An error's MESSAGE can quote a value, so it is never used.
export function errorType(error: unknown): string {
  const { type, name } = (error ?? {}) as { type?: unknown; name?: unknown };
  return typeof type === "string" ? type : typeof name === "string" ? name : "unknown";
}

// The span ends when the work ends. Spans started inside the work become its children by themselves.
export function inSpan<T>(name: string, facts: Facts, work: (add: (more: Facts) => void) => Promise<T>): Promise<T> {
  return tracing.enterSpan(name, async (span) => {
    span.setAttributes(facts);
    try {
      return await work((more) => span.setAttributes(more));
    } catch (error) {
      const type = errorType(error);
      span.setAttribute("error.type", type).setStatus({ code: "error", message: type });
      throw error;
    }
  });
}

