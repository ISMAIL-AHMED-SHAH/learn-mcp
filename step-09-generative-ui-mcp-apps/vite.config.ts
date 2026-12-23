import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// Builds the Worker. The widgets have their own build: vite.widgets.config.ts.
export default defineConfig({ plugins: [cloudflare()] });
