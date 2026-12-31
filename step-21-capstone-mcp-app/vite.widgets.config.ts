import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Builds one widget into ONE html file with React, the code and the styles inside it. The chat
// shows it in a sandbox that blocks outside addresses, so a <script src="https://..."> would
// leave it blank. scripts/build-widgets.mjs runs this once per widget.
export default defineConfig({
  root: "widgets",
  plugins: [react(), viteSingleFile()],
  build: {
    target: "es2022",
    emptyOutDir: false,
    // Browsers that know light-dark(). For older ones the build rewrites it into a rule that
    // follows the computer's theme and ignores the chat's, which broke dark mode here.
    cssTarget: ["chrome123", "firefox120", "safari17.5"],
  },
});
