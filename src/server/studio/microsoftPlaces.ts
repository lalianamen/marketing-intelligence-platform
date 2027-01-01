import { gunzipSync } from "node:zlib";
import Papa from "papaparse";
import { usStateName } from "../../lib/studio/usStates";
import { usCityPoint } from "../geo/places";
import type { PlacesCheck } from "./googleSearch";
import { StudioError, type FetchLike } from "./http";
import { msCall, type MicrosoftAdsCfg } from "./microsoftApi";

// Places for Bing ads. Microsoft has no search for places: it gives one file with all of them
// (about once a month a new one). Cities become a circle around our own centre, as with Google;
// states, ZIP codes and countries are looked up in the file.

export interface MsPlace {
  id: string;
  /** How Microsoft names it: "Nevada, United States". */
  name: string;
}

const KEEP_MS = 24 * 3600_000;
let file: { at: number; gz: Buffer } | null = null;
export const forgetMicrosoftPlaces = () => void (file = null);

async function placesFile(f: FetchLike, cfg: MicrosoftAdsCfg, account: { external_id: string; token: string }): Promise<string> {
  if (!file || Date.now() - file.at > KEEP_MS) {
    const j = await msCall(f, cfg, account, "campaign", "GeoLocationsFileUrl/Query", { Version: "2.0", LanguageLocale: "en", CompressionType: "GZip" });
    let gz: Buffer;
    try {
      const res = await f(String(j.FileUrl ?? ""), { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`status ${res.status}`);
      gz = Buffer.from(await res.arrayBuffer());
    } catch (err) {
      throw new StudioError("unavailable", `microsoft ads: the list of places did not load (${(err as Error).message})`);
    }
    file = { at: Date.now(), gz };
  }
  // Some clients unpack it on the way.
  return (file.gz[0] === 0x1f && file.gz[1] === 0x8b ? gunzipSync(file.gz) : file.gz).toString("utf8").replace(/^\uFEFF/, "");
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const US = "united states";
/** What a bare name most likely means: "Nevada" is the state, not a town in Missouri. */
const RANK: Record<string, number> = { Country: 0, State: 1, PostalCode: 2, City: 3, County: 4 };

/** "Fresno, CA" → ["fresno", "california"]; the country at the end is written one way. */
function typedParts(q: string): string[] {
  return q.split(",").map((x) => x.trim()).filter(Boolean).map((x, i) => {
    const n = norm(x);
    if (/^(us|usa|united states of america)$/.test(n)) return US;
    return i > 0 || /^[A-Z]{2}$/.test(x) ? norm(usStateName(x) ?? x) : n;
  });
}

/** Finds typed places and Google's place numbers in Microsoft's file. Not found: not in the answer. */
export async function findMicrosoftPlaces(f: FetchLike, cfg: MicrosoftAdsCfg, account: { external_id: string; token: string }, typed: string[], googleIds: string[] = []): Promise<{ places: Map<string, MsPlace>; byGoogle: Map<string, MsPlace> }> {
  const places = new Map<string, MsPlace>();
  const byGoogle = new Map<string, MsPlace>();
  if (typed.length + googleIds.length === 0) return { places, byGoogle };
  const asked = new Map<string, { q: string; rest: string[] }[]>();
  for (const q of typed) {
    const [first, ...rest] = typedParts(q);
    if (first) asked.set(first, [...(asked.get(first) ?? []), { q, rest }]);
  }
  const found = new Map<string, { rank: number; abroad: boolean; place: MsPlace }[]>();
  Papa.parse<Record<string, string>>(await placesFile(f, cfg, account), {
    header: true,
    skipEmptyLines: true,
    step: ({ data: r }) => {
      const id = r["Location Id"] ?? "";
      if (r.Status !== "Active" || !/^\d{1,18}$/.test(id)) return;
      const shown = (r["Bing Display Name"] ?? "").split("|").map((x) => x.trim()).filter(Boolean);
      const place = { id, name: shown.join(", ") };
      const google = r["AdWords Location Id"] ?? "";
      if (googleIds.includes(google) && !byGoogle.has(google)) byGoogle.set(google, place);
      const parts = shown.map(norm);
      for (const { q, rest } of asked.get(parts[0] ?? "") ?? []) {
        if (rest.every((x) => parts.slice(1).includes(x))) found.set(q, [...(found.get(q) ?? []), { rank: RANK[r["Location Type"] ?? ""] ?? 9, abroad: parts.length > 1 && parts.at(-1) !== US, place }]);
      }
    },
  });
  for (const [q, all] of found) {
    all.sort((a, b) => a.rank - b.rank || Number(a.abroad) - Number(b.abroad));
    const best = all[0]!;
    // "Glendale" alone is a city in several states: which one, only the person knows.
    const same = all.filter((x) => x.rank === best.rank && x.abroad === best.abroad && x.place.name !== best.place.name);
    if (same.length === 0) places.set(q, best.place);
  }
  return { places, byGoogle };
}

/** What Bing will make of the typed places, before anything is built. */
export async function checkMicrosoftPlaces(f: FetchLike, cfg: MicrosoftAdsCfg, account: { external_id: string; token: string }, typed: string[], circles = true): Promise<PlacesCheck> {
  const cities = circles ? typed.filter((q) => usCityPoint(q)) : [];
  const rest = typed.filter((q) => !cities.includes(q));
  const { places } = await findMicrosoftPlaces(f, cfg, account, rest);
  return { cities, whole: rest.flatMap((q) => (places.has(q) ? [{ q, name: places.get(q)!.name }] : [])), missing: rest.filter((q) => !places.has(q)) };
}
