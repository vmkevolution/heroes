/**
 * Installable app (PWA): service worker registration, the browser's install prompt and the
 * "download every image for offline play" request. Nothing runs from file:// (the offline copy).
 */
import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

/** Inside the Android or iPhone app the files are already on the device: no service worker, no install. */
export const isNativeApp = () => Capacitor.isNativePlatform();
const supported = () => !isNativeApp() && "serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost");

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !supported()) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // no offline support: the app still works online
    });
  });
}

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // shown from our own button instead
    deferred = e as InstallPromptEvent;
    listeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    listeners.forEach((f) => f());
  });
}

/** Already running as an installed app (home screen icon). */
export const isStandalone = () =>
  window.matchMedia?.("(display-mode: standalone), (display-mode: fullscreen)").matches || (navigator as { standalone?: boolean }).standalone === true;

/** iPhone and iPad Safari have no install prompt: players use Share → Add to Home Screen. */
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function useInstall() {
  const [, rerender] = useState(0);
  useEffect(() => {
    const f = () => rerender((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return {
    canPrompt: deferred !== null,
    standalone: isStandalone(),
    ios: isIos(),
    offlineReady: supported(),
    prompt: async () => {
      if (!deferred) return;
      await deferred.prompt();
      await deferred.userChoice;
      deferred = null;
      listeners.forEach((f) => f());
    },
  };
}

/** Asks the service worker to download every card and tile image; `onProgress` gets done/total. */
export async function cacheAllMedia(onProgress: (done: number, total: number) => void): Promise<boolean> {
  if (!supported()) return false;
  const reg = await navigator.serviceWorker.ready;
  if (!reg.active) return false;
  const channel = new MessageChannel();
  channel.port1.onmessage = (e) => onProgress(e.data.done, e.data.total);
  reg.active.postMessage("cache-all", [channel.port2]);
  return true;
}
