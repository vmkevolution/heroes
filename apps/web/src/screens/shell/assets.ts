/** Picture URLs shared by the 3D scenes; kept apart so the main bundle does not pull three.js in. */
const BASE = import.meta.env.BASE_URL;
const BACKS: Record<string, string> = { starting: "1", far: "2-3", near: "4-5", center: "6-7" };

declare global {
  interface Window {
    /** Offline build (file://): WebGL refuses file pictures, so they come inlined as data URLs. */
    __HEROES_IMG?: Record<string, string>;
  }
}

/** URL to hand to a texture loader: the inlined copy when the offline build provides one. */
export const textureUrl = (url: string) => (typeof window !== "undefined" && window.__HEROES_IMG?.[url]) || url;

export const tileImage = (tileId: string) => `${BASE}tiles/${tileId.replace("#", "x")}.webp`;
export const backImage = (group: string) => `${BASE}tiles/back-${BACKS[group] ?? "2-3"}.webp`;
export const cardUrl = (image: string) => `${BASE}cards/${image}`;
