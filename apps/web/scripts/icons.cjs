// Renders public/icon.svg to the PNG sizes the web app manifest and iOS need (run once: node scripts/icons.cjs).
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const pub = path.join(__dirname, "..", "public");
const svg = fs.readFileSync(path.join(pub, "icon.svg"), "utf8");
const sizes = [
  ["icon-192.png", 192, 1],
  ["icon-512.png", 512, 1],
  ["apple-touch-icon.png", 180, 1],
  // Maskable: launchers crop to a circle or squircle, so the art keeps to the middle 80 %.
  ["icon-maskable-512.png", 512, 0.8],
];

(async () => {
  const b = await chromium.launch();
  for (const [name, size, scale] of sizes) {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    const inner = Math.round(size * scale);
    await p.setContent(
      `<body style="margin:0;background:linear-gradient(#2a1f14,#120d08);display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px">` +
        `<div style="width:${inner}px;height:${inner}px">${svg.replace("<svg ", `<svg width="${inner}" height="${inner}" `)}</div></body>`,
    );
    await p.screenshot({ path: path.join(pub, name) });
    await p.close();
  }
  await b.close();
})();
