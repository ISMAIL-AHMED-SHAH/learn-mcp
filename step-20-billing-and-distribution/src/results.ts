// Shared answers for tools: a recoverable error tells the model what to do next.
import { ToolError } from "./db";
import { Forbidden } from "./members";

// How a call ended, for the audit log. A plain result does not say it, so the few special ones are noted here.
export type Outcome = "ok" | "error" | "forbidden" | "limited" | "asked" | "not_confirmed";
const outcomes = new WeakMap<object, Outcome>();
export function ended<T extends object>(result: T, outcome: Outcome): T {
  outcomes.set(result, outcome);
  return result;
}
export const outcomeOf = (result: object): Outcome =>
  outcomes.get(result) ?? ((result as { isError?: boolean }).isError ? "error" : "ok");

export type ToolFailure = { isError: true; content: { type: "text"; text: string }[] };
export const failure = (text: string, outcome: Outcome = "error"): ToolFailure =>
  ended({ isError: true, content: [{ type: "text", text }] }, outcome);

export const forbidden = (message: string) => failure(`403 Forbidden: ${message}`, "forbidden");

// Not enough units left in the month (src/usage.ts). It is thrown inside a database transaction, so that nothing of
// the refused work is saved.
export class OverPlan extends ToolError {}

// A problem the model can fix becomes a tool error with advice. Anything else is already
// stripped of database details by forTenant, so it is rethrown.
export function recoverable(error: unknown) {
  if (error instanceof Forbidden) return forbidden(error.message);
  if (error instanceof OverPlan) return failure(error.message, "limited");
  if (!(error instanceof ToolError)) throw error;
  return failure(error.message);
}
