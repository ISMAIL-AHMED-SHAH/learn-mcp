// Shared answers for tools: a recoverable error tells the model what to do next.
import { ToolError } from "./db";
import { Forbidden } from "./members";

export function forbidden(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: `403 Forbidden: ${message}` }],
  };
}

// A problem the model can fix becomes a tool error with advice. Anything else is already
// stripped of database details by forTenant, so it is rethrown.
export function recoverable(error: unknown) {
  if (error instanceof Forbidden) return forbidden(error.message);
  if (!(error instanceof ToolError)) throw error;
  return { isError: true as const, content: [{ type: "text" as const, text: error.message }] };
}
