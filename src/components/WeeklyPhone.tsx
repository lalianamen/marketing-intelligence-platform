"use client";

import { useEffect, useState, useTransition } from "react";
import { emailAction, phoneMovedAction, phoneOffAction, phoneOnAction, sendNowAction, type Answer } from "@/app/app/weekly/actions";
import { tk } from "@/lib/i18n";
import { useT } from "./I18nProvider";

// One button: "Send to this phone". The browser asks for permission, the last week arrives at once as
// a notification, then every Monday. iPhone only allows this from the Home Screen icon, so there the
// three steps are shown instead of a button that cannot work.

type Device = "checking" | "ready" | "iphone" | "blocked" | "cannot";

const keyBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** The service worker, or an error instead of waiting forever where it is switched off. */
function worker(): Promise<ServiceWorkerRegistration> {
  return Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error("no service worker")), 10_000))]);
}

export function WeeklyPhone({ publicKey, on, devices, email, nextAt, lastResult, siteUrl }: {
  publicKey: string | null;
  on: boolean;
  devices: string[];
  email: { address: string; on: boolean } | null;
  nextAt: string | null;
  lastResult: "sent" | "phone_gone" | "failed" | null;
  siteUrl: string;
}) {
  const t = useT();
  const [device, setDevice] = useState<Device>("checking");
  const [here, setHere] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    const ua = navigator.userAgent;
    const apple = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
    const installed = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (apple && !installed) return setDevice("iphone");
    if (!publicKey || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setDevice("cannot");
    if (Notification.permission === "denied") return setDevice("blocked");
    setDevice("ready");
    worker()
      .then((w) => w.pushManager.getSubscription())
      .then((s) => {
        if (!s || !on) return;
        setHere(true);
        // The browser may change the address by itself; the new one is saved quietly.
        if (!devices.includes(s.endpoint)) void phoneMovedAction(s.toJSON());
      })
      .catch(() => {});
  }, [publicKey, on, devices]);

  const run = (job: () => Promise<Answer>, done: string) =>
    start(async () => {
      setSaid(null);
      const r = await job().catch((): Answer => ({ ok: false, error: "Something went wrong. Please try again." }));
      setSaid(r.ok ? { ok: true, text: done } : { ok: false, text: t(r.error) });
    });

  const turnOn = () =>
    run(async () => {
      if ((await Notification.requestPermission()) !== "granted") {
        if (Notification.permission === "denied") setDevice("blocked");
        return { ok: false, error: tk("Notifications were not allowed. Press the button again and choose “Allow”.") };
      }
      const w = await worker();
      const key = keyBytes(publicKey!);
      const s = await w.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(async () => {
        // An old subscription made with another key stands in the way.
        await (await w.pushManager.getSubscription())?.unsubscribe();
        return w.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      });
      const r = await phoneOnAction(s.toJSON());
      if (r.ok) setHere(true);
      return r;
    }, t("Done. The last week has just been sent here: look at the notifications."));

  const active = on && here;
  const button = "inline-flex min-h-12 items-center justify-center rounded-xl px-5 py-2.5 text-[15px] font-semibold shadow-sm disabled:opacity-50";
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6" data-testid="weekly-phone" id="phone">
      <h2 className="text-lg font-bold tracking-tight text-gray-900">{t("Get it on your phone every Monday")}</h2>
      <p className="mt-1 text-[15px] text-gray-600">{t("At 9 in the morning: how much was spent, what it brought and one thing to do. Free.")}</p>

      {lastResult === "phone_gone" && <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-[15px] text-amber-950">{t("Last time the phone did not take the notification, so the results went to your e-mail. Press the button on the phone again.")}</p>}
      {lastResult === "failed" && <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-[15px] text-amber-950">{t("The last results did not go out. Press the button again.")}</p>}

      <div className="mt-4">
        {device === "ready" && !active && (
          <button type="button" disabled={busy} onClick={turnOn} className={`${button} w-full bg-brand-600 text-white hover:bg-brand-700 sm:w-auto`} data-testid="phone-on">
            {busy ? t("Working…") : t("Send to this device")}
          </button>
        )}
        {device === "ready" && active && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[15px] font-medium text-green-800" data-testid="phone-active">✓ {t("On for this device.")}</p>
            <button type="button" disabled={busy} onClick={() => run(sendNowAction, t("Sent. Look at the notifications."))} className={`${button} bg-white text-gray-800 ring-1 ring-gray-300 hover:bg-gray-50`}>{t("Send now")}</button>
          </div>
        )}
        {device === "iphone" && (
          <div className="rounded-xl bg-gray-50 p-4 text-[15px] text-gray-800" data-testid="phone-iphone">
            <p className="font-semibold">{t("On iPhone this takes three steps, once:")}</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>{t("In Safari, tap Share (the square with an arrow), then “Add to Home Screen”.")}</li>
              <li>{t("Open “Marketing” from the new icon.")}</li>
              <li>{t("Open “Results of the week” and press “Send to this device”.")}</li>
            </ol>
          </div>
        )}
        {device === "blocked" && <p className="rounded-xl bg-amber-50 px-4 py-3 text-[15px] text-amber-950">{t("Notifications from this site are blocked. Allow them in the settings of the phone or browser, then open this page again.")}</p>}
        {device === "cannot" && <p className="rounded-xl bg-gray-50 px-4 py-3 text-[15px] text-gray-700">{t("This browser cannot take notifications. Open {url} in Chrome on your phone, or in Safari on iPhone.", { url: siteUrl })}</p>}
      </div>

      {said && <p role={said.ok ? "status" : "alert"} className={`mt-3 text-[15px] ${said.ok ? "text-green-800" : "text-red-700"}`}>{said.text}</p>}
      {nextAt && (on || email?.on) && <p className="mt-3 text-[15px] text-gray-600">{t("Next results: {when}", { when: nextAt })}</p>}

      {(email || on) && <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-gray-100 pt-4 text-[15px]">
        {email && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-gray-800">
            <input type="checkbox" className="h-5 w-5" checked={email.on} disabled={busy} onChange={(e) => { const want = e.target.checked; run(() => emailAction(want), t("Saved.")); }} data-testid="weekly-email" />
            {t("Also by e-mail to {address}", { address: email.address })}
          </label>
        )}
        {on && <button type="button" disabled={busy} onClick={() => run(phoneOffAction, t("Turned off."))} className="min-h-11 text-gray-600 underline hover:text-gray-900">{t("Do not send to my devices")}</button>}
      </div>}
    </section>
  );
}
