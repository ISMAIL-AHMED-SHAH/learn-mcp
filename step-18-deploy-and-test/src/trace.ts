// Spans: named, timed parts of a request that Cloudflare shows as a trace. Cloudflare makes its own for
// fetch, KV, D1, queues and Durable Objects. The ones here add what it cannot know: which tool ran, for which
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

// ---- Across a queue or a Workflow -----------------------------------------------------------
// Background work runs later, in another run of this Worker, so Cloudflare gives it a trace of its own and
// does not connect the two. So the message carries where it came from, next to the request ID, and the
// background span points back to it.
export type TraceOrigin = { traceId: string; spanId: string };
const HEX = { traceId: /^(?!0+$)[0-9a-f]{32}$/, spanId: /^(?!0+$)[0-9a-f]{16}$/ };

// It came through a queue, so its shape is checked. A bad one is left out: a trace is never worth failing work for.
export function parseOrigin(value: unknown): TraceOrigin | undefined {
  const { traceId, spanId } = (value ?? {}) as Record<string, unknown>;
  if (typeof traceId !== "string" || typeof spanId !== "string") return undefined;
  return HEX.traceId.test(traceId) && HEX.spanId.test(spanId) ? { traceId, spanId } : undefined;
}

export const originHere = (): TraceOrigin | undefined => parseOrigin(tracing.getActiveSpan()?.spanContext());

// inSpan for work that a message or a Workflow run started.
export function inBackgroundSpan<T>(
  name: string,
  from: { orgId: string; requestId: string; trace?: TraceOrigin },
  facts: Facts,
  work: (add: (more: Facts) => void) => Promise<T>,
): Promise<T> {
  return inSpan(name, { org: from.orgId, "request.id": from.requestId, "origin.trace_id": from.trace?.traceId, "origin.span_id": from.trace?.spanId, ...facts }, work);
}
