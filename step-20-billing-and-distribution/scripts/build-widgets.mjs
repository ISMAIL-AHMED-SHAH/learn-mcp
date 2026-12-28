// Builds every widget into widgets/dist/<name>.html, which src/screens.ts serves.
// Usage: npm run build:widgets   (dev, test, build and deploy run it first)
import fs from "node:fs";
import path from "node:path";
import { build } from "vite";

const dist = path.resolve("widgets/dist");
fs.rmSync(dist, { recursive: true, force: true });

for (const name of ["dashboard", "orders-table", "sales-chart", "order-form", "task-status", "my-plan"]) {
  await build({
    configFile: "vite.widgets.config.ts",
    logLevel: "warn",
    build: { outDir: dist, rollupOptions: { input: path.resolve("widgets", name, "index.html") } },
  });
  const file = path.join(dist, `${name}.html`);
  fs.renameSync(path.join(dist, name, "index.html"), file);
  fs.rmdirSync(path.join(dist, name));
  console.log(`${name}.html  ${Math.round(fs.statSync(file).size / 1024)} KB`);
}
