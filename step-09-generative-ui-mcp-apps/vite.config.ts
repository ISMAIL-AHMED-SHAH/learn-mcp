import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// Builds the Worker. The widgets have their own build: vite.widgets.config.ts.
export default defineConfig({
  plugins: [cloudflare()],
  // The local address in cloudflare.config.ts. Sign-in breaks on any other port, so fail instead of moving on.
  server: { port: 8787, strictPort: true },
});
