// Renders public/icon.svg to every icon the web app, Android and iPhone need (run: node scripts/icons.cjs).
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const pub = path.join(root, "public");
const svg = fs.readFileSync(path.join(pub, "icon.svg"), "utf8");
const noBg = svg.replace(/<rect width="512" height="512"[^>]*\/>/, "");
const res = (dir, file) => path.join(root, "android/app/src/main/res", dir, file);

/** [output path, size, art scale, round, transparent] */
const targets = [
  [path.join(pub, "icon-192.png"), 192, 1],
  [path.join(pub, "icon-512.png"), 512, 1],
  [path.join(pub, "apple-touch-icon.png"), 180, 1],
  // Maskable: launchers crop to a circle or squircle, so the art keeps to the middle 80 %.
  [path.join(pub, "icon-maskable-512.png"), 512, 0.8],
  [path.join(root, "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"), 1024, 1],
];
for (const [dpi, n] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) {
  targets.push([res(`mipmap-${dpi}`, "ic_launcher.png"), n, 1]);
  targets.push([res(`mipmap-${dpi}`, "ic_launcher_round.png"), n, 1, true]);
  // Adaptive icon foreground (108 dp, art inside the 72 dp safe zone) over the dark background colour.
  targets.push([res(`mipmap-${dpi}`, "ic_launcher_foreground.png"), Math.round((n * 108) / 48), 1, false, true]);
}

// Splash screens: the icon on the dark background, at each size Capacitor generated.
const pngSize = (file) => {
  const buf = fs.readFileSync(file);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
};
const splashes = [];
const walk = (dir) => {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, f.name);
    if (f.isDirectory()) walk(full);
    else if (/^splash.*\.png$/.test(f.name)) splashes.push(full);
  }
};
walk(path.join(root, "android/app/src/main/res"));
walk(path.join(root, "ios/App/App/Assets.xcassets/Splash.imageset"));

(async () => {
  const b = await chromium.launch();
  for (const out of splashes) {
    const [w, h] = pngSize(out);
    const p = await b.newPage({ viewport: { width: w, height: h } });
    const inner = Math.round(Math.min(w, h) * 0.32);
    await p.setContent(
      `<body style="margin:0;background:#14100c;display:flex;align-items:center;justify-content:center;width:${w}px;height:${h}px">` +
        noBg.replace("<svg ", `<svg width="${inner}" height="${inner}" `) +
        "</body>",
    );
    await p.screenshot({ path: out });
    await p.close();
  }
  for (const [out, size, scale, round, transparent] of targets) {
    if (!fs.existsSync(path.dirname(out))) continue;
    const p = await b.newPage({ viewport: { width: size, height: size } });
    const inner = Math.round(size * scale);
    const art = (transparent ? noBg : svg).replace("<svg ", `<svg width="${inner}" height="${inner}" `);
    const bg = transparent ? "transparent" : "linear-gradient(#2a1f14,#120d08)";
    await p.setContent(
      `<html style="background:transparent"><body style="margin:0;background:${bg};display:flex;align-items:center;justify-content:center;` +
        `width:${size}px;height:${size}px;overflow:hidden;${round ? "border-radius:50%;" : ""}">${art}</body></html>`,
    );
    await p.screenshot({ path: out, omitBackground: true });
    await p.close();
  }
  await b.close();
})();
