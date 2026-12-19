"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "./I18nProvider";
import { monthlyCost, parseCityLines, parseKeywords, parseZips } from "@/lib/rankPlaces";

// Live count of places and price per month for the position settings form, before saving.
// Reads the form it sits in; a radius is counted by the server (the ZIP table stays there).
export function RankCost() {
  const t = useT();
  const ref = useRef<HTMLParagraphElement>(null);
  const [s, setS] = useState({ places: 0, keywords: 0, cost: 0, radius: null as null | { count: number; found: boolean } });
  const radiusKey = useRef("");
  const radius = useRef<null | { count: number; found: boolean }>(null);

  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const val = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null)?.value ?? "";
    const compute = () => {
      const mode = (form.querySelector('input[name="mode"]:checked') as HTMLInputElement | null)?.value ?? "cities";
      const keywords = parseKeywords(val("keywords")).length;
      let places = 0;
      if (mode === "states") {
        places = form.querySelectorAll('input[name="state"]:checked').length || 50;
      } else if (mode === "cities") {
        places = form.querySelectorAll('input[name="city"]:checked').length + parseCityLines(val("more_cities")).length;
        if ((form.elements.namedItem("whole_us") as HTMLInputElement | null)?.checked) places++;
      } else {
        places = parseZips(val("zips")).length + (radius.current?.found ? radius.current.count : 0);
      }
      if (places === 0) places = 14; // nothing chosen: whole US + 13 big cities
      const cost = monthlyCost(keywords, Math.min(places, 200), Number(val("depth")) || 30, Number(val("every_days")) || 7);
      setS({ places: Math.min(places, 200), keywords, cost, radius: radius.current });
    };
    const checkRadius = () => {
      const zip = (val("home_zip").match(/\b\d{5}\b/) ?? [])[0] ?? "";
      const miles = val("radius");
      const key = `${zip}|${miles}`;
      if (key === radiusKey.current) return compute();
      radiusKey.current = key;
      if (!zip || !Number(miles)) {
        radius.current = null;
        return compute();
      }
      void fetch(`/api/rank/radius?zip=${zip}&miles=${miles}`)
        .then((r) => r.json())
        .then((j: { found: boolean; count: number }) => {
          if (radiusKey.current !== key) return;
          radius.current = { found: j.found, count: j.count };
          compute();
        })
        .catch(() => undefined);
    };
    checkRadius();
    form.addEventListener("input", checkRadius);
    form.addEventListener("change", checkRadius);
    return () => {
      form.removeEventListener("input", checkRadius);
      form.removeEventListener("change", checkRadius);
    };
  }, []);

  return (
    <p ref={ref} className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-800" data-testid="rank-live-cost">
      {s.radius && !s.radius.found ? <span className="mr-2 text-red-700">{t("This ZIP code was not found.")}</span> : null}
      {s.radius?.found ? <span className="mr-2">{t("Radius: {n} ZIP codes.", { n: s.radius.count })}</span> : null}
      {t("{p} places × {k} searches: about ${c} a month.", { p: s.places, k: s.keywords, c: s.cost.toFixed(2) })}
    </p>
  );
}
