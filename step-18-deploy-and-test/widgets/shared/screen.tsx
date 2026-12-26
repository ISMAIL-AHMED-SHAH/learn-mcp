// What every widget shares: the connection to the host (Claude, ChatGPT, ...), its theme, and
// the states before there is data to show. Only standard MCP Apps calls are used.
import type { App } from "@modelcontextprotocol/ext-apps";
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import { StrictMode, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

type ToolResult = Awaited<ReturnType<App["callServerTool"]>>;

export function textOf(result: ToolResult): string {
  const block = result.content?.find((c) => c.type === "text");
  return block?.type === "text" ? block.text : "";
}

type Stage<T> =
  | { kind: "waiting" }
  | { kind: "ready"; data: T; meta: Record<string, unknown>; id: number }
  | { kind: "problem"; message: string };

// meta: what the server sent to the screen only. Apps do not show it to the model.
export type ScreenProps<T> = { app: App; data: T; meta: Record<string, unknown>; input: Record<string, unknown> };

// Connects, waits for the tool result, then draws `children` with it.
export function Screen<T>({ name, children }: { name: string; children: (props: ScreenProps<T>) => ReactNode }) {
  const [stage, setStage] = useState<Stage<T>>({ kind: "waiting" });
  const [input, setInput] = useState<Record<string, unknown>>({});

  const { app, error } = useApp({
    appInfo: { name, version: "1.0.0" },
    capabilities: {},
    // Listeners go on before connecting, or a fast result could arrive with nobody listening.
    onAppCreated: (created) => {
      created.addEventListener("toolinput", (p) => setInput(p.arguments ?? {}));
      created.addEventListener("toolcancelled", () => setStage({ kind: "problem", message: "This request was stopped." }));
      created.addEventListener("toolresult", (result) => {
        if (result.isError) setStage({ kind: "problem", message: textOf(result) || "The request failed." });
        else if (result.structuredContent) {
          const data = result.structuredContent as T;
          const meta = result._meta ?? {};
          // A new result starts a fresh screen: the id is the key that resets its state.
          setStage((old) => ({ kind: "ready", data, meta, id: old.kind === "ready" ? old.id + 1 : 0 }));
        } else setStage({ kind: "problem", message: "There is no data to show. See the reply in the chat." });
      });
    },
  });
  useHostStyles(app, app?.getHostContext());

  if (error) return <p role="alert" className="note problem">This screen could not connect to the chat.</p>;
  if (stage.kind === "problem") return <p role="alert" className="note problem">{stage.message}</p>;
  if (!app || stage.kind === "waiting") return <p role="status" className="note">Loading…</p>;
  return <main key={stage.id}>{children({ app, data: stage.data, meta: stage.meta, input })}</main>;
}

export function mount(node: ReactNode) {
  createRoot(document.getElementById("root")!).render(<StrictMode>{node}</StrictMode>);
}

export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`; // a code this browser does not know
  }
}

export const whole = (n: number) => new Intl.NumberFormat().format(n);
