import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Native Android and iPhone apps (Capacitor): the same web build (`dist/`) inside an app shell.
 * `npm run build && npx cap sync` copies it into `android/` and `ios/`.
 */
const config: CapacitorConfig = {
  appId: "fr.heroes.boardgame",
  appName: "Heroes",
  webDir: "dist",
  backgroundColor: "#14100c",
  android: {
    // Phones show the game in landscape; see android/app/src/main/AndroidManifest.xml.
    allowMixedContent: false,
  },
  ios: {
    contentInset: "never",
  },
};

export default config;
