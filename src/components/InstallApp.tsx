"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/I18nProvider";

// The browser's install prompt (Chrome, Edge, Android). Not in the standard DOM types yet.
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** Registers the service worker once, so the platform can be installed as an app. Renders nothing. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost")) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);
  return null;
}

/**
 * Small "Install app" link. Chrome / Edge / Android: opens the browser's install window.
 * iPhone / iPad: shows how to add it with Share → Add to Home Screen (Safari has no install window).
 * Hidden when the platform is already open as an installed app, or the browser can't install it.
 */
export function InstallAppButton() {
  const t = useT();
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [showIosHelp, setShowIosHelp] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) { setInstalled(true); return; }
    const ua = navigator.userAgent;
    // iPadOS Safari reports itself as a Mac; touch points tell them apart.
    setIos(/iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1));
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e as InstallPromptEvent); };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed || (!prompt && !ios)) return null;

  if (prompt) {
    return (
      <button
        type="button"
        data-testid="install-app"
        className="underline hover:text-gray-600"
        onClick={async () => {
          await prompt.prompt();
          await prompt.userChoice.catch(() => null);
          setPrompt(null);
        }}
      >
        {t("Install app")}
      </button>
    );
  }

  return (
    <span className="relative">
      <button type="button" data-testid="install-app" className="underline hover:text-gray-600" onClick={() => setShowIosHelp((v) => !v)}>
        {t("Install app")}
      </button>
      {showIosHelp && (
        <span role="note" className="absolute bottom-full left-0 z-10 mb-2 block w-64 rounded-lg bg-white p-3 text-sm text-gray-700 shadow-lg ring-1 ring-gray-200">
          {t("In Safari, tap Share (the square with an arrow), then “Add to Home Screen”.")}
        </span>
      )}
    </span>
  );
}
