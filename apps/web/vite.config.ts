import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Relative paths so the build also works from a sub-folder (GitHub or Cloudflare Pages).
  base: "./",
  build: {
    // The 3D scenes load as their own chunk online; the offline copy (file://) needs one classic script.
    rollupOptions: process.env.HEROES_OFFLINE ? { output: { inlineDynamicImports: true } } : {},
    chunkSizeWarningLimit: 1500,
  },
});
