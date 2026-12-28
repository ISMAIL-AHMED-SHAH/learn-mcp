// THE GATE. Every tool of this server goes through it, because it takes the place of registerTool:
//
//   0. the input     does it fit the schema? If not, the app gets an error, and the call is logged
//   1. the scope     does the app's token allow this tool? If not: HTTP 403, and the app may ask the user
//   2. the limit     reads and searches per minute (writes are counted by limited(), first thing in the tool)
//   3. the plan      is there a unit left in the company's monthly limit? (src/usage.ts)
//   4. the tool      which checks the role itself, against the database
//   5. the text      hidden characters taken out, and a note that names are data
//   6. the audit log
//
// A tool without a line in src/tool-rules.ts is refused when the server starts, so a new one cannot be forgotten.
import { isInputRequiredResult, ProtocolError, ProtocolErrorCode, requireScopes } from "@modelcontextprotocol/server";
import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { audit } from "./audit";
import { isSecondHalf } from "./confirm";
import { overLimit } from "./rate-limit";
import { ended, outcomeOf, type Outcome } from "./results";
import type { TenantContext } from "./tenant";
import { clean, DATA_NOTE } from "./text";
import { errorType, inSpan } from "./trace";
import { TOOL_RULES, type Scope } from "./tool-rules";
import { takeCall } from "./usage";
import type { CallKind } from "./user-state";

type Config = { title?: string; inputSchema: z.ZodType; outputSchema?: z.ZodObject; annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean } };
type Handler = (input: unknown, ctx: ServerContext) => Promise<CallToolResult>;
type Register = (name: string, config: Config & { scopeChallenge?: unknown }, handler: Handler) => unknown;

// Refused before the tool ran, so the tool cannot write it down. Counted as a read, because a flood of refused
// calls must not become a flood of rows.
async function scopeMissing(who: TenantContext, action: string, scope: Scope): Promise<void> {
  const startedAt = Date.now();
  console.warn(JSON.stringify({ org: who.orgId, event: "scope_missing", user: who.userId, action, scope, requestId: who.requestId }));
  await audit(who, action, (await overLimit(who, "reads")) ? "limited" : "forbidden", startedAt);
}

// The SDK checks the input before the tool runs, and would refuse a wrong one without a word in the logs. A model
// that keeps sending wrong input is a sign of a bad description, so it is written down: that it was wrong, not
// what it was. This is the same schema, with a look at the answer of its own check.
function watched(who: TenantContext, action: string, schema: z.ZodType): z.ZodType {
  const standard = schema["~standard"];
  const validate: typeof standard.validate = async (value, options) => {
    const startedAt = Date.now();
    const checked = await standard.validate(value, options);
    if (checked.issues) {
      const over = await overLimit(who, "reads"); // counted, so that a flood of wrong calls is not a flood of rows
      await audit(who, action, over ? "limited" : "error", startedAt, "invalid_input");
    }
    return checked;
  };
  return Object.create(schema, { "~standard": { value: { ...standard, validate } } }) as z.ZodType;
}

export function addGate(server: McpServer, who: TenantContext): void {
  const register = server.registerTool.bind(server) as unknown as Register;
  const gated: Register = (name, config, handler) => {
    const rule = Object.hasOwn(TOOL_RULES, name) ? TOOL_RULES[name] : undefined;
    if (!rule) throw new Error(`The tool ${name} has no line in src/tool-rules.ts`);
    const allowed = requireScopes(rule.scope);
    return register(
      name,
      {
        ...config,
        // Both directories ask for a title on every tool, so it is set here and cannot be forgotten.
        title: rule.title,
        // ChatGPT's also asks for every mark to be written out: a tool that only reads destroys nothing.
        annotations: { ...(config.annotations?.readOnlyHint ? { destructiveHint: false } : {}), ...config.annotations, title: rule.title },
        inputSchema: watched(who, name, config.inputSchema),
        ...(rule.typedByPeople && config.outputSchema
          ? { outputSchema: config.outputSchema.extend({ data_note: z.string().optional() }) }
          : {}),
        // Checked by the SDK before the tool runs, so that it can answer with a real HTTP 403.
        scopeChallenge: async (context: Parameters<typeof allowed>[0]) => {
          const missing = await allowed(context);
          if (missing) await scopeMissing(who, name, rule.scope);
          return missing;
        },
      },
      (input, ctx) => inSpan(`tool ${name}`, { org: who.orgId, user: who.userId, "request.id": who.requestId }, async (add) => {
        const startedAt = Date.now();
        let outcome: Outcome = "error"; // also when the tool throws
        let error: string | undefined;
        let counted = false;
        try {
          const kind: CallKind | null = config.annotations?.readOnlyHint !== true ? null : rule.search ? "searches" : "reads";
          // The answer to "are you sure?" belongs to a call that was counted when it asked.
          const free = rule.free || (await isSecondHalf(name, input, ctx));
          const refused = (kind && (await overLimit(who, kind))) || (free ? null : await takeCall(who));
          counted = !free && !refused;
          const result: CallToolResult = refused || (await handler(input, ctx));
          outcome = outcomeOf(result);
          if (outcome === "error") error = "tool_error"; // the tool explained the problem to the model
          if (isInputRequiredResult(result)) return result;
          return ended(
            {
              ...result,
              content: clean(result.content),
              ...(result.structuredContent
                ? { structuredContent: { ...clean(result.structuredContent), ...(rule.typedByPeople ? { data_note: DATA_NOTE } : {}) } }
                : {}),
            },
            outcome,
          );
        } catch (thrown) {
          error = errorType(thrown);
          throw thrown;
        } finally {
          // Refused by a limit inside the tool: nothing was done, so the unit goes back.
          if (counted && outcome === "limited") await who.usage.giveBack(1);
          add({ outcome, "error.type": error });
          await audit(who, name, outcome, startedAt, error);
        }
      }),
    );
  };
  server.registerTool = gated as unknown as McpServer["registerTool"];
}

// The same for the methods that are not tools (tasks/... and events/...). requireScopes does not reach them,
// so here a missing scope is an error in the answer. Reads are not written to the audit log: apps poll.
export function gateMethod<Params, Result>(
  who: TenantContext,
  method: string,
  rule: { scope: Scope; kind: CallKind },
  handler: (params: Params, ctx: ServerContext) => Promise<Result>,
) {
  return async (params: Params, ctx: ServerContext): Promise<Result> => {
    const startedAt = Date.now();
    const record = (outcome: Outcome) => (rule.kind === "reads" ? undefined : audit(who, method, outcome, startedAt));
    if (!ctx.http?.authInfo?.scopes.includes(rule.scope)) {
      await scopeMissing(who, method, rule.scope);
      throw new ProtocolError(ProtocolErrorCode.InvalidRequest, `This connection does not have the permission ${rule.scope}. Connect again and allow it.`);
    }
    const over = await overLimit(who, rule.kind);
    if (over) {
      await record("limited");
      throw new ProtocolError(ProtocolErrorCode.InvalidRequest, over.content[0].text);
    }
    let outcome: Outcome = "error";
    try {
      const result = await handler(params, ctx);
      outcome = "ok";
      return result;
    } finally {
      await record(outcome);
    }
  };
}
