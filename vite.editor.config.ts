import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    outDir: "dist-editor",
    rollupOptions: { input: "editor.html" },
  },
});
