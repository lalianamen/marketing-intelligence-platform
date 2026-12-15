"use client";

import { useEffect, useRef, useState } from "react";
import { checkYouTubeWaitAction } from "@/app/app/studio/actions";
import { useT } from "../I18nProvider";

/** Looks for the new channel every 5 seconds (up to an hour) and connects it as soon as it appears. */
export function YouTubeWaiter({ waitId }: { waitId: string }) {
  const [state, setState] = useState<"waiting" | "connected" | "expired" | "error">("waiting");
  const [text, setText] = useState("");
  const [checks, setChecks] = useState(0);
  const busy = useRef(false);
  const t = useT();

  useEffect(() => {
    if (state !== "waiting") return;
    const look = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const r = await checkYouTubeWaitAction(waitId);
        setChecks((n) => n + 1);
        if (r.status === "connected") {
          setState("connected");
          setText(r.names.join(", "));
          setTimeout(() => window.location.assign(`/app/connections?channels=${r.count}#channels`), 1500);
        } else if (r.status === "expired") setState("expired");
        else if (r.status === "error") setText(r.error);
      } catch {
        // the page keeps trying
      } finally {
        busy.current = false;
      }
    };
    void look();
    const t = setInterval(look, 5000);
    const onFocus = () => void look();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [state, waitId]);

  if (state === "connected")
    return <div className="rounded-lg bg-green-50 p-4 text-sm text-green-900" data-testid="yt-wait-connected">✓ {t("Connected: {names}. Opening your accounts…", { names: text })}</div>;
  if (state === "expired")
    return <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900" data-testid="yt-wait-expired">{t("This sign-in has expired. Press Connect YouTube again after creating the channel.")}</div>;
  return (
    <div className="flex items-center gap-3 rounded-lg bg-blue-50 p-4 text-sm text-blue-900" data-testid="yt-wait-waiting">
      <span className="inline-block h-3 w-3 animate-pulse rounded-full bg-blue-500" />
      <span>
        {t("Waiting for your new channel… This page checks YouTube every few seconds and connects the channel by itself.")} {checks > 0 && <span className="text-blue-700">{t("(checked {n}×)", { n: checks })}</span>}
        {text && <span className="block text-xs text-red-700">{text}</span>}
      </span>
    </div>
  );
}
