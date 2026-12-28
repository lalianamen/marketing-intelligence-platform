"use client";

import { useT } from "@/components/I18nProvider";
import { Badge } from "@/components/ui";
import { type FoundPlace, STANCE_LABEL, type Stance } from "@/lib/telegram";

const TONE: Record<Stance, "green" | "amber" | "blue" | "red" | "gray"> = { free: "green", paid: "amber", ask: "blue", no: "red", unknown: "gray" };

/** Name, size, kind and what the place says about ads (its own words; not needed for the own channel). */
export function PlaceFacts({ p }: { p: Pick<FoundPlace, "title" | "username" | "kind" | "members" | "terms"> & { own?: boolean } }) {
  const t = useT();
  return (
    <div className="min-w-0 space-y-1">
      <p className="break-words font-semibold text-gray-900">
        {p.title} <span className="font-normal text-gray-500">@{p.username}</span>
      </p>
      <p className="flex flex-wrap items-center gap-1.5">
        {p.kind === "group" && <Badge tone="blue">{t("Group")}</Badge>}
        {p.kind === "channel" && <Badge>{t("Channel")}</Badge>}
        {p.members !== null && <span className="text-xs text-gray-600">{t("{n} people", { n: p.members.toLocaleString("en-US").replace(/,/g, " ") })}</span>}
        {!p.own && (p.kind !== "unknown" || p.terms.stance !== "unknown") && <Badge tone={TONE[p.terms.stance]}>{t(STANCE_LABEL[p.terms.stance])}</Badge>}
        {p.kind === "group" && p.terms.canWrite === false && <Badge tone="red">{t("Members cannot write")}</Badge>}
      </p>
      {!p.own && p.terms.prices.map((line) => <p key={line} className="break-words text-gray-700">«{line}»</p>)}
    </div>
  );
}
