// A pretend AI app, for looking at the BUILT widgets with sample data before any deploy.
//   npm run build:widgets
//   npm run preview:widgets     then open the address it prints, plus /preview/
// It holds each widget in a sandbox that blocks every outside address, as Claude and ChatGPT do.
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
import { SAMPLES, answer } from "./samples";

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:";
// The built files as plain text, so what you see is exactly what the server sends.
const pages = import.meta.glob<string>("../dist/*.html", { query: "?raw", import: "default" });
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const sample = get<HTMLSelectElement>("sample");
const theme = get<HTMLSelectElement>("theme");
const log = get("log");
sample.append(...Object.keys(SAMPLES).map((name) => new Option(name)));

const query = new URLSearchParams(location.search);
sample.value = query.get("sample") ?? sample.value;
theme.value = query.get("theme") ?? theme.value;

async function show() {
  const { page, input, result } = SAMPLES[sample.value];
  const mode = theme.value as "light" | "dark";
  document.documentElement.dataset.theme = mode;
  log.textContent = "";
  const html = await pages[`../dist/${page}.html`]();

  const frame = document.createElement("iframe");
  frame.title = sample.value;
  frame.setAttribute("sandbox", "allow-scripts");
  get("frame").replaceChildren(frame);

  const bridge = new AppBridge(
    null,
    { name: "preview", version: "1.0.0" },
    { serverTools: {}, openLinks: {}, updateModelContext: { text: {} } },
    { hostContext: { theme: mode } },
  );
  bridge.addEventListener("sizechange", ({ height }) => { if (height) frame.style.height = `${height + 2}px`; });
  bridge.addEventListener("initialized", () => {
    void bridge.sendToolInput({ arguments: input });
    void bridge.sendToolResult(result);
  });
  bridge.oncalltool = async (params) => {
    log.textContent += `tools/call ${JSON.stringify(params)}\n`;
    await new Promise((done) => setTimeout(done, 300));
    return answer(sample.value, params);
  };
  bridge.onopenlink = async (params) => {
    log.textContent += `ui/open-link ${JSON.stringify(params)}\n`;
    return {};
  };
  bridge.onupdatemodelcontext = async (params) => {
    log.textContent += `ui/update-model-context ${JSON.stringify(params)}\n`;
    return {};
  };
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
  frame.srcdoc = html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${CSP}">`);
}

sample.onchange = theme.onchange = show;
void show();
