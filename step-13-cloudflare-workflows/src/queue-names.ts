// No imports on purpose: cloudflare.config.ts and the Worker both read this file, so the queue that is
// bound and the queue the handler expects can never differ. The step number keeps later steps, which
// start as a copy of this one, from taking this step's messages.
export const IMPORT_QUEUE = "learn-mcp-step-13-order-imports";
export const IMPORT_DLQ = "learn-mcp-step-13-order-imports-dlq";
