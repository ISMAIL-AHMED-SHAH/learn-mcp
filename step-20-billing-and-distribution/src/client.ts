// What the app that sent THIS request can do. Each request says it, and it is never remembered from an earlier one.
import { CLIENT_CAPABILITIES_META_KEY } from "@modelcontextprotocol/server";
import type { ClientCapabilities, ServerContext } from "@modelcontextprotocol/server";

export const capabilitiesOf = (ctx: ServerContext) =>
  (ctx.mcpReq.envelope as Record<string, unknown> | undefined)?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;

export function supportsForms(ctx: ServerContext): boolean {
  const elicitation = capabilitiesOf(ctx)?.elicitation;
  // An empty object means forms. An app that only opens links says { url: {} }.
  return elicitation !== undefined && (elicitation.form !== undefined || elicitation.url === undefined);
}

// Can it show a link and ask the person to open it?
export const supportsLinks = (ctx: ServerContext) => capabilitiesOf(ctx)?.elicitation?.url !== undefined;
