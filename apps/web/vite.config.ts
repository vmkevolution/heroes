import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const offline = !!process.env.HEROES_OFFLINE;

/**
 * Installable app (PWA): writes `sw.js`, the service worker that keeps the app and its images for
 * offline use. Left out of the file:// copy, where service workers do not run.
 */
function serviceWorker(): Plugin {
  return {
    name: "heroes-sw",
    apply: "build",
    generateBundle(_, bundle) {
      if (offline) return;
      const pub = join(import.meta.dirname, "public");
      const media = ["cards", "tiles"].flatMap((d) => readdirSync(join(pub, d)).map((f) => `${d}/${f}`));
      const shell = ["./", "index.html", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", ...Object.keys(bundle)];
      const version = createHash("sha1").update(shell.join("|")).digest("hex").slice(0, 10);
      const source = readFileSync(join(import.meta.dirname, "scripts", "sw-template.js"), "utf8")
        .replace("__VERSION__", version)
        .replace("__SHELL__", JSON.stringify(shell))
        .replace("__MEDIA__", JSON.stringify(media));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // Relative paths so the build also works from a sub-folder (GitHub or Cloudflare Pages).
  base: "./",
  build: {
    // The 3D scenes load as their own chunk online; the offline copy (file://) needs one classic script.
    rollupOptions: offline ? { output: { inlineDynamicImports: true } } : {},
    chunkSizeWarningLimit: 1500,
  },
});
