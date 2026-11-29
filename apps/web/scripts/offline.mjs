// Turns `dist/` into `dist-offline/`, a copy that opens by double-clicking index.html (file://):
// browsers refuse module scripts from file://, so the bundle becomes a classic script.
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const src = join(root, "dist-build-offline");
const out = join(root, "dist-offline");
rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true });
const assets = join(out, "assets");
const bundles = readdirSync(assets).filter((f) => f.endsWith(".js"));
if (bundles.length !== 1) throw new Error(`expected one bundle, found ${bundles.join(", ")}`);
// Vite's preload helper for the lazy 3D scenes still mentions import.meta even once they are inlined.
const code = readFileSync(join(assets, bundles[0]), "utf8").replaceAll("import.meta.resolve", "(void 0)").replaceAll("import.meta.url", "document.baseURI");
if (/^\s*(import|export)\b/m.test(code) || code.includes("import.meta")) throw new Error("bundle still uses ES module syntax");
writeFileSync(join(assets, "app.js"), `(function(){"use strict";\n${code}\n})();\n`);
// WebGL refuses pictures read from file://, so the 3D textures (tiles, hero and unit cards) ship as data URLs.
const images = {};
const inline = (dir, keep) => {
  for (const f of readdirSync(join(out, dir))) {
    if (!keep(f)) continue;
    images[`./${dir}/${f}`] = `data:image/webp;base64,${readFileSync(join(out, dir, f)).toString("base64")}`;
  }
};
inline("tiles", (f) => f.endsWith(".webp"));
inline("cards", (f) => /^(heroes|units)-.*\.webp$|^adventure-back\.webp$/.test(f));
writeFileSync(join(assets, "images.js"), `window.__HEROES_IMG=${JSON.stringify(images)};\n`);
rmSync(join(assets, bundles[0]));
const html = readFileSync(join(out, "index.html"), "utf8")
  .replace(/<script type="module" crossorigin src="[^"]+"><\/script>/, '<script defer src="./assets/images.js"></script><script defer src="./assets/app.js"></script>')
  .replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"');
if (!html.includes("assets/app.js")) throw new Error("index.html script tag not found");
writeFileSync(join(out, "index.html"), html);
rmSync(src, { recursive: true, force: true });
console.log(`offline build in ${out}`);
